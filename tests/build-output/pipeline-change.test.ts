import { it } from "node:test";
import { assertActions } from "./fixtures/action-manifest";

it("fresh build exposes only the change mutation", () => assertActions("src/fsd/features/change-item-pipeline/api/change-item-pipeline.server.ts", ["changeItemPipeline"]));
