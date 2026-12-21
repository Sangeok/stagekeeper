import assert from "node:assert/strict";
import { it } from "node:test";
import { Auth, skipCSRFCheck, type AuthConfig } from "@auth/core";
import { decode, encode, type JWT } from "@auth/core/jwt";
import { redirect } from "next/navigation";
import { NextRequest, type NextFetchEvent } from "next/server";
import type { Session } from "next-auth";
import { loadIsolatedModule, loadModule } from "./fixtures/load-module";

const salt = "authjs.session-token";
const secret = "stagekeeper-test-web-session-signing-secret";

function fixture() {
  const versions = new Map([["member", 0], ["other", 0]]);
  const restricted = new Set<string>();
  const writes: number[] = [];
  const base = loadModule<typeof import("../../src/server/auth/config.base")>("src/server/auth/config.base.ts", {}, { URL, Response });
  const { authConfig } = loadModule<typeof import("../../src/server/auth/config")>("src/server/auth/config.ts", {
    "./config.base": base,
    "next-auth/providers/github": { __esModule: true, default: () => ({ id: "github" }) },
    "@/server/db": { prisma: { user: {
      upsert: async ({ where: { githubId } }: { where: { githubId: number } }) => {
        writes.push(githubId);
        const id = githubId === 7 ? "member" : "other";
        return { id, webSessionVersion: versions.get(id), restrictedAt: restricted.has(id) ? new Date(0) : null };
      },
      findUnique: async ({ where: { id } }: { where: { id: string } }) =>
        versions.has(id) ? { webSessionVersion: versions.get(id), restrictedAt: restricted.has(id) ? new Date(0) : null } : null,
    } } },
  });
  async function session(token: JWT, forged?: object) {
    const jwt = await encode({ token, secret, salt });
    const headers = { cookie: `${salt}=${jwt}`, "content-type": "application/json" };
    const config = { ...authConfig, providers: [], secret, trustHost: true, skipCSRFCheck } satisfies AuthConfig;
    return Auth(new Request("http://stagekeeper.test/auth/session", forged
      ? { method: "POST", headers, body: JSON.stringify({ data: forged }) } : { headers }), config);
  }
  return { versions, restricted, writes, authConfig, session, base };
}

it("accepts an existing unversioned JWT only before the member's first session termination and keeps other members signed in", async () => {
  const f = fixture();
  const legacy = { uid: "member" };
  assert.equal((await (await f.session(legacy)).json()).user.id, "member");
  f.versions.set("member", 1);
  const ended = await f.session(legacy);
  assert.equal(ended.status, 200);
  assert.equal(await ended.json(), null);
  assert.ok(ended.headers.getSetCookie().some((cookie) => cookie.startsWith(`${salt}=;`) && cookie.includes("Max-Age=0")));
  assert.equal((await (await f.session({ uid: "other" })).json()).user.id, "other");
  f.versions.delete("member");
  assert.equal(await (await f.session({ uid: "member", webSessionVersion: 1 })).json(), null);
  assert.deepEqual(f.writes, []);
});

it("records a fresh GitHub sign-in version and ignores any member or version submitted to Auth.js session refresh", async () => {
  const f = fixture();
  f.versions.set("member", 3);
  const signedIn = await f.authConfig.callbacks.jwt({
    token: { uid: "other", webSessionVersion: 0 },
    account: { provider: "github", providerAccountId: "7", type: "oauth" },
    user: { id: "github-member" },
    profile: { id: "7", login: "member" },
    trigger: "signIn",
  });
  assert.ok(signedIn);
  assert.deepEqual(structuredClone(signedIn), { uid: "member", webSessionVersion: 3, restricted: false });
  assert.deepEqual(f.writes, [7]);

  const forged = { uid: "other", webSessionVersion: 4, user: { id: "other", webSessionVersion: 4 } };
  const refreshed = await f.session(signedIn, forged);
  assert.equal((await refreshed.json()).user.id, "member");
  const refreshedJwt = refreshed.headers.getSetCookie().find((cookie) => cookie.startsWith(`${salt}=`))?.split(";")[0].slice(salt.length + 1);
  assert.ok(refreshedJwt);
  const decoded = await decode({ token: refreshedJwt, secret, salt });
  assert.deepEqual([decoded?.uid, decoded?.webSessionVersion], ["member", 3]);

  f.versions.set("member", 4);
  assert.equal(await (await f.session(signedIn, forged)).json(), null);
  assert.deepEqual(f.writes, [7]);
  for (const version of [null, -1, 0.5, "4", true, {}]) {
    const malformed = { uid: "member", webSessionVersion: version } as JWT;
    assert.equal(await (await f.session(malformed)).json(), null);
  }
});

