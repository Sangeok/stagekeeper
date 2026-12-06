import { versionedDelivery, claudeFixtureExecutable } from "../../tests/plugin/template-fixture.mjs";
import { isolatedHome } from "../../tests/plugin/isolated-home.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { RUNTIME_MARKER } from "../lib/execution/client-runtime.mjs";
import { COMMON_DOCS } from "../lib/templates/codex-bundle.mjs";
import { deliverable, stubOf } from "../lib/templates/deliver.mjs";
import { codexRunbookVersion } from "../lib/templates/runbook.mjs";
import { ROLE_TOOLS, ROLE_FILE_TOOLS, readCodexRole } from "../runtime/codex-agent.mjs";
import { renderTemplate } from "../lib/templates/render.mjs";
import { hashOf } from "../runtime/templates/install-manifest.mjs";
import { QA_BROWSER_TOOLS } from "../runtime/qa/config.mjs";
import { readInstalledTemplate } from "../runtime/template-installation.mjs";

const BIN = fileURLToPath(new URL("harness-init.mjs", import.meta.url));
const HOME = isolatedHome();
const roles = Object.entries(ROLE_TOOLS).map(([role, tools]) => ({ path: `agents/${role}.md`, body: `---\nname: ${role === "dev" ? "{{ws.agent}}" : role}\ndescription: Test ${role}\ntools: ${[...ROLE_FILE_TOOLS[role], ...tools.map(tool => `mcp__harness__${tool}`), ...(role === "qa-verifier" ? QA_BROWSER_TOOLS.map(tool => `mcp__harness_qa_browser__${tool}`) : [])].join(", ")}\n---\n${RUNTIME_MARKER}\nStub only.\n## step:start\nPRIVATE STEP\nnext: done\n` }));
const rows = [...roles, ...COMMON_DOCS.map(path => ({ path, body: "shared {{project.name}}\n" })), { path: "CLAUDE.runbook.md", body: "Claude version {{runbook_version}}\n" }, { path: "CODEX.runbook.md", body: `${RUNTIME_MARKER}\nCodex source {{runbook_version}}\n` }];
const config = { version: 1, project: { owner: "o", repo: "r", branch: "main", slug: "o-r" }, workspaces: [{ id: "web", path: "src", agent: "web-dev", verify: ["npm test"] }] };

