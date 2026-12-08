import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import pg from "pg";
import { validateTestDatabase, validateTestDatabaseUrl } from "../lib/test-database.mjs";

const run = promisify(execFile);
const require = createRequire(import.meta.url);

export function testDatabaseUrl(serverUrl, runId, userDatabaseUrl) {
  const target = new URL(serverUrl);
  target.pathname = `/stagekeeper_test_${runId}`;
  return validateTestDatabase({ TEST_DATABASE_URL: target.toString(), DATABASE_URL: userDatabaseUrl });
}

export async function prepareDatabase(serverUrl, runId, repository, userDatabaseUrl) {
  const databaseUrl = testDatabaseUrl(serverUrl, runId, userDatabaseUrl);
  const admin = new pg.Client({ connectionString: serverUrl });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "stagekeeper_test_${runId}"`);
  } finally {
    await admin.end();
  }
  await run(process.execPath, [require.resolve("prisma/build/index.js"), "migrate", "deploy"], {
    cwd: repository,
    env: { ...process.env, DATABASE_URL: databaseUrl, CHECKPOINT_DISABLE: "1", PRISMA_HIDE_UPDATE_MESSAGE: "1" },
    windowsHide: true,
    maxBuffer: 16 << 20,
  });
  return databaseUrl;
}

export async function pingDatabase(databaseUrl) {
  const client = new pg.Client({ connectionString: validateTestDatabaseUrl(databaseUrl) });
  await client.connect();
  try {
    await client.query("SELECT 1");
  } finally {
    await client.end();
  }
}
