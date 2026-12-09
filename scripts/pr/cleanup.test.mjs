import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fork } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { fixture } from "./testing/closeout-fixture.mjs";
import { context, git, branchHead, inspectFiles } from "./git-workspace.mjs";
import { loadTask, withGuard, saveTask } from "./task-state.mjs";

const holderFile = fileURLToPath(new URL("./process-usage/testing/usage-holder.mjs", import.meta.url));
const nativeRemoval = process.platform === "win32" || process.platform === "darwin" && process.getuid() > 0 && process.getuid() === process.geteuid();
const removalRequired = process.env.STAGEKEEPER_CLOSEOUT_NATIVE_REQUIRED === "1";

function nextPackageLink(worktree, pkg, suffix) {
  const target = path.join(worktree, "node_modules", pkg);
  const link = path.join(worktree, ".next", "node_modules", pkg + "-" + suffix);
  fs.mkdirSync(target, { recursive: true });
  fs.mkdirSync(path.dirname(link), { recursive: true });
  const relative = path.relative(path.dirname(link), target);
  if (process.platform === "win32") fs.symlinkSync(target, link, "junction");
  else fs.symlinkSync(relative, link, "dir");
  return link;
}

function removingSiblings(f, task) {
  return fs.readdirSync(f.directory).filter(name => name.startsWith(path.basename(task.path) + ".stagekeeper-removing-"));
}

test("Next package links merge and are removed automatically wherever the native usage check qualifies", async t => {
  const f = fixture(t, { native: true }); await f.bootstrap();
  const a = await f.create("next-a"), b = await f.create("next-b"), head = f.commit(a);
  f.pr(a, head);
  nextPackageLink(a.path, "pg", "587764f78a6c7a9c");
  nextPackageLink(a.path, "@prisma/client", "2c3a283f134fdcb6");
  const ctx = await context(f.root), { record } = await loadTask(ctx, a.task);
  const result = await f.run(f.effect(a, head));
  if (removalRequired) assert.ok(nativeRemoval, "required native removal host unavailable");
  assert.equal(f.state.puts, 1); assert.equal(result.merge.head, head) ;
  if (nativeRemoval && (removalRequired || result.phase === "complete")) {
    assert.equal(result.phase, "complete", JSON.stringify(result));
    assert.equal(result.exitCode, 0);
    assert.equal(result.lastObservation.capability, "qualified");
    assert.equal(result.lastObservation.status, "clear"); assert.equal(result.lastObservation.coverageComplete, true);
    assert.equal(await branchHead(ctx, a.branchName), null);
    f.absent(a.path); f.absent(record.admin); assert.deepEqual(removingSiblings(f, a), []);
    assert.equal(f.git(["worktree", "list", "--porcelain"]).includes(a.branchName), false);
  } else {
    assert.equal(result.phase, "cleanup-pending", JSON.stringify(result)) ;
    assert.deepEqual(result.reasons, nativeRemoval && result.reasons[0] === "usage-unverified" ? ["usage-unverified"] : ["unqualified-profile"]);
    assert.equal(await branchHead(ctx, a.branchName), head);
    assert.ok(fs.existsSync(a.path) && fs.existsSync(record.admin));
  }
  assert.equal(await branchHead(ctx, b.branchName), f.base);
  assert.equal(fs.readFileSync(path.join(b.path, "README.md"), "utf8"), "fixture\n");
});

