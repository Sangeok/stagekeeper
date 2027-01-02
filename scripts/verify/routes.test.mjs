import assert from "node:assert/strict";
import { test } from "node:test";
import { screenNames } from "./routes.mjs";

test("a path names a screen only when the capture opens it: a page with sample values or a scene file", () => {
  assert.deepEqual([...screenNames([
    "src/app/page.tsx", "src/app/(app)/p/[slug]/items/[key]/page.tsx", "tests/screens/choose.json",
    "src/app/(app)/p/[slug]/steps/[stepId]/page.tsx", "src/app/api/github/page.tsx", "src/app/(app)/layout.tsx",
    "src/fsd/pages/home/page.tsx", "tests/screens/old/choose.json", "tests/screens/README.md",
  ])], ["/", "/p/demo/items/K-4", "scene:choose"]);
});

test("captures account and project announcement pages using different seeded run identities", () => {
  assert.deepEqual([...screenNames([
    "src/app/(app)/workflows/announcements/[runId]/page.tsx",
    "src/app/(app)/projects/[projectId]/page.tsx",
    "src/app/(app)/projects/[projectId]/announcements/[runId]/page.tsx",
  ])], ["/workflows/announcements/demo-release-announcement", "/projects/demo-project-space", "/projects/demo-project-space/announcements/demo-project-announcement"]);
});
