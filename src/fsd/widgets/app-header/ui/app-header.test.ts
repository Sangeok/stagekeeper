import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppHeader } from "./app-header";
import { BrandHeader } from "./brand-header";

it("links Devices to the Connected devices page", () => {
  const html = renderToStaticMarkup(createElement(AppHeader, { login: "owner" }));

  assert.match(html, /<a[^>]*href="\/settings\/devices"[^>]*>Devices<\/a>/);
  assert.doesNotMatch(html, /settings\/tokens|>Tokens</);
});

it("links restricted members to Account and Plan without project or device navigation", () => {
  const html = renderToStaticMarkup(createElement(AppHeader, {
    login: "owner", restricted: true, plan: "pro", project: { slug: "demo", name: "Demo shop" },
  }));
  assert.match(html, /href="\/settings\/account"[^>]*>Stagekeeper<\/a>/);
  assert.match(html, /href="\/billing"[^>]*>Pro<\/a>/);
  assert.doesNotMatch(html, /Demo shop|href="\/(?:projects|settings\/devices)"/);
});

it("links the GitHub login to the Account page", () => {
  const html = renderToStaticMarkup(createElement(AppHeader, { login: "owner" }));

  assert.match(html, /<a[^>]*href="\/settings\/account"[^>]*>owner<\/a>/);
});

it("marks the current project first in the switcher and keeps each name on one line", () => {
  const long = "An unusually long project name that keeps going";
  const html = renderToStaticMarkup(createElement(AppHeader, { login: "owner", project: { slug: "demo", name: "Demo shop" },
    projects: [{ slug: "demo", name: "Demo shop" }, { slug: "long", name: long }] }));
  const menu = html.slice(html.indexOf("<ul"));

  assert.match(menu, /^<ul[^>]*><li aria-current="true"[^>]*><span title="Demo shop"[^>]*>Demo shop<\/span><span[^>]*>Current<\/span><\/li>/);
  assert.doesNotMatch(menu, /href="\/p\/demo"/);
  assert.match(menu, new RegExp(`<a title="${long}" class="[^"]*truncate[^"]*" href="/p/long"`));
});

it("keeps only the name, linked to the projects list, when no account data can be shown", () => {
  const html = renderToStaticMarkup(createElement(BrandHeader));

  assert.deepEqual([...html.matchAll(/<a[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(([, href, text]) => [href, text]), [["/projects", "Stagekeeper"]]);
});
