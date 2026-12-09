import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import pg from "pg";
import { controlClosed, controlStatus, requestStop, TOKEN_VARIABLE } from "./control.mjs";
import { freePorts, isAlive, spawnOwned, stopOwnedProcess, waitFor } from "./processes.mjs";
import { readJson, RUN_MARKER, runHomeEnvironment } from "./run-files.mjs";

const server = fileURLToPath(new URL("./database-server.mjs", import.meta.url));

test("the database child answers concurrent clients and transactions correctly, keeps its files in the run home and stops only for its run token", { timeout: 180_000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), "stagekeeper-verify-database-"));
  const home = join(directory, "home");
  mkdirSync(home);
  const runId = `test${process.pid}`;
  const marker = `${RUN_MARKER}${runId}`;
  const token = "a".repeat(64);
  let control;
  const [port, databasePort, shadowDatabasePort, streamsPort] = await freePorts(4);
  const pid = spawnOwned(server, [marker, `--ready=${join(directory, "ready.json")}`, `--ports=${JSON.stringify({ port, databasePort, shadowDatabasePort, streamsPort })}`], {
    cwd: directory, env: { ...process.env, ...runHomeEnvironment(home), [TOKEN_VARIABLE]: token }, log: join(directory, "database.log"),
  });
  const pool = { end: async () => {} };
  try {
    const ready = await waitFor(() => readJson(join(directory, "ready.json")), { timeoutMs: 120_000, alive: () => isAlive(pid), what: "The database child" });
    const url = ready.url;
    control = ready.control;
    const clients = new pg.Pool({ connectionString: url, max: 14 });
    pool.end = () => clients.end();
    await clients.query("CREATE TABLE item (id int PRIMARY KEY, name text)");
    await clients.query("INSERT INTO item SELECT n, 'item-' || n FROM generate_series(1, 100) n");
    const reads = Array.from({ length: 160 }, (_, index) => {
      const id = (index % 100) + 1;
      const query = index % 2
        ? clients.query("SELECT name FROM item WHERE id = $1 AND name = $2", [id, `item-${id}`])
        : clients.query("SELECT name FROM item WHERE id = $1 AND name LIKE $2 AND id < $3", [id, "item-%", 1000]);
      return query.then(result => result.rows[0]?.name === `item-${id}`);
    });
    const transactions = [1, 2, 3, 4, 5, 6].map(async id => {
      const client = await clients.connect();
      try {
        await client.query("BEGIN");
        await client.query("UPDATE item SET name = $1 WHERE id = $2", [`changed-${id}`, id]);
        const seen = (await client.query("SELECT name FROM item WHERE id = $1", [id])).rows[0].name;
        await client.query("ROLLBACK");
        return seen === `changed-${id}`;
      } finally {
        client.release();
      }
    });
    const quitter = new pg.Client({ connectionString: url });
    quitter.on("error", () => {});
    await quitter.connect();
    await quitter.query("BEGIN");
    await quitter.query("INSERT INTO item VALUES (999, 'left open')");
    quitter.connection.stream.destroy();

    assert.deepEqual([...new Set(await Promise.all([...reads, ...transactions]))], [true]);
    const rows = (await clients.query("SELECT count(*)::int AS changed FROM item WHERE id = 999 OR name LIKE 'changed-%'")).rows[0];
    assert.equal(rows.changed, 0) ;
    assert.ok(readdirSync(home, { recursive: true }).some(entry => String(entry).includes("prisma-dev")), "the database files are under the run home");
    await pool.end();

    assert.equal(await controlStatus(control, "b".repeat(64)), null);
    assert.equal(await requestStop(control, "b".repeat(64)), false);
    assert.deepEqual(await controlStatus(control, token), { runId, pid });
    assert.equal(await requestStop(control, token), true);
    await waitFor(() => controlClosed(control), { timeoutMs: 30_000, what: "The control port" });
    await waitFor(() => !isAlive(pid), { timeoutMs: 30_000, what: "The database child exit" });
  } finally {
    await pool.end().catch(() => {});
    await stopOwnedProcess(pid, marker);
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});
