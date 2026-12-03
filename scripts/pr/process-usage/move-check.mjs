import { randomUUID } from "node:crypto";
import { mkdir, rename, rmdir } from "node:fs/promises";
import path from "node:path";
import { CanaryFailure, startCanary, stopCanary } from "./canary.mjs";

export const WINDOWS_MOVE_PROFILE = "win32-move-refusal-v1";

async function moves(from, to) {
  try { await rename(from, to); return true; }
  catch (error) { if (["EBUSY", "EPERM", "EACCES"].includes(error?.code)) return false; throw error; }
}

export async function checkMoveRefusal(parent, { signal } = {}) {
  const probe = path.join(parent, ".stagekeeper-move-check-" + randomUUID().slice(0, 8)), released = probe + "-released";
  let child = null, reason = null, settled = true;
  try {
    await mkdir(probe);
    child = await startCanary(probe, signal);
    if (await moves(probe, released)) {
      await moves(released, probe);
      reason = "move-not-refused";
    } else {
      settled = await stopCanary(child);
      child = null;
      if (!settled) reason = "self-check-failed";
      else if (!await moves(probe, released)) reason = "move-not-released";
    }
  } catch (error) {
    reason = error instanceof CanaryFailure ? error.message : "self-check-failed";
  } finally {
    if (child) settled = await stopCanary(child) && settled;
    for (const directory of [released, probe]) { try { await rmdir(directory); } catch {} }
  }
  return { reason, settled };
}
