import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const PIECE = 2000;
export const OVERLAP = 100;
const ROLES = ["base", "head", "diff"];

export function pieces(height, size = PIECE, overlap = OVERLAP) {
  if (height <= size) return [{ top: 0, height }];
  const list = [];
  for (let top = 0; ; top += size - overlap) {
    const rows = Math.min(size, height - top);
    list.push({ top, height: rows });
    if (top + rows >= height) return list;
  }
}

async function pngModule() {
  const loaded = await import("pngjs");
  return (loaded.default ?? loaded).PNG;
}

export async function preparePictures({ pictures, from, to }) {
  mkdirSync(to, { recursive: true });
  const PNG = await pngModule();
  const images = ROLES.filter(role => pictures?.[role]).map(role => {
    const buffer = readFileSync(join(from, pictures[role]));
    return { role, buffer, png: PNG.sync.read(buffer) };
  });
  const tallest = Math.max(0, ...images.map(image => image.png.height));
  const parts = pieces(tallest);
  const files = [];
  for (const image of images) {
    if (parts.length === 1) {
      const name = `${image.role}.png`;
      copyFileSync(join(from, pictures[image.role]), join(to, name));
      files.push({ role: image.role, piece: null, name, top: 0, height: image.png.height });
      continue;
    }
    parts.forEach((part, index) => {
      if (part.top >= image.png.height) return;
      const rows = Math.min(part.height, image.png.height - part.top);
      const piece = new PNG({ width: image.png.width, height: rows });
      const stride = image.png.width * 4;
      image.png.data.copy(piece.data, 0, part.top * stride, (part.top + rows) * stride);
      const name = `${image.role}-${index + 1}.png`;
      writeFileSync(join(to, name), PNG.sync.write(piece));
      files.push({ role: image.role, piece: index + 1, name, top: part.top, height: rows });
    });
  }
  return { files, pieces: parts.length };
}
