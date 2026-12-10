import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { copyLock, lockFailure, missingUnits, visibleText } from "@/fsd/shared/lib/copy-lock";
import { LANDING_DESCRIPTION, LANDING_INTRO, LANDING_TITLE } from "../model/landing-copy";
import { LANDING_CLIPS, clipPosterUrl, clipVideoUrl } from "../model/landing-clips";
import { LandingPage } from "./landing-page";
import { gateActionLabel, gateActionHint } from "@/fsd/entities/pipeline";

it("the landing demo card shows the product lines product-copy.md §16 locks", () => {
  const html = renderToStaticMarkup(createElement(LandingPage, { signedIn: false, signInAction: async () => {} }));
  const missing = missingUnits(copyLock("landing-demo"), html);
  assert.deepEqual(missing, [], lockFailure("landing-demo", missing));
  assert.ok(html.includes(gateActionLabel("before-implement")));
  assert.ok(html.includes(gateActionHint("before-implement")));
});

it("the document title and description are the lines product-copy.md §16 locks", () => {
  assert.deepEqual([LANDING_TITLE, LANDING_DESCRIPTION], copyLock("landing-meta"));
});

it("shows the documented landing copy and setup link in both sign-in states", () => {
  for (const signedIn of [false, true]) {
    const html = renderToStaticMarkup(createElement(LandingPage, { signedIn, signInAction: async () => {} }));
    assert.ok(visibleText(html).includes(LANDING_INTRO));
    for (const lock of ["landing-intro", "landing-workflow"]) {
      const missing = missingUnits(copyLock(lock), html);
      assert.deepEqual(missing, [], lockFailure(lock, missing));
    }
    assert.equal([...html.matchAll(/href="\/docs"/g)].length, 2);
    assert.match(html, /<a\b[^>]*href="\/docs\/getting-started"[^>]*>View setup guide<\/a>/);
    assert.ok(visibleText(html).includes(signedIn ? "Open projects" : "Continue with GitHub"));
  }
});

it("shows the product recordings with the copy product-copy.md §16 locks, each line once", () => {
  const html = renderToStaticMarkup(createElement(LandingPage, { signedIn: false, signInAction: async () => {} }));
  const missing = missingUnits(copyLock("landing-clips"), html);
  assert.deepEqual(missing, [], lockFailure("landing-clips", missing));
  const text = visibleText(html);
  for (const clip of LANDING_CLIPS) {
    assert.equal(text.split(clip.title).length - 1, 1, clip.title);
    assert.equal(text.split(clip.body).length - 1, 1, clip.body);
  }
});

it("renders each recording as a muted video that waits behind its poster and has its own play button", () => {
  const html = renderToStaticMarkup(createElement(LandingPage, { signedIn: false, signInAction: async () => {} }));
  const videos = [...html.matchAll(/<video\b[^>]*>/g)].map(([tag]) => tag);
  assert.equal(videos.length, 4);
  videos.forEach((tag, index) => {
    const clip = LANDING_CLIPS[index];
    assert.ok(tag.includes(`src="${clipVideoUrl(clip)}"`), tag);
    assert.ok(tag.includes(`poster="${clipPosterUrl(clip)}"`), tag);
    assert.ok(tag.includes(`aria-label="${clip.label}"`), tag);
    assert.match(tag, /\bpreload="none"/);
    assert.match(tag, /\bmuted\b/);
    assert.match(tag, /\bplaysInline\b/i);
    assert.doesNotMatch(tag, /\bautoplay\b/i);
    assert.doesNotMatch(tag, /\bcontrols\b/i);
  });
  assert.equal([...html.matchAll(/<button\b[^>]*aria-label="Play the demo"/g)].length, 4);
});

it("repeats the start actions above the footer in both sign-in states", () => {
  for (const signedIn of [false, true]) {
    const html = renderToStaticMarkup(createElement(LandingPage, { signedIn, signInAction: async () => {} }));
    const closing = html.slice(html.lastIndexOf("<section"));
    const text = visibleText(closing);
    assert.ok(text.includes("Connect a GitHub repository and install the Claude Code plugin to start."));
    assert.ok(text.includes(signedIn ? "Open projects" : "Continue with GitHub"));
    assert.match(closing, /<a\b[^>]*href="\/docs\/getting-started"[^>]*>View setup guide<\/a>/);
  }
});
