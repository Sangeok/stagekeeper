import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { verifyProject } from "./verify-fsd-boundaries.mjs";

const temporaryProjects = [];

function project() {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "stagekeeper-fsd-"));
  temporaryProjects.push(root);
  return root;
}

function write(root, path, source = "export {};\n") {
  const target = join(root, ...path.split("/"));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, source, "utf8");
}

function codes(root) {
  return verifyProject(root).map((problem) => problem.code);
}

afterEach(() => {
  for (const root of temporaryProjects.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("verifyProject", () => {
  it("accepts downward imports through a slice public API", () => {
    const root = project();
    write(root, "src/fsd/entities/board-item/index.ts");
    write(
      root,
      "src/fsd/features/review-gate/ui/gate-button.tsx",
      'import { BoardItem } from "@/fsd/entities/board-item";\nexport { BoardItem };\n',
    );
    write(root, "src/fsd/features/review-gate/index.ts");

    assert.deepEqual(verifyProject(root), []);
  });

  it("rejects upward layer imports", () => {
    const root = project();
    write(root, "src/fsd/entities/board-item/index.ts");
    write(root, "src/fsd/features/review-gate/index.ts");
    write(
      root,
      "src/fsd/entities/board-item/model/board-item.ts",
      'import { review } from "@/fsd/features/review-gate";\nexport { review };\n',
    );

    assert.ok(codes(root).includes("fsd/layers-import"));
  });

  it("rejects imports between slices on the same layer", () => {
    const root = project();
    write(root, "src/fsd/features/edit-backlog/index.ts");
    write(root, "src/fsd/features/review-gate/index.ts");
    write(
      root,
      "src/fsd/features/review-gate/model/gate.ts",
      'import { edit } from "@/fsd/features/edit-backlog";\nexport { edit };\n',
    );

    assert.ok(codes(root).includes("fsd/no-cross-slice-import"));
  });

  it("rejects another slice's internal file import", () => {
    const root = project();
    write(root, "src/fsd/entities/board-item/index.ts");
    write(root, "src/fsd/entities/board-item/model/board-item.ts");
    write(root, "src/fsd/features/review-gate/index.ts");
    write(
      root,
      "src/fsd/features/review-gate/model/gate.ts",
      'import { item } from "@/fsd/entities/board-item/model/board-item";\nexport { item };\n',
    );

    assert.ok(codes(root).includes("fsd/no-deep-import"));
  });

  it("ignores import examples in comments and documentation strings", () => {
    const root = project();
    write(root, "src/app/page.tsx", [
      '// import { item } from "@/fsd/entities/board-item/model/item";',
      '/* export * from "@/fsd/features/review-gate/model/gate"; */',
      'const example = `import("@/fsd/widgets/inbox/ui/list")`;',
      'export default () => <p>{example}</p>;',
    ].join("\n"));

    assert.deepEqual(verifyProject(root), []);
  });

  it("reports the first real literal import once, even after an identical example", () => {
    const root = project();
    const path = "src/app/page.tsx";
    write(root, path, [
      'const example = "@/fsd/entities/board-item/model/item";',
      'const load = () => import(/* lazy */ `@/fsd/entities/board-item/model/item`);',
      'const again = () => import("@/fsd/entities/board-item/model/item");',
    ].join("\n"));

    assert.deepEqual(
      verifyProject(root).map(({ file, line, code }) => ({ file, line, code })),
      [{ file: path, line: 2, code: "fsd/no-deep-import" }],
    );
  });

  it("checks .mts implementations but skips .d.mts declarations", () => {
    const root = project();
    const path = "src/fsd/entities/board-item/model/item.mts";
    const source = 'export type { Review } from "@/fsd/features/review-gate";';
    write(root, "src/fsd/entities/board-item/index.ts");
    write(root, path, source);
    write(root, "src/fsd/entities/board-item/model/other.d.mts", source);

    assert.deepEqual(
      verifyProject(root).map(({ file, code }) => ({ file, code })),
      [{ file: path, code: "fsd/layers-import" }],
    );
  });

  it("checks type imports, re-exports and require calls", () => {
    const root = project();
    write(root, "src/app/page.ts", [
      'import type { A } from "@/fsd/entities/board-item/model/a";',
      'type B = import("@/fsd/entities/board-item/model/b").B;',
      'export * from "@/fsd/entities/board-item/model/c";',
      'const d = require("@/fsd/entities/board-item/model/d");',
    ].join("\n"));

    assert.deepEqual(
      verifyProject(root).map(({ line, code }) => [line, code]),
      [[1, "fsd/no-deep-import"], [2, "fsd/no-deep-import"], [3, "fsd/no-deep-import"], [4, "fsd/no-deep-import"]],
    );
  });

  it("accepts relative imports within one slice", () => {
    const root = project();
    write(root, "src/fsd/features/review-gate/index.ts");
    write(root, "src/fsd/features/review-gate/model/gate.ts", "export const gate = true;\n");
    write(
      root,
      "src/fsd/features/review-gate/ui/gate-button.tsx",
      'import { gate } from "../model/gate";\nexport { gate };\n',
    );

    assert.deepEqual(verifyProject(root), []);
  });

  it("allows shared segments to import another shared public leaf", () => {
    const root = project();
    write(root, "src/fsd/shared/lib/class-name.ts", "export const cn = true;\n");
    write(
      root,
      "src/fsd/shared/ui/button.tsx",
      'import { cn } from "@/fsd/shared/lib/class-name";\nexport { cn };\n',
    );

    assert.deepEqual(verifyProject(root), []);
  });

  it("allows an FSD api server adapter to call src/server", () => {
    const root = project();
    write(root, "src/server/pipeline/board.ts", "export const board = true;\n");
    write(root, "src/fsd/features/review-gate/index.server.ts");
    write(
      root,
      "src/fsd/features/review-gate/api/review-gate.server.ts",
      '"use server";\nimport { board } from "@/server/pipeline/board";\nexport { board };\n',
    );

    assert.deepEqual(verifyProject(root), []);
  });

  it("rejects a client component importing server code", () => {
    const root = project();
    write(root, "src/server/pipeline/board.ts");
    write(root, "src/fsd/features/review-gate/index.ts");
    write(
      root,
      "src/fsd/features/review-gate/ui/gate-button.tsx",
      '"use client";\nimport { board } from "@/server/pipeline/board";\nexport { board };\n',
    );

    const actualCodes = codes(root);
    assert.ok(actualCodes.includes("fsd/server-import-boundary"));
    assert.ok(actualCodes.includes("next/no-server-import-in-client"));
  });

  it("rejects src/server imports from FSD", () => {
    const root = project();
    write(root, "src/fsd/entities/board-item/index.ts");
    write(
      root,
      "src/server/pipeline/board.ts",
      'import { item } from "@/fsd/entities/board-item";\nexport { item };\n',
    );

    assert.ok(codes(root).includes("server/no-fsd-import"));
  });

  it("requires a public API for every non-empty slice", () => {
    const root = project();
    write(root, "src/fsd/entities/board-item/model/board-item.ts");

    assert.ok(codes(root).includes("fsd/public-api-required"));
  });

  it("resolves shared package aliases for web and server consumers", () => {
    const root = project();
    write(root, "packages/shared/github/repo-url.mjs");
    write(root, "src/fsd/shared/lib/repo-url.ts", '"use client";\nexport { parse } from "@harness/shared/github/repo-url.mjs";\n');
    write(root, "src/server/projects/repo-url.ts", 'export { parse } from "@harness/shared/github/repo-url.mjs";\n');
    assert.deepEqual(verifyProject(root), []);
  });

  it("rejects simultaneous root app and src/app directories", () => {
    const root = project();
    write(root, "app/page.tsx");
    write(root, "src/app/page.tsx");

    assert.ok(codes(root).includes("next/no-dual-app-roots"));
  });

  for (const path of [
    "src/proxy.test.ts",
    "src/app/page.test.tsx",
    "src/app/sitemap.spec.mjs",
    "src/tests/proxy-fixture.ts",
    "src/app/__tests__/page-helper.ts",
    "src/app/testing/render-page.ts",
  ]) {
    it(`rejects ${path} directly under a framework entrypoint directory`, () => {
      const root = project();
      write(root, path);

      assert.deepEqual(
        verifyProject(root).filter((problem) => problem.code === "test/no-entrypoint-level-test").map((problem) => problem.file),
        [path.split("/").slice(0, path.startsWith("src/app/") ? 3 : 2).join("/")],
      );
    });
  }

  it("accepts tests beside their owner and below a route directory", () => {
    const root = project();
    write(root, "src/proxy.ts");
    write(root, "src/app/page.tsx");
    write(root, "src/app/docs/outline.test.ts");
    write(root, "src/server/projects/availability-policy.test.ts");
    write(root, "src/fsd/entities/board-item/index.ts");
    write(root, "src/fsd/entities/board-item/model/doc-link.test.ts");
    write(root, "src/fsd/entities/board-item/model/testing/doc-link-fixture.ts");

    assert.deepEqual(verifyProject(root), []);
  });

  it("rejects technical top-level source folders", () => {
    const root = project();
    write(root, "src/components/project-card.tsx");

    assert.ok(codes(root).includes("fsd/no-technical-top-level-folder"));
  });
});
