import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup as renderRaw } from "react-dom/server";
import type { DeviceRow } from "@/fsd/entities/device";
import { SESSION_APPROVALS_PLAN_NOTE } from "@/fsd/features/manage-device";
import { codexInstallCommands, installCommands } from "@/fsd/shared/config/plugin-install";
import { copyLock, lockFailure, missingUnits, visibleText } from "@/fsd/shared/lib/copy-lock";
import { withAppRouterTestContext } from "@/fsd/shared/lib/testing";
import { ConnectedDevicesPage } from "./connected-devices-page";

const render = (element: ReactElement): string => renderRaw(withAppRouterTestContext(element));
const actions = {
  disconnect: async () => assert.fail("rendering must not disconnect"),
  rename: async () => assert.fail("rendering must not rename"),
  setSessionApprovals: async () => assert.fail("rendering must not switch"),
};
const base: DeviceRow = { id: "desk-id", label: "desk", deviceOs: "macos", createdAt: new Date("2026-12-06T00:00:00Z"), lastUsedAt: null, usageTrackingStartedAt: null, sessionApprovals: true };
const devices: DeviceRow[] = [base, { ...base, id: "old-id", label: "old laptop", deviceOs: null, sessionApprovals: false }];
const page = (approvals: "switch" | "hidden", rows = devices) => render(createElement(ConnectedDevicesPage, { ...actions, devices: rows, approvals }));

it("renders every locked Connected devices line across a listed and an empty page", () => {
  const screens = page("switch") + page("switch", []);

  const missing = missingUnits(copyLock("connected-devices"), screens);

  assert.deepEqual(missing, [], lockFailure("connected-devices", missing));
  assert.match(page("switch", []), /<code[^>]*>\/harness:init<\/code>/);
});

it("gives each device a Rename button and a Disconnect button of its own, with no name field and no confirmation before either is pressed", () => {
  const html = page("hidden");

  assert.equal([...html.matchAll(/>Disconnect<\/button>/g)].length, 2);
  assert.equal([...html.matchAll(/>Rename<\/button>/g)].length, 2);
  assert.match(html, /aria-label="Rename desk"/);
  assert.match(html, /aria-label="Rename old laptop"/);
  assert.doesNotMatch(html, /name="label"/);
  assert.doesNotMatch(html, /Save name/);
  for (const label of ["desk", "old laptop"]) assert.match(html, new RegExp(`<button[^>]*aria-label="Disconnect ${label}"[^>]*aria-expanded="false"[^>]*>Disconnect</button>`));
  assert.doesNotMatch(html, /Disconnect device|<form\b[^>]*>\s*<button[^>]*>Disconnect/);
});

it("shows the session approvals switch on Pro and Max and hides it with a plan note on Free", () => {
  const allowed = page("switch");
  assert.equal([...allowed.matchAll(/role="switch"/g)].length, 2);
  assert.ok(!visibleText(allowed).includes(SESSION_APPROVALS_PLAN_NOTE));

  const free = page("hidden");
  assert.doesNotMatch(free, /role="switch"/);
  assert.ok(visibleText(free).includes(SESSION_APPROVALS_PLAN_NOTE));
  assert.equal(SESSION_APPROVALS_PLAN_NOTE, "Session approvals are available on Pro and Max. They let you approve a gate by telling Claude Code or Codex. On Free, approve in the project's Inbox.");
});

it("shows the Claude Code and Codex install commands below the device list, each with a copy button", () => {
  for (const rows of [devices, []]) {
    const html = page("switch", rows);
    const install = html.match(/<section\b[^>]*id="install-the-plugin"[^>]*>([\s\S]*?)<\/section>/);
    assert.ok(install, "the setup steps link to #install-the-plugin");
    const table = html.indexOf("</table>");
    assert.ok(table > -1 && html.indexOf('id="install-the-plugin"') > table, "the install section follows the device list");

    const missing = missingUnits(copyLock("connected-devices-install"), install[1]);
    assert.deepEqual(missing, [], lockFailure("connected-devices-install", missing));
    const copyable = [...install[1].matchAll(/<code[^>]*>([^<]*)<\/code>\s*<button[^>]*>Copy<\/button>/g)].map(([, command]) => command);
    assert.deepEqual(copyable, [...installCommands, ...codexInstallCommands]);
  }
});

it("never says token on the screen", () => {
  for (const approvals of ["switch", "hidden"] as const) {
    for (const rows of [devices, []]) assert.doesNotMatch(visibleText(page(approvals, rows)), /token|hu_/i, approvals);
  }
});
