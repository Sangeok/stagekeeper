import assert from "node:assert/strict";
import { it } from "node:test";
import { classifyUsageReferrer, classifyUsageScreen, type UsageReferrer, type UsageScreen } from "./screen";
import { createUsageTracker, type UsageObservation } from "./tracker";

it("classifies only supported screens and discards dynamic route segments", () => {
  const alternatives: [string | null, UsageScreen | null][] = [
    ["/", "home"], ["/docs", "docs"], ["/docs/getting-started/", "docs"],
    ["/pricing", "pricing"], ["/login", "login"], ["/connect", "connect"],
    ["/settings/devices", "devices"], ["/projects", "projects"], ["/p/new", "new_project"],
    ["/p/private-repo", "board"], ["/p/private-repo/items/PRIVATE-ITEM", "board"],
    ["/p/private-repo/backlog", "backlog"], ["/p/private-repo/pipeline", "pipeline"],
    ["/p/private-repo/inbox", "inbox"], ["/p/private-repo/history", "history"],
    ["/billing", "billing"], ["/settings/account", "settings"],
    ["/api/usage-events", null], ["/privacy", null], ["/docs/unknown", null],
    ["/p/private-repo/pipeline/unknown", null], ["/p/private-repo/items", null], [null, null],
  ];
  for (const [path, screen] of alternatives) assert.equal(classifyUsageScreen(path), screen, path ?? "unavailable path");
});

it("reduces initial referrers to a fixed origin category", () => {
  const origin = "http://127.0.0.1:4321";
  const alternatives: [string, UsageReferrer][] = [
    ["", "direct"], [`${origin}/path?q=private#other`, "internal"],
    ["https://www.google.co.kr/search?q=private", "search"], ["https://search.yahoo.com/", "search"],
    ["https://github.com/private/path", "github"], ["https://github.com.somewhere.invalid/", "other"],
    ["https://google.com.somewhere.invalid/", "other"], ["http://127.0.0.1:9999/", "other"],
    ["javascript:void(0)", "other"], ["malformed URL", "other"],
  ];
  for (const [referrer, category] of alternatives) assert.equal(classifyUsageReferrer(referrer, origin), category);
});

function setup(entry: UsageReferrer = "direct") {
  const events: UsageObservation[] = [];
  let now = 0;
  const tracker = createUsageTracker(entry, () => now, (event) => events.push(event));
  return { tracker, events, advance: (ms: number) => { now += ms; } };
}

it("reports a visible screen and an adjacent transition once across repeated renders and visibility changes", () => {
  const { tracker, events, advance } = setup("github");
  tracker.changeScreen("docs");
  assert.deepEqual(events, []);

  tracker.setVisible(true);
  advance(1250);
  tracker.changeScreen("docs");
  tracker.setVisible(false);
  tracker.setVisible(false);
  advance(64000);

  tracker.setVisible(true);
  advance(2900);
  tracker.changeScreen("pricing");
  tracker.setVisible(true);
  advance(999);
  tracker.setVisible(false);

  assert.deepEqual(events, [
    { name: "page_viewed", screen: "docs", detail: "github" },
    { name: "visible_interval", screen: "docs", detail: "visible", seconds: 1 },
    { name: "visible_interval", screen: "docs", detail: "visible", seconds: 2 },
    { name: "navigation_taken", screen: "docs", detail: "pricing" },
    { name: "page_viewed", screen: "pricing", detail: "internal" },
  ]);
});

it("does not invent adjacent moves across unsupported or hidden screens and bounds a long visible interval", () => {
  const { tracker, events, advance } = setup();
  tracker.setVisible(true);
  tracker.changeScreen("home");
  advance(3600000);
  tracker.changeScreen(null);
  tracker.changeScreen("board");
  tracker.setVisible(false);
  tracker.changeScreen("backlog");
  tracker.changeScreen("pipeline");
  tracker.setVisible(true);

  assert.deepEqual(events, [
    { name: "page_viewed", screen: "home", detail: "direct" },
    { name: "visible_interval", screen: "home", detail: "visible", seconds: 1800 },
    { name: "page_viewed", screen: "board", detail: "internal" },
    { name: "page_viewed", screen: "pipeline", detail: "internal" },
  ]);
});

it("keeps a delayed clipboard result tied to the screen where the action began", () => {
  const { tracker, events } = setup();
  tracker.changeScreen("docs");
  assert.equal(tracker.captureAction({ name: "action_clicked", detail: "install_copy" }), undefined);
  tracker.setVisible(true);
  const copyFinished = tracker.captureAction({ name: "action_clicked", detail: "install_copy" });
  assert.ok(copyFinished);
  tracker.changeScreen("devices");
  copyFinished();

  assert.deepEqual(events.at(-1), { name: "action_clicked", screen: "docs", detail: "install_copy" });
});
