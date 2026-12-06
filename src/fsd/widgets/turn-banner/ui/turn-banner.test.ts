import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { withAppRouterTestContext } from "@/fsd/shared/lib/testing";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { copyLock, lockFailure, missingUnits, visibleText } from "@/fsd/shared/lib/copy-lock";
import type { Plan } from "@harness/shared/plans/limits.mjs";
import type { RunnerFacts, TurnRunner } from "../model/runner";
import { deriveTurn, type Turn } from "../model/turn";
import { TurnBanner } from "./turn-banner";

function render(turn: Turn, pathname: string, inboxCount = 1): string {
  return renderToStaticMarkup(createElement(PathnameContext.Provider, { value: pathname }, createElement(TurnBanner, { turn, slug: "alpha", inboxCount })));
}

it("starts setup in Claude with selected, inline init guidance and the Devices link on the device step", () => {
  const html = render(deriveTurn([], { tokenIssued: false, rosterSynced: false }), "/p/alpha");
  assert.deepEqual(missingUnits(copyLock("turn-banner-connect-claude"), html), []);
  assert.match(html, /<code[^>]*>\/harness:init<\/code>/);
  assert.doesNotMatch(html, /\$harness-init/);
  assert.ok(visibleText(html).includes("Connect this computer when your browser opens."));
  assert.match(html, /<a[^>]*href="\/settings\/devices"[^>]*>Devices<\/a>/);
  assert.match(html, /Not connected yet/);
  assert.doesNotMatch(html, /settings\/tokens|>Tokens</);
});

it("links the repository step to the plugin install section until the repository is connected", () => {
  const fresh = render(deriveTurn([], { tokenIssued: false, rosterSynced: false }), "/p/alpha");
  const missing = missingUnits(copyLock("plugin-install-link"), fresh);
  assert.deepEqual(missing, [], lockFailure("plugin-install-link", missing));
  assert.match(fresh, /<a[^>]*href="\/settings\/devices#install-the-plugin"[^>]*>Install the plugin<\/a>/);
  const connected = render(deriveTurn([], { tokenIssued: false, rosterSynced: true }), "/p/alpha");
  assert.doesNotMatch(connected, /Install the plugin|install-the-plugin/);
});

it("renders both ready entries with Claude defaults and leaves compact tabs compact", () => {
  const turn: Turn = { kind: "theirs", detail: "Current work", activeAt: null, lastActivity: "2026-10-20T12:00:00.000Z", next: [
    { kind: "continue", key: "K-1", line: "Continue the pipeline for K-1." },
    { kind: "handoff", key: "K-2", line: "Commit the prepared file, then continue the pipeline for K-2.", note: null },
  ] };
  const html = render(turn, "/p/alpha/inbox");
  assert.deepEqual(missingUnits(copyLock("turn-banner-watch"), html), []);
  assert.match(html, /Continue the pipeline for K-1/);
  assert.match(html, /Commit the prepared file/);
  assert.doesNotMatch(render(turn, "/p/alpha/backlog"), /Coding client|>Copy<\/button>/);
});

const RENDERED = "2026-10-20T12:00:00.000Z";
const minutesAgo = (n: number) => new Date(Date.parse(RENDERED) - n * 60_000).toISOString();
const live: TurnRunner = { client: "claude", mode: "session", host: "desk", branch: null, permission: null, autostart: false, state: "idle", waitReason: null, stopReason: null, signinCode: null, limitedUntil: null, seenAt: minutesAgo(1), idleSince: null, lastActivity: null };
const facts = (runner: TurnRunner | null, paused = false): RunnerFacts => ({ runner, paused, renderedAt: RENDERED });
const working: Turn = { kind: "theirs", detail: "dev is implementing ITEM-01", activeAt: minutesAgo(5), lastActivity: minutesAgo(5), next: [{ kind: "continue", key: "ITEM-02", line: "Continue the pipeline for ITEM-02: plan — dev writes the plan." }] };
const stalled: Turn = { kind: "theirs", detail: "ITEM-01 is waiting for dev", activeAt: null, lastActivity: minutesAgo(3 * 24 * 60), next: [{ kind: "continue", key: "ITEM-01", line: "Continue the pipeline for ITEM-01: plan — dev writes the plan." }] };

