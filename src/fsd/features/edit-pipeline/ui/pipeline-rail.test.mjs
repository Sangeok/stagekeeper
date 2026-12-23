import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PipelineRail } from "./pipeline-rail.tsx";

const props = {
  pipelineId: "default", rules: {}, pipelines: [{ id: "default", name: "Default", isDefault: true, definition: { steps: ["plan", "implement", "accept"], gates: [] }, saved: null, runnable: { nodes: ["plan", "implement", "accept"], gates: [], format: "slots-v1" } }],
  definition: { steps: ["plan", "verify", "implement", "accept", "doc-audit", "scout"], gates: [] },
  plan: "pro", roster: ["dev"], expectedVersion: 0, save: async () => ({ status: "success", pipelineId: "default", version: 1 }),
};

it("ungated edges explain every automatic step including first Plan and repeated slots", () => {
  for (const editable of [true, false]) {
    const definition = { steps: ["plan", "verify", "implement", "accept", "doc-auditor#2", "feature-scout#2"], gates: [] };
    const html = renderToStaticMarkup(createElement(PipelineRail, { ...props, definition, editable }));
    for (const label of ["planning", "verify", "implementing", "accept", "doc audit #2", "discover work #2"]) assert.ok(html.includes(`auto → ${label}`));
    assert.equal(html.includes("+"), editable);
  }
  const html = renderToStaticMarkup(createElement(PipelineRail, { ...props, definition: { steps: ["plan", "implement", "accept"], gates: ["before-accept"] }, editable: false }));
  assert.ok(!html.includes("auto → accept")); assert.match(html, /Gate · you/);
});
it("keeps required labels structural when editing is unavailable", () => {
  const html = renderToStaticMarkup(createElement(PipelineRail, { ...props, editable: false, unavailableReason: "Not selected" }));
  assert.equal([...html.matchAll(/>required<\/span>/g)].length, 3);
  assert.doesNotMatch(html, /<button/);
  assert.match(html, /Not selected/);
});
it("says on hover what each gate card means, on read-only plans too", () => {
  const definition = { steps: ["plan", "implement", "accept"], gates: ["before-plan", "before-implement"] };
  const html = renderToStaticMarkup(createElement(PipelineRail, { ...props, definition, editable: false }));
  const titles = [...html.matchAll(/<div[^>]*\btitle="([^"]*)"[^>]*>(?:(?!<\/div>).)*?Gate · you/gs)].map((m) => m[1]);
  assert.deepEqual(titles, [
    "The item waits here until you press Request plan in the Inbox. Requesting lets dev write a plan. Then continue in your coding client. Nothing changes in the code yet.",
    "The item waits here until you press Approve implementation in the Inbox. Approving lets dev change code. Then continue in your coding client.",
  ]);
});
it("points gates of project work to the Run panel and item gates to the Inbox", () => {
  const definition = { steps: ["discover-work", "assign-work", "plan", "implement", "accept", "discover-work#2"], gates: ["before-discover-work", "before-assign-work", "before-plan", "before-discover-work#2"] };
  const html = renderToStaticMarkup(createElement(PipelineRail, { ...props, definition, editable: false }));
  const titles = [...html.matchAll(/<div[^>]*\btitle="(The [^"]*)"/g)].map((match) => match[1].replaceAll("&#x27;", "'").split(". ")[0]);
  assert.deepEqual(titles, [
    "The run waits here until you press Approve before Discover work in this pipeline's Run panel",
    "The run waits here until you press Approve before Assign work in this pipeline's Run panel",
    "The item waits here until you press Request plan in the Inbox",
    "The item waits here until you press Continue to work discovery in the Inbox",
  ]);
});
it("retains optional Remove and Swap actions on an editable graph", () => {
  const html = renderToStaticMarkup(createElement(PipelineRail, { ...props, editable: true }));
  assert.match(html, />Remove<\/button>/);
  assert.equal([...html.matchAll(/>Swap<\/button>/g)].length, 2);
  assert.match(html, /aria-label="Insert before Verify" aria-expanded="false"/);
  assert.equal([...html.matchAll(/>required<\/span>/g)].length, 3);
});

it("renders a saved fragment's server definition in cursor order without a runnable graph", () => {
  const definition = { steps: ["qa"], gates: ["before-qa"] };
  const html = renderToStaticMarkup(createElement(PipelineRail, { ...props, pipelineId: "fragment", definition, editable: false,
    pipelines: [{ id: "fragment", name: "Check", isDefault: false, saved: { version: 1, createdAt: new Date(0) }, definition: { steps: ["impl-verify"], gates: [] }, runnable: null }] }));
  const text = html.match(/<details[^>]*>([\s\S]*?)<\/details>/)?.[1];
  assert.ok(text);
  assert.match(text, /<li[^>]*>1\. before QA — you<\/li><li[^>]*>2\. QA<\/li>/);
  assert.doesNotMatch(text, /Implementation check/);
});

