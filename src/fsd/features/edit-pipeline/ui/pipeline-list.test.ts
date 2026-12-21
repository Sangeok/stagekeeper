import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { withAppRouterTestContext } from "@/fsd/shared/lib/testing";
import { PipelineList } from "./pipeline-list";

it("opens a browsable catalog without mounting an editor or exposing routing dropdowns", () => {

  const success = async () => ({ success: true as const, data: null });
  for (const editable of [true, false]) {
    const html = renderToStaticMarkup(withAppRouterTestContext(createElement(PipelineList, {
      projectId: "p", pipelines: [{ id: "default_p", name: "Default", isDefault: true, definition: { steps: ["plan", "implement", "accept"], gates: ["before-plan"] }, saved: null,
        runnable: { nodes: ["plan", "implement", "accept"], gates: ["before-plan"], format: "slots-v1" } }], rules: {}, now: new Date(), plan: editable ? "pro" : "free", roster: ["dev"], editable,
      save: async () => ({ status: "stale" as const }), actions: { archive: success, rename: success, setDefault: success, setRule: success },
    })));
    assert.match(html, /All pipelines/); assert.match(html, /Plan → Implement → Accept/);
    assert.match(html, /Search by name or step/);
    assert.equal(html.includes('>New pipeline</button>'), editable);
    assert.doesNotMatch(html, /Pipeline editor|>Rename<|>Archive<|Runs items|Used inside/);
    assert.doesNotMatch(html, /<select\b|aria-label="Pipeline routing"/);
    assert.match(html, /Default selection:/);
    assert.match(html, />Run rules<\/button>/);
  }
});

it("opens an editor with Rename beside Run, offers Archive on every pipeline but the default, and has no switcher or More menu", () => {
  const success = async () => ({ success: true as const, data: null });
  const pipeline = (id: string, name: string, isDefault: boolean) => ({ id, name, isDefault, definition: { steps: ["plan", "implement", "accept"], gates: [] }, saved: null,
    runnable: { nodes: ["plan", "implement", "accept"], gates: [], format: "slots-v1" } });
  const editor = (id: string, editable = true) => renderToStaticMarkup(withAppRouterTestContext(createElement(SearchParamsContext.Provider, { value: new URLSearchParams({ pipeline: id }) },
    createElement(PipelineList, { projectId: "p", pipelines: [pipeline("default_p", "Default", true), pipeline("hotfix", "Hotfix", false)], rules: {}, now: new Date(), plan: "pro", roster: ["dev"], editable,
      save: async () => ({ status: "stale" as const }), actions: { archive: success, rename: success, setDefault: success, setRule: success } }))));

  const hotfix = editor("hotfix"), standard = editor("default_p");

  for (const html of [hotfix, standard]) {
    assert.match(html, /aria-label="Pipeline editor"/);
    assert.match(html, />← All pipelines<\/button>/);
    assert.match(html, />Rename<\/button>/);
    assert.doesNotMatch(html, /Switch pipeline|More actions for|>More<|shadow-/);
    assert.doesNotMatch(html, /Archive pipeline/);
  }
  assert.match(hotfix, /<button[^>]*aria-expanded="false"[^>]*>Archive<\/button>/);
  assert.doesNotMatch(standard, />Archive</);
  assert.doesNotMatch(editor("hotfix", false), />Rename<|>Archive</);
});

it("renders the project catalog from summaries without assembling editor definitions", () => {
  const success = async () => ({ success: true as const, data: null });
  const html = renderToStaticMarkup(withAppRouterTestContext(createElement(PipelineList, {
    projectId: "p", catalog: [{ id: "default_p", name: "Default", isDefault: true, nodes: ["plan", "implement", "accept"], runnable: true }],
    loadEditor: async () => { assert.fail("Browsing must not read the editor scope"); },
    rules: {}, now: new Date(), plan: "pro", roster: [], editable: true,
    save: async () => ({ status: "stale" as const }), actions: { archive: success, rename: success, setDefault: success, setRule: success },
  })));
  assert.match(html, /Plan → Implement → Accept/);
  assert.doesNotMatch(html, /Pipeline editor/);
});