function renderWith(turn: Turn, pathname: string, runner: RunnerFacts | undefined, pause = true, plan?: Plan): string {
  const banner = createElement(TurnBanner, { turn, slug: "alpha", inboxCount: 1, runner, plan, pause: pause ? async (paused: boolean) => ({ success: true as const, data: paused }) : undefined });
  return renderToStaticMarkup(withAppRouterTestContext(createElement(PathnameContext.Provider, { value: pathname }, banner)));
}

it("renders Codex identity, scoped permission, Pause and its own recovery entry in full and compact banners", () => {
  const codex: TurnRunner = { ...live, client: "codex", mode: "resident", branch: "fixture", permission: "scoped" };
  for (const pathname of ["/p/alpha", "/p/alpha/inbox", "/p/alpha/backlog"]) {
    const text = visibleText(renderWith(working, pathname, facts(codex)));
    assert.match(text, /Codex ·/);
    assert.doesNotMatch(text, /Next, in Claude Code/);
  }
  const active = renderWith(working, "/p/alpha", facts(codex));
  assert.match(visibleText(active), /scoped tools/); assert.match(active, />Pause<\/button>/);
  const stopped = visibleText(renderWith(working, "/p/alpha", facts({ ...codex, state: "stopped", stopReason: "error" })));
  assert.match(stopped, /\$harness-background in Codex/); assert.doesNotMatch(stopped, /Start it again in Claude Code/);
});

it("shows a live runner on Board and Inbox in every banner kind, with Pause, and hides the watch line", () => {
  for (const [turn, pathname] of [[working, "/p/alpha"], [working, "/p/alpha/inbox"], [deriveTurn([], { tokenIssued: true, rosterSynced: true }), "/p/alpha"], [{ kind: "none", detail: "Nothing" } as Turn, "/p/alpha"]] as const) {
    const html = renderWith(turn, pathname, facts(live));
    assert.ok(visibleText(html).includes("Runner: watching in Claude Code on desk · checked 1 min ago"), pathname);
    assert.match(html, /<code[^>]*>desk<\/code>/);
    assert.match(html, />Pause<\/button>/);
    assert.doesNotMatch(html, /Or leave|plugin 0\.5\.13/);
  }
});

it("adds the Free line only without a runner row on the Free plan", () => {
  const free = renderWith(working, "/p/alpha", facts(null), true, "free");
  assert.deepEqual(missingUnits([...copyLock("turn-banner-runner-none"), ...copyLock("turn-banner-runner-free")], free), []);
  assert.doesNotMatch(renderWith(working, "/p/alpha", facts(null), true, "pro"), /opens on Pro/);
  assert.doesNotMatch(renderWith(working, "/p/alpha", facts(null)), /opens on Pro/);
  assert.doesNotMatch(renderWith(working, "/p/alpha", facts(live), true, "free"), /opens on Pro/);
  assert.doesNotMatch(renderWith(working, "/p/alpha/backlog", facts(null), true, "free"), /opens on Pro/);
});

it("keeps the watch line without a live runner and adds the version line only without a row", () => {
  const none = renderWith(working, "/p/alpha", facts(null));
  assert.deepEqual(missingUnits([...copyLock("turn-banner-watch"), ...copyLock("turn-banner-runner-none")], none), []);
  assert.doesNotMatch(none, /Runner:|>Pause<|>Resume</);
  const silent = renderWith(working, "/p/alpha", facts({ ...live, seenAt: minutesAgo(5) }));
  assert.ok(visibleText(silent).includes("No signal from the runner on desk for 5 min."));
  assert.deepEqual(missingUnits(copyLock("turn-banner-watch"), silent), []);
  assert.doesNotMatch(silent, /plugin 0\.5\.13/);
  assert.doesNotMatch(renderWith(working, "/p/alpha", undefined), /plugin 0\.5\.13|Runner/);
});