test("a built task on an unqualified host is handed off and its local closeout waits for manual removal", async t => {
  const f = fixture(t); await f.bootstrap();
  const a = await f.create("merged-build"), b = await f.create("retired-build"), head = f.commit(a);
  f.pr(a, head);
  const links = [nextPackageLink(a.path, "pg", "587764f78a6c7a9c"), nextPackageLink(a.path, "@prisma/client", "2c3a283f134fdcb6")];
  const retiredLink = nextPackageLink(b.path, "pg", "587764f78a6c7a9c");
  const removal = "unqualified-profile";
  const inspected = await f.run({ operation: "inspect", task: a.task });
  assert.deepEqual(inspected.local.reasons, []);
  assert.deepEqual(inspected.local.files.removalReasons, []);
  assert.equal(Object.hasOwn(inspected.local.files, "buildLinks"), false);
  f.mergeRemote();
  const merged = await f.run(f.effect(a, head));
  assert.equal(merged.phase, "cleanup-pending", JSON.stringify(merged)); assert.deepEqual(merged.reasons, [removal]);
  assert.equal(merged.merge.head, head); assert.equal(f.state.puts, 0);
  assert.equal(f.git(["rev-parse", a.branchName]), head); assert.equal(fs.existsSync(path.join(a.path, "node_modules", "pg")), true);
  for (const link of links) fs.unlinkSync(link);
  f.git(["worktree", "remove", "--", a.path]);
  const ack = await f.run(f.effect(merged, head, "acknowledge-removal", { externalRemovalConfirmed: true }));
  assert.equal(ack.exitCode, 0, JSON.stringify(ack));
  const done = await f.run(f.effect(ack, head, "cleanup"));
  assert.equal(done.phase, "complete", JSON.stringify(done));
  assert.equal(f.git(["for-each-ref", "--format=%(refname)", "refs/heads/" + a.branchName]), "");
  const retired = await f.run(f.effect(b, f.base, "retire"));
  assert.equal(retired.phase, "cleanup-pending", JSON.stringify(retired)); assert.deepEqual(retired.reasons, [removal]);
  assert.equal(retired.purpose, "retire"); assert.equal(f.git(["rev-parse", b.branchName]), f.base);
  assert.equal(fs.existsSync(retiredLink), true); assert.equal(f.state.puts, 0);
});

test("Next package link pointing into a sibling blocks complete before a merge request", async t => {
  const f = fixture(t); await f.bootstrap();
  const a = await f.create("source"), b = await f.create("sibling"), head = f.commit(a);
  f.pr(a, head);
  const link = nextPackageLink(a.path, "pg", "587764f78a6c7a9c");
  fs.unlinkSync(link);
  fs.symlinkSync(b.path, link, process.platform === "win32" ? "junction" : "dir");
  const result = await f.run(f.effect(a, head));
  assert.deepEqual(result.reasons, ["linked-path"]); assert.equal(result.phase, "working");
  assert.equal(f.state.puts, 0); assert.equal(f.git(["rev-parse", a.branchName]), head);
  assert.equal(f.git(["rev-parse", b.branchName]), f.base);
  assert.equal(fs.readFileSync(path.join(link, "README.md"), "utf8"), "fixture\n");
});

test("Next package link retargeted during the final usage check preserves both branches and the merge receipt", async t => {
  const f = fixture(t);
  await f.bootstrap();
  const a = await f.create("changed"), b = await f.create("untouched"), head = f.commit(a);
  f.pr(a, head);
  const link = nextPackageLink(a.path, "@prisma/client", "2c3a283f134fdcb6");
  f.ports.inspectUsage = async () => {
    if (f.state.pr.merged) {
      fs.unlinkSync(link); fs.symlinkSync(b.path, link, process.platform === "win32" ? "junction" : "dir");
    }
    return { status: "clear", capability: { status: "qualified" }, observationPerformed: true,
      observation: { coverageComplete: true }, observer: { state: "settled" } };
  };
  const result = await f.run(f.effect(a, head));
  assert.deepEqual(result.reasons, ["linked-path"]); assert.equal(result.phase, "cleanup-pending");
  assert.equal(result.merge.head, head); assert.equal(f.state.puts, 1);
  assert.equal(result.worktree.state, "present"); assert.equal(result.branch.state, "not-started");
  assert.equal(f.git(["rev-parse", a.branchName]), head); assert.equal(f.git(["rev-parse", b.branchName]), f.base);
  assert.equal(fs.readFileSync(path.join(link, "README.md"), "utf8"), "fixture\n");
});

