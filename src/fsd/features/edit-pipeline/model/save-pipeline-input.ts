import { isModelTarget, type ModelTarget } from "@harness/shared/execution/model-selection.mjs";
import { z } from "zod";
import type { SavePipelineInput } from "./pipeline-save-state";

export const savePipelineInputSchema = z.object({
  pipelineId: z.string().nullable(),
  name: z.string().optional(),
  definition: z.object({ steps: z.array(z.string()), gates: z.array(z.string()), selectionPolicy: z.string().trim().min(1).max(3000).optional(), modelPolicy: z.object({
    version: z.literal(1), workflow: z.custom<ModelTarget>(isModelTarget).nullable(),
    slots: z.record(z.string(), z.string().min(1).max(600)), overrides: z.record(z.string().min(1), z.custom<ModelTarget>(isModelTarget)),
  }).strict().optional() }),
  expectedVersion: z.number().int().min(0).max(2_147_483_646),
}) satisfies z.ZodType<SavePipelineInput>;
