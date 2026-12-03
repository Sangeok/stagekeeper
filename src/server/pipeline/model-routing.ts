import { z } from "zod";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { isModelId, isModelTarget, MODEL_ROUTING_PROTOCOL, type ModelDefaults, type ModelTarget } from "@harness/shared/execution/model-selection.mjs";
import { validModelPolicy, type ModelPolicy, type PipelineModelRouting } from "@harness/app-core/pipeline/model-policy.mjs";
import { PipelineRejection, withPipelineWrite } from "./lock-pipeline";

const model = z.string().refine(isModelId);
const choice = z.custom<ModelTarget>(isModelTarget);
const defaultsSchema = z.object({ claude: model.nullable(), codex: model.nullable() }).strict();
const routingSchema = z.object({
  workflow: choice.nullable(),
  roles: z.record(z.string(), z.object({ path: z.string().min(1), target: choice.nullable() }).strict()),
}).strict();
const snapshotSchema = z.object({ protocol: z.literal(MODEL_ROUTING_PROTOCOL), defaults: defaultsSchema, routing: routingSchema.nullable() }).strict();
export type ModelSnapshot = z.infer<typeof snapshotSchema>;

export function storedPolicy(value: Prisma.JsonValue | undefined, steps: string[], pipeline: string): { modelPolicy?: ModelPolicy } {
  if (value == null) return {};
  if (!validModelPolicy(value, steps, pipeline)) throw new PipelineRejection("Stored workflow model choices are invalid.");
  return { modelPolicy: value };
}

export function storedRouting(value: Prisma.JsonValue | undefined): { modelRouting?: PipelineModelRouting } {
  if (value == null) return {};
  const parsed = routingSchema.safeParse(value);
  if (!parsed.success) throw new PipelineRejection("Stored workflow model routing is invalid.");
  return { modelRouting: parsed.data };
}

export async function projectModels(tx: Prisma.TransactionClient, projectId: string) {
  const { claudeModel, codexModel, modelRevision } = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { claudeModel: true, codexModel: true, modelRevision: true } });
  return { defaults: defaultsSchema.parse({ claude: claudeModel ?? null, codex: codexModel ?? null }), revision: modelRevision };
}

export async function pinModels(tx: Prisma.TransactionClient, projectId: string, version: { modelRouting?: Prisma.JsonValue; format: string | null }, parent?: Prisma.JsonValue | null) {
  const defaults = parent === undefined ? (await projectModels(tx, projectId)).defaults
    : parent === null ? { claude: null, codex: null } : snapshotSchema.parse(parent).defaults;
  const modelSnapshot = { protocol: MODEL_ROUTING_PROTOCOL, defaults, routing: storedRouting(version.modelRouting).modelRouting ?? null };
  if (managedModelSnapshot(modelSnapshot)) {
    if (!modelRoutingEnabled()) throw new ManagedRunnerRequired();
    if (version.format !== "slots-v1") throw new PipelineRejection("Save this workflow with the current editor before starting a managed model run.");
  }
  return { modelSnapshot };
}

export function managedModelSnapshot(value: Prisma.JsonValue | undefined): ModelSnapshot | null {
  if (value == null) return null;
  const snapshot = snapshotSchema.parse(value);
  const active = snapshot.defaults.claude || snapshot.defaults.codex || snapshot.routing?.workflow || Object.values(snapshot.routing?.roles ?? {}).some(slot => slot.target);
  return active ? snapshot : null;
}

