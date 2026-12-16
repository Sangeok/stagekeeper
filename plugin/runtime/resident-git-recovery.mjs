import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { assertCommitHandoff } from "./commit-handoff.mjs";
import { safeTarget } from "./file-ownership.mjs";

const shapeErrors = new WeakMap();
const correctionMessage = "Resubmit resident_git once with the confirmed item key and explicit operation head only. No Git query ran.";
const operations = new Set(["head", "show", "diff", "status"]);
const settlementTools = new Set(["agent_next", "board_get", "backlog_get", "plan_submit"]);
export const isPlanHandoffRoleTool = name => settlementTools.has(name) || ["role_file_read", "role_file_list", "role_file_search", "role_git_read"].includes(name);
const planSubmitFields = new Set(["key", "path", "commit", "type", "project"]);
const hash = /^[0-9a-f]{64}$/;
const commitId = /^[0-9a-f]{40}$/;
const identifier = value => typeof value === "string" && value.length <= 200 && /^[a-zA-Z0-9_-]+$/.test(value);
const keyFormat = /^[A-Za-z0-9_-]+$/;

class ResidentGitShapeError extends Error {
  constructor(reason, eligible = false) {
    super("Unexpected main-loop arguments");
    const correction = eligible ? Object.freeze({ kind: "missing-field", message: correctionMessage }) : null;
    shapeErrors.set(this, { reason, correction });
  }
}

export const residentGitShapeReason = error => shapeErrors.get(error)?.reason ?? null;
export const readGitHandoffCorrection = error => shapeErrors.get(error)?.correction ?? null;

function planHandoff(next, root, workspaces) {
  const { resume, key } = next ?? {};
  if (next?.action !== "wait" || next.on !== "handoff" || next.node !== "plan" || typeof key !== "string" || !keyFormat.test(key)
    || next.modelTarget !== undefined || next.execution !== undefined || resume?.modelTarget !== undefined || resume?.execution !== undefined
    || resume?.key !== key || resume.format !== "slots-v1" || !identifier(resume.agentRunId)
    || !identifier(resume.agent) || !/^[a-z][a-z0-9-]*$/.test(resume.agent)
    || workspaces.filter(workspace => workspace.agent === resume.agent).length !== 1
    || !Number.isSafeInteger(next.version) || next.version < 1) return null;
  const entry = resume.entry;
  if (!identifier(entry?.runId) || !identifier(entry?.entryId) || entry.slotId !== "plan" || Object.keys(entry).length !== 3
    || !isDeepStrictEqual(next.templateRelease, resume.templateRelease)
    || (next.templateRelease != null && !identifier(next.templateRelease.id))) return null;
  const artifact = `docs/plans/${key}.md`;
  const note = typeof next.note === "string" ? next.note.trim() : "";
  if (note !== artifact && note !== path.join(root, artifact)) return null;
  let absolutePath;
  try {
    absolutePath = safeTarget(root, artifact);
    const file = lstatSync(absolutePath);
    if (!file.isFile() || file.nlink !== 1 || file.size > 1024 * 1024) return null;
  } catch { return null; }
  const query = { agent: resume.agent, agentRunId: resume.agentRunId, entry, version: next.version,
    templateReleaseId: next.templateRelease?.id ?? null, noteSha256: createHash("sha256").update(note).digest("hex") };
  return { key, artifact, absolutePath, query, templateRelease: next.templateRelease ?? null };
}

function uniquePlanHandoff(value) {
  if (value?.head?.action !== "none" || value.head.modelTarget !== undefined || !Array.isArray(value.items)
    || !value.items.every(item => ["dispatch", "wait", "accept", "done"].includes(item?.action))) return null;
  const active = value.items.filter(item => item.action === "dispatch" || item.action === "accept" || (item.action === "wait" && item.on === "handoff"));
  if (active.length !== 1 || value.items.filter(item => item.key === active[0].key).length !== 1) return null;
  return active[0];
}

