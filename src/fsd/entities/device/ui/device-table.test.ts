import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { visibleText } from "@/fsd/shared/lib/copy-lock";
import type { DeviceRow } from "../model/device-row";
import { DeviceTable } from "./device-table";

const row = (id: string, fields: Partial<DeviceRow> = {}): DeviceRow => ({ id, label: id, deviceOs: "macos", createdAt: new Date("2026-10-03T23:00:00-02:00"), lastUsedAt: null, usageTrackingStartedAt: null, sessionApprovals: false, ...fields });
const setSessionApprovals = async () => {};
const render = (devices: DeviceRow[], approvals: "switch" | "hidden") => renderToStaticMarkup(createElement(DeviceTable, {
  devices, empty: "nothing yet", approvals, setSessionApprovals,
  renderName: device => `name:${device.label}`, renderDisconnect: device => `disconnect:${device.id}`,
}));
const headers = (html: string) => [...html.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map(([, text]) => visibleText(text));
const switches = (html: string) => [...html.matchAll(/<button\b[^>]*role="switch"[^>]*>/g)].map(([button]) => button);

it("lists each device with its name, OS, connection day, last use and its own disconnect slot", () => {
  const devices = [row("desk", { lastUsedAt: new Date("2026-10-04T03:04:59Z") }), row("old", { deviceOs: null, usageTrackingStartedAt: new Date() })];
  const before = structuredClone(devices);

  const html = render(devices, "hidden");

  assert.deepEqual(headers(html), ["Device", "OS", "Connected", "Last used", ""]);
  const text = visibleText(html);
  for (const expected of ["name:desk", "macOS", "2026-10-04", "2026-10-04 03:04 UTC", "disconnect:desk", "name:old", "—", "Never used", "disconnect:old"]) assert.ok(text.includes(expected), expected);
  assert.doesNotMatch(text, /Expires|Status|Reference|user:/);
  assert.deepEqual(devices, before);
});

it("puts a Session approvals switch on every row that submits the opposite of its saved value", () => {
  const html = render([row("on", { sessionApprovals: true }), row("off")], "switch");

  assert.deepEqual(headers(html), ["Device", "OS", "Connected", "Last used", "Session approvals", ""]);
  const [on, off, ...rest] = switches(html);
  assert.deepEqual(rest, []);
  assert.match(on!, /aria-checked="true"/); assert.match(on!, /aria-label="Session approvals for on"/);
  assert.match(off!, /aria-checked="false"/); assert.match(off!, /aria-label="Session approvals for off"/);
  const forms = [...html.matchAll(/<form\b[\s\S]*?<\/form>/g)].map(([form]) => form);
  assert.match(forms[0]!, /name="tokenId" value="on"/); assert.match(forms[0]!, /name="enabled" value="false"/);
  assert.match(forms[1]!, /name="tokenId" value="off"/); assert.match(forms[1]!, /name="enabled" value="true"/);
});

it("hides the switch and its column when session approvals are not available", () => {
  const html = render([row("on", { sessionApprovals: true })], "hidden");

  assert.deepEqual(switches(html), []);
  assert.doesNotMatch(html, /Session approvals/);
});

it("shows the supplied empty copy across every column", () => {
  for (const [approvals, columns] of [["hidden", 5], ["switch", 6]] as const) {
    const html = render([], approvals);
    assert.ok(html.includes("nothing yet"), approvals);
    assert.match(html, new RegExp(`col[Ss]pan="${columns}"`), approvals);
  }
});
