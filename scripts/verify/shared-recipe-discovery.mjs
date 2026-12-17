import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { pointerFile, readJson, runFiles } from "./run-files.mjs";
import { readScenes, sceneDatabase } from "./scenes.mjs";
import { isLocalUrl } from "./screens.mjs";

const route = "/p/demo/pipeline";
const discoveryHint = "Search by name, purpose, domain tag, or required input.";
const editorial = "Editorial handoff check";
const handbook = "Handbook revision check";
const development = ["Implementation quality checks", "Review and accept implementation"];
const link = /Preview link for /;
const action = /Preview (?:copy|link) for /;

async function open(context, baseUrl) {
  const page = await context.newPage();
  const response = await page.goto(new URL(route, baseUrl).href, { waitUntil: "networkidle" });
  assert.equal(response?.status(), 200);
  assert.equal(new URL(page.url()).pathname, route);
  return page;
}

export async function verifySharedRecipeDiscovery({ baseUrl, newContext, database, blockedSetup }) {
  const url = new URL(baseUrl);
  assert.ok(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname), "Use only a locally verified app.");
  assert.ok(typeof blockedSetup === "string" && blockedSetup.length > 0, "Use the repository's demo-only blocked access scene.");
  const context = await newContext();
  try {
    const page = await open(context, baseUrl);
    const search = page.getByRole("textbox", { name: "Search shared recipes" });
    const status = count => page.getByText("Showing " + count + " of 4 published recipes.", { exact: true }).waitFor();
    const card = name => page.getByText(name, { exact: true });
    await status(4);
    for (const name of [editorial, handbook, ...development]) assert.equal(await card(name).count(), 1);
    assert.equal(await page.getByRole("button", { name: link }).count(), 4);
    // Use distinct tokens, separately. A shared "Development repository" label
    // or a matching title must not make a removed tag/purpose search look green.
    await search.fill("citations");
    await status(1);
    assert.equal(await card(handbook).count(), 1);
    assert.equal(await card(editorial).count(), 0);
    await page.getByText(discoveryHint, { exact: true }).waitFor();

    await search.fill("documentation");
    await status(2);
    assert.equal(await card(editorial).count(), 1);
    assert.equal(await card(handbook).count(), 1);
    for (const name of development) assert.equal(await card(name).count(), 0);

    await search.fill("matching workspace");
    await status(4);
    assert.equal(await page.getByRole("button", { name: link }).count(), 4);

    await search.fill("nothing-matches-this-demo");
    await status(0);
    await page.getByText("No published recipes match.", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: action }).count(), 0);

    await search.fill("documentation");
    await status(2);
    await page.getByRole("button", { name: "Preview link for Handbook revision check, revision 2", exact: true }).click();
    const preview = page.getByRole("region", { name: "Shared recipe preview" });
    await preview.getByText(handbook, { exact: true }).waitFor();
    await preview.getByText("Pinned link · Revision 2", { exact: true }).waitFor();
    await preview.getByText("Choose work to verify its inputs and workspace permissions in Run.", { exact: true }).waitFor();
    assert.equal(await preview.getByText(editorial, { exact: true }).count(), 0);
  } finally {
    await context.close();
  }

  try {
    await database.run(blockedSetup);
    const blocked = await newContext();
    try {
      const page = await open(blocked, baseUrl);
      await page.getByRole("button", { name: "Needs setup or access", exact: true }).click();
      await page.getByText("Showing 4 of 4 published recipes.", { exact: true }).waitFor();
      await page.getByText("Project permission: Pipeline editing opens on Pro. The default pipeline stays as is.", { exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: action }).count(), 0);
      assert.equal(await page.getByRole("region", { name: "Shared recipe preview" }).count(), 0);
    } finally {
      await blocked.close();
    }
  } finally {
    await database.restore();
  }
}

async function main() {
  const repository = realpathSync(process.cwd());
  const pointer = readJson(pointerFile(repository));
  const state = pointer?.runId ? readJson(runFiles(pointer.runId).state) : null;
  assert.ok(state?.phase === "ready" && state.app?.url && state.database?.url, "Run npm run app:verify -- launch here first.");
  const storage = readJson(state.files.storageState);
  assert.ok(storage?.cookies?.length, "The verification app needs a demo session.");
  const scenes = readScenes(repository);
  assert.deepEqual(scenes.invalid, []);
  const blockedSetup = scenes.scenes.find(scene => scene.name === "shared-recipe-needs-access")?.setup;
  const browser = await chromium.launch();
  let database;
  try {
    database = await sceneDatabase(state.database.url);
    for (const width of [375, 1280]) {
      const newContext = async () => {
        const context = await browser.newContext({ storageState: storage, viewport: { width, height: 900 }, reducedMotion: "reduce" });
        await context.route("**/*", request => isLocalUrl(request.request().url()) ? request.continue() : request.abort("blockedbyclient"));
        return context;
      };
      await verifySharedRecipeDiscovery({ baseUrl: state.app.url, newContext, database, blockedSetup });
      console.log("Shared recipe discovery and blocked access passed at " + width + "px.");
    }
  } finally {
    await database?.close();
    await browser.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
