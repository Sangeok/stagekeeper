import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const MEDIA = /\.(?:png|jpe?g|gif|webp|avif|mp4|webm|mov)$/i;
const APP_IMAGE = /^(?:public\/|src\/app\/(?:.+\/)?(?:icon|apple-icon|opengraph-image|twitter-image)\d*\.[^/]+$)/;

export function mediaOutsideAppImages(files) {
  return files.filter(file => MEDIA.test(file) && !APP_IMAGE.test(file));
}

export function inspectMedia(root = repository) {
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 }).split("\0").filter(Boolean).sort();
  return { media: mediaOutsideAppImages(files), files: files.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = inspectMedia();
    for (const file of result.media) console.error(`${file}: do not commit screenshots or recordings; attach them to the pull request (AGENTS.md, Screenshots and recordings)`);
    if (result.media.length) process.exitCode = 1;
    else console.log(`Media check passed: ${result.files} files, no images or videos outside the app image paths.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Media check failed");
    process.exitCode = 1;
  }
}
