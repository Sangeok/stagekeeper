import { expand, SLOT_FORMAT, validateGraph } from "@harness/app-core/pipeline/pipeline.mjs";
import type { PrismaClient } from "@/generated/prisma/client";
import { readProjectPlanIn, READ_OPTIONS } from "@/server/projects/api";
import { DEFAULT_PIPELINE_NAME, defaultPipelineIdOf, initialGraph } from "./run-service";

export async function loadPipelineCatalog(db: PrismaClient, projectId: string) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const project = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: {
      defaultPipelineId: true, autoScoutEnabled: true, autoProposeEnabled: true,
    } });
    const plan = await readProjectPlanIn(tx, projectId);
    const defaultId = project.defaultPipelineId ?? defaultPipelineIdOf(projectId);
    const rows = await tx.pipeline.findMany({ where: { projectId, archivedAt: null },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, name: true, definitions: { orderBy: { version: "desc" }, take: 1,
        select: { steps: true, gates: true } } },
    });
    const stored = await tx.$queryRaw<{ pipelineId: string; nodes: string[]; gates: string[]; format: string | null; linked: boolean }[]>`
      SELECT p.id AS "pipelineId", v.nodes, v.gates, v.format, v.linked
      FROM "Pipeline" p JOIN LATERAL (
        SELECT nodes, gates, format, "recipePins" IS NOT NULL AS linked FROM "PipelineVersion"
        WHERE "projectId" = ${projectId} AND "pipelineId" = p.id
        ORDER BY version DESC LIMIT 1
      ) v ON true
      WHERE p."projectId" = ${projectId} AND p."archivedAt" IS NULL`;
    const latest = new Map(stored.map(row => [row.pipelineId, row]));
    const rules = await tx.pipelineRule.findMany({ where: { projectId }, select: { type: true, pipelineId: true } });
    if (project.defaultPipelineId !== null && !rows.some(row => row.id === defaultId)) throw new Error("Default pipeline is missing or archived.");
    const virtualGraph = initialGraph(plan, project);
    if (!rows.some(row => row.id === defaultId)) rows.unshift({ id: defaultId, name: DEFAULT_PIPELINE_NAME, definitions: [] });
    const definitions = Object.fromEntries(rows.flatMap(row => row.definitions[0] ? [[row.id, row.definitions[0]]]
      : row.id === defaultId ? [[row.id, { steps: virtualGraph.nodes, gates: virtualGraph.gates }]] : []));
    const pipelines = rows.map(row => {
      const result = expand(row.id, definitions);
      const version = latest.get(row.id);
      const eligible = version ? !version.linked && (version.format === null || version.format === SLOT_FORMAT) && validateGraph(version, plan).ok : row.id === defaultId && !row.definitions[0];
      return { id: row.id, name: row.name, isDefault: row.id === defaultId, nodes: result.ok ? result.graph.nodes : null,
        runnable: eligible && result.ok && validateGraph(result.graph, plan).ok };
    });
    pipelines.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    return { pipelines, rules: Object.fromEntries(rules.map(rule => [rule.type, rule.pipelineId])) };
  }, READ_OPTIONS);
}
