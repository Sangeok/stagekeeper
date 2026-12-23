import { SCREEN_APP_IDENTITY, SCREEN_REPOSITORY_ID, SCREEN_REPOSITORY_OWNER_ID, createInstallationTokenProvider } from "./installation-token.mjs";
import { rebaselineStatus } from "./rebaseline-journal.mjs";
import { blockingRebaseline } from "./rebaseline-port.mjs";
import { journalStatus } from "./rerun-intent.mjs";
import { CONTEXT, basisKey, digest } from "./shadow-policy.mjs";
import { REBASELINE_CONTEXT, RERUN_CONTEXT, SCREEN_REPOSITORY, StatusPublicationError, createStatusPublisher } from "./status-publisher.mjs";

const shaPattern = /^[a-f0-9]{40}$/;
const safeId = value => Number.isSafeInteger(value) && value > 0;
const decimalId = value => typeof value === "string" && /^[1-9]\d*$/.test(value) && safeId(Number(value));
const runUrl = id => `https://github.com/${SCREEN_REPOSITORY}/actions/runs/${id}`;

export class ScreenPublicationConflict extends StatusPublicationError {}

export function validateScreenWorkflow(env, operation) {
  if (!["reconcile", "controlled-rerun", "rebaseline"].includes(operation)) throw new Error("Invalid screen operation");
  if (!decimalId(env.GITHUB_RUN_ID)) throw new Error("Invalid screen workflow run ID");
  if (env.GITHUB_REPOSITORY !== SCREEN_REPOSITORY || env.GITHUB_REPOSITORY_ID !== String(SCREEN_REPOSITORY_ID) ||
      env.GITHUB_REPOSITORY_OWNER_ID !== String(SCREEN_REPOSITORY_OWNER_ID) || env.GITHUB_REPOSITORY_OWNER !== "Sangeok")
    throw new Error("Invalid screen repository identity");
  if (env.GITHUB_ACTIONS !== "true" || env.RUNNER_ENVIRONMENT !== "github-hosted" || env.RUNNER_OS !== "Linux" ||
      env.RUNNER_ARCH !== "X64" || env.GITHUB_REF_TYPE !== "branch" || env.GITHUB_JOB !== operation || !decimalId(env.GITHUB_RUN_ATTEMPT))
    throw new Error("Invalid screen Actions runtime identity");
  if (operation === "controlled-rerun" || operation === "rebaseline") {
    if (operation === "rebaseline" && (env.GITHUB_RUN_ATTEMPT !== "1" || env.GITHUB_ACTOR_ID !== String(SCREEN_REPOSITORY_OWNER_ID) ||
        env.GITHUB_TRIGGERING_ACTOR !== "Sangeok")) throw new Error("Rebaseline requires the owner's original dispatch");
    if (env.GITHUB_EVENT_NAME !== "workflow_dispatch" || env.GITHUB_REF !== "refs/heads/dev" ||
        env.GITHUB_WORKFLOW_REF !== `${SCREEN_REPOSITORY}/.github/workflows/screen-judge.yml@refs/heads/dev` ||
        !shaPattern.test(env.GITHUB_SHA ?? "")) throw new Error("Controlled reruns require the trusted dev workflow");
  } else {
    const mainEvents = ["workflow_run", "issue_comment"];
    const ref = mainEvents.includes(env.GITHUB_EVENT_NAME) ? "refs/heads/main" : "refs/heads/dev";
    if (![...mainEvents, "push", "workflow_dispatch"].includes(env.GITHUB_EVENT_NAME) || env.GITHUB_REF !== ref ||
        env.GITHUB_WORKFLOW_REF !== `${SCREEN_REPOSITORY}/.github/workflows/screen-verdict-shadow.yml@${ref}` ||
        !shaPattern.test(env.GITHUB_SHA ?? "")) throw new Error("Shadow reconciliation requires a trusted screen workflow");
  }
  if (!shaPattern.test(env.GITHUB_WORKFLOW_SHA ?? "") || env.GITHUB_WORKFLOW_SHA !== env.GITHUB_SHA)
    throw new Error("Invalid screen workflow checkout SHA");
  if (typeof env.GH_TOKEN !== "string" || !/^[A-Za-z0-9._-]+$/.test(env.GH_TOKEN))
    throw new Error("Ordinary screen workflow token is not configured");
}

