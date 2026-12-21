import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ServiceGuidanceSnapshot } from "../model/guidance";
import { ServiceGuidanceContent } from "./service-guidance";

const startsAt = "2026-12-13T23:00:01.102Z";
const endsAt = "2026-12-14T00:00:04.305Z";
const fixture = {
  version: 1, surface: "projects", projectGuide: true, asOf: "2026-12-13T22:00:00.000Z", nextChangeAt: startsAt,
  notice: { kind: "maintenance", title: "A".repeat(72), message: "B".repeat(280), state: "upcoming", startsAt, endsAt },
} satisfies ServiceGuidanceSnapshot;
const render = (snapshot: ServiceGuidanceSnapshot | null) => renderToStaticMarkup(createElement(ServiceGuidanceContent, { snapshot }));

it("shows UTC dates with seconds, the original dateTime values and wrapping for long notice strings", () => {
  const html = render(fixture);
  assert.match(html, /Scheduled maintenance/);
  assert.match(html, /dateTime="2026-12-13T23:00:01\.102Z">2026-12-13 23:00:01/);
  assert.match(html, /dateTime="2026-12-14T00:00:04\.305Z">2026-12-14 00:00:04<\/time> UTC/);
  assert.match(html, /<h2[^>]*overflow-wrap:anywhere[^>]*>A{72}<\/h2>/);
  assert.match(html, /<p[^>]*overflow-wrap:anywhere[^>]*>B{280}<\/p>/);
  assert.match(html, /href="\/docs\/getting-started"[^>]*>Read the getting started guide<\/a>/);
  assert.doesNotMatch(html, /autofocus/i);
});

it("renders maintenance and announcements as plain text and never interprets a notice as a link", () => {
  const live = render({ ...fixture, surface: "devices", projectGuide: false, asOf: startsAt, nextChangeAt: endsAt,
    notice: { ...fixture.notice, state: "live", title: "<script>unsafe</script>", message: "https://outside.test" } });
  assert.match(live, /Maintenance in progress/);
  assert.match(live, /&lt;script&gt;unsafe&lt;\/script&gt;/);
  assert.doesNotMatch(live, /<script>|href=|<a\b/);
  const announcement = render({ ...fixture, asOf: startsAt, nextChangeAt: endsAt, notice: { ...fixture.notice, kind: "announcement", state: "live" } });
  assert.match(announcement, /Service update/);
  assert.match(announcement, /Until <time/);
  assert.equal(render(null), "");
});
