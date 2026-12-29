import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AFTER_SIGN_IN, authConfigBase, signInDestination } from "./config.base";

const call = (pathname, user, method = "GET", headers = {}) =>
  authConfigBase.callbacks.authorized({ auth: user ? { user } : null, request: { method, headers: new Headers(headers), nextUrl: new URL(`http://h.local${pathname}`) } });

function assertSignInRedirect(response, callbackUrl, status = 307) {
  assert.ok(response instanceof Response);
  assert.equal(response.status, status);
  const location = new URL(response.headers.get("location"));
  assert.equal(location.origin, "http://h.local");
  assert.equal(location.pathname, "/login");
  assert.deepEqual([...location.searchParams], [["callbackUrl", callbackUrl]]);
}

describe("authorized", () => {
  it("keeps every documentation page public before and after sign-in without opening similar prefixes", () => {
    for (const path of ["/docs", "/docs/getting-started", "/docs/automation", "/docs/approval-gates", "/docs/security"]) {
      assert.equal(call(path, null), true, path);
      assert.equal(call(path, { id: "u1" }), true, path);
    }
    for (const path of ["/docs-private", "/docs/security/private", "/docs/getting-started/private", "/docs/unknown"]) {
      assertSignInRedirect(call(path, null), `http://h.local${path}`);
    }
  });
  it("unauthenticated: landing and /login are public", () => {
    assert.equal(call("/", null), true);
    assert.equal(call("/login", null), true);
  });
  it("unauthenticated: everything else is protected — including /projects (the '/' rule is exact, not a prefix)", () => {
    for (const path of ["/projects", "/p/x", "/p/new"]) {
      assertSignInRedirect(call(path, null), `http://h.local${path}`);
    }
  });
  it("authenticated: protected routes and the landing are allowed", () => {
    assert.equal(call("/p/x", { id: "u1" }), true);
    assert.equal(call("/projects", { id: "u1" }), true);
    assert.equal(call("/", { id: "u1" }), true);
  });
  it("unauthenticated: the connect page is protected", () => {
    for (const method of ["GET", "HEAD"]) {
      const response = call("/connect?code=private&callbackUrl=https://outside.test", null, method);
      assertSignInRedirect(response, "/connect");
    }
    assert.equal(call("/connect", { id: "u1" }), true);
    assertSignInRedirect(call("/connect/other", null), "http://h.local/connect/other");
    assertSignInRedirect(call("/settings/devices", null), "http://h.local/settings/devices");
  });
  it("requires a GET to open sign-in after a guest device POST", () => {
    for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
      assertSignInRedirect(call("/connect?from=terminal", null, method), "/connect", 303);
    }
  });
  it("lets a signed-out Server Action request reach the sign-in check inside the action", () => {
    for (const path of ["/projects", "/p/x/pipeline", "/settings/account"]) {
      assert.equal(call(path, null, "POST", { "Next-Action": "fixture" }), true, path);
    }
  });
  it("keeps every other signed-out request to a protected page at the proxy", () => {
    assertSignInRedirect(call("/projects", null, "GET", { "Next-Action": "fixture" }), "http://h.local/projects");
    assertSignInRedirect(call("/projects", null, "POST"), "http://h.local/projects");
    assertSignInRedirect(call("/connect", null, "POST", { "Next-Action": "fixture" }), "/connect", 303);
  });
  it("routes a restricted device request to the account settings without its query", () => {
    for (const [method, status] of [["GET", 307], ["HEAD", 307], ["POST", 303]]) {
      const response = call("/connect?code=private", { id: "u1", restricted: true }, method);
      assert.ok(response instanceof Response);
      assert.equal(response.status, status);
      assert.equal(response.headers.get("location"), "http://h.local/settings/account");
    }
  });
  it("unauthenticated: the sign-in redirect keeps the return address but drops the Polar customer session token", () => {
    const response = call("/billing?checkout_id=ch_1&customer_session_token=fixture-one&customer_session_token=fixture-two", null);
    assertSignInRedirect(response, "http://h.local/billing?checkout_id=ch_1");
    const location = response.headers.get("location");
    assert.ok(!location.includes("fixture-one") && !location.includes("fixture-two"));
    assertSignInRedirect(call("/projects?view=two%20words&keep=~", null), "http://h.local/projects?view=two%20words&keep=~");
    assertSignInRedirect(call("/connect?from=terminal", null), "/connect");
  });
  it("leaves the login page to validate the session before redirecting", () => {
    assert.equal(call("/login", { id: "u1" }), true);
    assert.equal(call("/login", { id: "u1", restricted: true }), true);
    assert.equal(call("/login", null), true);
    assert.equal(AFTER_SIGN_IN, "/projects");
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