function currentStamp(value) {
  const proof = value?.planHandoff;
  if (Object.keys(value ?? {}).length === 1 && proof?.state === "current" && Object.keys(proof).length === 2
    && typeof proof.stamp === "string" && hash.test(proof.stamp)) return proof.stamp;
  throw new Error("Current plan handoff could not be confirmed");
}

export function hidePlanHandoffInput(tool) {
  if (!["board_get", "plan_submit"].includes(tool.name) || !tool.inputSchema?.properties) return tool;
  const properties = { ...tool.inputSchema.properties };
  delete properties.planHandoff;
  const variants = properties.commit?.anyOf ?? properties.commit?.oneOf;
  if (tool.name === "plan_submit" && variants) properties.commit = variants.find(schema => schema.type === "string") ?? { type: "string" };
  return { ...tool, inputSchema: { ...tool.inputSchema, properties } };
}

export function createResidentGitRecovery({ enabled, root, workspaces, guard, request, readRepositoryHead }) {
  let observed = null, correction = null, used = false;
  const confirmOwner = async () => {
    const owned = await guard({ remote: true, confirmOwnership: true });
    if (owned.policy?.commit !== true) throw new Error("Commit permission required for plan handoff correction");
  };
  async function verify() {
    await confirmOwner();
    const { key, query } = correction.handoff;
    const stamp = currentStamp(await request("board_get", { key, planHandoff: query }));
    if (correction.stamp !== null && correction.stamp !== stamp) throw new Error("Current plan handoff changed during resident Git correction");
    correction.stamp = stamp;
    await confirmOwner();
  }

  function assertHead(commit) {
    if (readRepositoryHead() !== commit) throw new Error("Plan handoff HEAD changed");
  }

  return {
    pending: () => correction !== null,
    observe(value, args) {
      if (!enabled || used) return;
      try {
        const binding = args.modelControl === undefined && planHandoff(args.key === undefined ? uniquePlanHandoff(value) : value, root, workspaces);
        observed = (args.key === undefined || (binding && isDeepStrictEqual(binding, observed))) ? binding || null : null;
      } catch { observed = null; }
    },
    clearObservation() { observed = null; },
    async refuseShape(args, missing, extra) {
      const hasKey = Object.hasOwn(args, "key"), hasOperation = Object.hasOwn(args, "operation");
      const invalid = (hasOperation && !operations.has(args.operation))
        || (hasKey && (typeof args.key !== "string" || !keyFormat.test(args.key)));
      const reason = (extra && missing) || invalid ? "mixed" : extra ? "extra-field"
        : hasKey ? "missing-operation" : hasOperation ? "missing-key" : "missing-both";
      if (enabled && !used && observed && !extra && Object.keys(args).length === 1
        && (args.operation === "head" || args.key === observed.key)) {
        correction = { phase: "checking", handoff: observed, stamp: null };
        try { await verify(); }
        catch {
          correction = null;
          throw new ResidentGitShapeError(reason);
        }
        used = true;
        correction.phase = "head";
        throw new ResidentGitShapeError(reason, true);
      }
      throw new ResidentGitShapeError(reason);
    },
    assertTool(name, args) {
      if (!correction) return;
      const { phase, handoff: { key, absolutePath } } = correction;
      if (phase === "head" && name === "resident_git" && args.key === key && args.operation === "head" && Object.keys(args).length === 2) return;
      if (["commit", "resume"].includes(phase) && ["board_get", "backlog_get"].includes(name) && args.key === key
        && Object.keys(args).length === 1) return;
      if (phase === "commit" && name === "role_file_read" && args.path === absolutePath) return;
      if (phase === "commit" && name === "resident_commit" && args.key === key) return;
      if (phase === "resume" && name === "resident_dispatch" && args.key === key) return;
      throw new Error("Finish the current plan handoff before other resident work");
    },
    async readHead(read) {
      await verify();
      const result = await read();
      await confirmOwner();
      if (typeof result?.head !== "string" || !commitId.test(result.head)) throw new Error("Current plan handoff HEAD required");
      correction.head = result.head;
      correction.phase = "commit";
      return { ...result, handoffRecovery: "Read the observed plan artifact by its absolute path with role_file_read. Call resident_commit with its relative path and observed hash, then resident_dispatch with the same current item key." };
    },
    observeArtifact(value) {
      if (correction?.phase === "commit" && value?.path === correction.handoff.absolutePath && typeof value.hash === "string" && hash.test(value.hash)) {
        correction.artifactHash = value.hash;
      }
    },
    assertNext(next) {
      if (!correction) return;
      if (!isDeepStrictEqual(correction.handoff, planHandoff(next, root, workspaces))) throw new Error("Current plan handoff changed during resident Git correction");
    },
    assertCommitFiles(files) {
      const { artifactHash, handoff } = correction;
      if (!artifactHash || !Array.isArray(files) || files.length !== 1
        || files[0]?.path !== handoff.artifact || files[0].hash !== artifactHash || Object.keys(files[0]).length !== 2) {
        throw new Error("Read the current plan artifact and use its observed hash for the explicit commit");
      }
    },
    async beforeCommit() {
      await verify();
      assertHead(correction.head);
    },
    committed(value) {
      if (value?.path !== correction.handoff.artifact || typeof value.commit !== "string" || !commitId.test(value.commit)) throw new Error("Current plan handoff commit required");
      correction.commit = value.commit;
      correction.phase = "resume";
    },
    async beginResume(binding) {
      const { handoff, commit } = correction;
      if (binding.commitHandoff?.commit !== commit || binding.commitHandoff.path !== handoff.artifact) throw new Error("Current plan handoff commit required");
      await verify();
      assertHead(commit);
      assertCommitHandoff(root, binding);
      correction.binding = binding;
      correction.phase = "resuming";
    },
    async roleCall(name, args, send) {
      const { phase, handoff, commit, stamp } = correction;
      const { key, artifact, query } = handoff;
      if (args.key !== key || Object.hasOwn(args, "planHandoff") || !settlementTools.has(name)
        || (phase !== "resuming" && phase !== "submitted")) throw new Error("Only the original plan handoff may continue");
      if (name === "plan_submit") {
        if (phase !== "resuming" || !correction.receipt || args.path !== artifact || args.commit !== commit
          || Object.keys(args).some(field => !planSubmitFields.has(field))) throw new Error("Current plan handoff submission required");
        await verify();
        assertHead(commit);
        assertCommitHandoff(root, correction.binding);
        correction.phase = "submitting";
        const result = await send({ ...args, commit: { sha: commit, planHandoff: { ...query, stamp } } });
        if (result?.status !== "in_review" || result.planPath !== artifact || result.planCommit !== commit) {
          throw new Error("Current plan handoff submission could not be confirmed");
        }
        correction.phase = "submitted";
        return result;
      }
      if (name !== "agent_next") return send(args);
      if (args.agent !== query.agent || args.agentRunId !== query.agentRunId || !isDeepStrictEqual(args.entry, query.entry)
        || args.execution !== undefined || args.client !== "codex") throw new Error("Original plan handoff role required");
      if (phase === "resuming") {
        if (args.outcome !== undefined) throw new Error("Submit the committed plan before finishing the role");
        await verify();
        assertHead(commit);
      } else {
        if (args.outcome !== "ok" || !isDeepStrictEqual(args.receipt, correction.receipt)) {
          throw new Error("Finish the original role with the accepted plan and its current receipt");
        }
        correction.phase = "finishing";
      }
      const result = await send(args);
      if (result?.agentRunId !== query.agentRunId || !isDeepStrictEqual(result.entry, query.entry)
        || !isDeepStrictEqual(result.templateRelease ?? null, handoff.templateRelease)) throw new Error("Original plan handoff role changed");
      if (phase === "submitted" && result.done === true) correction.phase = "finished";
      else if (result.done === false && result.receipt?.runId === query.agentRunId) {
        correction.receipt = result.receipt;
        correction.phase = phase;
      } else throw new Error("Original plan handoff role did not settle");
      return result;
    },
    settle(result) {
      if (correction?.phase === "finished" && result.done === true) correction = null;
    },
  };
}
