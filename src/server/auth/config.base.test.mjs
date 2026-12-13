import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AFTER_SIGN_IN, authConfigBase, signInDestination } from "./config.base";

const redirectsToSignIn = (result) => result instanceof Response && new URL(result.headers.get("location")).pathname === "/login";
const call = (pathname, user) =>
  authConfigBase.callbacks.authorized({ auth: user ? { user } : null, request: { nextUrl: new URL(`http://h.local${pathname}`) } });

describe("authorized", () => {
  it("keeps every documentation page public before and after sign-in without opening similar prefixes", () => {
    for (const path of ["/docs", "/docs/getting-started", "/docs/automation", "/docs/approval-gates", "/docs/security"]) {
      assert.equal(call(path, null), true, path);
      assert.equal(call(path, { id: "u1" }), true, path);
    }
    for (const path of ["/docs-private", "/docs/security/private", "/docs/getting-started/private", "/docs/unknown"]) {
      assert.ok(redirectsToSignIn(call(path, null)), path);
    }
  });
  it("unauthenticated: landing and /login are public", () => {
    assert.equal(call("/", null), true);
    assert.equal(call("/login", null), true);
  });
  it("unauthenticated: everything else is protected — including /projects (the '/' rule is exact, not a prefix)", () => {
    assert.ok(redirectsToSignIn(call("/projects", null)), "/projects");
    assert.ok(redirectsToSignIn(call("/p/x", null)), "/p/x");
    assert.ok(redirectsToSignIn(call("/p/new", null)), "/p/new");
  });
  it("authenticated: protected routes and the landing are allowed", () => {
    assert.equal(call("/p/x", { id: "u1" }), true);
    assert.equal(call("/projects", { id: "u1" }), true);
    assert.equal(call("/", { id: "u1" }), true);
  });
  it("unauthenticated: the connect page is protected", () => {
    assert.ok(redirectsToSignIn(call("/connect", null)), "/connect");
    assert.ok(redirectsToSignIn(call("/settings/devices", null)), "/settings/devices");
  });
  it("unauthenticated: the sign-in redirect keeps the return address but drops the Polar customer session token", () => {
    const r = call("/billing?checkout_id=ch_1&customer_session_token=cst_secret", null);
    assert.ok(r instanceof Response, "unauthenticated /billing return is redirected to sign-in");
    assert.equal(r.status, 307);
    const location = new URL(r.headers.get("location"));
    assert.equal(location.pathname, "/login");
    assert.deepEqual([...location.searchParams.keys()], ["callbackUrl"]);
    assert.equal(location.searchParams.get("callbackUrl"), "http://h.local/billing?checkout_id=ch_1");
    assert.ok(!r.headers.get("location").includes("cst_secret"), "the sign-in address carries no customer session token");
    const connect = new URL(call("/connect?from=terminal", null).headers.get("location"));
    assert.equal(connect.searchParams.get("callbackUrl"), "http://h.local/connect?from=terminal");
  });
  it("authenticated: /login redirects to the project list", () => {
    const r = call("/login", { id: "u1" });
    assert.ok(r instanceof Response);
    assert.equal(new URL(r.headers.get("location")).pathname, AFTER_SIGN_IN);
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
