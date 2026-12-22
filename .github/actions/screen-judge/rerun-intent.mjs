import { CONTEXT, basisKey, digest, waiting } from "./shadow-policy.mjs";
import { RERUN_CONTEXT, SCREEN_REPOSITORY, requireBotId, trustedStatus } from "./status-publisher.mjs";

export { RERUN_CONTEXT };
const repoPattern = /^[\w.-]+\/[\w.-]+$/;
const shaPattern = /^[a-f0-9]{40}$/;
const hashPattern = /^[a-f0-9]{64}$/;
const safeId = n => Number.isSafeInteger(n) && n > 0;
const phases = ["recorded", "reserved", "released"];
const shape = (statuses, context) => {
  if (!Array.isArray(statuses)) throw new Error("Cannot inspect current screen statuses");
  const found = statuses.filter(s => s.context?.toLowerCase() === context);
  if (found.length > 1) throw new Error("Cannot identify the latest screen status");
  return found[0] ?? null;
};

export async function readScreenStatuses(port, head) {
  if (!shaPattern.test(head)) throw new Error("Invalid status commit");
  const latest = new Map();
  for (let page = 1; page <= 12; page++) {
    const statuses = await port.get("/commits/" + head + "/statuses?per_page=100&page=" + page);
    if (!Array.isArray(statuses) || statuses.length > 100 ||
        statuses.some(status => typeof status?.context !== "string"))
      throw new Error("Cannot inspect the screen status journal");
    for (const status of statuses) {
      const context = status.context.toLowerCase();
      if ([CONTEXT,RERUN_CONTEXT].includes(context) && !latest.has(context)) latest.set(context,status);
    }
    if (latest.size === 2 || statuses.length < 100) return [...latest.values()];
  }
  throw new Error("Cannot inspect truncated screen status history");
}

export function journalStatus(repo, intent) {
  if (!repoPattern.test(repo) || !phases.includes(intent.phase) ||
      ![intent.pr, intent.captureRun, intent.minimumAttempt, intent.controllerRun].every(safeId) ||
      intent.minimumAttempt < 2 || !hashPattern.test(intent.basis)) throw new Error("Invalid screen rerun intent");
  const link = new URL("https://github.com/" + repo + "/actions/runs/" + intent.controllerRun);
  link.search = new URLSearchParams({ sk: "1", phase: intent.phase, pr: intent.pr, run: intent.captureRun,
    next: intent.minimumAttempt, basis: intent.basis });
  if (link.href.length > 255) throw new Error("Screen rerun intent exceeds the status metadata bound");
  return { state: intent.phase === "released" ? "success" : "pending", url: link.href,
    description: intent.phase === "released" ? "Fresh evidence cleared the rerun intent" : "Controlled screen rerun intent is active" };
}

export function readRerunIntent(statuses, repo, botId) {
  requireBotId(botId);
  const status = shape(statuses, RERUN_CONTEXT);
  if (!status) return null;
  if (!trustedStatus(status, botId)) throw new Error("Untrusted screen rerun journal");
  const url = typeof status.target_url === "string" && status.target_url.length <= 255 ? new URL(status.target_url) : null;
  if (!url || !url.pathname.startsWith("/" + repo + "/actions/runs/")) throw new Error("Invalid screen rerun journal");
  const intent = { phase: url.searchParams.get("phase"), pr: Number(url.searchParams.get("pr")),
    captureRun: Number(url.searchParams.get("run")), minimumAttempt: Number(url.searchParams.get("next")),
    basis: url.searchParams.get("basis"), controllerRun: Number(url.pathname.split("/").at(-1)) };
  const expected = journalStatus(repo, intent);
  if (status.target_url !== expected.url || status.state !== expected.state || status.description !== expected.description)
    throw new Error("Invalid screen rerun journal");
  return intent;
}

export function verdictWithIntent(value, pull, capture, intent) {
  if (!intent || intent.phase === "released") return { value, release: false };
  const exact = intent.phase === "reserved" && intent.pr === pull.number && intent.basis === basisKey(pull) &&
    capture?.id === intent.captureRun && capture.run_attempt >= intent.minimumAttempt;
  if (exact && value.state === "success") return { value, release: true };
  if (value.state === "failure" || value.state === "error") return { value, release: false };
  return { value: waiting("Controlled rerun awaits fresh evidence for this pull request"), release: false };
}

export function currentVerdict(statuses, botId) {
  requireBotId(botId);
  const actual = shape(statuses, CONTEXT);
  if (actual && !trustedStatus(actual, botId)) throw new Error("Untrusted screen verdict status");
  return actual;
}

export function confirmedVerdict(statuses, botId, expected, url) {
  const actual = currentVerdict(statuses, botId);
  return !!actual && actual.state === expected.state && actual.description === expected.description &&
    (url === undefined || actual.target_url === url);
}

export function confirmIntent(statuses, repo, botId, intent) {
  const saved = readRerunIntent(statuses, repo, botId);
  if (!saved || journalStatus(repo, saved).url !== journalStatus(repo, intent).url)
    throw new Error("Could not confirm the recorded screen rerun intent");
}