test("native runtime removes only a qualified clear target and preserves an unverified target", async t => {
  const f = fixture(t, { native: true }); await f.bootstrap();
  const a = await f.create("native-a"), b = await f.create("native-b"), head = f.commit(a); f.pr(a, head);
  fs.mkdirSync(path.join(a.path, "node_modules", "pg"), { recursive: true });
  fs.writeFileSync(path.join(a.path, "node_modules", "pg", "index.js"), "fixture");
  fs.mkdirSync(path.join(a.path, ".next", "node_modules"), { recursive: true });
  const result = await f.run(f.effect(a, head));
  const qualified = nativeRemoval;
  if (process.env.STAGEKEEPER_CLOSEOUT_NATIVE_REQUIRED === "1") {
    assert.equal(qualified, true, "required native profile unavailable");
    assert.equal(result.phase, "complete", JSON.stringify(result));
  }
  if (result.phase === "complete") {
    assert.equal(qualified, true);
    assert.equal(result.phase, "complete", JSON.stringify(result)); f.absent(a.path);
    assert.equal(f.git(["for-each-ref", "--format=%(refname)", "refs/heads/" + a.branchName]), "");
  } else {
    assert.equal(result.phase, "cleanup-pending", JSON.stringify(result));
    assert.deepEqual(result.reasons, [result.capability === "unqualified" ? "unqualified-profile" : "usage-unverified"]);
    assert.equal(fs.existsSync(a.path), true); assert.equal(f.git(["rev-parse", a.branchName]), head);
    f.git(["worktree", "remove", "--", a.path]);
    const ack = await f.run(f.effect(result, head, "acknowledge-removal", { externalRemovalConfirmed: true }));
    assert.equal(ack.exitCode, 0, JSON.stringify(ack)); assert.equal(f.git(["rev-parse", a.branchName]), head);
    const done = await f.run(f.effect(ack, head, "cleanup"));
    assert.equal(done.phase, "complete", JSON.stringify(done));
    assert.equal(f.git(["for-each-ref", "--format=%(refname)", "refs/heads/" + a.branchName]), "");
  }
  assert.equal(fs.readFileSync(path.join(b.path, "README.md"), "utf8"), "fixture\n");
  assert.equal(f.git(["rev-parse", b.branchName]), f.base); assert.equal(f.state.puts, 1);
  t.diagnostic(JSON.stringify({ platform: process.platform, node: process.version, qualified, outcome: result.phase }));
});

test("unrecognized directory links remain blocked while a native Git experiment checks target and canary preservation", async t => {
  const f = fixture(t); await f.bootstrap(); const a = await f.create("link-a"), b = await f.create("link-b");
  const external = path.join(f.directory, "canary"); fs.mkdirSync(external); fs.writeFileSync(path.join(external, "data"), "preserve");
  fs.mkdirSync(path.join(a.path, "node_modules", "pg"), { recursive: true });
  fs.writeFileSync(path.join(a.path, "node_modules", "pg", "index.js"), "owned cache");
  fs.mkdirSync(path.join(a.path, ".next", "node_modules"), { recursive: true });
  const link = path.join(a.path, ".next", "node_modules", "pg-generated");
  fs.symlinkSync(path.join(a.path, "node_modules", "pg"), link, process.platform === "win32" ? "junction" : "dir");
  const ctx = await context(f.root), stored = await loadTask(ctx, a.task);
  await assert.rejects(() => inspectFiles(ctx, stored.record, { purpose: "handoff" }), { code: "linked-path" });
  await git(ctx, ["worktree", "remove", "--", a.path]);
  const targetRemains = fs.existsSync(a.path);
  if (process.platform !== "win32") assert.equal(targetRemains, false);
  assert.equal(fs.readFileSync(path.join(external, "data"), "utf8"), "preserve");
  assert.equal(fs.readFileSync(path.join(b.path, "README.md"), "utf8"), "fixture\n");
  assert.equal(await branchHead(ctx, a.branchName), f.base);
  t.diagnostic(JSON.stringify({ platform: process.platform, gitRemovalExitedZero: true, targetRemains, unrecognizedLinkRejected: true }));
});