it("offers Resume for a pause even without a runner, and no button without an action", () => {
  const paused = renderWith(working, "/p/alpha", facts(null, true));
  assert.match(paused, /Runner paused — it starts nothing new\./);
  assert.match(paused, />Resume<\/button>/);
  assert.doesNotMatch(renderWith(working, "/p/alpha", facts(live), false), /<button[^>]*>Pause/);
});

it("ends the strip with the short form and no button on other tabs", () => {
  const strip = renderWith(working, "/p/alpha/backlog", facts({ ...live, state: "working" }));
  assert.ok(visibleText(strip).includes("dev is implementing ITEM-01 · Runner: working on desk"));
  assert.match(strip, /<code[^>]*>desk<\/code>/);
  assert.doesNotMatch(strip, />Pause<|Or leave/);
  assert.doesNotMatch(renderWith(working, "/p/alpha/backlog", facts(null)), / · Runner/);
});

it("says the work waits for your session when no runner or recent run moves it", () => {
  const html = renderWith(stalled, "/p/alpha", facts(null));
  const text = visibleText(html);

  assert.match(text, /Waiting for your session/);
  assert.doesNotMatch(text, /Agents are working/);
  assert.doesNotMatch(html, /animate-breathe|<h1[^>]*text-mine/);
  assert.ok(text.includes("Last activity 3 days ago"));
  assert.match(text, /Continue the pipeline for ITEM-01: plan/);
  const strip = visibleText(renderWith(stalled, "/p/alpha/backlog", facts(null)));
  assert.ok(strip.includes("Waiting for your session"));
  assert.ok(strip.includes("ITEM-01 is waiting for dev · last activity 3 days ago"));
});

it("keeps Agents are working with the breathing dot and no last-activity line while a live runner can start work", () => {
  const html = renderWith(stalled, "/p/alpha", facts(live));

  assert.match(visibleText(html), /Agents are working/);
  assert.match(html, /animate-breathe/);
  assert.doesNotMatch(visibleText(html), /Last activity/);
  assert.doesNotMatch(visibleText(renderWith(stalled, "/p/alpha/backlog", facts(live))), /last activity/);
});

it("shows an empty Inbox the one-line strip and keeps the full banner while it has cards", () => {
  const failed: Turn = { kind: "mine", count: 1, detail: "K-2 failed acceptance", why: null, next: [], open: { kind: "item", key: "K-2" } };
  const empty = render(failed, "/p/alpha/inbox", 0);
  assert.doesNotMatch(empty, /<h1/);
  assert.match(empty, /<b[^>]*>Waiting on you<\/b><span[^>]*>K-2 failed acceptance<\/span><a[^>]*href="\/p\/alpha\/items\/K-2"[^>]*>Open K-2 →<\/a>/);
  const quiet = render({ kind: "theirs", detail: "dev is implementing K-1", activeAt: null, lastActivity: null, next: [{ kind: "continue", key: "K-1", line: "Continue the pipeline for K-1." }] }, "/p/alpha/inbox", 0);
  assert.doesNotMatch(quiet, /<h1|Continue the pipeline for K-1/);
  const gate: Turn = { kind: "mine", count: 1, detail: "K-1 is ready for your approval", why: null, next: [], open: { kind: "inbox" } };
  const cards = render(gate, "/p/alpha/inbox", 1);
  assert.match(cards, /<h1[^>]*>Waiting on you<\/h1>/);
  assert.doesNotMatch(cards, /K-1 is ready for your approval|Open inbox/);
  assert.match(render(failed, "/p/alpha", 0), /<h1/);
});
