import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, randomInt, randomUUID } from "node:crypto";
import { closeSync, cpSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync, writeSync } from "node:fs";
import path from "node:path";
import { release } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validateTestDatabase } from "../lib/test-database.mjs";
import { parseToolResponse } from "../../plugin/runtime/execution/watch.mjs";
import { verifyForegroundPluginLoading } from "./shared-foreground-plugin.mjs";
import { verifyStoredConnectionMcp } from "./shared-codex-mcp.mjs";
import { CODEX_ROLE_DIRECTORY, LEGACY_CODEX_ROLE_DIRECTORY, codexRoleFile } from "../../plugin/runtime/codex-agent.mjs";
import { startSmokeServer } from "./support/smoke-server.mjs";
import { ACCEPTANCE_CODEX_ARCHIVES, ACCEPTANCE_CODEX_VERSION, acceptanceClientEnvironment, distributionDigest,
  nativeBundleCommand, requireAcceptanceCi, selectedCodexCache, verifyInstalledBundle } from "./shared-distribution-contract.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const previousCommit = "85c66fb1d9e02c3d9416710240cbfca3f0023939";
const reviewedMigrations = [
  ["20261130090000_pipeline_role_models", "84687fea2ef21dc34176b64c12f8ab9d4ead272f"],
  ["20261205090000_single_user_token", "d5116e4ec5144a8e93b607c4d36d61e2323b5626"],
  ["20261206090000_device_connect", "90a3b9d369115b2987b1fae037e8b3ce10f3aaa8"],
  ["20261206150000_drop_legacy_tokens", "f6a1f6865bcfdf5e17ae1e00423c41d6f6939f75"],
  ["20261211120000_account_deletion", "e6c8770babf547606cd21f18d52b99c452684dc0"],
  ["20261212000000_admin_read", "42b1746e6c2c75ffc59e3b6d3237bdd751132b92"],
  ["20261212060000_polar_subscription", "52d5dc8af921c378494f26644ac73177ceaabde8"],
  ["20261212130000_usage_reset_passes", "1bb6766b60654879704913e8c6af888ee628803e"],
  ["20261213010000_admin_stage_timing", "c54175d96e608995715ca07e11fd953dcf935b1f"],
  ["20261213011000_admin_stage_timing_outcome", "934a6f959da5c559f494b5c59d7fda8d0ead38ea"],
  ["20261213020000_admin_usage", "e8f422ab192dc3056b1048803e1e224065e94833"],
  ["20261213030000_admin_billing_evidence", "5b1c5d634788b1654d458faee59ee10fdf88049b"],
  ["20261213040000_admin_operations", "c0f1d51e44265059fb7847fe9f7679039b30303e"],
  ["20261213050000_admin_changes", "d32d6a7f6888e79dfa0706ab1441b765abbb3717"],
  ["20261213060000_admin_member_access", "03525ed288136209d3e204bc1bbf411c8de61f0c"],
  ["20261213070000_admin_member_restriction", "b29009c8a39a4d531db4b78730b8f71036980e85"],
  ["20261213080000_service_guidance", "b6949c1b93ee9acdd37fe12ac8ead343ca7f0583"],
  ["20261213090000_transition_board_index", "34bd596c1a9839f9750da76c78288b3bfd283e28"],
  ["20261213100000_pipeline_acceptance_link", "b0d3a6b9f1b59f945f5704b255f2bf7dd1368523"],
  ["20261216120000_shared_pipeline_recipe", "ea2b567141bdca6a92e81a117f3f52e0f7885769"],
  ["20261216130000_pipeline_recipe_binding", "c88461efefdf7f0da2026f696e673ac556a9ccb9"],
  ["20261216140000_first_party_pipeline_recipes", "630a19554e0281c8aab964203e86a8ca1ab18a92"],
  ["20261223080000_workflow_artifacts", "ff6841d8720fd5155473815cce73aaa1977ef9b5"],
  ["20261230120000_billing_shadow", "53c87f169711dd05b8fb6989f3a058c4a710d45a"],
  ["20261230160000_billing_candidate", "6ed5b8d3326186aba2112f01dd7d2fb0342bbf58"],
  ["20270102134300_project_space_read_floor", "18f6775cbf7a55eede07e18afbb63a795e5aef74"],
];
const migrationFile = name => `prisma/migrations/${name}/migration.sql`;
const reviewedMigrationNotes = [
  ["prisma/migrations/20261213010000_admin_stage_timing/README.md", "7afa184adc2b747b180266e537a1722bc77273ba"],
  ["prisma/migrations/20261213020000_admin_usage/README.md", "fcab8837c57ffbdfe1c99f1dfe9c49a83f20cff7"],
];
const templateCommit = "7b3370fa27df1a5702b80eb0cb8962cbde70a154";
const foregroundTemplateBase = "99245acd018d26a7c1238f34323951159c41d954";
const marketplaceName = "stagekeeper-local";
const pluginId = "harness@" + marketplaceName;

export function distributionArguments(args) {
  const options = {};
  const requiredPaths = ["--runtime", "--templates", "--previous", "--evidence"];
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    const value = args[index + 1] ?? "";
    assert.ok([...requiredPaths, "--foreground-templates", "--foreground-commit"].includes(key) && !Object.hasOwn(options, key), "Invalid acceptance arguments");
    if (key === "--foreground-commit") assert.match(value, /^[a-f0-9]{40}$/, "Expected a pinned foreground template commit");
    else assert.ok(path.isAbsolute(value), "Absolute acceptance paths are required");
    options[key] = value;
  }
  assert.ok(requiredPaths.every(key => options[key]), "Runtime, templates, previous source and evidence paths are required");
  assert.equal(Boolean(options["--foreground-templates"]), Boolean(options["--foreground-commit"]), "Foreground templates and their commit must be supplied together");
  return { runtime: options["--runtime"], templates: options["--templates"], previous: options["--previous"], evidence: options["--evidence"],
    foregroundTemplates: options["--foreground-templates"], foregroundCommit: options["--foreground-commit"] };
}

