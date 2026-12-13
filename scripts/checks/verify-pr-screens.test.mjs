import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { judgeScreens, MISSING, screenFiles } from "./verify-pr-screens.mjs";

const SCREEN = ["src/fsd/pages/project-board/model/briefing.ts"];
const TEMPLATE = [
  "## Summary",
  "",
  "Renames the board heading.",
  "",
  "## Screens",
  "",
  "<!--",
  "If nothing on screen changes, write \"No screen change: <reason>\".",
  "Otherwise write \"No screen change.\" ![before](https://github.com/user-attachments/assets/0f3c9a1e-1111-4a8e-9b51-5c2d7e9a4b10)",
  "-->",
  "",
  "## Verification",
  "",
].join("\n");

test("counts non-test files under src/app outside its api routes, under src/fsd, and scene files as screen files", () => {
  const files = [
    "src/app/(app)/p/[slug]/page.tsx",
    "src/app/globals.css",
    "src/app/icon.tsx",
    "src/fsd/entities/device/model/device-row.ts",
    "src/fsd/widgets/turn-banner/ui/turn-banner.tsx",
    "tests/screens/backlog-remove-confirm.json",
    "tests/screens/README.md",
    "tests/screens/old/remove.json",
    "tests/server/fixture.json",
    "src/app/api/projects/route.ts",
    "src/fsd/widgets/turn-banner/ui/turn-banner.test.ts",
    "src/fsd/pages/project-board/model/briefing.fixture.mjs",
    "src/fsd/shared/lib/testing/app-router.ts",
    "src/server/pipeline/next.ts",
    "packages/app-core/pipeline/pipeline.mjs",
    "docs/ADR/README.md",
  ];

  assert.deepEqual(screenFiles(files), files.slice(0, 6));
});

test("passes a pull request that changes no screen file whatever its body says", () => {
  assert.deepEqual(judgeScreens({ body: "", files: ["scripts/checks/verify-media.mjs", "src/fsd/x/ui/a.test.ts"] }), {
    state: "success",
    description: "No screen files changed",
    screens: [],
  });
});

test("passes a screen change with an attachment or a reason line anywhere outside comments and fails it otherwise", () => {
  const cases = [
    ["markdown image appended after Verification", `${TEMPLATE}\n![before](https://github.com/user-attachments/assets/0f3c9a1e-2222-4a8e-9b51-5c2d7e9a4b10)`, "Screens attached"],
    ["bare video address", `${TEMPLATE}\nhttps://github.com/user-attachments/assets/0f3c9a1e-3333-4a8e-9b51-5c2d7e9a4b10\n`, "Screens attached"],
    ["html image", TEMPLATE.replace("## Verification", '<img width="800" alt="after" src="https://github.com/user-attachments/assets/0f3c9a1e-4444-4a8e-9b51-5c2d7e9a4b10" />\n\n## Verification'), "Screens attached"],
    ["image file link", TEMPLATE.replace("## Verification", "![after](https://example.com/shots/after.PNG?raw=1)\n\n## Verification"), "Screens attached"],
    ["no screen change with a reason", TEMPLATE.replace("## Verification", "No screen change: renames an internal helper only.\n\n## Verification"), "Reason given instead of screens"],
    ["not captured with a reason", TEMPLATE.replace("## Verification", "- Not captured: the dialog opens only on Windows.\n\n## Verification"), "Reason given instead of screens"],
    ["no screen change without a reason", TEMPLATE.replace("## Verification", "No screen change.\n\n## Verification"), null],
    ["reason label with nothing after it", TEMPLATE.replace("## Verification", "Not captured:\n\n## Verification"), null],
    ["reason line inside a comment", TEMPLATE, null],
    ["unclosed comment", `${TEMPLATE}\n<!-- No screen change: draft\n`, null],
    ["link to a page, not an image", TEMPLATE.replace("## Verification", "See https://stagekeeper.dev/p/demo\n\n## Verification"), null],
    ["empty body", null, null],
  ];

  for (const [name, body, description] of cases) {
    const result = judgeScreens({ body, files: SCREEN });

    assert.deepEqual(result, description
      ? { state: "success", description, screens: SCREEN }
      : { state: "failure", description: MISSING, screens: SCREEN }, name);
  }
  assert.ok(MISSING.length <= 140);
});

test("the command prints the result and exits 1 only when screens are missing", () => {
  const parent = realpathSync(tmpdir()), root = mkdtempSync(join(parent, "stagekeeper-pr-screens-"));
  const script = fileURLToPath(new URL("./verify-pr-screens.mjs", import.meta.url));
  const run = (body, files) => {
    writeFileSync(join(root, "body.md"), body);
    writeFileSync(join(root, "files.txt"), files.join("\r\n"));
    try {
      return { code: 0, out: JSON.parse(execFileSync(process.execPath, [script, "--body", join(root, "body.md"), "--files", join(root, "files.txt")], { encoding: "utf8" })) };
    } catch (error) {
      return { code: error.status, out: JSON.parse(error.stdout) };
    }
  };
  try {
    assert.deepEqual(run("No screen change: copy in a log line.", SCREEN), { code: 0, out: { state: "success", description: "Reason given instead of screens", screens: SCREEN } });
    assert.deepEqual(run("## Screens\n", [...SCREEN, "docs/a.md"]), { code: 1, out: { state: "failure", description: MISSING, screens: SCREEN } });
  } finally {
    assert.ok(root.startsWith(parent + sep));
    rmSync(root, { recursive: true, force: true });
  }
});