export async function saveProjectModels(db: PrismaClient, projectId: string, userId: string, revision: number, defaults: ModelDefaults) {
  if (!Number.isSafeInteger(revision) || revision < 0 || !defaultsSchema.safeParse(defaults).success) return { ok: false as const, reason: "Invalid project model settings." };
  return withPipelineWrite(db, projectId, userId, async ({ tx }) => {
    const current = await projectModels(tx, projectId);
    if (current.revision !== revision) return { ok: false as const, reason: "Model settings changed. Reload the latest selection." };
    if (!modelRoutingEnabled() && (defaults.claude || defaults.codex)) return { ok: false as const, reason: "Managed model execution is paused." };
    await checkCatalogChoices(tx, projectId, (["claude","codex"] as const).filter(client => current.defaults[client] !== defaults[client]).map(client => ({ client, model: defaults[client] })));
    const changed = await tx.project.updateMany({ where: { id: projectId, modelRevision: revision }, data: {
      claudeModel: defaults.claude, codexModel: defaults.codex, modelRevision: { increment: 1 },
    } });
    if (!changed.count) return { ok: false as const, reason: "Model settings changed. Reload the latest selection." };
    return { ok: true as const, revision: revision + 1 };
  }).catch((error: unknown) => {
    if (error instanceof PipelineRejection) return { ok: false as const, reason: error.message };
    throw error;
  });
}

export async function readProjectModelSettings(db: PrismaClient, projectId: string, userId: string) {
  return db.$transaction(async tx => {
    const project = await tx.project.findFirstOrThrow({ where: { id: projectId, ownerUserId: userId }, select: { claudeModel: true, codexModel: true, modelRevision: true } });
    const catalogs = await tx.modelCatalog.findMany({ where: { projectId }, orderBy: [{ observedAt: "desc" }, { host: "asc" }, { client: "asc" }],
      select: { host: true, client: true, models: true, observedAt: true } });
    return { defaults: { claude: project.claudeModel, codex: project.codexModel }, revision: project.modelRevision, catalogs };
  });
}

export function modelRoutingEnabled(): boolean {
  return process.env.STAGEKEEPER_MODEL_ROUTING === "on";
}

export async function checkCatalogChoices(tx: Prisma.TransactionClient, projectId: string, targets: ModelTarget[]): Promise<void> {
  const explicit = targets.filter(target => target.model !== null);
  if (!explicit.length) return;
  const catalogs = await tx.modelCatalog.findMany({ where: { projectId }, select: { client: true, models: true } });
  if (explicit.some(target => !catalogs.some(row => row.client === target.client && row.models.includes(target.model!)))) {
    throw new PipelineRejection("Sync the available models for the selected client.");
  }
}


export class ManagedRunnerRequired extends PipelineRejection {
  constructor() { super("This step requires a model-aware Stagekeeper runner."); }
}

export async function needsModelRunner(tx: Prisma.TransactionClient, projectId: string, routing?: PipelineModelRouting): Promise<boolean> {
  const { defaults } = await projectModels(tx, projectId);
  return Boolean(defaults.claude || defaults.codex || routing?.workflow || Object.values(routing?.roles ?? {}).some(slot => slot.target));
}


export async function storeSlotIdentities(tx: Prisma.TransactionClient, pipelineId: string, policy: ModelPolicy) {
  const identity = (step: string) => step === "scout" ? "feature-scout" : step === "doc-audit" ? "doc-auditor" : step.replace(/^work-discoverer(?=#|$)/, "discover-work");
  const slots = Object.entries(policy.slots).map(([step, id]) => ({ id, pipelineId, step: identity(step) }));
  await tx.pipelineModelSlot.createMany({ data: slots, skipDuplicates: true });
  const stored = await tx.pipelineModelSlot.findMany({ where: { id: { in: slots.map(slot => slot.id) } } });
  const byId = new Map(stored.map(slot => [slot.id, slot]));
  for (const slot of slots) {
    const existing = byId.get(slot.id);
    if (!existing || existing.pipelineId !== pipelineId || existing.retiredAt || existing.step !== slot.step) throw new PipelineRejection("The model selection refers to another or deleted step.");
  }
  await tx.pipelineModelSlot.updateMany({ where: { pipelineId, retiredAt: null, id: { notIn: slots.map(slot => slot.id) } }, data: { retiredAt: new Date() } });
}
