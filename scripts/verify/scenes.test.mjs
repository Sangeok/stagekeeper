import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { captureScene, describeScene, parseScene, readScenes, restoreStatements, sceneRoute, sceneShotName, SCENES_DIR, snapshotStatements } from "./scenes.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));

test("a scene keeps its route, sign-in, SQL, steps and shot, and is signed in unless it says otherwise", () => {
  assert.deepEqual(parseScene({ route: "/p/demo/backlog" }), { route: "/p/demo/backlog", signedIn: true, steps: [] });
  assert.deepEqual(parseScene({
    route: "/login?error=OAuthCallback",
    signedIn: false,
    setup: "UPDATE \"User\" SET login = 'x'",
    undo: "SELECT 1",
    steps: [
      { click: { role: "button", name: "Remove K-7" } },
      { fill: { label: "Title" }, value: "" },
      { press: "Enter", on: { label: "Title" } },
      { press: "Escape" },
      { hover: { text: "Pro", nth: 1 } },
      { wait: { role: "region", name: "Remove K-7" } },
    ],
    shot: { role: "region", name: "Remove K-7" },
  }), {
    route: "/login?error=OAuthCallback",
    signedIn: false,
    setup: "UPDATE \"User\" SET login = 'x'",
    undo: "SELECT 1",
    steps: [
      { click: { role: "button", name: "Remove K-7" } },
      { fill: { label: "Title" }, value: "" },
      { press: "Enter", on: { label: "Title" } },
      { press: "Escape" },
      { hover: { text: "Pro", nth: 1 } },
      { wait: { role: "region", name: "Remove K-7" } },
    ],
    shot: { role: "region", name: "Remove K-7" },
  });
});

test("a scene is described for the judge by its address and its steps in words, with the text from the scene file quoted", () => {
  const scene = parseScene({
    route: "/p/demo/backlog",
    setup: "DELETE FROM \"Subscription\"",
    steps: [
      { click: { role: "button", name: "Remove K-7" } },
      { fill: { label: "Title" }, value: "Say \"hi\"\nnow" },
      { press: "Enter" },
      { press: "Escape", on: { role: "dialog", name: "Remove K-7" } },
      { hover: { text: "Plan", nth: 1 } },
      { wait: { role: "region", name: "Remove K-7" } },
    ],
  });

  assert.deepEqual(describeScene({ name: "backlog-remove", ...scene }), {
    name: "backlog-remove",
    signedIn: true,
    route: "/p/demo/backlog",
    steps: [
      'click button "Remove K-7"',
      'type "Say \\"hi\\"\\nnow" into the field labeled "Title"',
      'press "Enter"',
      'press "Escape" on dialog "Remove K-7"',
      'hover over the text "Plan" (match 2)',
      'wait for region "Remove K-7"',
    ],
  });
  assert.deepEqual(describeScene({ name: "plain", ...parseScene({ route: "/settings" }) }).steps, []);
});

test("a scene that leaves the app, runs code, or names a step or target unclearly is refused with the reason", () => {
  const refused = [
    [{ route: "https://example.com/" }, /route must be a path/],
    [{ route: "//example.com/" }, /route must be a path/],
    [{ route: "/", script: "alert(1)" }, /unknown keys: script/],
    [{ route: "/", signedIn: "yes" }, /signedIn must be true or false/],
    [{ route: "/", setup: "" }, /setup must be SQL text/],
    [{ route: "/", steps: [{ click: { role: "button", name: "A" }, hover: { text: "B" } }] }, /exactly one of click, fill, press, hover, wait/],
    [{ route: "/", steps: [{ evaluate: "x" }] }, /exactly one of click/],
    [{ route: "/", steps: [{ click: { role: "button" } }] }, /name must be the accessible name/],
    [{ route: "/", steps: [{ click: { role: "button", name: "A", text: "A" } }] }, /exactly one of role and name, label, or text/],
    [{ route: "/", steps: [{ click: { css: ".x" } }] }, /unknown keys: css/],
    [{ route: "/", steps: [{ click: { text: "A", nth: -1 } }] }, /nth must be a whole number/],
    [{ route: "/", steps: [{ fill: { label: "Title" } }] }, /value must be the text to type/],
    [{ route: "/", steps: [{ press: "" }] }, /press must be a key/],
    [{ route: "/", steps: Array.from({ length: 21 }, () => ({ press: "Tab" })) }, /at most 20 steps/],
    [[], /a scene must be a JSON object/],
  ];
  for (const [scene, reason] of refused) assert.throws(() => parseScene(scene), reason, JSON.stringify(scene));
});

