import { it } from "node:test";
import { assertActions } from "./fixtures/action-manifest";

const names = ["archivePipelineAction", "renamePipelineAction", "setDefaultPipelineAction", "setPipelineRuleAction"];

it("fresh build exposes the four settings actions", () => assertActions("src/fsd/features/edit-pipeline/api/pipeline-settings.server.ts", names));
