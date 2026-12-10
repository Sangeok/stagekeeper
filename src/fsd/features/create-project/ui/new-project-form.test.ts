import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { copyLock, lockFailure, missingUnits, visibleText } from "@/fsd/shared/lib/copy-lock";
import { NewProjectAtCap } from "./new-project-at-cap";
import { NewProjectForm, ProjectRegistrationResult, formMode } from "./new-project-form";
import { toCreateProjectState } from "../model/create-project-result";

it("keeps the URL input while typing, even once a repository parses", () => {
  assert.equal(formMode(true, false), "manual");
  assert.equal(formMode(true, true), "manual");
  assert.equal(formMode(false, true), "chosen");
  assert.equal(formMode(false, false), "picker");
});

it("renders different copy for empty success and failure while preserving URL entry", () => {
  const render = (repoLoadFailed: boolean) => renderToStaticMarkup(createElement(NewProjectForm, {
    action: async () => ({ status: "idle" as const }), defaultOwner: "user", repos: [], repoLoadFailed,
  }));
  assert.match(render(false), /No public repositories found\. Paste a URL\./);
  assert.doesNotMatch(render(false), /load your repositories/);
  assert.match(render(true), /load your repositories\. Paste a URL\./);
  for (const failed of [false, true]) assert.match(render(failed), /Repository URL/);
});

it("keeps the connected picker and explicit paste action when the public list fails", () => {
  const html = renderToStaticMarkup(createElement(NewProjectForm, {
    action: async () => ({ status: "idle" as const }), defaultOwner: "user", repos: [], repoLoadFailed: true,
    picker: { userKey: "user", connection: { available: true, status: "connected", revision: 3, notice: null } },
  }));
  assert.match(html, /Manage repository access/);
  assert.match(html, /Paste a repository URL/);
  assert.doesNotMatch(html, /Couldn't load your repositories/);
});

it("renders actual stored identity and points a created project to init and the browser connection", () => {
  for (const result of [{ status: "created", slug: "stored", projectId: "p" }, { status: "existing", slug: "preserved", projectId: "p" }, { status: "disconnected", slug: "preserved", reason: "disconnected" }] as const) {
    const state = toCreateProjectState(result);
    if (state.status !== "created" && state.status !== "existing" && state.status !== "disconnected") throw new Error("Unexpected registration state");
    const html = renderToStaticMarkup(createElement(ProjectRegistrationResult, { state }));
    assert.match(html, new RegExp(`<a[^>]*href="/p/${result.slug}"[^>]*>Open /p/${result.slug}</a>`));
    assert.doesNotMatch(visibleText(html), /HARNESS_TOKEN|hu_|hs_|ho_|token|server address/i);
    if (result.status === "created") {
      assert.match(html, /Project created/);
      assert.match(html, /<code[^>]*>\/harness:init<\/code>/); assert.match(html, /<code[^>]*>\$harness-init<\/code>/);
      const missing = missingUnits(copyLock("project-created"), html);
      assert.deepEqual(missing, [], lockFailure("project-created", missing));
      const steps = [...html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map(([, step]) => step);
      assert.equal(steps.length, 3);
      assert.ok(visibleText(steps[0]!).startsWith("Open the repository in Claude Code or Codex and run:"));
      const commands = [...steps[0]!.matchAll(/<dt[^>]*>([^<]*)<\/dt><dd[^>]*><code[^>]*>([^<]*)<\/code><button[^>]*>Copy<\/button>/g)].map(([, client, command]) => [client, command]);
      assert.deepEqual(commands, [["Claude Code", "/harness:init"], ["Codex", "$harness-init"]]);
      assert.deepEqual(steps.slice(1).map(visibleText), ["Connect this computer when your browser opens.", "Run the pipeline."]);
      const [install] = copyLock("plugin-install-link");
      assert.match(html, new RegExp(`<a[^>]*href="/settings/devices#install-the-plugin"[^>]*>${install}</a>`));
    } else assert.doesNotMatch(html, /Project created|Connect this computer|Install the plugin/);
    if (result.status === "existing") assert.match(html, /Use the existing project\./);
    if (result.status === "disconnected") assert.match(html, /Reconnect repository/);
  }
});

it("says why no project can be added at the cap and offers nothing to press but the way out", () => {
  const full = renderToStaticMarkup(createElement(NewProjectAtCap, { summary: { line: "5 of 5 repositories connected on the Pro plan.", full: true, over: false } }));
  const over = renderToStaticMarkup(createElement(NewProjectAtCap, { summary: { line: "5 repositories connected. The Free plan allows 1.", full: true, over: true } }));

  assert.ok(visibleText(full).includes("5 of 5 repositories connected on the Pro plan."));
  assert.match(full, /To connect another, disconnect one or <a[^>]*href="\/billing"[^>]*>compare plans<\/a>\./);
  assert.ok(visibleText(over).includes("A new repository needs a free slot, so disconnect the ones you no longer need."));
  assert.doesNotMatch(over, /compare plans/);
  for (const html of [full, over]) {
    assert.match(html, /<input[^>]* disabled=""/);
    assert.match(html, /<button[^>]* disabled=""[^>]*>Create project<\/button>/);
    assert.doesNotMatch(html, /<form\b|bg-mine|project cap reached/);
  }
});