it("makes the login form reachable with a revoked cookie and still redirects valid sessions to projects", async () => {
  const f = fixture();
  const signIns: unknown[][] = [];
  const loadLogin = (current: unknown) => loadIsolatedModule<typeof import("../../src/app/login/page")>("src/app/login/page.tsx", {
    "next/navigation": { redirect },
    "@/fsd/pages/login": { LoginPage: () => null },
    "@/server/auth/index": { auth: async () => current, signIn: async (...input: unknown[]) => { signIns.push(input); } },
    "@/server/auth/config.base": f.base,
    "@/server/public-url": { siteUrl: () => new URL("https://stagekeeper.test") },
  }).default;
  const token = { uid: "member", webSessionVersion: 0 };
  const params = { params: Promise.resolve({}), searchParams: Promise.resolve({ callbackUrl: "/connect" }) };
  const current = await (await f.session(token)).json();
  await assert.rejects(loadLogin(current)(params), error => typeof error === "object" && error !== null &&
    "digest" in error && typeof error.digest === "string" && error.digest.includes(";/projects;"));
  f.restricted.add("member");
  const limited = await (await f.session(token, { restricted: false })).json();
  assert.equal(limited.user.restricted, true);
  await assert.rejects(loadLogin(limited)(params), error => typeof error === "object" && error !== null &&
    "digest" in error && typeof error.digest === "string" && error.digest.includes(";/settings/account;"));
  f.versions.set("member", 1);
  const ended = await (await f.session(token)).json();
  const page = await loadLogin(ended)(params);
  await page.props.action();
  assert.deepEqual(structuredClone(signIns), [["github", { redirectTo: "/connect" }]]);
});

it("uses the verified auth session on the device route and preserves the fixed destination on revocation", async () => {
  const f = fixture();
  const token = { uid: "member", webSessionVersion: 0 };
  const calls: string[] = [];
  const { proxy } = loadModule<typeof import("../../src/proxy")>("src/proxy.ts", {
    "@/server/auth/config.base": f.base,
    "next-auth": { __esModule: true, default: () => ({ auth: async (request: NextRequest) => {
      calls.push("cookie");
      return f.base.authConfigBase.callbacks.authorized({ auth: null, request });
    } }) },
    "@/server/auth/index": { authenticateRequest: async (request: NextRequest) => {
      calls.push("verified");
      const session: Session | null = await (await f.session(token)).json();
      return f.base.authConfigBase.callbacks.authorized({ auth: session, request });
    } },
  });
  const event = {} as NextFetchEvent;
  const target = new NextRequest("http://localhost:3000/connect?state=private");
  assert.equal(await proxy(target, event), true);
  f.restricted.add("member");
  const restricted = await proxy(target, event);
  assert.ok(restricted instanceof Response);
  assert.equal(new URL(restricted.headers.get("location")!).pathname, "/settings/account");
  f.versions.set("member", 1);
  const ended = await proxy(target, event);
  assert.ok(ended instanceof Response);
  const login = new URL(ended.headers.get("location")!);
  assert.deepEqual([...login.searchParams], [["callbackUrl", "/connect"]]);
  assert.equal(f.base.signInDestination(login.searchParams.get("callbackUrl") ?? undefined, "http://127.0.0.1:3000"), "/connect");
  const ordinary = await proxy(new NextRequest("http://localhost:3000/projects?view=list"), event);
  assert.ok(ordinary instanceof Response);
  assert.equal(ordinary.status, 307);
  const ordinaryLogin = new URL(ordinary.headers.get("location")!);
  assert.equal(ordinaryLogin.pathname, "/login");
  assert.deepEqual([...ordinaryLogin.searchParams], [["callbackUrl", "http://localhost:3000/projects?view=list"]]);
  assert.deepEqual(calls, ["verified", "verified", "verified", "cookie"]);
});