test("present worktree stays intact for busy and unknown usage, including a qualified incomplete observation", async t => {
  const f = fixture(t); await f.bootstrap();
  const a = await f.create(), head = f.commit(a); f.pr(a, head);
  f.ports.inspectUsage = async () => ({ status: "busy", capability: { status: "qualified" }, observationPerformed: true, observation: { coverageComplete: true }, observer: { state: "settled" } });
  const busy = await f.run(f.effect(a, head)); assert.deepEqual(busy.reasons, ["worktree-in-use"]); assert.equal(f.state.puts, 0);
  f.ports.inspectUsage = async () => ({ status: "unknown", capability: { status: "qualified" }, observationPerformed: true, observation: { coverageComplete: false }, observer: { state: "settled" } });
  const unknown = await f.run(f.effect(a, head)); assert.equal(unknown.phase, "cleanup-pending");
  assert.equal(unknown.observationPerformed, true); assert.equal(unknown.purpose, "merged"); assert.equal(unknown.pr.number, 1);
  assert.equal(fs.existsSync(a.path), true); assert.equal(f.git(["rev-parse", a.branchName]), head); assert.equal(f.state.puts, 1);
  f.git(["worktree", "remove", "--", a.path]);
  const ack = await f.run(f.effect(unknown, head, "acknowledge-removal", { externalRemovalConfirmed: true }));
  assert.equal(ack.observationPerformed, false); assert.equal(ack.lastObservation.performed, true);
  const done = await f.run(f.effect(ack, head, "cleanup"));
  assert.equal(done.phase, "complete"); assert.equal(done.observationPerformed, false); assert.equal(done.lastObservation.status, "unknown");
});

test("manual receipt cannot delete a changed tip or a re-created target", async t => {
  const f = fixture(t); await f.bootstrap(); const a = await f.create(), head = f.commit(a); f.pr(a, head);
  const pending = await f.run(f.effect(a, head));
  f.git(["worktree", "remove", "--", a.path]);
  const ack = await f.run(f.effect(pending, head, "acknowledge-removal", { externalRemovalConfirmed: true }));
  f.git(["update-ref", "refs/heads/" + a.branchName, f.base, head]);
  const changed = await f.run(f.effect(ack, head, "cleanup")); assert.deepEqual(changed.reasons, ["head-changed"]);
  assert.equal(f.git(["rev-parse", a.branchName]), f.base);
  f.git(["update-ref", "refs/heads/" + a.branchName, head, f.base]);
  fs.mkdirSync(a.path); fs.writeFileSync(path.join(a.path, "new"), "owned elsewhere");
  const restored = await f.run(f.effect(changed, head, "cleanup")); assert.equal(restored.exitCode, 2);
  assert.equal(fs.readFileSync(path.join(a.path, "new"), "utf8"), "owned elsewhere");
});

test("atomic branch deletion CAS cannot overwrite a concurrent task update", async t => {
  const f = fixture(t); await f.bootstrap(); const a = await f.create(), ctx = await context(f.root), old = await loadTask(ctx, a.task);
  const concurrent = structuredClone(old);
  await withGuard(ctx, "task", a.task, async () => withGuard(ctx, "common", undefined, async () => {
    await saveTask(ctx, concurrent, { reasons: ["newer-state"] });
    await assert.rejects(() => saveTask(ctx, old, { reasons: ["stale-state"] }), { code: "state-changed" });
  }));
  assert.equal((await loadTask(ctx, a.task)).oid, concurrent.oid);
  assert.equal(f.git(["rev-parse", a.branchName]), f.base); assert.equal(fs.existsSync(a.path), true);
});

function pendingTask(f, name) {
  return (async () => {
    const a = await f.create(name), head = f.commit(a); f.pr(a, head);
    const links = [nextPackageLink(a.path, "pg", "587764f78a6c7a9c"), nextPackageLink(a.path, "@prisma/client", "2c3a283f134fdcb6")];
    const pending = await f.run(f.effect(a, head));
    assert.equal(pending.phase, "cleanup-pending", JSON.stringify(pending)); assert.deepEqual(pending.reasons, ["unqualified-profile"]);
    return { a, head, links, pending };
  })();
}

async function interruptRemoval(f, task) {
  const ctx = await context(f.root), requestId = randomUUID();
  let stored;
  await withGuard(ctx, "task", task.task, async () => withGuard(ctx, "common", undefined, async () => {
    stored = await loadTask(ctx, task.task);
    await saveTask(ctx, stored, { worktree: { state: "intent", requestId } });
  }));
  return { ...task, state: stored.oid, requestId };
}

