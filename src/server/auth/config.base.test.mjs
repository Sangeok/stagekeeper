import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AFTER_SIGN_IN, authConfigBase, signInDestination } from "./config.base";

const call = (pathname, user, method = "GET") =>
  authConfigBase.callbacks.authorized({ auth: user ? { user } : null, request: { method, nextUrl: new URL(`http://h.local${pathname}`) } });

describe("authorized", () => {
  it("keeps every documentation page public before and after sign-in without opening similar prefixes", () => {
    for (const path of ["/docs", "/docs/getting-started", "/docs/automation", "/docs/approval-gates", "/docs/security"]) {
      assert.equal(call(path, null), true, path);
      assert.equal(call(path, { id: "u1" }), true, path);
    }
    for (const path of ["/docs-private", "/docs/security/private", "/docs/getting-started/private", "/docs/unknown"]) {
      assert.equal(call(path, null), false, path);
    }
  });
  it("unauthenticated: landing and /login are public", () => {
    assert.equal(call("/", null), true);
    assert.equal(call("/login", null), true);
  });
  it("unauthenticated: everything else is protected — including /projects (the '/' rule is exact, not a prefix)", () => {
    assert.equal(call("/projects", null), false);
    assert.equal(call("/p/x", null), false);
    assert.equal(call("/p/new", null), false);
  });
  it("authenticated: protected routes and the landing are allowed", () => {
    assert.equal(call("/p/x", { id: "u1" }), true);
    assert.equal(call("/projects", { id: "u1" }), true);
    assert.equal(call("/", { id: "u1" }), true);
  });
  it("unauthenticated: the connect page is protected", () => {
    const response = call("/connect?code=keep-private&callbackUrl=https://evil.test", null);
    assert.ok(response instanceof Response);
    assert.equal(response.status, 307);
    const location = new URL(response.headers.get("location"));
    assert.equal(location.pathname, "/login");
    assert.deepEqual([...location.searchParams], [["callbackUrl", "/connect"]]);
    assert.equal(call("/connect", { id: "u1" }), true);
    assert.equal(call("/connect/other", null), false);
    assert.equal(call("/settings/devices", null), false);
  });
  it("requires a GET to open sign-in after a guest device POST", () => {
    const response = call("/connect", null, "POST");
    assert.ok(response instanceof Response);
    assert.equal(response.status, 303);
    assert.equal(new URL(response.headers.get("location")).searchParams.get("callbackUrl"), "/connect");
  });
  it("leaves the login page to validate the session before redirecting", () => {
    assert.equal(call("/login", { id: "u1" }), true);
    assert.equal(call("/login", null), true);
  });
});

describe("signInDestination", () => {
  const origin = "https://stagekeeper.test";

  it("returns to the connect page when sign-in started there on this origin", () => {
    for (const callbackUrl of ["https://stagekeeper.test/connect", "/connect", "https://stagekeeper.test/connect?from=terminal"]) {
      assert.equal(signInDestination(callbackUrl, origin), "/connect", callbackUrl);
    }
  });

  it("sends every other callback to the project list", () => {
    for (const callbackUrl of [
      undefined, ["/connect", "/connect"], "", "not a url ::", "/projects", "https://stagekeeper.test/projects",
      "https://evil.test/connect", "//evil.test/connect", "http://stagekeeper.test/connect", "https://stagekeeper.test:8443/connect",
      "/connect/extra", "/connectx", "/Connect", "javascript:alert(1)//connect",
    ]) {
      assert.equal(signInDestination(callbackUrl, origin), AFTER_SIGN_IN, String(callbackUrl));
    }
  });
});
