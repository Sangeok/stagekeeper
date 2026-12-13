import { lstatSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { requireFact } from "./fixture.mjs";

export function liveReportDriver({ dispatchFreshRole, createRoleFiles }) {
  let scratch;
  let dispatched = false;
  let started = false;
  let authorized = false;
  let repeated = false;
  let settled = false;
  let toolRefused = false;
  return {
    async dispatch(input, files, session, binding, operations) {
      requireFact(!dispatched, "Live QA role already dispatched");
      dispatched = true;
      const result = await dispatchFreshRole(input, files, session, binding, {
        ...operations,
        createRoleFiles(filesystem, agent) {
          const writable = Object.keys(filesystem).filter(name => filesystem[name] === "write");
          const [directory] = writable;
          requireFact(!scratch && writable.length === 1 && path.dirname(directory) === realpathSync.native(tmpdir())
            && path.basename(directory).startsWith("harness-role-"), "Live report acquired unexpected writable paths");
          const stat = lstatSync(directory, { bigint: true });
          requireFact(stat.isDirectory() && !stat.isSymbolicLink(), "Live report scratch identity unavailable");
          scratch = { directory, stat };
          return createRoleFiles(filesystem, agent);
        },
        async beforeQaReportTurn() {
          if (started || settled) {
            repeated = true;
            throw new Error("Live QA report allows one turn");
          }
          started = true;
          await operations.beforeQaReportTurn();
          authorized = true;
        },
        qaReportSettled() {
          settled = true;
          operations.qaReportSettled();
        },
        record(event) {
          if (event.event === "role-tool-failed") toolRefused = true;
          return operations.record(event);
        },
      });
      requireFact(authorized && !repeated && settled && !toolRefused && scratch && result.done === true,
        "Live QA report turn or settlement was not confirmed");
      return result;
    },
    cleanup() {
      if (!scratch) return;
      requireFact(settled, "Live report scratch ownership remains unresolved");
      const { directory, stat } = scratch;
      const current = lstatSync(directory, { bigint: true });
      requireFact(current.isDirectory() && !current.isSymbolicLink() && current.ino === stat.ino && current.dev === stat.dev,
        "Live report scratch identity changed");
      rmSync(directory, { recursive: true });
    },
  };
}