const qualifiedClear = async () => ({ status: "clear", capability: { status: "qualified" }, observationPerformed: true,
  observation: { coverageComplete: true }, observer: { state: "settled" } });

test("a removal interrupted after the build links were unlinked resumes without a fingerprint mismatch", async t => {
  const f = fixture(t); await f.bootstrap();
  const { a, head, links, pending } = await pendingTask(f, "unlinked");
  const interrupted = await interruptRemoval(f, pending);
  for (const link of links) fs.unlinkSync(link);
  f.ports.inspectUsage = qualifiedClear;
  const done = await f.run(f.effect(interrupted, head, "cleanup"));
  assert.equal(done.phase, "complete", JSON.stringify(done));
  f.absent(a.path); assert.equal(f.git(["for-each-ref", "--format=%(refname)", "refs/heads/" + a.branchName]), "");
});

test("a removal interrupted after the move resumes from the moved folder and recover keeps the intent", async t => {
  const f = fixture(t); await f.bootstrap();
  const { a, head, pending } = await pendingTask(f, "moved");
  const b = await f.create("untouched");
  const interrupted = await interruptRemoval(f, pending);
  const moved = a.path + ".stagekeeper-removing-" + interrupted.requestId.slice(0, 8);
  f.git(["worktree", "move", a.path, moved]);
  const recovered = await f.run({ operation: "recover", task: a.task, owner: a.owner, expectedState: interrupted.state });
  assert.equal(recovered.worktree.state, "intent", JSON.stringify(recovered));
  f.ports.inspectUsage = async () => { throw new Error("a moved folder needs no usage observation"); };
  const done = await f.run(f.effect({ ...interrupted, state: recovered.state }, head, "cleanup"));
  assert.equal(done.phase, "complete", JSON.stringify(done));
  f.absent(a.path); f.absent(moved); assert.equal(f.git(["worktree", "list", "--porcelain"]).includes("refs/heads/" + a.branchName + "\n"), false);
  assert.equal(fs.readFileSync(path.join(b.path, "README.md"), "utf8"), "fixture\n");
});

test("a worktree in use stays intact and a later call removes it after release, including paths beyond 260 characters", { skip: !(nativeRemoval && removalRequired) && "requires STAGEKEEPER_CLOSEOUT_NATIVE_REQUIRED=1 on a native removal host" }, async t => {
  const f = fixture(t, { native: true }); await f.bootstrap();
  const a = await f.create("busy-native"), head = f.commit(a); f.pr(a, head);
  let deep = path.join(a.path, "node_modules", "deep");
  while (deep.length < 300) deep = path.join(deep, "segment-of-a-long-cache-path");
  fs.mkdirSync(deep, { recursive: true }); fs.writeFileSync(path.join(deep, "index.js"), "cache");
  const nested = path.join(a.path, "node_modules", "nested"); fs.mkdirSync(nested);
  const holder = f.ownChild(fork(holderFile, [], { cwd: nested, stdio: ["ignore", "ignore", "ignore", "ipc"] }));
  await once(holder, "message");
  const busy = await f.run(f.effect(a, head));
  assert.deepEqual(busy.reasons, ["worktree-in-use"], JSON.stringify(busy));
  assert.equal(fs.readFileSync(path.join(a.path, "change.txt"), "utf8"), "change\n");
  assert.equal(f.git(["rev-parse", a.branchName]), head); assert.deepEqual(removingSiblings(f, a), []);
  assert.equal(busy.phase, process.platform === "win32" ? "cleanup-pending" : "working");
  assert.equal(f.state.puts, process.platform === "win32" ? 1 : 0);
  const exited = once(holder, "exit"); holder.send({ action: "stop" }); await exited;
  const done = await f.run(process.platform === "win32" ? f.effect(busy, head, "cleanup") : f.effect(busy, head));
  assert.equal(done.phase, "complete", JSON.stringify(done));
  f.absent(a.path); assert.deepEqual(removingSiblings(f, a), []); assert.equal(f.state.puts, 1);
});