for (const newline of ["\n", "\r\n"]) it(`generates one-marker Codex role instructions and the entire runbook: ${JSON.stringify(newline)}`, async t => {
  const raw = rows.map(row => ({ ...row, body: row.body.replace("Stub only.\n", "## step: start\nStub only.\n").replaceAll("\n", newline) }));
  const f = await fixture(t, (request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.end(request.url.startsWith("/api/templates") ? JSON.stringify(versionedDelivery(deliverable(raw, "max", "codex"), "codex")) : '{"ok":true}');
  });
  const result = await f.run("codex"); assert.equal(result.code, 0, result.output);
  const rolePath = ".codex/agents/web-dev.toml", roleBody = readFileSync(join(f.root, rolePath), "utf8");
  const decoded = readCodexRole(roleBody, "dev", "web-dev");
  assert.equal((decoded.developer_instructions.match(/<!-- harness-runtime:[^>]+ -->/g) ?? []).length, 1);
  assert.match(decoded.developer_instructions, /## step: start\nStub only\./);
  assert.doesNotMatch(decoded.developer_instructions, /PRIVATE STEP|^## step:\S/m);
  assert.equal(decoded.sandbox_mode, "workspace-write");
  assert.equal(decoded["agents.enabled"], false);
  assert.equal(decoded["mcp_servers.harness_owner.enabled"], false);
  assert.deepEqual(decoded["mcp_servers.harness.enabled_tools"], ROLE_TOOLS.dev);
  const payload = versionedDelivery(deliverable(raw, "max", "codex"), "codex");
  const source = payload.templates["CODEX.runbook.md"];
  const version = codexRunbookVersion(source), runbook = readFileSync(join(f.root, "docs/harness/codex-runbook.md"), "utf8");
  assert.equal(runbook, renderTemplate(source, { runbook_version: version, installation: JSON.stringify({ clientSurfaceHash: payload.templateRelease.clientSurfaceHash, language: "en", protocol: "template-release-v1", releaseId: "fixture-release" }) }));
  const metadata = JSON.parse(readFileSync(join(f.root, "docs/harness/codex-package.json"), "utf8"));
  assert.equal(metadata.client, "codex"); assert.equal(metadata.protocol, "harness-runtime-v1");
  assert.equal(metadata.runbook, version); assert.equal(metadata.language, "en");
  assert.equal(metadata.verifier.path, join(f.skill, "SKILL.md")); assert.equal(metadata.verifier.files, 2); assert.match(metadata.verifier.checksum, /^[a-f0-9]{64}$/);
  const lock = JSON.parse(readFileSync(join(f.root, "harness.lock.json"), "utf8"));
  assert.equal(lock.files[rolePath].hash, hashOf(roleBody));
  assert.equal(lock.files["docs/harness/codex-runbook.md"].hash, hashOf(runbook));
  for (const path of COMMON_DOCS) {
    const body = readFileSync(join(f.root, path), "utf8");
    assert.equal(body, `shared r${newline}`); assert.equal(lock.files[path].hash, hashOf(body));
  }
  assert.equal(existsSync(join(f.root, "CLAUDE.md")), false);
  assert.equal(existsSync(join(f.root, ".claude")), false);
});

it("rejects a duplicate-marker delivered dev stub before writing roles, runbook, package or lock", async t => {
  const payload = deliverable(rows, "max", "codex");
  const original = rows.find(row => row.path === "agents/dev.md").body;
  payload.templates["agents/dev.md"] = stubOf(original.replace("Stub only.\n", "Stub only.\n## step: start\n" + RUNTIME_MARKER + "\n"));
  const f = await fixture(t, (_request, response) => { response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify(versionedDelivery(payload, "codex"))); });
  const result = await f.run("codex"); assert.notEqual(result.code, 0);
  assert.match(result.output, /protocol mismatch/);
  for (const name of [".codex", ".claude", "docs", "harness.lock.json", "harness.init.guard"]) assert.equal(existsSync(join(f.root, name)), false);
});

async function fixture(t, respond = null) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "harness-init-dual-")), skill = join(root, "verifier");
  mkdirSync(skill); writeFileSync(join(skill, "SKILL.md"), "---\nname: reconciling-proposals-with-codebase\n---\nRead [gates](./gates.md).\n"); writeFileSync(join(skill, "gates.md"), "Fixture only: INV-1 INV-2 INV-3 INV-4 INV-5 INV-6 INV-7\n");
  writeFileSync(join(root, "harness.json"), JSON.stringify(config));
  const requests = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://localhost"); requests.push(url.pathname + url.search);
    if (respond) { respond(request, response); return; }
    response.setHeader("Content-Type", "application/json");
    if (url.pathname === "/api/templates") response.end(JSON.stringify(versionedDelivery(deliverable(rows, "max", url.searchParams.get("client") ?? "claude"), url.searchParams.get("client") ?? "claude")));
    else if (url.pathname === "/api/runbook") response.end('{"ok":true}');
    else { response.writeHead(404); response.end("{}"); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => { server.closeAllConnections(); server.close(); });
  const env = { ...process.env, ...HOME, HARNESS_CLAUDE_CLI: claudeFixtureExecutable(), HARNESS_TOKEN: "hu_" + "a".repeat(43), HARNESS_VERIFIER_SKILL_DIR: skill };
  delete env.HARNESS_TEMPLATES_DIR; delete env.HARNESS_PLAN;
  const run = (client, ...args) => new Promise(resolve => execFile(process.execPath, [BIN, "--root", root, "--server", `http://127.0.0.1:${server.address().port}`, "--client", client, ...args], { env, windowsHide: true, timeout: 35000 }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, output: stdout + stderr })));
  return { root, run, requests, skill, env };
}

it("local Codex templates remain an offline pending preview without remote requests", async t => {
  const f = await fixture(t);
  const directory = join(f.root, "local-templates");
  for (const row of rows) {
    const file = join(directory, "en", row.path); mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, row.body);
  }
  f.env.HARNESS_TEMPLATES_DIR = directory; f.env.HARNESS_PLAN = "max";
  const result = await f.run("codex"); assert.equal(result.code, 0, result.output);
  assert.equal(f.requests.length, 0);
  assert.equal(JSON.parse(readFileSync(join(f.root, "harness.lock.json"), "utf8")).clients.codex.state, "pending");
});

