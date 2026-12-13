import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import pngjs from "pngjs";
import { pieces, preparePictures } from "./pictures.mjs";

const { PNG } = pngjs;

function picture(dir, name, width, height, shade) {
  const png = new PNG({ width, height });
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const at = (row * width + column) * 4;
      png.data[at] = shade;
      png.data[at + 1] = row % 256;
      png.data[at + 2] = Math.floor(row / 256);
      png.data[at + 3] = 255;
    }
  }
  writeFileSync(join(dir, name), PNG.sync.write(png));
  return name;
}

const firstRowOf = file => {
  const png = PNG.sync.read(readFileSync(file));
  return png.data[1] + png.data[2] * 256;
};

test("a picture up to 2,000 px is one piece and a taller one is cut into overlapping pieces that reach the bottom", () => {
  assert.deepEqual(pieces(900), [{ top: 0, height: 900 }]);
  assert.deepEqual(pieces(2000), [{ top: 0, height: 2000 }]);
  assert.deepEqual(pieces(4500), [{ top: 0, height: 2000 }, { top: 1900, height: 2000 }, { top: 3800, height: 700 }]);
});

test("short pictures are copied, and tall ones are cut at the same rows for the base, head and diff", async t => {
  const dir = mkdtempSync(join(tmpdir(), "screen-judge-pictures-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pictures = {
    base: picture(dir, "page.base.png", 4, 2500, 10),
    head: picture(dir, "page.head.png", 4, 4200, 20),
    diff: picture(dir, "page.diff.png", 4, 4200, 30),
  };
  const tall = await preparePictures({ pictures, from: dir, to: join(dir, "tall") });
  assert.equal(tall.pieces, 3);
  assert.deepEqual(tall.files.map(file => [file.name, file.top, file.height]), [
    ["base-1.png", 0, 2000], ["base-2.png", 1900, 600],
    ["head-1.png", 0, 2000], ["head-2.png", 1900, 2000], ["head-3.png", 3800, 400],
    ["diff-1.png", 0, 2000], ["diff-2.png", 1900, 2000], ["diff-3.png", 3800, 400],
  ]);
  assert.equal(firstRowOf(join(dir, "tall", "head-2.png")), 1900);
  assert.equal(firstRowOf(join(dir, "tall", "base-2.png")), 1900);
  assert.equal(PNG.sync.read(readFileSync(join(dir, "tall", "base-2.png"))).height, 600);

  const short = await preparePictures({ pictures: { head: picture(dir, "new.head.png", 4, 800, 40) }, from: dir, to: join(dir, "short") });
  assert.deepEqual(short, { files: [{ role: "head", piece: null, name: "head.png", top: 0, height: 800 }], pieces: 1 });
  assert.deepEqual(readdirSync(join(dir, "short")), ["head.png"]);
  assert.deepEqual(readFileSync(join(dir, "short", "head.png")), readFileSync(join(dir, "new.head.png")));
});
