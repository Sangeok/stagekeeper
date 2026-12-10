import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ConfirmPanel } from "./confirm-panel";

type PanelProps = ComponentProps<typeof ConfirmPanel>;
const render = (state: Pick<PanelProps, "busy" | "error">) => {
  const props: Omit<PanelProps, "children"> = {
    label: "Remove K-7", title: "Remove K-7 from the backlog?", action: "Remove item", busyAction: "Removing…",
    onConfirm: () => assert.fail("rendering must not confirm"), onCancel: () => assert.fail("rendering must not cancel"), ...state,
  };
  return renderToStaticMarkup(createElement(ConfirmPanel, props as PanelProps, "It leaves the list."));
};

it("asks the question, states the outcome, then offers the risk action before Cancel", () => {
  const html = render({ busy: false });

  assert.match(html, /<section[^>]*aria-label="Remove K-7"/);
  assert.deepEqual(html.replace(/<[^>]+>/g, "\n").split("\n").filter(Boolean), ["Remove K-7 from the backlog?", "It leaves the list.", "Remove item", "Cancel"]);
  assert.match(html, /<button[^>]*class="[^"]*\btext-risk\b[^"]*"[^>]*>Remove item<\/button>/);
  assert.doesNotMatch(html, /role="alert"| disabled=""/);
});

it("locks both buttons and names the work while it runs, and shows a refusal as an alert", () => {
  const busy = render({ busy: true });
  const refused = render({ busy: false, error: "K-7 is open on the board." });

  assert.equal([...busy.matchAll(/<button[^>]* disabled=""/g)].length, 2);
  assert.match(busy, />Removing…<\/button>/);
  assert.match(refused, /<p role="alert"[^>]*>K-7 is open on the board\.<\/p>/);
});
