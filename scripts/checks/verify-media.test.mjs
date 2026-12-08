import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { test } from "node:test";
import { inspectMedia, mediaOutsideAppImages } from "./verify-media.mjs";

test("flags images and videos outside the app image paths", () => {
  const files = [
    "docs/test-reports/assets/report/E1-screen.png",
    "docs/handbook/demo.MP4",
    "src/fsd/widgets/board/ui/preview.webp",
    "src/app/(app)/p/[slug]/screen.jpg",
    "public/logo.png",
    "src/app/icon.png",
    "src/app/apple-icon.jpg",
    "src/app/(app)/p/[slug]/opengraph-image2.png",
    "src/app/twitter-image.gif",
    "docs/test-reports/assets/report/E2-snapshot.yml",
    "src/app/icon.tsx",
  ];
  assert.deepEqual(mediaOutsideAppImages(files), [
    "docs/test-reports/assets/report/E1-screen.png",
    "docs/handbook/demo.MP4",
    "src/fsd/widgets/board/ui/preview.webp",
    "src/app/(app)/p/[slug]/screen.jpg",
  ]);
});

test("reads tracked and untracked files and skips ignored ones", () => {
  const parent = realpathSync(tmpdir()), root = mkdtempSync(join(parent, "stagekeeper-media-check-"));
  try {
    const put = (file, body = "x") => {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), body);
    };
    execFileSync("git", ["init", "-q"], { cwd: root });
    put(".gitignore", "/.next/\n");
    put("docs/tracked.png");
    put("docs/untracked.mov");
    put(".next/ignored.png");
    put("README.md");
    execFileSync("git", ["add", ".gitignore", "docs/tracked.png", "README.md"], { cwd: root });
    assert.deepEqual(inspectMedia(root), { media: ["docs/tracked.png", "docs/untracked.mov"], files: 4 });
  } finally {
    assert.ok(root.startsWith(parent + sep));
    rmSync(root, { recursive: true, force: true });
  }
});
