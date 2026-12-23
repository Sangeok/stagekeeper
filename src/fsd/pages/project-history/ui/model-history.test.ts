import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { visibleText } from "@/fsd/shared/lib/copy-lock";
import { withAppRouterTestContext } from "@/fsd/shared/lib/testing";
import { ModelHistory } from "./model-history";

type Page = ComponentProps<typeof ModelHistory>["page"];
const retry = async () => assert.fail("rendering must not retry");
const row = (id: string, fields: Partial<Page["rows"][number]> = {}): Page["rows"][number] => ({
  id, runId: "run-" + id, itemKey: "K-1", createdAt: "2026-12-10T09:08:41.000Z", slot: "plan", actor: "dev", host: "macbook-pro", client: "claude",
  requestedModel: "claude-opus-5-5", observedModel: "claude-opus-5-5", state: "done", reason: null, revision: 1, ...fields,
});
const render = (page: Page, canWrite = true) => renderToStaticMarkup(withAppRouterTestContext(createElement(ModelHistory, { slug: "sample", page, retry, canWrite })));
const items = (html: string) => [...html.matchAll(/<li\b[\s\S]*?<\/li>/g)].map(([item]) => item);

it("lists each model execution as one row with its work, role, client, host, models, UTC minute and state", () => {
  const html = render({ next: null, rows: [
    row("a", { itemKey: "K-4", slot: "accept", actor: "pm", requestedModel: "claude-sonnet-5-5", observedModel: "claude-haiku-5-5", state: "uncertain", reason: "The client reported a different model than requested." }),
    row("b", { itemKey: null, requestedModel: null, observedModel: null, state: "reserved" }),
  ] });

  const [first, second, ...rest] = items(html).map(visibleText);
  assert.deepEqual(rest, []);
  for (const expected of ["K-4", "accept · pm", "claude · macbook-pro · claude-sonnet-5-5 → claude-haiku-5-5 · 2026-12-10 09:08", "Uncertain", "The client reported a different model than requested."]) assert.ok(first!.includes(expected), expected);
  for (const expected of ["run-b", "plan · dev", "Client default → Unconfirmed", "Reserved"]) assert.ok(second!.includes(expected), expected);
  assert.doesNotMatch(html, /<table\b/);
});

it("offers Retry as a submit button with a model field on a failed execution only", () => {
  const [failed, done] = items(render({ next: null, rows: [row("failed", { state: "failed", reason: "The selected role stopped before completing the step." }), row("done")] }));

  assert.match(failed!, /<form\b/);
  assert.match(failed!, /<input\b[^>]*aria-label="Model for this retry"/);
  assert.match(failed!, /<button\b[^>]*type="submit"[^>]*>Retry<\/button>/);
  assert.doesNotMatch(done!, /<form\b|Retry/);
});

it("keeps a failed execution and its reason readable without Retry on a read-only project", () => {
  const html = render({ next: null, rows: [row("failed", { state: "failed", reason: "The selected role stopped before completing the step." })] }, false);

  assert.match(visibleText(html), /Failed.*The selected role stopped before completing the step\./);
  assert.doesNotMatch(html, /<form\b|Retry/);
});

it("keeps the History heading, marks Models as the current view, and pages with the cursor", () => {
  const empty = render({ next: null, rows: [] });
  const paged = render({ next: "2026-12-10T08:18:00.000Z.11111111-1111-4111-8111-111111111111", rows: [row("a")] });

  assert.match(empty, /<h1[^>]*>History<\/h1>/);
  const views = [...empty.matchAll(/<a ([^>]*)>([^<]*)<\/a>/g)].map(([, attributes, label]) => ({
    label, href: /href="([^"]*)"/.exec(attributes!)?.[1], current: /aria-current="page"/.test(attributes!),
  }));
  assert.deepEqual(views, [
    { label: "Items", href: "/p/sample/history", current: false },
    { label: "Events", href: "/p/sample/history?mode=events", current: false },
    { label: "Models", href: "/p/sample/history?mode=models", current: true },
  ]);
  assert.ok(empty.includes("No model executions recorded."));
  assert.doesNotMatch(empty, /Older model executions/);
  assert.match(paged, /<a [^>]*href="\/p\/sample\/history\?mode=models&amp;before=2026-12-10T08%3A18%3A00\.000Z\.11111111-1111-4111-8111-111111111111"[^>]*>Older model executions →<\/a>/);
});