function validatePublication(operation, runId, context, state, description, targetUrl, pr) {
  const target = typeof targetUrl === "string" ? URL.parse(targetUrl) : null;
  if (!target || target.origin !== "https://github.com" || target.username || target.password || target.hash ||
      target.href !== targetUrl || targetUrl.length > 255 || typeof description !== "string" || !description.trim() ||
      description.length > 140 || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(description) ||
      !["success", "failure", "error", "pending"].includes(state)) throw new StatusPublicationError("Invalid screen publication payload");
  if (operation === "reconcile" && context === CONTEXT) {
    if (targetUrl !== runUrl(runId)) throw new StatusPublicationError("Invalid reconciliation publication run link");
    return null;
  }

  const controller = target.pathname.split("/").at(-1);
  const intent = { phase: target.searchParams.get("phase"), pr, captureRun: Number(target.searchParams.get("run")),
    minimumAttempt: Number(target.searchParams.get("next")), basis: target.searchParams.get("basis"), controllerRun: Number(controller) };
  let expected;
  try { expected = journalStatus(SCREEN_REPOSITORY, intent); }
  catch { throw new StatusPublicationError("Invalid screen publication journal link"); }
  if (targetUrl !== expected.url ||
      (operation === "controlled-rerun" ? controller !== runId : controller === runId)) throw new StatusPublicationError("Invalid screen publication journal link");
  if (context === RERUN_CONTEXT) {
    const phaseMatches = operation === "reconcile" ? intent.phase === "released" : ["recorded", "reserved"].includes(intent.phase);
    if (!phaseMatches || state !== expected.state || description !== expected.description)
      throw new StatusPublicationError("Invalid screen publication journal phase");
  } else if (operation !== "controlled-rerun" || intent.phase !== "recorded" || state !== "pending" ||
      description !== `Controlled screen rerun pending [${digest(expected.url).slice(0, 12)}]`) {
    throw new StatusPublicationError("Invalid controlled rerun blocking status");
  }
  return intent;
}

function sameRepository(repo) {
  return repo?.id === SCREEN_REPOSITORY_ID && repo.full_name === SCREEN_REPOSITORY;
}

async function verifyCurrentPull(port, { pr, head, state, operation, intent, expectedBasis }) {
  let pull;
  try { pull = await port.get(`/pulls/${pr}`); }
  catch { throw new StatusPublicationError("Could not verify the current PR for screen publication"); }
  if (pull?.number !== pr || pull.state !== "open" || typeof pull.draft !== "boolean" || pull.base?.ref !== "dev" ||
      !sameRepository(pull.base.repo) || !sameRepository(pull.head?.repo) || pull.head.sha !== head ||
      (pull.draft && (operation !== "reconcile" || state === "success")) || (expectedBasis && basisKey(pull) !== expectedBasis) ||
      (intent && (!shaPattern.test(pull.base.sha ?? "") || basisKey(pull) !== intent.basis)))
    throw new ScreenPublicationConflict("Dedicated screen publication was not confirmed because the current PR is ineligible");
}

export function createActionsPublisher({ operation, runId, port, signJwt, request }) {
  if (!["reconcile", "controlled-rerun", "rebaseline"].includes(operation) || !decimalId(runId)) throw new Error("Invalid screen publication operation or run ID");
  const botId = SCREEN_APP_IDENTITY.botId;
  const getInstallationToken = createInstallationTokenProvider({ signJwt, request });

  async function publish(context, head, value, targetUrl, pr, rebaseline, expectedBasis, verifyVersioned) {
    if (!safeId(pr) || typeof head !== "string" || !shaPattern.test(head)) throw new StatusPublicationError("Invalid screen publication PR or head");
    const state = value?.state, description = value?.description;
    let intent;
    if (rebaseline) {
      const shape = rebaselineStatus(rebaseline);
      const journal = context === REBASELINE_CONTEXT && state === shape.state && description === shape.description;
      const block = context === CONTEXT && state === "pending" && description === blockingRebaseline(rebaseline).description &&
        rebaseline.phase === "reserved";
      if (rebaseline.pr !== pr || rebaseline.head !== head || (!journal && !block) || shape.url !== targetUrl ||
          (operation === "rebaseline" ? rebaseline.controllerRun !== Number(runId) || rebaseline.phase === "consumed" :
            operation !== "reconcile" || rebaseline.controllerRun === Number(runId) || rebaseline.phase !== "consumed" || !journal))
        throw new StatusPublicationError("Invalid rebaseline publication authority");
    } else {
      if (operation === "rebaseline") throw new StatusPublicationError("Rebaseline cannot publish a passing verdict");
      intent = validatePublication(operation, runId, context, state, description, targetUrl, pr);
    }
    const verifyCurrent = async () => {
      await verifyCurrentPull(port,{pr,head,state,operation,intent,expectedBasis});
      if(verifyVersioned) await verifyVersioned();
    };
    await verifyCurrent();
    const publisher = createStatusPublisher({ repo: SCREEN_REPOSITORY, botId, getInstallationToken, request, verifyCurrent });
    const status = { state, description, url: targetUrl };
    if (context === REBASELINE_CONTEXT) await publisher.postRebaseline(head, status);
    else if (context === RERUN_CONTEXT) await publisher.postIntent(head, status);
    else await publisher.post(head, status, targetUrl);
  }

  return Object.freeze({ botId,
    post: (head, value, url, pr, expectedBasis, verifyVersioned) => publish(CONTEXT, head, value, url, pr, null, expectedBasis, verifyVersioned),
    postRebaselineRecord: r => {
      const status = rebaselineStatus(r);
      return publish(REBASELINE_CONTEXT,r.head,status,status.url,r.pr,r);
    },
    blockRebaseline: (r,value) => publish(CONTEXT,r.head,value,rebaselineStatus(r).url,r.pr,r),
    postIntent: (head, value, pr) => publish(RERUN_CONTEXT, head, value, value?.url, pr),
  });
}
