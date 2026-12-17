import assert from "node:assert/strict";
import { it } from "node:test";
import type { Prisma } from "@/generated/prisma/client";
import { readExecutionGraph } from "./run-request";

const project = { defaultPipelineId: null, autoProposeEnabled: true, autoScoutEnabled: true };
const definition = (steps: string[]) => ({ steps, gates: [], modelPolicy: null, selectionPolicy: null });

it("prepares the selected private recipe without loading unrelated definitions or catalog rows", async () => {
  const selected = { id: "selected", name: "Release", definitions: [definition(["plan", "pipeline:checks"])] };
  const checks = { id: "checks", name: "Checks", definitions: [definition(["implement", "accept"])] };
  const irrelevant = Array.from({ length: 1_100 }, (_, i) => ({ id: `unused-${i}`, name: "Unused", definitions: [definition(["unsupported"])] }));
  const reads: string[][] = [];
  const pipeline = { findMany: async ({ where }: { where: { id: { in: string[] }; projectId: string; archivedAt: null } }) => {
    assert.equal(where.projectId, "project");
    assert.equal(where.archivedAt, null);
    reads.push(where.id.in);
    return [selected, checks, ...irrelevant].filter(row => where.id.in.includes(row.id));
  } };
  const tx = { project: { findUniqueOrThrow: async () => project }, pipeline } as unknown as Prisma.TransactionClient;
  assert.deepEqual(await readExecutionGraph(tx, "project", "selected", "pro"), {
    name: "Release", nodes: ["plan", "implement", "accept"], gates: [],
  });
  assert.deepEqual(reads, [["selected"], ["checks"]]);
});

it("does not resolve either a root or its indirect reference in another project", async () => {
  const rows = [
    { id: "selected", projectId: "project", name: "Selected", definitions: [definition(["pipeline:intermediate"])] },
    { id: "intermediate", projectId: "project", name: "Intermediate", definitions: [definition(["pipeline:foreign"])] },
    { id: "foreign", projectId: "other", name: "Private name", definitions: [definition(["qa"])] },
  ];
  const tx = { project: { findUniqueOrThrow: async () => project },
    pipeline: { findMany: async ({ where }: { where: { id: { in: string[] }; projectId: string } }) =>
      rows.filter(row => row.projectId === where.projectId && where.id.in.includes(row.id)) },
  } as unknown as Prisma.TransactionClient;
  await assert.rejects(readExecutionGraph(tx, "project", "foreign", "pro"), { message: "Pipeline not found." });
  await assert.rejects(readExecutionGraph(tx, "project", "selected", "pro"), { message: "it uses a pipeline that is archived or missing" });
});
