import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after } from "node:test";

export function isolatedHome() {
  if (process.platform === "win32") return {};
  const home = mkdtempSync(path.join(realpathSync.native(tmpdir()), "stagekeeper-home-"));
  after(() => rmSync(home, { recursive: true, force: true }));
  return { HOME: home };
}