test("scenes are read from tests/screens of the checkout, and a broken file becomes a named reason instead of stopping the capture", t => {
  const root = mkdtempSync(join(tmpdir(), "screens-scenes-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(readScenes(root), { scenes: [], invalid: [] });
  const dir = join(root, SCENES_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "b-open.json"), JSON.stringify({ route: "/b" }));
  writeFileSync(join(dir, "a-signed-out.json"), JSON.stringify({ route: "/a", signedIn: false }));
  writeFileSync(join(dir, "broken.json"), "{");
  writeFileSync(join(dir, "Bad Name.json"), JSON.stringify({ route: "/" }));
  writeFileSync(join(dir, "README.md"), "Scenes");
  const { scenes, invalid } = readScenes(root);
  assert.deepEqual(scenes, [
    { name: "a-signed-out", route: "/a", signedIn: false, steps: [] },
    { name: "b-open", route: "/b", signedIn: true, steps: [] },
  ]);
  assert.deepEqual(invalid.map(entry => entry.name), ["bad-name", "broken"]);
  assert.match(invalid[0].reason, /^tests\/screens\/Bad Name\.json: scene file names use lowercase/);
  assert.match(invalid[1].reason, /^tests\/screens\/broken\.json: /);
  assert.equal(sceneRoute("b-open"), "scene:b-open");
  assert.equal(sceneShotName("b-open", 375), "scene-b-open.375");
});

test("every committed scene file is valid", () => {
  const { scenes, invalid } = readScenes(repository);
  assert.deepEqual(invalid, []);
  assert.equal(scenes.length, readdirSync(join(repository, SCENES_DIR)).filter(file => file.endsWith(".json")).length);
});

test("the demo data is copied once and restored in one transaction that skips foreign key checks only inside it", () => {
  assert.deepEqual(snapshotStatements(["BacklogItem", "User"]), [
    "DROP SCHEMA IF EXISTS screens_snapshot CASCADE",
    "CREATE SCHEMA screens_snapshot",
    'CREATE TABLE screens_snapshot."BacklogItem" AS TABLE public."BacklogItem"',
    'CREATE TABLE screens_snapshot."User" AS TABLE public."User"',
  ]);
  assert.deepEqual(restoreStatements(["BacklogItem", 'Odd"Name']), [
    "BEGIN",
    "SET LOCAL session_replication_role = replica",
    'TRUNCATE public."BacklogItem", public."Odd""Name"',
    'INSERT INTO public."BacklogItem" SELECT * FROM screens_snapshot."BacklogItem"',
    'INSERT INTO public."Odd""Name" SELECT * FROM screens_snapshot."Odd""Name"',
    "COMMIT",
  ]);
  assert.deepEqual(restoreStatements([]), []);
});

test("only ALWAYS identity tables get the override, including quoted table names", () => {
  const inserts = restoreStatements(["ordinary", "defaultIdentity", 'Odd"Name'], new Set(['Odd"Name']))
    .filter(statement => statement.startsWith("INSERT"));
  assert.deepEqual(inserts, [
    'INSERT INTO public."ordinary" SELECT * FROM screens_snapshot."ordinary"',
    'INSERT INTO public."defaultIdentity" SELECT * FROM screens_snapshot."defaultIdentity"',
    'INSERT INTO public."Odd""Name" OVERRIDING SYSTEM VALUE SELECT * FROM screens_snapshot."Odd""Name"',
  ]);
});

function fakes({ failAt, withText = false } = {}) {
  const calls = [];
  const fail = at => { if (failAt === at) throw new Error(`${at} failed\nsecond line`); };
  const locator = target => ({
    click: async () => { calls.push(["click", target]); fail("click"); },
    waitFor: async () => { calls.push(["wait", target]); fail("wait"); },
    screenshot: async ({ path }) => { calls.push(["shot element", path]); },
    ...(withText && { ariaSnapshot: async () => `outline of ${target}`, evaluate: async () => ({ text: `text of ${target}`, cut: [] }) }),
  });
  const page = {
    on() {}, off() {},
    waitForTimeout: async () => {},
    getByRole: (role, { name }) => locator(`${role}:${name}`),
    locator: selector => locator(selector),
    goto: async url => { calls.push(["goto", url]); fail("goto"); },
    evaluate: async () => {},
    screenshot: async ({ path, fullPage }) => { calls.push(["shot page", path, fullPage]); },
  };
  const context = { newPage: async () => page, close: async () => { calls.push(["close"]); } };
  const database = {
    run: async sql => { calls.push(["sql", sql]); fail(`sql ${sql}`); },
    restore: async () => { calls.push(["restore"]); fail("restore"); },
  };
  return { calls, newContext: async () => context, database };
}

const SCENE = {
  name: "remove", route: "/p/demo/backlog", signedIn: true, setup: "SETUP", undo: "UNDO",
  steps: [{ click: { role: "button", name: "Remove K-7" } }],
};

test("a scene runs setup, the page, its steps and the shot, then undo and restore", async () => {
  const { calls, newContext, database } = fakes();
  const problem = await captureScene({ newContext, baseUrl: "http://127.0.0.1:4000", scene: SCENE, path: "1/scene-remove.375.png", database });
  assert.equal(problem, null);
  assert.deepEqual(calls, [
    ["sql", "SETUP"],
    ["goto", "http://127.0.0.1:4000/p/demo/backlog"],
    ["click", "button:Remove K-7"],
    ["shot page", "1/scene-remove.375.png", true],
    ["close"],
    ["sql", "UNDO"],
    ["restore"],
  ]);
});

test("a scene saves the text of what its picture shows: the page, or only the part it shoots", async t => {
  const dir = mkdtempSync(join(tmpdir(), "scene-text-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { newContext, database } = fakes({ withText: true });
  const saved = async (name, scene) => {
    await captureScene({ newContext, baseUrl: "http://127.0.0.1:4000", scene, path: join(dir, `${name}.png`), database });
    return JSON.parse(readFileSync(join(dir, `${name}.json`), "utf8")).text;
  };

  assert.equal(await saved("page", SCENE), "text of body");
  assert.equal(await saved("part", { ...SCENE, shot: { role: "dialog", name: "Remove K-7" } }), "text of dialog:Remove K-7");

  await captureScene({ newContext, baseUrl: "http://127.0.0.1:4000", scene: SCENE, path: join(dir, "again.png"), database, saveText: false });
  assert.equal(existsSync(join(dir, "again.json")), false);
});

test("a failed step is the scene's reason and still runs undo and restore, while a failed restore stops the capture", async () => {
  const stepFailure = fakes({ failAt: "click" });
  const problem = await captureScene({ newContext: stepFailure.newContext, baseUrl: "http://127.0.0.1:4000", scene: SCENE, path: "p.png", database: stepFailure.database });
  assert.equal(problem, "click failed");
  assert.deepEqual(stepFailure.calls.slice(-3), [["close"], ["sql", "UNDO"], ["restore"]]);

  const undoFailure = fakes({ failAt: "sql UNDO" });
  assert.equal(await captureScene({ newContext: undoFailure.newContext, baseUrl: "http://127.0.0.1:4000", scene: SCENE, path: "p.png", database: undoFailure.database }), "the undo SQL failed: sql UNDO failed");
  assert.deepEqual(undoFailure.calls.at(-1), ["restore"]);

  const restoreFailure = fakes({ failAt: "restore" });
  await assert.rejects(captureScene({ newContext: restoreFailure.newContext, baseUrl: "http://127.0.0.1:4000", scene: SCENE, path: "p.png", database: restoreFailure.database }), /restore failed/);
});

test("the free devices scene does not capture a page without its heading", async () => {
  const scene = readScenes(repository).scenes.find(entry => entry.name === "devices-free");
  const { calls, newContext, database } = fakes({ failAt: "wait" });
  const problem = await captureScene({ newContext, baseUrl: "http://127.0.0.1:4000", scene, path: "p.png", database });
  assert.equal(problem, "wait failed");
  assert.ok(calls.some(([action, target]) => action === "wait" && target === "heading:Connected devices"));
  assert.ok(!calls.some(([action]) => action === "shot page" || action === "shot element"));
  assert.deepEqual(calls.at(-1), ["restore"]);
});
