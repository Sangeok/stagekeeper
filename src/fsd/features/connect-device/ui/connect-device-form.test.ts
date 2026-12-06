import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { copyLock, lockFailure, missingUnits, visibleText } from "@/fsd/shared/lib/copy-lock";
import type { ConnectStep } from "../model/connect-request";
import { ConnectDeviceForm, ConnectDeviceView } from "./connect-device-form";

const request = { name: "desk", os: "linux", requestedAt: "2026-12-06T09:30:59.000Z" };
const view = (current: ConnectStep, pending = false) => renderToStaticMarkup(createElement(ConnectDeviceView, { current, pending, onCode: () => {}, onAnswer: () => {} }));
const alert = (html: string) => html.match(/<p\b[^>]*role="alert"[^>]*>([\s\S]*?)<\/p>/)?.[1];

it("asks for the terminal code first without calling either action", () => {
  const calls: string[] = [];
  const html = renderToStaticMarkup(createElement(ConnectDeviceForm, {
    find: async () => { calls.push("find"); return { ok: true as const, request }; },
    decide: async () => { calls.push("decide"); return { ok: true as const, decision: "allow" as const }; },
  }));

  const input = html.match(/<label[^>]*>[\s\S]*Code from your terminal[\s\S]*?(<input[^>]*>)/)?.[1] ?? "";
  assert.match(input, /name="code"/); assert.match(input, /required=""/);
  assert.match(html, /<button[^>]*type="submit"[^>]*>Continue<\/button>/);
  assert.equal(alert(html), undefined);
  assert.deepEqual(calls, []);
});

it("shows the entered code and who asked, from which OS and when, with Allow and Deny", () => {
  const html = view({ step: "review", code: "KXRT-4821", request, error: null });
  const cells = (tag: string) => [...html.matchAll(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "g"))].map(match => visibleText(match[1]));

  assert.ok(visibleText(html).replace(/\s/g, "").includes("KXRT4821"));
  assert.deepEqual(cells("dt"), ["Device", "OS", "Requested"]);
  assert.deepEqual(cells("dd"), ["desk", "Linux", "2026-12-06 09:30 UTC"]);
  assert.match(html, /<time[^>]*dateTime="2026-12-06T09:30:59.000Z"/);
  assert.match(html, />Allow<\/button>/); assert.match(html, />Deny<\/button>/);
  assert.doesNotMatch(html, /name="code"/);
});

it("shows each failure where the owner can act on it", () => {
  const noMatch = "That code doesn't match a waiting request. Check the code in your terminal.";
  const limited = "Request limit reached. Retry after 42 seconds.";

  assert.equal(visibleText(alert(view({ step: "code", error: noMatch })) ?? ""), noMatch);
  const retry = view({ step: "review", code: "KXRT-4821", request, error: limited });
  assert.equal(alert(retry), limited);
  assert.match(retry, />Allow<\/button>/);
});

it("ends with the result of the answer", () => {
  assert.ok(visibleText(view({ step: "done", decision: "allow" })).includes("Device connected. Return to your terminal."));
  assert.ok(visibleText(view({ step: "done", decision: "deny" })).includes("Request denied. Nothing was connected."));
  assert.doesNotMatch(view({ step: "done", decision: "allow" }), /<button/);
});

it("gives each later step a focus target so the next screen is read out", () => {
  const review = view({ step: "review", code: "KXRT-4821", request, error: null });
  assert.match(review, /<dl[^>]*tabindex="-1"[^>]*>[\s\S]*?desk/);
  assert.match(view({ step: "done", decision: "allow" }), /<p[^>]*role="status"[^>]*tabindex="-1"|<p[^>]*tabindex="-1"[^>]*role="status"/);
});

it("locks pending input while a request is in flight", () => {
  const entry = view({ step: "code", error: null }, true);
  assert.match(entry, /<input[^>]*disabled=""/); assert.match(entry, /<button[^>]*disabled=""[^>]*>Continue/);
  const answering = view({ step: "review", code: "KXRT-4821", request, error: null }, true);
  assert.equal([...answering.matchAll(/<button[^>]*disabled=""/g)].length, 2);
});

it("puts every locked connect line on one of its screens", () => {
  const screens = [
    view({ step: "code", error: "That code doesn't match a waiting request. Check the code in your terminal." }),
    view({ step: "code", error: "That request expired. Run init again to get a new code." }),
    view({ step: "review", code: "KXRT-4821", request, error: "Couldn't confirm the result. Check your terminal before trying again." }),
    view({ step: "done", decision: "allow" }),
    view({ step: "done", decision: "deny" }),
  ].join("");
  const units = copyLock("connect-device").filter(unit => unit !== "Connect a device");

  const missing = missingUnits(units, screens);

  assert.deepEqual(missing, [], lockFailure("connect-device", missing));
});
