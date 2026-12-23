import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { applicability, basisKey, captureName, digest, evaluate, receiptName, reviewPrefix, waiting } from "./shadow-policy.mjs";

import { readOrdinaryStop } from "./ordinary-disposition.mjs";
import { reserveRebaseline, consumeRebaseline, observeRebaseline } from "./rebaseline-controller.mjs";
import { rebaselinePort } from "./rebaseline-port.mjs";
import { confirmIntent, confirmedVerdict, controlRerun, currentVerdict, readRerunIntent, readScreenStatuses, rerunInputs, verdictWithIntent, writeRerunIntent } from "./rerun-intent.mjs";
import { SCREEN_REPOSITORY, StatusPublicationError, consumePrivateKey, requireBotId, workerEnvironment } from "./status-publisher.mjs";
import { createPrivateKeySigner } from "./installation-token.mjs";
import { ScreenPublicationConflict, createActionsPublisher, validateScreenWorkflow } from "./actions-publisher.mjs";

const safeId = n => Number.isSafeInteger(n) && n > 0;
export function github(repo, { env = process.env, execute = execFileSync } = {}) {
  if (repo !== SCREEN_REPOSITORY) throw new Error("Invalid screen repository");
  const cleanEnv = workerEnvironment(env);
  const gh = (suffix, args = [], opts = {}) => execute("gh", ["api", "repos/" + repo + suffix, ...args],
    { encoding: "utf8", maxBuffer: 8 * 1024 * 1024, timeout: 25000, stdio: ["ignore","pipe","pipe"], ...opts, env: cleanEnv });
  return {
    get: suffix => JSON.parse(gh(suffix, ["-H","Cache-Control: no-cache"])),
    rerunCapture(id) {
      if (!safeId(id)) throw new Error("Invalid capture run ID");
      gh("/actions/runs/" + id + "/rerun", ["-X","POST","--silent"]);
    },
    unedited(comment) {
      if (typeof comment.node_id !== "string" || !comment.node_id) return false;
      const query = "query($id:ID!){node(id:$id){... on IssueComment{lastEditedAt body}}}";
      const data = JSON.parse(execute("gh", ["api", "graphql", "-f", "query=" + query, "-f", "id=" + comment.node_id],
        { encoding: "utf8", maxBuffer: 100000, timeout: 25000, stdio: ["ignore","pipe","pipe"], env: cleanEnv }));
      return data.data?.node?.lastEditedAt === null && data.data.node.body === comment.body;
    },
    receipt(id) {
      if (!safeId(id)) throw new Error("Invalid receipt artifact ID");
      const dir = mkdtempSync(join(tmpdir(), "screen-verdict-"));
      try {
        const zip = join(dir, "receipt.zip");
        writeFileSync(zip, gh("/actions/artifacts/" + id + "/zip", [], { encoding: "buffer", maxBuffer: 32000 }));
        const text = execute("unzip", ["-p", zip, "receipt.json"], { encoding: "utf8", maxBuffer: 16000, timeout: 5000, env: cleanEnv });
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
  const runs = async (name, query) => (await pages(port, `/actions/workflows/${name}.yml/runs?${query}`, "workflow_runs", 10))
    .filter(r => r.path === `.github/workflows/${name}.yml` && r.repository?.full_name === repo && r.head_repository?.full_name === repo &&
      safeId(r.id) && safeId(r.run_attempt));
  const lastJudge = async () => {
    const title = "screen judge #" + pr + " " + head;
    const query = "event=workflow_dispatch&branch=dev&created=" + encodeURIComponent(">=" + pull.created_at);
    const records = await pages(port, "/actions/workflows/screen-judge.yml/runs?" + query, "workflow_runs", 10);
    if (records.some(r => !safeId(r?.id) || typeof r.display_title !== "string" || !r.display_title.trim()) ||
      new Set(records.map(r=>r.id)).size !== records.length) throw new Error("Unverifiable screen judgment history for this head");
    const matching = records.filter(r => r.display_title === title);
    if (matching.some(r => r.path !== ".github/workflows/screen-judge.yml" || r.repository?.full_name !== repo ||
      r.head_repository?.full_name !== repo || r.event !== "workflow_dispatch" || r.head_branch !== "dev" ||
      !safeId(r.id) || !safeId(r.run_attempt)) || new Set(matching.map(r=>r.id)).size !== matching.length)
      throw new Error("Unverifiable screen judgment history for this head");
    return latest(matching);
  };
  if (scope === "outside" && collisions === 1 && !pull.draft && pull.state === "open" && pull.head.repo?.full_name === repo) {
    // A body-only edit can clear declared scope without clearing a stopped judgment on this head.
    const prior = await lastJudge();
    if (prior) { inputs.judge = prior; inputs.scope = "previously-judged"; }
    return done();
  }
  if (scope !== "target" || collisions !== 1 || pull.draft || pull.state !== "open" || pull.head.repo?.full_name !== repo) return done();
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
  inputs.judge = await lastJudge();
  const j = inputs.judge;
  if (j?.status !== "completed" || !["success","failure"].includes(j.conclusion)) return done();
  const artifact = findArtifact(await artifacts(j.id), receiptName(pr,head,j.run_attempt));
  if (!artifact || !safeId(artifact.size_in_bytes) || artifact.size_in_bytes > 32000) return done();
  inputs.receiptId = artifact.id;
  inputs.receipt = await port.receipt(artifact.id);
  if (inputs.receipt?.verdict === "mismatch" && !inputs.receipt.holdReason && j.conclusion === "failure") {
    inputs.ordinaryDisposition = await readOrdinaryStop({port, repo, pull, judge:j, receipt:inputs.receipt, receiptId:artifact.id});
  }
  const review = evaluate(inputs);
  if (review.token) {
    const repository = await port.get("");
    if (repository.owner?.type === "User") inputs.ownerId = repository.owner.id;
    const prefix = reviewPrefix(review.command, review.token);
    const comments = await pages(port,`/issues/${pr}/comments`);
    inputs.comments = await Promise.all(comments.filter(c => c.user?.id === inputs.ownerId && typeof c.body === "string" &&
      c.body.startsWith(prefix)).map(async c => ({ ...c, unedited: await port.unedited(c) })));
  }
  return done();
}

export async function reconcile(port, publisher, repo, url, log = console.log, versioned) {
  const botId = requireBotId(publisher?.botId);
  versioned ??= rebaselinePort(port,publisher);
  if (repo !== SCREEN_REPOSITORY) throw new Error("Invalid screen repository");
  // Single writer for the entire repository. Each queued event is a wake, not an authoritative outcome.
  // Rescan all open dev PRs so Actions' coalescing of queued runs cannot drop another PR's update.
  const open = await pages(port,"/pulls?state=open&base=dev");
  let errors = 0;
  for (const entry of open) {
    if (!safeId(entry.number) || !/^[a-f\d]{40}$/.test(entry.head?.sha)) throw new Error("Invalid PR identity");
    const read = () => port.get("/pulls/" + entry.number);
    const head = entry.head.sha;
    const current = pull => pull.number === entry.number && pull.head?.sha === head && pull.state === "open" &&
      pull.base?.ref === "dev" && pull.base.repo?.full_name === repo;
    try {
      const initial = await read();
      if (!current(initial)) continue;
      let { value, fingerprint, capture } = await observe(port,repo,initial);
      if (value.state === "success") {
        const second = await observe(port,repo,await read());
        if (fingerprint !== second.fingerprint) value = waiting("PR or evidence changed during verification");
      }
      const final = await read();
      if (!current(final)) continue;
      if (basisKey(final) !== basisKey(initial) || final.draft !== initial.draft) value = waiting("PR changed during verification");
      const readStatuses = () => readScreenStatuses(port,head);
      const prior = await readStatuses();
      const intent = readRerunIntent(prior,repo,botId);
      if (!currentVerdict(prior,botId) && intent && intent.phase !== "released") throw new Error("Missing trusted screen verdict status");
      let releaseBasis, verifyVersioned;
      {
        const record = await versioned.journal(head);
        if (record) {
          if (basisKey(final) !== basisKey(initial) || record.pr !== entry.number || record.head !== head ||
              intent && intent.phase !== "released") throw new Error("Conflicting screen operation or changed basis");
          const readLatest = () => versioned.latestJudge(final);
          const fresh = await readLatest();
          if (!fresh || record.phase === "reserved" || fresh.runId <= record.runId) {
            value = waiting("One-use screen rebaseline is awaiting fresh verified evidence");
          } else {
            value = await consumeRebaseline(versioned,record,readLatest);
            releaseBasis = basisKey(final);
            const receipt = value.receipt;
            verifyVersioned = async () => {
              const saved = await versioned.journal(head);
              if(saved?.phase!=="consumed" || saved.snapshot!==receipt) throw new Error("Versioned journal changed before publication");
              const proof = await observeRebaseline(versioned,saved,await readLatest());
              if(proof.snapshot!==receipt || basisKey(await read())!==releaseBasis) throw new Error("Versioned evidence changed before publication");
            };
          }
        }
      }
      const guarded = verdictWithIntent(value,final,capture,intent);
      value = guarded.value;
      log(`PR #${entry.number} ${value.state}: ${value.description}` + (value.token ? " | review fingerprint: " + value.token + " | owner comment: " + reviewPrefix(value.command, value.token) + "<reason>" : "") +
        (value.approval ? " | approval comment: " + value.approval : ""));
      const stamp = digest([fingerprint,value]).slice(0,12);
      const tagged = { ...value, description: value.description + " [" + stamp + "]" };
      const unchanged = confirmedVerdict(prior,botId,tagged);
      const healthyLink = !releaseBasis || !unchanged || await versioned.completedPublication(currentVerdict(prior,botId).target_url);
      if (!unchanged || !healthyLink) {
        await publisher.post(head,tagged,url,entry.number,releaseBasis,verifyVersioned);
        if(verifyVersioned) {
          await verifyVersioned();
          if(!confirmedVerdict(await readStatuses(),botId,tagged,url)) throw new Error("Versioned publication was not confirmed");
        }
      }
      if (guarded.release) {
        const latest = await readStatuses();
        confirmIntent(latest,repo,botId,intent);
        if (!confirmedVerdict(latest,botId,tagged)) throw new Error("Could not confirm the fresh screen verdict");
        await writeRerunIntent(publisher,repo,head,{ ...intent, phase: "released" },readStatuses);
      }
    } catch (error) {
      if (error instanceof ScreenPublicationConflict) {
        errors++;
        log(`PR #${entry.number} publication rejected for the current PR`);
        continue;
      }
      if (error instanceof StatusPublicationError) throw error;
      errors++;
      const final = await read();
      if (current(final)) {
        try { await publisher.post(head,{state:"error",description:"Could not verify screen evidence; retry the shadow check"},url,entry.number); }
        catch (publicationError) {
          if (!(publicationError instanceof ScreenPublicationConflict)) throw publicationError;
          log(`PR #${entry.number} publication rejected for the current PR`);
        }
      }
    }
  }
  return errors;
}
function currentCheckout(env) {
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd: fileURLToPath(new URL("../../../", import.meta.url)),
    env, encoding: "utf8", maxBuffer: 1000, timeout: 5000, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export async function runScreenOperation(env, operation, { request, readPort = github, readCheckout = currentCheckout, log = console.log } = {}) {
  let pem = consumePrivateKey(env);
  const repo = env.GITHUB_REPOSITORY;
  const kind = operation === undefined ? "reconcile" : operation;
  validateScreenWorkflow(env, kind);
  const input = kind === "controlled-rerun" ? rerunInputs(env) : null;
  const signJwt = createPrivateKeySigner(pem);
  pem = undefined;
  const cleanEnv = workerEnvironment(env);
  let actual;
  try { actual = await readCheckout(cleanEnv); }
  catch { throw new Error("Could not verify the screen workflow checkout SHA"); }
  if (actual !== env.GITHUB_WORKFLOW_SHA) throw new Error("Screen workflow checkout SHA does not match the trusted workflow SHA");
  const port = readPort(repo, { env: cleanEnv });
  const publisher = createActionsPublisher({ operation: kind, runId: env.GITHUB_RUN_ID, port, signJwt, request });
  const url = `https://github.com/${repo}/actions/runs/${env.GITHUB_RUN_ID}`;
  const versioned = rebaselinePort(port,publisher,{trustedBase:env.GITHUB_SHA});
  if (kind === "rebaseline") {
    const decimal = s => typeof s === "string" && /^[1-9]\d*$/.test(s) && safeId(Number(s)) ? Number(s) : 0;
    await reserveRebaseline(versioned,{pr:decimal(env.PR),head:env.HEAD_SHA,runId:decimal(env.HELD_RUN),
      attempt:decimal(env.HELD_ATTEMPT),commentId:decimal(env.OWNER_COMMENT),controllerRun:decimal(env.GITHUB_RUN_ID),
      fingerprint:env.HELD_FINGERPRINT});
    log("Requested one fresh capture; the verdict stays blocked pending complete independent judgment");
    return 0;
  }
  if (kind === "controlled-rerun") {
    await controlRerun(port,publisher,input,observe);
    log("Controlled capture rerun requested for PR #" + input.pr + "; awaiting new receipt");
    return 0;
  }
  return await reconcile(port,publisher,repo,url,log,versioned) ? 1 : 0;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    process.exitCode = await runScreenOperation(process.env, process.argv[2]);
  } catch (problem) {
    console.error(problem instanceof StatusPublicationError ? problem.message : "Screen operation rejected or not confirmed");
    process.exitCode = 1;
  }
}