export async function writeRerunIntent(publisher, repo, head, intent, readStatuses) {
  await publisher.postIntent(head, journalStatus(repo, intent), intent.pr);
  confirmIntent(await readStatuses(), repo, publisher.botId, intent);
}

export function rerunInputs(env) {
  const repo = env.GITHUB_REPOSITORY;
  if (repo !== SCREEN_REPOSITORY || env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
      env.GITHUB_REF !== "refs/heads/dev" || env.GITHUB_WORKFLOW_REF !== repo + "/.github/workflows/screen-judge.yml@refs/heads/dev")
    throw new Error("Controlled reruns require the trusted dev workflow");
  const id = value => /^\d{1,16}$/.test(value ?? "") && safeId(Number(value)) ? Number(value) : null;
  const input = { repo, pr: id(env.PR), head: env.HEAD_SHA, base: env.GITHUB_SHA,
    captureRun: id(env.CAPTURE_RUN), attempt: id(env.CAPTURE_ATTEMPT), controllerRun: id(env.GITHUB_RUN_ID) };
  if (![input.pr, input.captureRun, input.attempt, input.controllerRun].every(safeId) ||
      !shaPattern.test(input.head ?? "") || !shaPattern.test(input.base ?? "")) throw new Error("Invalid controlled rerun input");
  return input;
}

export async function controlRerun(port, publisher, input, observe) {
  const {repo,pr,head,base,captureRun,attempt,controllerRun} = input;
  const botId = requireBotId(publisher?.botId);
  if (repo !== SCREEN_REPOSITORY || ![pr,captureRun,attempt,controllerRun].every(safeId) ||
      !safeId(attempt + 1) || !shaPattern.test(head) || !shaPattern.test(base)) throw new Error("Invalid controlled rerun request");
  const readStatuses = () => readScreenStatuses(port,head);
  const verified = async () => {
    const pull = await port.get("/pulls/" + pr);
    if (pull.number !== pr || pull.base?.ref !== "dev" || pull.base.sha !== base || pull.base.repo?.full_name !== repo ||
        pull.head?.sha !== head || pull.head.repo?.full_name !== repo || pull.state !== "open" || pull.draft)
      throw new Error("Pull request or base changed before controlled rerun");
    const observed = await observe(port, repo, pull);
    if (observed.capture?.id !== captureRun || observed.capture.run_attempt !== attempt || observed.value.state !== "success")
      throw new Error("The specified completed capture is not the current passing evidence");
    const final = await port.get("/pulls/" + pr);
    if (final.number !== pr || final.state !== "open" || final.draft || final.head.repo?.full_name !== repo ||
        final.base.repo?.full_name !== repo || basisKey(final) !== basisKey(pull))
      throw new Error("Pull request changed while checking the capture identity");
    return basisKey(final);
  };
  const basis = await verified();
  const statuses = await readStatuses();
  const previous = readRerunIntent(statuses,repo,botId);
  const intent = { phase: "recorded", pr, captureRun, minimumAttempt: attempt + 1, controllerRun, basis };
  const marker = journalStatus(repo,intent);
  const verdict = currentVerdict(statuses, botId);
  if (previous && previous.phase !== "released") {
    if (journalStatus(repo, previous).url !== marker.url) throw new Error("A controlled rerun is already reserved or its dispatch is unknown");
    if (!verdict) throw new Error("No current trusted shadow status");
  } else {
    if (previous?.controllerRun === controllerRun || verdict?.state !== "success")
      throw new Error("No current trusted passing shadow status");
    await writeRerunIntent(publisher,repo,head,intent,readStatuses);
  }
  const publicPending = waiting("Controlled screen rerun pending [" + digest(marker.url).slice(0,12) + "]");
  const havePending = await readStatuses();
  confirmIntent(havePending,repo,botId,intent);
  if (!currentVerdict(havePending,botId)) throw new Error("No current trusted shadow status");
  if (!confirmedVerdict(havePending,botId,publicPending,marker.url)) await publisher.post(head,publicPending,marker.url,pr);
  const blocking = await readStatuses();
  confirmIntent(blocking,repo,botId,intent);
  if (!confirmedVerdict(blocking,botId,publicPending,marker.url))
    throw new Error("Blocking status not yet visible; rerun was not sent");

  const reserved = { ...intent, phase: "reserved" };
  await writeRerunIntent(publisher,repo,head,reserved,readStatuses);
  if (await verified() !== basis)
    throw new Error("Pull request or blocking status changed before dispatch");
  const ready = await readStatuses();
  confirmIntent(ready,repo,botId,reserved);
  if (!confirmedVerdict(ready,botId,publicPending,marker.url))
    throw new Error("Pull request or blocking status changed before dispatch");
  try { await port.rerunCapture(captureRun); }
  catch { throw new Error("Capture rerun dispatch was not confirmed; the intent remains blocked"); }
  return reserved;
}