function git(root, args) {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function lastJson(output) {
  function parse(value) {
    try { return JSON.parse(value); }
    catch (error) { if (error instanceof SyntaxError) return undefined; throw error; }
  }
  const entire = parse(output.trim());
  if (entire !== undefined) return entire;
  const value = output.trim().split(/\r?\n/).reverse().map(line => parse(line.trim())).find(item => item !== undefined);
  assert.ok(value !== undefined, "Missing structured command result");
  return value;
}

function managedBytes(root) {
  const result = {};
  function visit(directory, prefix = "") {
    for (const name of readdirSync(directory).sort()) {
      if (name === ".git") continue;
      const file = path.join(directory, name), relative = prefix ? prefix + "/" + name : name;
      const stat = lstatSync(file);
      assert.equal(stat.isSymbolicLink(), false);
      if (stat.isDirectory()) visit(file, relative);
      else result[relative] = distributionDigest(readFileSync(file));
    }
  }
  visit(root);
  return result;
}

async function downloadCodex(work) {
  const item = ACCEPTANCE_CODEX_ARCHIVES[`${process.platform}-${process.arch}`];
  const archive = path.join(work, "codex.tar.gz"), output = path.join(work, "codex-cli");
  const url = `https://github.com/openai/codex/releases/download/rust-v${ACCEPTANCE_CODEX_VERSION}/codex-package-${item.target}.tar.gz`;
  const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
  assert.ok(response.ok && response.body, "Codex archive download failed");
  const file = openSync(archive, "wx", 0o600), hash = createHash("sha256");
  let bytes = 0;
  try {
    for await (const chunk of response.body) {
      bytes += chunk.length;
      assert.ok(bytes <= item.bytes, "Codex archive exceeds its pinned size");
      hash.update(chunk); writeSync(file, chunk);
    }
  } finally { closeSync(file); }
  assert.equal(bytes, item.bytes); assert.equal(hash.digest("hex"), item.sha256);
  assert.equal(distributionDigest(readFileSync(archive)), item.sha256);
  const binaryName = process.platform === "win32" ? "codex.exe" : "codex";
  const entries = execFileSync("tar", ["-tzf", archive], { encoding: "utf8", windowsHide: true, maxBuffer: 16 * 1024 * 1024 }).split(/\r?\n/);
  const candidates = entries.filter(name => name === `bin/${binaryName}` || name.endsWith(`/bin/${binaryName}`));
  assert.equal(candidates.length, 1, "Expected one CLI executable in the pinned archive");
  assert.ok(!path.isAbsolute(candidates[0]) && !candidates[0].split(/[\\/]/).includes(".."));
  mkdirSync(output);
  execFileSync("tar", ["-xzf", archive, "-C", output], { stdio: "pipe", windowsHide: true });
  const executable = path.join(output, candidates[0]);
  assert.ok(existsSync(executable), "Pinned Codex archive has no expected executable");
  return executable;
}

export function assertReviewedCandidateSchema(root, sourceCommit) {
  const reviewedFiles = [...reviewedMigrations.map(([name, blob]) => [migrationFile(name), blob]), ...reviewedMigrationNotes];
  assert.deepEqual(git(root, ["diff", "--name-status", "--no-renames", previousCommit, sourceCommit, "--", "prisma/migrations"]).split("\n"),
    reviewedFiles.map(([file]) => "A\t" + file).sort(), "Only reviewed migrations may follow the previous server");
  for (const [file, blob] of reviewedFiles) {
    assert.equal(git(root, ["ls-tree", sourceCommit, "--", file]), `100644 blob ${blob}\t${file}`, "A reviewed migration file changed: " + file);
  }
  assert.equal(git(root, ["ls-tree", sourceCommit, "--", "prisma/schema.prisma"]),
    "100644 blob 8c10386af5a409449806381a202122f41c08555e\tprisma/schema.prisma", "The candidate schema needs a matching upgrade rehearsal");
}

function legacyProject(client, id) {
  return client.project.findUniqueOrThrow({ where: { id }, select: { id: true, ownerUserId: true, name: true, slug: true,
    repoOwner: true, repo: true, branch: true, createdAt: true, disconnectedAt: true } });
}

export function assertProjectReadFloor(before, after, projection, spaceCount, scopedRunCount) {
  assert.deepEqual(after, before, "The previous repository project's stored identity or connection changed");
  assert.equal(before.disconnectedAt, null, "The previous CLI must register a connected project");
  assert.deepEqual(projection, { id: before.id, name: before.name, createdAt: before.createdAt, repositoryProjectId: before.id,
    slug: before.slug, connection: "connected", materialized: false }, "The previous project must retain its unmaterialized identity");
  assert.equal(spaceCount, 0, "ProjectSpace must remain empty after the migration and read");
  assert.equal(scopedRunCount, 0, "No project-scoped runs may be created by the migration or read");
}

export function assertPopulatedMigrationReceipt(output) {
  assert.match(output, /^ok 1 - adds an empty directory and a null scope to a populated pre-A0 database[^\r\n]*$/m);
  for (const [key, value] of Object.entries({ tests: 1, pass: 1, fail: 0, cancelled: 0, skipped: 0, todo: 0 })) {
    assert.match(output, new RegExp("^# " + key + " " + value + "\\s*$", "m"), "The populated migration test must execute and pass");
  }
}

function legacySubscription(client, userId) {
  return client.subscription.findUniqueOrThrow({ where: { userId },
    select: { id: true, userId: true, plan: true, source: true, note: true, createdAt: true, updatedAt: true } });
}

export async function assertBillingShadowUpgrade(client, before) {
  assert.deepEqual(await legacySubscription(client, before.userId), before);
  for (const name of ["billingCohortWatermark", "billingCohortState", "billingCohortMember",
    "billingShadowScope", "billingShadowSource", "billingShadowPublication", "billingShadowMember",
    "billingCandidateScope", "billingCandidateAgreement", "billingCandidateOrder", "billingCandidateMovement"]) {
    assert.equal(await client[name].count(), 0, name + " must start empty");
  }
}

export async function readPrivatePipelineUpgradeState(client, projectId, runId) {
  const routing = await client.project.findUniqueOrThrow({ where: { id: projectId },
    select: { defaultPipelineId: true, workPipelineId: true, workAutomationPaused: true } });
  const item = await client.pipelineRun.findUniqueOrThrow({ where: { id: runId },
    select: { id: true, versionId: true, node: true, entryId: true, closedAt: true, boardItemId: true,
      version: { select: { pipelineId: true, nodes: true, gates: true, format: true } } } });
  const definitions = await client.pipelineDefinition.findMany({ where: { pipelineId: item.version.pipelineId }, orderBy: { version: "asc" },
    select: { version: true, steps: true, gates: true } });
  const rules = await client.pipelineRule.findMany({ where: { projectId: projectId }, orderBy: { type: "asc" },
    select: { type: true, pipelineId: true } });
  return { routing, item, definitions, rules };
}

export async function assertSharedRecipeUpgrade(client, projectId, before) {
  assert.deepEqual(await readPrivatePipelineUpgradeState(client, projectId, before.item.id), before);
  assert.deepEqual(await client.pipelineVersion.findUniqueOrThrow({ where: { id: before.item.versionId },
    select: { recipePins: true } }), { recipePins: null });
  assert.equal(await client.pipelineRecipeBinding.count({ where: { pipeline: { projectId } } }), 0);
  const quality = { id: "implementation-quality-checks", revision: 1 };
  const review = { id: "review-and-accept-implementation", revision: 1 };
  const seeded = await client.sharedPipelineRecipe.findMany({ orderBy: [{ recipeId: "asc" }, { revision: "asc" }],
    select: { recipeId: true, revision: true, hiddenAt: true, revokedAt: true } });
  assert.deepEqual(seeded, [quality, review].map(ref => ({ recipeId: ref.id, revision: ref.revision, hiddenAt: null, revokedAt: null })));
  const { previewSharedRecipe } = await import("../../src/server/pipeline/api.ts");
  const owner = await client.project.findUniqueOrThrow({ where: { id: projectId }, select: { ownerUserId: true } });
  const preview = await previewSharedRecipe(client, { projectId, userId: owner.ownerUserId }, { ref: review, mode: "include" });
  assert.ok(preview.ok, JSON.stringify(preview));
  assert.deepEqual(preview.item.definition, { steps: ["impl-verify", "qa", "accept"], gates: ["before-accept"] });
  assert.deepEqual(preview.item.pin.closure.revisions, [review, quality]);
}

async function main() {
  requireAcceptanceCi(process.env);
  const options = distributionArguments(process.argv.slice(2));
  const database = validateTestDatabase(process.env), dbUrl = new URL(database);
  assert.ok(["127.0.0.1", "localhost"].includes(dbUrl.hostname), "Loopback test database required");
  const temporary = realpathSync.native(process.env.RUNNER_TEMP);
  const relative = path.relative(temporary, options.evidence);
  assert.ok(relative && !relative.startsWith("..") && !path.isAbsolute(relative) && !existsSync(options.evidence), "Use a new runner-owned evidence directory");
  const sourceCommit = git(repository, ["rev-parse", "HEAD"]);
  assert.equal(git(options.previous, ["rev-parse", "HEAD"]), previousCommit);
  assert.equal(git(options.templates, ["rev-parse", "HEAD"]), templateCommit);
  for (const root of [repository, options.previous, options.templates]) assert.equal(git(root, ["status", "--porcelain", "--untracked-files=all"]), "", "Acceptance source is dirty");
  assert.equal(git(repository, ["diff", "--name-only", previousCommit, sourceCommit, "--",
    "plugin/runtime/macos/sandbox-identity.c", "scripts/windows/build-windows-role-node.ps1", "scripts/windows/windows-role-runtime-cache.mjs"]), "", "Native runtime requires a separate migration");
  assertReviewedCandidateSchema(repository, sourceCommit);
  mkdirSync(options.evidence, { mode: 0o700 });
  const work = realpathSync.native(options.evidence), privateRoot = path.join(work, "private");
  mkdirSync(privateRoot, { mode: 0o700 });
  const summary = { format: "stagekeeper-shared-distribution-acceptance-v1", sourceCommit, previousCommit, templatesCommit: templateCommit,
    runId: process.env.GITHUB_RUN_ID, attempt: Number(process.env.GITHUB_RUN_ATTEMPT), triggerCommit: process.env.GITHUB_SHA,
    os: process.platform, osVersion: process.platform === "darwin" ? execFileSync("/usr/bin/sw_vers", ["-productVersion"], { encoding: "utf8" }).trim() : release(),
    architecture: process.arch, node: process.version, client: "codex", clientVersion: ACCEPTANCE_CODEX_VERSION,
    modelCalls: 0, checks: [], cleanup: {}, result: "running" };
  const save = () => writeFileSync(path.join(work, "summary.json"), JSON.stringify(summary, null, 2) + "\n", { mode: 0o600 });
  let stage = "prepare", sequence = 0, activeServer, completed = false, cleanupUnconfirmed = false;
  const users = [], fixtures = [], sessions = [], profiles = [];
  function command(label, file, args, { cwd = repository, env = process.env, input, expected = 0, timeout = 300000 } = {}) {
    stage = label;
    const result = spawnSync(file, args, { cwd, env, input, encoding: "utf8", windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024 });
    writeFileSync(path.join(privateRoot, `${++sequence}-${label}.json`), JSON.stringify({ code: result.status, stdout: result.stdout, stderr: result.stderr, error: result.error?.code }), { mode: 0o600 });
    if (result.error && result.pid) cleanupUnconfirmed = true;
    if (result.error || expected !== "failure" && result.status !== expected) summary.commandFailure = {
      stage: label, exit: result.status, signal: result.signal,
      code: result.error?.code ?? /\b(?:ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND|ENOENT|EACCES|EPERM|PrismaClientValidationError)\b/.exec(result.stderr ?? "")?.[0] ?? "command-failed",
      failedTestNumbers: [...(result.stdout ?? "").matchAll(/^not ok (\d+) -/gm)].map(match => Number(match[1])),
    };
    assert.equal(result.error, undefined, "Acceptance command did not finish");
    if (expected === "failure") assert.notEqual(result.status, 0, "Expected command refusal");
    else assert.equal(result.status, expected, "Acceptance command failed");
    return result.stdout ?? "";
  }
  function passed(name) { summary.checks.push(name); save(); console.log(JSON.stringify({ stage: name, result: "pass" })); }
  const { withPrisma } = await import("../lib/prisma.ts");
  const { openWaitingItem, verifyApprovedResume } = await import("./shared-foreground-resume.mjs");
  const { createRepository } = await import("./support/repository-fixture.ts");
  const { newToken } = await import("../../src/server/tokens/api.ts");
  const { changeUserPlan, readProjectSpace } = await import("../../src/server/projects/api.ts");
  const previousDatabase = await import(pathToFileURL(path.join(options.previous, "scripts/lib/prisma.ts")).href);
  let withDatabase = previousDatabase.withPrisma;
  const db = action => withDatabase(action, database);
  const appliedReviewedMigrations = async () => (await db(client => client.$queryRaw`SELECT migration_name FROM "_prisma_migrations"
    WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)).map(row => row.migration_name).filter(name => reviewedMigrations.some(([reviewed]) => reviewed === name)).sort();

  try {
    const oldLib = git(repository, ["ls-tree", "-r", "--name-only", previousCommit, "--", "plugin/lib"]).split("\n");
    const currentLib = new Set(git(repository, ["ls-files", "--", "plugin/lib"]).split("\n"));
    const removed = oldLib.filter(file => !currentLib.has(file)).map(file => file.slice("plugin/lib/".length));
    const removedFile = path.join(work, "removed-lib.json"); writeFileSync(removedFile, JSON.stringify(removed));
    const snapshotScript = path.join(repository, "scripts/rehearsals/shared-template-snapshot.mjs");
    const snapshot = (root, kind) => lastJson(command("template-contract-" + kind, process.execPath,
      ["--import", "tsx", snapshotScript, root, options.templates, templateCommit, kind, removedFile],
      { cwd: root, env: { ...process.env, TSX_TSCONFIG_PATH: path.join(root, "tsconfig.json") } }));
    const beforeContracts = snapshot(options.previous, "previous"), afterContracts = snapshot(repository, "candidate");
    assert.deepEqual(afterContracts, beforeContracts);
    summary.templateContracts = { sourceHash: afterContracts.sourceHash, rows: afterContracts.rows,
      languages: afterContracts.languages, comparedInputs: afterContracts.observations.length, obsoleteReferences: 0,
      contentHash: afterContracts.contentHash, contractHash: afterContracts.contractHash };
    const corpus = command("private-corpus", process.execPath, ["--import", "tsx", "--test", "--test-reporter=tap",
      "--test-name-pattern=^(the pinned private corpus validates|private step graphs retain)", "tests/templates/private-template-release.test.ts"],
      { env: { ...process.env, HARNESS_RELEASE_SOURCE: options.templates, HARNESS_RELEASE_COMMIT: templateCommit } });
    assert.match(corpus, /^# pass 2\s*$/m, "Both historical corpus contract tests must execute");
    summary.privateCorpus = { executed: 2, scope: "installation-and-graph-contracts" };
    passed("private-corpus-paths-and-cross-version-hashes");
    assert.deepEqual(await appliedReviewedMigrations(), [], "The fixture must start on the previous database schema");
    const channel = await db(client => client.templateChannel.findUniqueOrThrow({ where: { id: "default" } }));
    assert.equal(channel.mode, "legacy"); assert.equal(channel.legacyWritesBlocked, false); assert.equal(channel.activeReleaseId, null);
    assert.equal(await db(client => client.user.count()), 0);
    stage = "download-codex";
    const cli = await downloadCodex(work);
    summary.cliArchive = ACCEPTANCE_CODEX_ARCHIVES[`${process.platform}-${process.arch}`];
    const gitDirectory = process.platform === "win32" ? path.dirname(command("find-git", "where.exe", ["git"]).trim().split(/\r?\n/)[0]) : "/usr/bin";
    const profile = path.join(work, "update-profile"), freshProfile = path.join(work, "fresh-profile");
    mkdirSync(profile); mkdirSync(freshProfile); profiles.push(profile, freshProfile);
    const clientEnv = profileDirectory => acceptanceClientEnvironment({ env: process.env, cliDirectory: path.dirname(cli), profile: profileDirectory, gitDirectory });
    const updateEnv = clientEnv(profile), freshEnv = clientEnv(freshProfile);
    const globalNode = spawnSync(process.platform === "win32" ? "where.exe" : "/bin/sh", process.platform === "win32" ? ["node"] : ["-c", "command -v node"], { env: updateEnv, encoding: "utf8", windowsHide: true });
    assert.notEqual(globalNode.status, 0, "Consumer PATH must not provide global Node");
    assert.equal(command("cli-version", cli, ["--version"], { env: updateEnv }).trim(), `codex-cli ${ACCEPTANCE_CODEX_VERSION}`);
    assert.equal(existsSync(path.join(profile, "auth.json")), false);
    const sourcePackage = process.platform === "darwin" ? "scripts/macos/package-plugin.mjs" : "scripts/windows/package-windows-plugin.mjs";
    const oldBundle = path.join(work, "previous-bundle"), newBundle = path.join(work, "candidate-bundle");
    command("package-previous", process.execPath, [path.join(options.previous, sourcePackage), "--runtime", options.runtime, "--output", oldBundle], { cwd: options.previous });
    command("package-candidate", process.execPath, [sourcePackage, "--runtime", options.runtime, "--output", newBundle]);
    summary.previousPackage = { ...verifyInstalledBundle({ bundle: oldBundle, installed: oldBundle, commit: previousCommit }), kind: "rebuilt-fixture" };
    summary.package = verifyInstalledBundle({ bundle: newBundle, installed: newBundle, commit: sourceCommit });
    const marketplace = path.join(work, "marketplace"), packageRoot = path.join(marketplace, "plugin");
    mkdirSync(path.join(marketplace, ".claude-plugin"), { recursive: true });
    cpSync(path.join(repository, ".claude-plugin/marketplace.json"), path.join(marketplace, ".claude-plugin/marketplace.json"));
    cpSync(oldBundle, packageRoot, { recursive: true });
    function install(label, environment, profileDirectory, bundle, commit, addMarketplace) {
      if (addMarketplace) command(`${label}-marketplace`, cli, ["plugin", "marketplace", "add", ".", "--json"], { cwd: marketplace, env: environment });
      const added = lastJson(command(`${label}-install`, cli, ["plugin", "add", pluginId, "--json"], { env: environment }));
      const listing = lastJson(command(`${label}-list`, cli, ["plugin", "list", "--marketplace", marketplaceName, "--json"], { env: environment }));
      const installed = selectedCodexCache({ added, listing, pluginId, profile: profileDirectory });
      verifyInstalledBundle({ bundle, installed, commit });
      return installed;
    }
    const oldInstalled = install("previous", updateEnv, profile, oldBundle, previousCommit, true);
    passed("previous-loader-and-inventory");
    const seed = `const {Run,seedTemplates,bootstrapSmokeTemplates}=await import('./scripts/rehearsals/rehearse-client-init-smoke.ts');
const run=new Run(process.argv[1]); const revision=seedTemplates(run,process.argv[2],process.argv[3],process.env);
if(revision!==process.argv[4])throw Error('template-source');
await bootstrapSmokeTemplates({databaseUrl:process.env.DATABASE_URL,run,work:process.argv[5],codeSha:process.argv[6],requestId:'shared-acceptance',workflowRun:process.env.GITHUB_RUN_ID});`;
    command("previous-seed", process.execPath, ["--import", "tsx", "--input-type=module", "-e", seed,
      path.join(privateRoot, "seed.log"), options.templates, path.join(privateRoot, "template-snapshot.json"), templateCommit, privateRoot, previousCommit],
    { cwd: options.previous, env: { ...process.env, DATABASE_URL: database } });
    const port = 45438;
    const oldNext = path.join(options.previous, "node_modules/next/dist/bin/next");
    activeServer = await startSmokeServer({ databaseUrl: database, log: path.join(privateRoot, "old-server.log"), port }, {
      launch: (file, args, settings) => spawn(file, args.map(value => value.endsWith("node_modules/next/dist/bin/next") || value.endsWith("node_modules\\next\\dist\\bin\\next") ? oldNext : value), { ...settings, cwd: options.previous }),
    });
    const origin = activeServer.origin;
    const token = newToken(), userId = await db(async client => {
      const user = await client.user.create({ data: { login: `smb-${randomUUID().slice(0, 8)}`, githubId: -randomInt(1, 2_000_000_000) } });
      await client.userToken.create({ data: { userId: user.id, hash: token.hash, label: "e2e smoke" } });
      return user.id;
    });
    users.push(userId);
    await db(client => changeUserPlan(client, { userId, plan: "max", note: "GitHub shared distribution acceptance" }));
    function helper(bundle, repo, environment, task, args, expected = 0) {
      const invocation = nativeBundleCommand(bundle, task, [...args, "--root", repo]);
      return command(`${task}-${++sequence}`, invocation.file, invocation.args, { cwd: repo, env: environment, expected });
    }
    async function withForegroundSession(bundle, connected, action) {
      const codex = args => lastJson(helper(bundle, connected.repo, connected.env, "codex", args));
      const started = codex(["prepare", "--commit", "no", "--propose", "no"]);
      assert.equal(started.event, "started");
      const session = started.session;
      sessions.push({ bundle, connected, session });
      try {
        return await action(key => {
          const result = codex(["next", "--session", session, "--key", key]);
          assert.equal(result.event, "next");
          assert.equal(result.session, session);
          return result.pipeline;
        });
      } finally {
        assert.equal(codex(["stop", "--session", session]).event, "stopping");
        assert.equal(codex(["release", "--session", session]).event, "released");
        sessions.pop();
      }
    }
    async function connection(label, bundle, environment) {
      const directory = path.join(work, label); mkdirSync(directory);
      const repo = createRepository(directory, `shared-${label}-${randomUUID().slice(0, 8)}`); fixtures.push(repo);
      const env = { ...environment, HARNESS_TOKEN: token.plain, HARNESS_SERVER: origin };
      const project = lastJson(helper(bundle, repo, env, "init", ["--register", "--client", "codex"]));
      writeFileSync(path.join(repo, "harness.json"), JSON.stringify({ version: 1, project, language: "en",
        workspaces: [{ id: "app", path: ".", agent: "app-dev", verify: ["npm test"] }] }, null, 2) + "\n");
      const before = managedBytes(repo);
      helper(bundle, repo, env, "init", ["--client", "codex", "--dry-run"]);
      assert.deepEqual(managedBytes(repo), before);
      helper(bundle, repo, env, "init", ["--client", "codex"]);
      assert.equal(lastJson(helper(bundle, repo, env, "codex", ["complete-init"])).event, "connected");
      git(repo, ["add", "-A"]); git(repo, ["commit", "-qm", "Record installed acceptance fixture"]);
      return { repo, env, project };
    }
    const previous = await connection("update", oldInstalled, updateEnv);
    const probe = `import {pathToFileURL} from 'node:url';import path from 'node:path';
const api=await import(pathToFileURL(path.join(process.argv[1],'runtime/mcp-client.mjs')).href);
const input=api.connectionInput(process.argv[2],{client:'codex'});const operation=JSON.parse(process.argv[3]);
const value=operation.raw?await api.mcpRequest(input,'tools/call',{name:'agent_next',arguments:{project:input.config.project.slug,client:'codex',...operation.args,installation:{...input.installation,clientSurfaceHash:'0'.repeat(64)}}}):await api.callTool(input,operation.name,operation.args);
console.log(JSON.stringify(value));`;
    function call(bundle, connected, operation) {
      const node = path.join(bundle, process.platform === "win32" ? "runtime/windows/node/node.exe" : "runtime/macos/node/bin/node");
      return lastJson(command("installed-mcp", node, ["--input-type=module", "-e", probe, bundle, connected.repo, JSON.stringify(operation)], { cwd: connected.repo, env: connected.env }));
    }
    const role = { agent: "doc-auditor", execution: { kind: "standalone" } };
    const opened = call(oldInstalled, previous, { name: "agent_next", args: role });
    stage = "previous-agent-pin";
    summary.pinObservation = { done: opened.done, receipt: Boolean(opened.receipt), release: Boolean(opened.templateRelease), instruction: typeof opened.instruction === "string" };
    assert.equal(opened.done, false); assert.ok(opened.receipt && opened.templateRelease && typeof opened.instruction === "string");
    const projectRow = await db(client => client.project.findUniqueOrThrow({ where: { slug: previous.project.slug } }));
    const waitingItem = await withForegroundSession(oldInstalled, previous, next => openWaitingItem({ db, projectId: projectRow.id, next }));
    const pinState = () => db(client => client.agentRun.findMany({ where: { projectId: projectRow.id }, orderBy: { id: "asc" },
      select: { id: true, agent: true, stepId: true, revision: true, templateReleaseId: true, templateLanguage: true, templatePinOrigin: true, closedAt: true,
        steps: { orderBy: { id: "asc" }, select: { id: true, stepId: true, outcome: true, accepted: true } } } }));
    const pinned = await pinState(), files = managedBytes(previous.repo);
    const privateBefore = await db(client => readPrivatePipelineUpgradeState(client, projectRow.id, waitingItem.board.currentRunId));
    assert.equal(privateBefore.item.boardItemId, waitingItem.id);
    assert.equal(privateBefore.item.closedAt, null);
    assert.ok(privateBefore.definitions.length > 0);
    assert.ok(pinned.length > 0);
    const usage = () => db(client => client.user.findUniqueOrThrow({ where: { id: userId },
      select: { usageRunCount: true, usageWindowStartedAt: true } }));
    const usageBeforeMigration = await usage();
    assert.ok(usageBeforeMigration.usageRunCount > 0);
    assert.ok(usageBeforeMigration.usageWindowStartedAt instanceof Date);
    const subscriptionBeforeMigration = await db(client => legacySubscription(client, userId));
    const projectBeforeMigration = await db(client => legacyProject(client, projectRow.id));
    command("deploy-candidate-migrations", process.execPath, [path.join(repository, "node_modules/prisma/build/index.js"), "migrate", "deploy"],
      { env: { ...process.env, DATABASE_URL: database } });
    withDatabase = withPrisma;
    assert.deepEqual(await appliedReviewedMigrations(), reviewedMigrations.map(([name]) => name));
    stage = "migrated-admin-schema";
    await db(async client => {
      assert.deepEqual(await client.user.findUniqueOrThrow({ where: { id: userId },
        select: { restrictedAt: true, webSessionVersion: true, memberActionVersion: true } }),
      { restrictedAt: null, webSessionVersion: 0, memberActionVersion: 0 });
      for (const [name, table] of Object.entries({
        adminOperator: client.adminOperator, adminSession: client.adminSession, adminNonce: client.adminNonce,
        adminAccessLog: client.adminAccessLog, adminChangeTicket: client.adminChangeTicket, accountDeletionGrant: client.accountDeletionGrant,
        usageDaily: client.usageDaily, usageReceipt: client.usageReceipt, usageAccountDay: client.usageAccountDay,
        usagePlanChange: client.usagePlanChange, usageRunPlan: client.usageRunPlan, pipelineStageObservation: client.pipelineStageObservation,
        pipelineAcceptanceLink: client.pipelineAcceptanceLink, billingSnapshot: client.billingSnapshot, billingAgreement: client.billingAgreement,
        billingMovement: client.billingMovement, opsBucket: client.opsBucket, serviceNotice: client.serviceNotice,
      })) assert.equal(await table.count(), 0, name + " must start empty");
    });
    passed("migration-preserves-member-access-and-starts-admin-data-empty");
    await db(async client => {
      for (const name of ["workflowWorkspace", "workflowInstance", "workflowArtifact", "workflowEntry"]) {
        assert.equal(await client[name].count(), 0, name + " must start empty");
      }
    });
    passed("migration-starts-workflow-storage-empty");
    stage = "project-read-floor";
    await db(async client => {
      const projection = await readProjectSpace(client, { userId, webSessionVersion: 0 }, projectRow.id);
      assertProjectReadFloor(projectBeforeMigration, await legacyProject(client, projectRow.id), projection,
        await client.projectSpace.count(), await client.workflowInstance.count({ where: { projectSpaceId: { not: null } } }));
    });
    passed("migration-preserves-previous-project-as-read-only-projection");
    const preservation = command("populated-project-space-migration", process.execPath,
      ["--import", "./tests/server/register-server-only.mjs", "--import", "tsx", "--test", "--test-reporter=tap",
        "tests/server/integration/unified-project-space-migration.test.ts"], { env: { ...process.env, DATABASE_URL: database, TEST_DATABASE_URL: database } });
    assertPopulatedMigrationReceipt(preservation);
    summary.populatedProjectMigration = { executed: 1, passed: 1, failed: 0, skipped: 0 };
    passed("populated-pre-a0-migration-preserves-approved-result-and-receipts");
    await db(client => assertBillingShadowUpgrade(client, subscriptionBeforeMigration));
    passed("migration-preserves-subscription-and-starts-billing-shadow-empty");
    await db(client => assertSharedRecipeUpgrade(client, projectRow.id, privateBefore));
    passed("migration-preserves-private-pipeline-and-seeds-exact-recipes");
    assert.deepEqual(await db(client => client.userToken.findMany({ where: { userId }, select: { sessionApprovals: true, parentTokenId: true } })),
      [{ sessionApprovals: false, parentTokenId: null }]);
    assert.deepEqual(await db(client => client.project.findUniqueOrThrow({ where: { id: projectRow.id },
      select: { claudeModel: true, codexModel: true, modelRevision: true } })), { claudeModel: null, codexModel: null, modelRevision: 0 });
    assert.deepEqual(await db(client => client.pipelineRun.findUniqueOrThrow({ where: { id: waitingItem.board.currentRunId },
      select: { modelSnapshot: true, modelOwnerClient: true, modelOwnerModel: true, modelWorkRunId: true } })),
      { modelSnapshot: null, modelOwnerClient: null, modelOwnerModel: null, modelWorkRunId: null });
    stage = "migrated-account-usage";
    assert.deepEqual(await usage(), usageBeforeMigration);
    const signupPass = { source: "signup", grantKey: "signup", position: 1, orderId: null, expiresAt: null, usedAt: null };
    const passes = accountId => db(client => client.usageResetPass.findMany({ where: { userId: accountId },
      select: { source: true, grantKey: true, position: true, orderId: true, expiresAt: true, usedAt: true } }));
    assert.deepEqual(await passes(userId), [signupPass]);
    const newAccount = await db(client => client.user.create({ data: { login: "acceptance-signup", githubId: -2_000_000_000 }, select: { id: true } }));
    users.push(newAccount.id);
    assert.deepEqual(await passes(newAccount.id), [signupPass]);
    passed("migration-preserves-usage-and-grants-signup-passes");
    const migratedConnection = await connection("migrated-previous", oldInstalled, updateEnv);
    const migratedProject = await db(client => client.project.findUniqueOrThrow({ where: { slug: migratedConnection.project.slug },
      select: { id: true, modelRevision: true } }));
    assert.notEqual(migratedProject.id, projectRow.id);
    assert.equal(migratedProject.modelRevision, 0);
    assert.deepEqual(call(oldInstalled, previous, { name: "agent_next", args: role }).receipt, opened.receipt);
    await withForegroundSession(oldInstalled, previous, next => {
      const stillWaiting = next(waitingItem.key);
      assert.equal(stillWaiting.action, "wait");
      assert.deepEqual(stillWaiting.gateEntry, waitingItem.wait.gateEntry);
      assert.deepEqual(stillWaiting.templateRelease, waitingItem.wait.templateRelease);
    });
    assert.deepEqual(await pinState(), pinned);
    assert.deepEqual(managedBytes(previous.repo), files);
    passed("previous-server-on-migrated-model-schema");
    await activeServer.stop(); activeServer = undefined;
    activeServer = await startSmokeServer({ databaseUrl: database, log: path.join(privateRoot, "candidate-server.log"), port });
    assert.equal(activeServer.origin, origin);
    const resumed = call(oldInstalled, previous, { name: "agent_next", args: role });
    assert.deepEqual(resumed.receipt, opened.receipt); assert.equal(resumed.instruction, opened.instruction);
    assert.deepEqual(resumed.templateRelease, opened.templateRelease);
    assert.deepEqual(await pinState(), pinned); assert.deepEqual(managedBytes(previous.repo), files);
    const refusal = call(oldInstalled, previous, { raw: true, args: { ...role, outcome: "ok", receipt: opened.receipt } });
    const parsed = parseToolResponse(refusal.contentType, refusal.body, refusal.id);
    assert.equal(parsed.ok, false); assert.equal(parsed.error.code, "access-refused");
    assert.deepEqual(await pinState(), pinned);
    passed("previous-plugin-new-server-pins-and-refusal");
    renameSync(packageRoot, path.join(work, "previous-marketplace")); cpSync(newBundle, packageRoot, { recursive: true });
    const installed = install("candidate", updateEnv, profile, newBundle, sourceCommit, false);
    const beforeUpdate = managedBytes(previous.repo);
    helper(installed, previous.repo, previous.env, "init", ["--client", "codex", "--dry-run"]);
    assert.deepEqual(managedBytes(previous.repo), beforeUpdate);
    helper(installed, previous.repo, previous.env, "init", ["--client", "codex"]);
    const updatedLock = JSON.parse(readFileSync(path.join(previous.repo, "harness.lock.json"), "utf8"));
    const updatedRoles = updatedLock.clients.codex.files.filter(name => name.startsWith(CODEX_ROLE_DIRECTORY));
    assert.ok(updatedRoles.includes(codexRoleFile("app-dev")), "Update did not install the Stagekeeper role files");
    for (const name of updatedRoles) assert.ok(existsSync(path.join(previous.repo, name)), "Update lost a Stagekeeper role file");
    assert.equal(Object.keys(updatedLock.files).some(name => name.startsWith(LEGACY_CODEX_ROLE_DIRECTORY)), false, "Update kept legacy role entries");
    assert.equal(existsSync(path.join(previous.repo, LEGACY_CODEX_ROLE_DIRECTORY)), false, "Update left the legacy Codex role directory");
    assert.equal(lastJson(helper(installed, previous.repo, previous.env, "codex", ["complete-init"])).event, "connected");
    assert.deepEqual(await pinState(), pinned);
    assert.deepEqual(call(installed, previous, { name: "agent_next", args: role }).receipt, opened.receipt);
    await verifyForegroundPluginLoading({ cli, env: updateEnv, repo: previous.repo, installed, pluginId });
    passed("updated-cache-and-preserved-pins");
    stage = "codex-mcp-stored-connection";
    summary.codexMcp = await verifyStoredConnectionMcp({ cli, env: updateEnv, repo: previous.repo, token: token.plain, origin, home: path.join(privateRoot, "device-home") });
    passed("codex-mcp-uses-stored-connection");
    if (options.foregroundTemplates) {
      stage = "foreground-template-release";
      const beforeForegroundRelease = managedBytes(previous.repo);
      const root = options.foregroundTemplates, commit = options.foregroundCommit;
      assert.equal(git(root, ["rev-parse", "HEAD"]), commit);
      assert.equal(git(root, ["status", "--porcelain", "--untracked-files=all"]), "");
      const parent = git(root, ["rev-parse", "HEAD^"]);
      git(root, ["merge-base", "--is-ancestor", foregroundTemplateBase, commit]);
      const changed = git(root, ["diff", "--name-only", foregroundTemplateBase, commit]).split("\n");
      assert.ok(changed.length > 0 && changed.every(file => /^[^/]+\/CODEX\.runbook\.md$/.test(file)), "Foreground release changed another template");
      const { readTemplateSources } = await import("../templates/template-seed-query.ts");
      const { publishTemplateRelease, activateTemplateRelease } = await import("../../src/server/templates/api.ts");
      const audit = { actor: "shared-acceptance", environment: "test", targetProfileId: "isolated-smoke",
        targetIdentityHash: "0".repeat(64), codeSha: sourceCommit, workflowRun: process.env.GITHUB_RUN_ID };
      const published = await db(client => publishTemplateRelease(client, { requestId: "foreground-publish", audit,
        rows: readTemplateSources(root), source: { kind: "git", repository: "Sangeok/harness-templates", commit } }));
      assert.ok(published.ok, "Foreground template publication failed");
      const { revision } = await db(client => client.templateChannel.findUniqueOrThrow({ where: { id: "default" } }));
      const activated = await db(client => activateTemplateRelease(client, { requestId: "foreground-activate", audit,
        releaseId: published.item.releaseId, expectedRevision: revision }));
      assert.ok(activated.ok, "Foreground fixture activation failed");
      const continued = call(installed, previous, { name: "agent_next", args: role });
      assert.deepEqual(continued.receipt, opened.receipt);
      assert.deepEqual(continued.templateRelease, opened.templateRelease);
      assert.deepEqual(await pinState(), pinned);
      assert.deepEqual(managedBytes(previous.repo), beforeForegroundRelease);
      assert.notEqual(published.item.releaseId, waitingItem.board.run.templateReleaseId);
      summary.foregroundRelease = { commit, parent, comparisonBase: foregroundTemplateBase, id: published.item.releaseId };
      passed("foreground-release-preserves-older-run");
    }
    summary.foregroundResume = await withForegroundSession(installed, previous, next => verifyApprovedResume({
      db, userId, checkpoint: waitingItem, next,
      readRole: ({ agent, key, entry, execution, agentRunId }) => call(installed, previous,
        { name: "agent_next", args: { agent, key, entry, execution, agentRunId } }),
    }));
    passed("keyed-resume-preserves-run-and-advances-once-after-approval");
    assert.equal(readdirSync(freshProfile).length, 0);
    const freshInstalled = install("fresh", freshEnv, freshProfile, newBundle, sourceCommit, true);
    const fresh = await connection("new-user", freshInstalled, freshEnv);
    await verifyForegroundPluginLoading({ cli, env: freshEnv, repo: fresh.repo, installed: freshInstalled, pluginId });
    if (summary.foregroundRelease) {
      const metadata = JSON.parse(readFileSync(path.join(fresh.repo, "docs/harness/codex-package.json"), "utf8"));
      assert.equal(metadata.installation.releaseId, summary.foregroundRelease.id);
      const runbook = readFileSync(path.join(fresh.repo, "docs/harness/codex-runbook.md"), "utf8");
      const inquiry = /^## Where things stand\r?\n([\s\S]*?)(?=^## )/m.exec(runbook)?.[1] ?? "";
      for (const tool of ["project_get", "board_get", "board_list"]) assert.ok(inquiry.includes("mcp__harness__" + tool), "Missing board inquiry tool");
      assert.ok(!inquiry.includes("mcp__harness__pipeline_next"), "Board inquiry advances the pipeline");
      const cycle = /^## The cycle[^\n]*\n([\s\S]*?)(?=^## )/m.exec(runbook)?.[1] ?? "";
      assert.ok(cycle.includes("`next --session <id>`") && cycle.includes("`next --session <id> --key <KEY>`"), "Execution cycle lost its foreground helper calls");
      assert.doesNotMatch(cycle, /(?:mcp__harness__)?pipeline_next\s*\(/, "Execution cycle calls the pipeline directly");
      passed("foreground-release-installed-in-fresh-checkout");
    }
    passed("empty-cache-real-init-and-mcp");
    const changedRole = codexRoleFile("app-dev"), changedFile = path.join(fresh.repo, changedRole), original = readFileSync(changedFile);
    const lockFile = path.join(fresh.repo, "harness.lock.json"), originalLock = JSON.parse(readFileSync(lockFile, "utf8"));
    writeFileSync(changedFile, Buffer.concat([original, Buffer.from("\n# acceptance owner edit\n")]));
    helper(freshInstalled, fresh.repo, fresh.env, "init", ["--client", "codex"], "failure");
    const pending = JSON.parse(readFileSync(lockFile, "utf8"));
    assert.equal(pending.clients.codex.state, "pending");
    assert.deepEqual(pending.files[changedRole], originalLock.files[changedRole]);
    assert.ok(readFileSync(changedFile, "utf8").endsWith("# acceptance owner edit\n"));
    helper(freshInstalled, fresh.repo, fresh.env, "codex", ["prepare", "--commit", "no", "--propose", "no"], "failure");
    writeFileSync(changedFile, original);
    helper(freshInstalled, fresh.repo, fresh.env, "init", ["--client", "codex"]);
    assert.equal(JSON.parse(readFileSync(lockFile, "utf8")).clients.codex.state, "ready");
    passed("modified-file-pending-refusal-and-recovery");
    for (const connected of [previous, fresh]) {
      const bundle = connected === previous ? installed : freshInstalled;
      git(connected.repo, ["add", "-A"]);
      if (git(connected.repo, ["status", "--porcelain"])) git(connected.repo, ["commit", "-qm", "Record verified acceptance update"]);
      const started = lastJson(helper(bundle, connected.repo, connected.env, "session", ["--start", "--client", "codex", "--commit", "no", "--propose", "no"]));
      assert.equal(started.event, "started");
      assert.ok(typeof started.session === "string"); sessions.push({ bundle, connected, session: started.session });
      assert.equal(lastJson(helper(bundle, connected.repo, connected.env, "session", ["--check", "--session", started.session])).event, "owned");
      helper(bundle, connected.repo, connected.env, "session", ["--stop", "--session", started.session]);
      assert.equal(lastJson(helper(bundle, connected.repo, connected.env, "session", ["--release", "--session", started.session])).event, "released");
      sessions.pop();
      const status = lastJson(helper(bundle, connected.repo, connected.env, "background", ["--status"]));
      assert.equal(status.running, false); assert.equal(Boolean(status.held), false);
    }
    assert.equal(existsSync(path.join(profile, "auth.json")), false); assert.equal(existsSync(path.join(freshProfile, "auth.json")), false);
    passed("installed-session-lifecycle-without-model-auth");
    completed = true;
  } catch (error) {
    cleanupUnconfirmed ||= error?.cleanupFailed === true;
    summary.failure = stage;
    summary.error = { name: error?.name, code: error?.code,
      location: /rehearse-shared-distribution\.mjs:\d+:\d+/.exec(error?.stack ?? "")?.[0] };
  } finally {
    const errors = [];
    if (cleanupUnconfirmed) errors.push("process-cleanup-unconfirmed");
    for (const held of sessions) {
      try {
        for (const operation of ["stop", "release"]) {
          const invocation = nativeBundleCommand(held.bundle, "session", ["--" + operation, "--session", held.session, "--root", held.connected.repo]);
          const output = command("cleanup-session-" + operation, invocation.file, invocation.args, { cwd: held.connected.repo, env: held.connected.env });
          if (operation === "release") assert.equal(lastJson(output).event, "released");
        }
      } catch { errors.push("session-unsettled"); }
    }
    try { await activeServer?.stop(); summary.cleanup.server = "pass"; } catch { errors.push("server-stop"); }
    if (errors.length === 0) {
      try {
        for (const id of users) await db(client => client.user.delete({ where: { id } }));
        assert.equal(await db(client => client.user.count({ where: { id: { in: users } } })), 0);
        for (const root of fixtures) rmSync(root, { recursive: true });
        for (const profile of profiles) rmSync(profile, { recursive: true });
        summary.cleanup.fixture = "pass";
        summary.cleanup.client = "pass";
        const { default: pg } = await import("pg");
        const adminUrl = new URL(database); adminUrl.pathname = "/postgres";
        const admin = new pg.Client({ connectionString: adminUrl.href });
        await admin.connect();
        try { await admin.query(`DROP DATABASE "${dbUrl.pathname.slice(1)}"`); } finally { await admin.end(); }
        summary.cleanup.database = "pass";
      } catch { errors.push("fixture-or-database"); }
    }
    summary.cleanup.errors = errors;
    summary.result = completed && errors.length === 0 ? "pass" : "fail";
    save(); console.log(JSON.stringify({ result: summary.result, failure: summary.failure, checks: summary.checks, modelCalls: 0, cleanup: summary.cleanup }));
    if (summary.result !== "pass") process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(JSON.stringify({ result: "preflight-failed", name: error?.name, code: error?.code,
      location: /rehearse-shared-distribution\.mjs:\d+:\d+/.exec(error?.stack ?? "")?.[0] }));
    process.exitCode = 1;
  });
}
