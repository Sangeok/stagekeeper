import { REPOSITORY, REQUEST_WORKFLOW, classify } from "./paths.mjs";

const workflowPath = run => String(run?.path ?? "").split("@")[0];

export function checkRequest({ input, actor, appLogin, pr, run, requestWorkflow, files, repeated = false }) {
  const fromApp = actor === appLogin;
  const reasons = [];
  if (!["test", "manual"].includes(input.mode)) reasons.push(`mode ${input.mode} is not a pull request mode`);
  if (input.mode === "manual" && !fromApp) reasons.push("a manual run must come from the watch repository");
  if (!pr) reasons.push(`pull request ${input.pr} was not found`);
  else {
    if (pr.state !== "open") reasons.push(`pull request ${input.pr} is ${pr.state}`);
    if (pr.head?.sha !== input.sha) reasons.push("the head sha differs from the request");
  }
  const fork = Boolean(pr) && pr.head?.repo?.full_name !== REPOSITORY;
  if (!fromApp) {
    if (fork) reasons.push("a fork pull request cannot send a request");
    if (!run) reasons.push(`request run ${input.requestRun} was not found`);
    else {
      if (workflowPath(run) !== REQUEST_WORKFLOW) reasons.push(`request run comes from ${workflowPath(run)}`);
      if (run.event !== "pull_request") reasons.push(`request run event is ${run.event}`);
      if (run.head_sha !== input.sha) reasons.push("request run head sha differs from the request");
      if (run.repository?.full_name !== REPOSITORY) reasons.push("request run belongs to another repository");
    }
    if (repeated) reasons.push(`request run ${input.requestRun} was already used`);
    if (!requestWorkflow.head) reasons.push("the pull request has no request workflow");
    else if (requestWorkflow.head !== requestWorkflow.dev) reasons.push("the request workflow differs from dev");
  }
  const changes = classify(files);
  if (changes.kind === "none") reasons.push("the pull request changes no guarded file");
  if (reasons.length) return { outcome: "reject", reasons, changes };
  if (fork && input.mode !== "manual") return { outcome: "fork", reasons, changes };
  return { outcome: changes.kind === "record" ? "record" : "run", reasons, changes };
}
