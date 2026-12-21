import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { CONTEXT, applicability, basisKey, captureName, digest, evaluate, receiptName, waiting } from "./shadow-policy.mjs";

import { RERUN_CONTEXT, confirmedVerdict, controlRerun, readRerunIntent, readScreenStatuses, rerunInputs, verdictWithIntent, writeRerunIntent } from "./rerun-intent.mjs";

const safeId = n => Number.isSafeInteger(n) && n > 0;
export function github(repo) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("Invalid repository");
  const gh = (suffix, args = [], opts = {}) => execFileSync("gh", ["api", "repos/" + repo + suffix, ...args],
    { encoding: "utf8", maxBuffer: 8 * 1024 * 1024, timeout: 25000, stdio: ["ignore","pipe","pipe"], ...opts });
  const setStatus = (context, sha, value, url) => {
    if (!/^[a-f\d]{40}$/.test(sha)) throw new Error("Invalid status commit");
    return gh("/statuses/" + sha, ["-X","POST","-f","context=" + context,"-f","state=" + value.state,
      "-f","description=" + value.description,"-f","target_url=" + url,"--silent"]);
  };
  return {
    get: suffix => JSON.parse(gh(suffix, ["-H","Cache-Control: no-cache"])),
    post: (sha, value, url) => setStatus(CONTEXT, sha, value, url),
    postIntent: (sha, value) => setStatus(RERUN_CONTEXT, sha, value, value.url),
    rerunCapture(id) {
      if (!safeId(id)) throw new Error("Invalid capture run ID");
      gh("/actions/runs/" + id + "/rerun", ["-X","POST","--silent"]);
    },
    unedited(comment) {
      if (typeof comment.node_id !== "string" || !comment.node_id) return false;
      const query = "query($id:ID!){node(id:$id){... on IssueComment{lastEditedAt body}}}";
      const data = JSON.parse(execFileSync("gh", ["api", "graphql", "-f", "query=" + query, "-f", "id=" + comment.node_id],
        { encoding: "utf8", maxBuffer: 100000, timeout: 25000, stdio: ["ignore","pipe","pipe"] }));
      return data.data?.node?.lastEditedAt === null && data.data.node.body === comment.body;
    },
    receipt(id) {
      if (!safeId(id)) throw new Error("Invalid receipt artifact ID");
      const dir = mkdtempSync(join(tmpdir(), "screen-verdict-"));
      try {
        const zip = join(dir, "receipt.zip");
        writeFileSync(zip, gh("/actions/artifacts/" + id + "/zip", [], { encoding: "buffer", maxBuffer: 32000 }));
        const text = execFileSync("unzip", ["-p", zip, "receipt.json"], { encoding: "utf8", maxBuffer: 16000, timeout: 5000 });
        return JSON.parse(text);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    },
  };
}

async function pages(port, url, key, limit = 30) {
  const items = [];
  for (let page = 1; page <= limit; page++) {
    const response = await port.get(url + (url.includes("?") ? "&" : "?") + "per_page=100&page=" + page);
    const batch = key ? response[key] : response;
    if (!Array.isArray(batch)) throw new Error("Incomplete list");
    items.push(...batch);
    if (batch.length < 100) {
      if (key && (!Number.isSafeInteger(response.total_count) || response.total_count !== items.length)) throw new Error("Incomplete result set");
      return items;
    }
  }
  throw new Error("Cannot verify a truncated list");
}
export const latest = runs => runs.reduce((a, b) => !a || b.id > a.id ? b : a, null);
const findArtifact = (items, name) => {
  const named = items.filter(a => a.name === name && !a.expired && safeId(a.id));
  return named.length === 1 ? named[0] : null;
};
export async function observe(port, repo, pull) {
  const pr = pull.number, head = pull.head.sha;
  const all = await pages(port,"/pulls?state=open&base=dev");
  const collisions = all.filter(p => p.head?.sha === head).length;
  const files = await pages(port,`/pulls/${pr}/files`);
  const scope = applicability(pull, files);
  const inputs = { repo, pull, collisions, scope };
  const fingerprint = () => JSON.stringify([basisKey(pull), collisions, scope, inputs.capture?.id, inputs.capture?.run_attempt,
    inputs.judge?.id, inputs.judge?.run_attempt, inputs.artifactId, inputs.receiptId, evaluate(inputs)]);
  const done = () => ({ value: evaluate(inputs), fingerprint: fingerprint(), capture: inputs.capture });
  if (scope !== "target" || collisions !== 1 || pull.draft || pull.state !== "open" || pull.head.repo?.full_name !== repo) return done();
  const runs = async (name, query) => (await pages(port, `/actions/workflows/${name}.yml/runs?${query}`, "workflow_runs", 10))
    .filter(r => r.path === `.github/workflows/${name}.yml` && r.repository?.full_name === repo && r.head_repository?.full_name === repo &&
      safeId(r.id) && safeId(r.run_attempt));
  const captures = await runs("screen-capture", "event=pull_request&head_sha=" + head);
  // Empty/unmapped PR metadata cannot be assumed to refer to an older or another PR.
  const candidates = captures.filter(r => r.event === "pull_request" && r.head_sha === head &&
    (!r.pull_requests?.length || r.pull_requests.some(p => p.number === pr)));
  inputs.capture = latest(candidates);
  const c = inputs.capture;
  if (c?.status !== "completed" || c.conclusion !== "success") return done();
  if (!c.pull_requests?.some(p => p.number === pr && p.head?.sha === head && p.base?.ref === "dev")) return done();
  const artifacts = id => pages(port, `/actions/runs/${id}/artifacts`, "artifacts", 3);
  inputs.artifactId = findArtifact(await artifacts(c.id), captureName(head,c.run_attempt))?.id;
  if (!inputs.artifactId) return done();
  const judges = await runs("screen-judge", "event=workflow_dispatch&branch=dev&created=" + encodeURIComponent(">=" + pull.created_at));
  inputs.judge = latest(judges.filter(r => r.event === "workflow_dispatch" && r.head_branch === "dev" &&
    r.display_title === `screen judge #${pr} ${head}`));
  const j = inputs.judge;
  if (j?.status !== "completed" || !["success","failure"].includes(j.conclusion)) return done();
  const artifact = findArtifact(await artifacts(j.id), receiptName(pr,head,j.run_attempt));
  if (!artifact || !safeId(artifact.size_in_bytes) || artifact.size_in_bytes > 32000) return done();
  inputs.receiptId = artifact.id;
  inputs.receipt = await port.receipt(artifact.id);
  if (evaluate(inputs).token) {
    const repository = await port.get("");
    if (repository.owner?.type === "User") inputs.ownerId = repository.owner.id;
    const prefix = "/stagekeeper judge-wrong " + evaluate(inputs).token + " ";
    const comments = await pages(port,`/issues/${pr}/comments`);
    inputs.comments = await Promise.all(comments.filter(c => c.user?.id === inputs.ownerId && typeof c.body === "string" &&
      c.body.startsWith(prefix)).map(async c => ({ ...c, unedited: await port.unedited(c) })));
  }
  return done();
}