it("renders the saved expansion error when a referenced pipeline is missing", () => {
  const html = renderToStaticMarkup(createElement(PipelineRail, { ...props, editable: false,
    definition: { steps: ["pipeline:missing"], gates: ["before-pipeline:missing"] } }));
  const text = html.match(/<details[^>]*>([\s\S]*?)<\/details>/)?.[1];
  assert.ok(text);
  assert.match(text, /it uses a pipeline that is archived or missing/);
  assert.match(html, /title="it uses a pipeline that is archived or missing"/);
  assert.doesNotMatch(text, /<ol/);
});

it("reference cards preserve their nested gate summary and readonly navigation without saving during render", () => {
  let saves = 0;
  const definition = { steps: ["plan", "implement", "pipeline:check", "accept"], gates: [] };
  const pipelines = [props.pipelines[0], { id: "check", name: "Check", isDefault: false,
    definition: { steps: ["qa"], gates: ["before-qa"] }, saved: { version: 1, createdAt: new Date(0) }, runnable: null }];
  for (const editable of [true, false]) {
    const html = renderToStaticMarkup(createElement(PipelineRail, { ...props, definition, pipelines, editable,
      save: async () => { saves++; return { status: "stale" }; } }));
    assert.match(html, /role="group" aria-label="Check"/);
    assert.match(html, />1 steps<\/summary>/);
    assert.match(html, /before QA · QA/);
    assert.match(html, /<button[^>]*>Open pipeline<\/button>/);
    assert.doesNotMatch(html, /<button[^>]*\sdisabled=""[^>]*>Open pipeline<\/button>/);
    if (!editable) assert.doesNotMatch(html, />Remove<\/button>/);
  }
  assert.equal(saves, 0);
});

it("renders the automatic-run warning for an ungated runnable graph", () => {
  const html = renderToStaticMarkup(createElement(PipelineRail, { ...props, editable: true,
    definition: { steps: ["plan", "implement", "accept"], gates: [] } }));
  assert.match(html, /No approval gates: these steps continue automatically once the run starts\./);
  assert.doesNotMatch(html, /No gate: plan and implementation start/);
});

it("lists the steps top to bottom in graph order, each after the edge that leads into it", () => {
  const definition = { steps: ["plan", "verify", "implement", "accept"], gates: ["before-implement"] };
  const expected = [
    ["auto → planning", "Plan"],
    ["auto → verify", "Verify"],
    ["Gate · you", "before Implement", "Implement"],
    ["auto → accept", "Accept"],
  ];
  for (const editable of [true, false]) {
    const html = renderToStaticMarkup(createElement(PipelineRail, { ...props, definition, editable }));

    const list = html.match(/<ol aria-label="Pipeline steps"[^>]*>([\s\S]*?)<\/ol>/)?.[1];
    assert.ok(list, "the rail is one ordered list");
    const items = [...list.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((match) => match[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    assert.equal(items.length, expected.length);
    expected.forEach((parts, index) => {
      const positions = parts.map((part) => items[index].indexOf(part));
      assert.ok(positions.every((position) => position >= 0), `step ${index + 1} reads "${items[index]}"`);
      assert.deepEqual([...positions].sort((a, b) => a - b), positions, `step ${index + 1} reads "${items[index]}"`);
    });
  }
});

it("explains a reference gate using the nested entry node even when read-only", () => {
  const definition = { steps: ["plan", "implement", "pipeline:review", "accept"], gates: ["before-pipeline:review"] };
  const pipelines = [props.pipelines[0],
    { id: "review", name: "Review", isDefault: false, definition: { steps: ["pipeline:qa"], gates: [] }, saved: null, runnable: null },
    { id: "qa", name: "QA", isDefault: false, definition: { steps: ["qa"], gates: [] }, saved: null, runnable: null },
  ];
  for (const editable of [true, false]) {
    const html = renderToStaticMarkup(createElement(PipelineRail, { ...props, definition, pipelines, editable }));
    assert.match(html, /title="The item waits here until you press Continue to QA in the Inbox\./);
    assert.match(html, />before Review<\/span>/);
  }
});

it("keeps the Remove action visible but disabled when removing a fragment node would break its parent", () => {
  const definition = { steps: ["plan", "verify"], gates: [] };
  const pipelines = [
    { ...props.pipelines[0], definition: { steps: ["pipeline:part", "implement", "accept"], gates: [] } },
    { id: "part", name: "Planning", isDefault: false, definition, saved: null, runnable: null },
  ];
  const html = renderToStaticMarkup(createElement(PipelineRail, { ...props, pipelineId: "part", definition, pipelines, editable: true }));
  const buttons = html.match(/<button\b[^>]*>Remove<\/button>/g) ?? [];
  assert.equal(buttons.length, 2);
  assert.match(buttons[0], /\sdisabled=""/);
  assert.match(buttons[0], /\stitle="plan can&#x27;t be removed"/);
  assert.doesNotMatch(buttons[1], /\sdisabled=""/);
});
