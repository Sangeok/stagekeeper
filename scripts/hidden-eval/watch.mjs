export const CONTEXT = "hidden-eval";

export const forgedStatuses = (statuses, appLogin) => statuses.filter(status => status.context === CONTEXT && status.creator?.login !== appLogin);

export const appStatus = (statuses, appLogin) => statuses.find(status => status.context === CONTEXT && status.creator?.login === appLogin) ?? null;

export function unaccepted(contents, accepted) {
  return Object.entries(contents)
    .filter(([, hash]) => hash !== null)
    .filter(([file, hash]) => !(accepted?.[file] ?? []).includes(hash))
    .map(([file, hash]) => ({ file, hash }));
}

export const accept = (accepted, file, hash) => ({ ...accepted, [file]: [...new Set([...(accepted?.[file] ?? []), hash])] });

export const rewritten = comparison => comparison === null || ["diverged", "behind"].includes(comparison.status);

export function runGaps({ requestRuns, hiddenRuns, before }) {
  const titled = id => hiddenRuns.find(run => run.display_title.split(" ").includes(`request-${id}`));
  const missing = requestRuns.filter(run => run.conclusion === "success" && run.updated_at < before && !titled(run.id)).map(run => run.id);
  const cancelled = hiddenRuns.filter(run => run.conclusion === "cancelled").map(run => run.id);
  return { missing, cancelled };
}

export const inProgress = (hiddenRuns, sha) => hiddenRuns.some(run => run.status !== "completed" && run.display_title.split(" ").includes(`sha-${sha}`));

export function untested(prs, appLogin) {
  return prs.filter(pr => pr.kind !== "none" && !appStatus(pr.statuses, appLogin));
}

export const summaryDue = (last, now) => !last || now.getTime() - new Date(last).getTime() >= 7 * 24 * 3600 * 1000;