for (const dry of [false, true]) it(`Codex ignores a CLAUDE.md directory including invalid markers during init; dry-run=${dry}`, async t => {
  const f = await fixture(t), legacy = join(f.root, "CLAUDE.md");
  mkdirSync(legacy); writeFileSync(join(legacy, "canary"), "<!-- harness:runbook:start --> unrelated broken legacy file");
  const result = await f.run("codex", ...(dry ? ["--dry-run"] : []));
  assert.equal(result.code, 0, result.output);
  assert.equal(readFileSync(join(legacy, "canary"), "utf8"), "<!-- harness:runbook:start --> unrelated broken legacy file");
  assert.equal(existsSync(join(f.root, "harness.lock.json")), !dry);
  assert.equal(existsSync(join(f.root, "docs/harness/codex-runbook.md")), !dry);
  assert.equal(existsSync(join(f.root, "harness.init.guard")), false);
});

for (const order of [["claude", "codex"], ["codex", "claude"]]) it(`initializes ${order.join(" then ")} without damaging the other client or lock`, async t => {
  const f = await fixture(t);
  for (const client of order) { const result = await f.run(client); assert.equal(result.code, 0, result.output); }
  const claude = readFileSync(join(f.root, ".claude/agents/web-dev.md"), "utf8"), codex = readFileSync(join(f.root, ".codex/agents/web-dev.toml"), "utf8");
  assert.doesNotMatch(claude + codex, /PRIVATE STEP|## step:/);
  const version = codexRunbookVersion(versionedDelivery(deliverable(rows, "max", "codex"), "codex").templates["CODEX.runbook.md"]);
  assert.match(readFileSync(join(f.root, "docs/harness/codex-runbook.md"), "utf8"), new RegExp(version));
  const lock = JSON.parse(readFileSync(join(f.root, "harness.lock.json"), "utf8"));
  assert.equal(lock.version, 2); assert.equal(lock.clients.claude.state, "ready"); assert.equal(lock.clients.codex.state, "ready"); assert.ok(lock.files[".claude/agents/web-dev.md"]); assert.ok(lock.files[".codex/agents/web-dev.toml"]);
  const originalClaude = readFileSync(join(f.root, "CLAUDE.md"), "utf8");
  writeFileSync(join(f.root, ".mcp.json"), "broken unrelated legacy file");
  assert.equal((await f.run("codex")).code, 0); assert.equal(readFileSync(join(f.root, "CLAUDE.md"), "utf8"), originalClaude); assert.equal(readFileSync(join(f.root, ".mcp.json"), "utf8"), "broken unrelated legacy file");
  assert.equal(f.requests.filter(request => request.startsWith("/api/runbook")).length, 3);
});

for (const newline of ["\n", "\r\n"]) it(`gives only the Claude plan-verifier a scratch Write tool and keeps its Codex role read-only: ${JSON.stringify(newline)}`, async t => {
  const raw = rows.map(row => ({ ...row, body: row.body.replaceAll("\n", newline) }));
  const f = await fixture(t, (request, response) => {
    const url = new URL(request.url, "http://localhost");
    response.setHeader("Content-Type", "application/json");
    response.end(url.pathname === "/api/templates" ? JSON.stringify(versionedDelivery(deliverable(raw, "max", url.searchParams.get("client") ?? "claude"), url.searchParams.get("client") ?? "claude")) : '{"ok":true}');
  });

  for (const client of ["claude", "codex"]) { const result = await f.run(client); assert.equal(result.code, 0, result.output); }

  const claudeTools = role => /^tools: ([^\r\n]*)/m.exec(readFileSync(join(f.root, `.claude/agents/${role}.md`), "utf8"))[1];
  assert.equal(claudeTools("plan-verifier"), "Read, Write, Glob, Grep, Bash, Skill, mcp__harness__agent_next, mcp__harness__board_get");
  assert.equal(claudeTools("doc-auditor"), "Read, Glob, Grep, mcp__harness__agent_next, mcp__harness__backlog_list");
  assert.equal(claudeTools("web-dev"), "Read, Glob, Grep, Bash, Write, Edit, MultiEdit, mcp__harness__agent_next, mcp__harness__backlog_get, mcp__harness__board_get, mcp__harness__board_transition, mcp__harness__plan_submit, mcp__harness__report_submit");
  const codex = readCodexRole(readFileSync(join(f.root, ".codex/agents/plan-verifier.toml"), "utf8"), "plan-verifier", "plan-verifier");
  assert.equal(codex.sandbox_mode, "read-only");
});

it("dry-run leaves no guard, role, lock or package output and rejects dry-run registration", async t => {
  const f = await fixture(t), result = await f.run("codex", "--dry-run");
  assert.equal(result.code, 0, result.output); assert.match(result.output, /planned:/); assert.doesNotMatch(result.output, /ready:/);
  for (const name of ["harness.lock.json", "harness.init.guard", ".codex", "docs/harness/codex-runbook.md"]) assert.equal(existsSync(join(f.root, name)), false);
  assert.notEqual((await f.run("codex", "--dry-run", "--register")).code, 0);
});

it("preserves modified Codex file and its prior lock hash, and serializes concurrent init", async t => {
  const f = await fixture(t);
  const results = await Promise.all([f.run("claude"), f.run("codex")]);
  for (const result of results) assert.equal(result.code, 0, result.output);
  const file = ".codex/agents/web-dev.toml", previous = JSON.parse(readFileSync(join(f.root, "harness.lock.json"), "utf8")).files[file];
  writeFileSync(join(f.root, file), "user changed\n");
  assert.equal((await f.run("codex")).code, 1); assert.equal(readFileSync(join(f.root, file), "utf8"), "user changed\n");
  assert.deepEqual(JSON.parse(readFileSync(join(f.root, "harness.lock.json"), "utf8")).files[file], previous);
  assert.equal(existsSync(join(f.root, "harness.init.guard")), false);
});

it("rejects incomplete verifier resources before generated writes", async t => {
  const f = await fixture(t); writeFileSync(join(f.skill, "SKILL.md"), "---\nname: reconciling-proposals-with-codebase\n---\nRead [missing](./missing.md).\n");
  assert.notEqual((await f.run("codex")).code, 0); assert.equal(existsSync(join(f.root, "harness.lock.json")), false); assert.equal(existsSync(join(f.root, ".codex")), false);
});

it("explicit release installation records effective fallback language and preserves the configured preference", async t => {
  const f = await fixture(t);
  writeFileSync(join(f.root, "harness.json"), JSON.stringify({ ...config, language: "ko" }));
  const result = await f.run("codex", "--release", "fixture-release");
  assert.equal(result.code, 0, result.output);
  const installed = readInstalledTemplate(f.root, "codex");
  assert.equal(installed.installation.language, "en"); assert.equal(installed.config.language, "ko");
  assert.match(f.requests[0], /lang=ko/); assert.match(f.requests[0], /release=fixture-release/);
  const lock = JSON.parse(readFileSync(join(f.root, "harness.lock.json"), "utf8"));
  assert.equal(lock.files[".codex/agents/web-dev.toml"].template, "en/agents/dev.md");
});

it("an unchanged v1 Claude block upgrades using the exact baseline render without adopting owner edits", async t => {
  const f = await fixture(t);
  const directory = join(f.root, "legacy-source");
  for (const row of rows) {
    const file = join(directory, "en", row.path); mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, row.body);
  }
  f.env.HARNESS_TEMPLATES_DIR = directory;
  const preview = await f.run("claude"); assert.equal(preview.code, 0, preview.output);
  const file = join(f.root, "harness.lock.json"), lock = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ version: 1, files: lock.files }));
  delete f.env.HARNESS_TEMPLATES_DIR;
  const upgraded = await f.run("claude"); assert.equal(upgraded.code, 0, upgraded.output);
  assert.equal(readInstalledTemplate(f.root, "claude").installation.releaseId, "fixture-release");
});

it("a shared document upgrade readies only the selected client and invalidates the other installation", async t => {
  let changed = false;
  const f = await fixture(t, (request, response) => {
    const url = new URL(request.url, "http://localhost"), client = url.searchParams.get("client") ?? "claude";
    if (request.method === "POST") { response.end('{"ok":true}'); return; }
    const next = changed ? rows.map(row => row.path === "docs/plans/template.md" ? { ...row, body: row.body + "New shared contract\n" } : row) : rows;
    const body = versionedDelivery(deliverable(next, "max", client), client);
    body.templateRelease.id = changed ? "next-release" : "first-release";
    response.end(JSON.stringify(body));
  });
  for (const client of ["claude", "codex"]) assert.equal((await f.run(client)).code, 0);
  changed = true;
  const upgraded = await f.run("codex"); assert.equal(upgraded.code, 0, upgraded.output);
  assert.equal(readInstalledTemplate(f.root, "codex").installation.releaseId, "next-release");
  assert.throws(() => readInstalledTemplate(f.root, "claude"), /pending/);
});
