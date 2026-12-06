import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StepRail, type StepRailStep } from "./step-rail";

const render = (steps: StepRailStep[]) => renderToStaticMarkup(createElement(StepRail, { steps, label: "Steps", size: "sm" }));
const items = (html: string) => [...html.matchAll(/<li[^>]*>(.*?)<\/li>/g)].map(match => match[0]);
const step = (key: string, state?: StepRailStep["state"], you?: boolean): StepRailStep => ({ key, label: key.toUpperCase(), ...(you ? { you } : {}), ...(state ? { state } : {}) });

it("marks the current step for assistive tech and keeps blue for a gate the person is waiting at", () => {
  const html = render([step("plan", "done"), step("before-implement", "current", true), step("implement", "upcoming"), step("before-accept", "upcoming", true)]);
  const rows = items(html);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map(row => row.includes('aria-current="step"')), [false, true, false, false]);
  assert.ok(rows[0].includes("✓"));
  assert.ok(rows[1].includes("bg-mine") && rows[1].includes("text-mine"));
  assert.ok(!rows[3].includes("bg-mine") && !rows[3].includes("text-mine"));
  assert.ok(rows[3].includes(">you<"));
});

it("never colors an agent's current step or a gate that is not waiting", () => {
  const html = render([step("before-plan", "done", true), step("plan", "current"), step("before-implement", "upcoming", true)]);
  assert.ok(!html.includes("mine"));
  assert.equal(html.split('aria-current="step"').length - 1, 1);
});

it("shows a closed run's last step without filling it", () => {
  const rows = items(render([step("plan", "done"), step("implement", "stopped"), step("accept", "upcoming")]));
  assert.ok(!rows.some(row => row.includes('aria-current="step"')));
  assert.ok(!rows[1].includes("bg-ink"));
});

it("lies in a row from md only up to eight steps", () => {
  const eight = Array.from({ length: 8 }, (_, index) => step(`s${index}`, "upcoming"));
  assert.match(render(eight), /<ol[^>]*md:flex-row/);
  assert.doesNotMatch(render([...eight, step("s8", "upcoming")]), /md:flex-row/);
});

it("draws an illustration without states with every gate blue, as the landing workflow does", () => {
  const html = renderToStaticMarkup(createElement(StepRail, { steps: [step("proposed"), step("requested", undefined, true), step("plan")], label: "Workflow" }));
  assert.equal(items(html).filter(row => row.includes("bg-mine")).length, 1);
  assert.ok(!html.includes("aria-current"));
  assert.ok(!html.includes("✓"));
});
