import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Input, Select } from "./field";

const classesOf = (html: string): string[] => (html.match(/class="([^"]*)"/)?.[1] ?? "").split(" ");

it("renders a native select that takes its props and keeps its options", () => {
  const html = renderToStaticMarkup(createElement(Select, { name: "type", "aria-label": "Type", defaultValue: "fix", disabled: true },
    createElement("option", { value: "feat" }, "feat"), createElement("option", { value: "fix" }, "fix")));
  assert.match(html, /^<select[^>]*><option value="feat">feat<\/option><option value="fix" selected="">fix<\/option><\/select>$/);
  for (const attribute of ['name="type"', 'aria-label="Type"', 'disabled=""']) assert.ok(html.includes(attribute), attribute);
});

it("gives a select the frame of an input and leaves its width to the caller", () => {
  const input = classesOf(renderToStaticMarkup(createElement(Input)));
  const select = classesOf(renderToStaticMarkup(createElement(Select)));
  assert.deepEqual(input.filter(name => !select.includes(name)).sort(), ["placeholder:text-quiet", "w-full"]);
  assert.deepEqual(select.filter(name => !input.includes(name)), []);
  assert.ok(classesOf(renderToStaticMarkup(createElement(Select, { className: "self-start" }))).includes("self-start"));
});
