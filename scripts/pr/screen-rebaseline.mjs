import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { git, OID } from "./git-workspace.mjs";

const directory = ".github/actions/screen-judge/";
const repository = "Sangeok/stagekeeper";
const id = value => Number.isSafeInteger(value) && value > 0;
const sameRepo = value => value?.id === 1350406315 && value.full_name === repository && value.owner?.id === 103489700;
function requireProof(value) { if (!value) throw new Error("No verifiable rebaseline for this stopped judgment"); }
// This context name can only make a decision MORE restrictive; it never authenticates a
// journal entry. Even another actor's same-name marker requires the independent verifier.
const JOURNAL_CONTEXT = "stagekeeper/screen-rebaseline-intent";
export const supportsRebaseline = name => typeof name === "string" && name.toLowerCase() === repository.toLowerCase();

export async function hasRebaselineHistory(get, head) {
  requireProof(OID.test(head));
  const seen = new Set();
  for (let page = 1; page <= 12; page++) {
    const rows = await get("/commits/" + head + "/statuses?per_page=100&page=" + page);
    requireProof(Array.isArray(rows) && rows.length <= 100);
    for (const row of rows) {
      requireProof(id(row?.id) && !seen.has(row.id) && typeof row.context === "string" && row.context.length > 0);
      if (row.context.toLowerCase() === JOURNAL_CONTEXT) return true;
      seen.add(row.id);
    }
    if (rows.length < 100) return false;
  }
  throw new Error("Unable to establish absence of a rebaseline journal");
}

export function identicalRebaseline(left, right) {
  return !!left && !!right && ["number","head","base","state","publication","judgeRun","judgeAttempt","receipt"]
    .every(key => right[key] === left[key]);
}

export const SOURCE_FILES = Object.freeze([
  "basis", "ordinary-disposition", "held-chain", "held-evidence", "installation-token", "rebaseline-controller", "rebaseline-journal",
  "rebaseline-port", "rerun-intent", "scope", "shadow-policy", "status-publisher", "verdict",
].map(name => directory + name + ".mjs").concat("scripts/checks/verify-pr-screens.mjs"));

// No module is imported from the PR checkout. Both protected branch refs must already point
// to this exact commit. Missing objects, including unsupported verifier releases, stay STOP.
export async function withTrustedVerifier(ctx, sha, check) {
  requireProof(ctx.repository === repository && OID.test(sha));
  requireProof((await git(ctx, ["rev-parse", "--verify", "HEAD^{commit}"])).output.trim() === sha);
  const listing = (await git(ctx, ["ls-tree", "-rz", sha, "--", ...SOURCE_FILES])).output;
  const entries = listing.split("\0").filter(Boolean).map(line => /^100(?:644|755) blob ([a-f0-9]{40})\t(.+)$/.exec(line));
  requireProof(entries.length === SOURCE_FILES.length && entries.every(Boolean)
    && new Set(entries.map(m => m[2])).size === SOURCE_FILES.length && entries.every(m => SOURCE_FILES.includes(m[2])));
  const root = await mkdtemp(join(tmpdir(), "stagekeeper-verified-code-"));
  try {
    for (const [, blob, name] of entries) {
      const content = (await git(ctx, ["cat-file", "blob", blob])).output;
      requireProof(Buffer.byteLength(content) <= 256 * 1024);
      const path = join(root, name);
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeFile(path, content, { flag: "wx", mode: 0o600 });
    }
    const load = name => import(pathToFileURL(join(root, directory, name + ".mjs")).href);
    const [{ verifyPublishedRebaseline }, { SCREEN_APP_IDENTITY }] = await Promise.all([load("rebaseline-port"), load("installation-token")]);
    return await check(verifyPublishedRebaseline, SCREEN_APP_IDENTITY.botId, () => load("ordinary-disposition"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function exact(pull, number, head, branch) {
  return pull?.number === number && pull.state === "open" && pull.merged === false && pull.draft === false
    && pull.head?.sha === head && pull.head.ref === branch && pull.base?.ref === "dev" && OID.test(pull.base.sha)
    && sameRepo(pull.base.repo) && sameRepo(pull.head.repo) && typeof pull.body === "string";
}

export async function verifyLocalRebaseline({ ctx, port, number, head, branch, run, withVerifier = withTrustedVerifier }) {
  requireProof(ctx.repository === repository && id(number) && OID.test(head) && typeof branch === "string" && branch.length
    && run?.status === "completed" && run.conclusion === "failure" && id(run.id) && id(run.run_attempt));
  async function current() {
    const p = await port.get("/pulls/" + number);
    requireProof(exact(p, number, head, branch) && p.base.sha === run.head_sha && head !== p.base.sha);
    const [main, dev] = await Promise.all(["main", "dev"].map(b => port.get("/branches/" + b)));
    requireProof(main?.name === "main" && dev?.name === "dev" && main.commit?.sha === p.base.sha && dev.commit?.sha === p.base.sha);
    return p;
  }
  const pull = await current(), base = pull.base.sha;
  const result = await withVerifier(ctx, base, (verify, botId) => verify({ port, pull, botId, trustedBase: base }));
  requireProof(result?.state === "success" && typeof result.receipt === "string" && /^[0-9a-f]{64}$/.test(result.receipt)
    && result.judgeRun === run.id && result.judgeAttempt === run.run_attempt && id(result.publication));
  const again = await current();
  requireProof(again.base.sha === base && again.body === pull.body);
  return { state: "success", receipt: result.receipt, judgeRun: run.id, judgeAttempt: run.run_attempt,
    publication: result.publication, number, head, base };
}

// Ordinary overrides are intentionally classified without a base promotion. The trusted CLI
// and judge must already be at the actual current dev SHA; v2 itself additionally requires main.
export async function verifyLocalOrdinary({ ctx, port, number, head, branch, run, withVerifier = withTrustedVerifier }) {
  const pull = await port.get("/pulls/" + number), dev = await port.get("/branches/dev");
  requireProof(exact(pull,number,head,branch) && dev?.name === "dev" && dev.commit?.sha === pull.base.sha && run?.head_sha === pull.base.sha);
  return await withVerifier(ctx,pull.base.sha,async (_verify,_bot,loadOrdinary)=>{
    const {readOrdinaryDisposition} = await loadOrdinary();
    return await readOrdinaryDisposition({port,repo:ctx.repository,pull,judge:run});
  });
}