export async function reconcile(port, repo, url, log = console.log) {
  // Single writer for the entire repository. Each queued event is a wake, not an authoritative outcome.
  // Rescan all open dev PRs so Actions' coalescing of queued runs cannot drop another PR's update.
  const open = await pages(port,"/pulls?state=open&base=dev");
  let errors = 0;
  for (const entry of open) {
    if (!safeId(entry.number) || !/^[a-f\d]{40}$/.test(entry.head?.sha)) throw new Error("Invalid PR identity");
    const read = () => port.get("/pulls/" + entry.number);
    const head = entry.head.sha;
    try {
      const initial = await read();
      if (initial.head.sha !== head || initial.state !== "open" || initial.base.ref !== "dev") continue;
      let { value, fingerprint, capture } = await observe(port,repo,initial);
      if (value.state === "success") {
        const second = await observe(port,repo,await read());
        if (fingerprint !== second.fingerprint) value = waiting("PR or evidence changed during verification");
      }
      const final = await read();
      if (final.head.sha !== head || final.state !== "open" || final.base.ref !== "dev") continue;
      if (basisKey(final) !== basisKey(initial) || final.draft !== initial.draft) value = waiting("PR changed during verification");
      const readStatuses = () => readScreenStatuses(port,head);
      const prior = await readStatuses();
      const intent = readRerunIntent(prior,repo);
      const guarded = verdictWithIntent(value,final,capture,intent);
      value = guarded.value;
      log(`PR #${entry.number} ${value.state}: ${value.description}` + (value.token ? " | review fingerprint: " + value.token : "") +
        (value.approval ? " | approval comment: " + value.approval : ""));
      const stamp = digest([fingerprint,value]).slice(0,12);
      const tagged = { ...value, description: value.description + " [" + stamp + "]" };
      if (!confirmedVerdict(prior,tagged)) await port.post(head,tagged,url);
      if (guarded.release && confirmedVerdict(await readStatuses(),tagged))
        await writeRerunIntent(port,repo,head,{ ...intent, phase: "released" },readStatuses);
    } catch {
      errors++;
      const final = await read();
      if (final.head?.sha === head && final.base?.ref === "dev" && final.state === "open")
        await port.post(head,{state:"error",description:"Could not verify screen evidence; retry the shadow check"},url);
    }
  }
  return errors;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const repo = process.env.GITHUB_REPOSITORY;
  const url = `https://github.com/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`;
  if (process.argv[2] === "controlled-rerun") {
    try {
      const input = rerunInputs(process.env);
      await controlRerun(github(repo),input,observe);
      console.log("Controlled capture rerun requested for PR #" + input.pr + "; awaiting new receipt");
    } catch (problem) {
      console.error(problem.status === undefined ? problem.message : "GitHub did not confirm the controlled operation");
      process.exitCode = 1;
    }
  } else if (await reconcile(github(repo),repo,url)) process.exitCode = 1;
}
