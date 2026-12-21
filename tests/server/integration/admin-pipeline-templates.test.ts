import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { it } from "node:test";
import { serveAdmin } from "../../../src/server/admin/handler";
import { readDatabaseClockIn } from "../../../src/server/database-clock";
import { publishTemplateRelease } from "../../../src/server/templates/api";
import { releaseAudit, releaseRows, withReleaseDatabase } from "./template-release-support";

const hash = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const koreanDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" });

it("returns one stable opaque label for two runs pinned to a sealed release and keeps unpinned runs unknown", async () => {
  await withReleaseDatabase(async ([db]) => {
    const rows = releaseRows("Synthetic template for pipeline metrics.");
    const published = await publishTemplateRelease(db, {
      requestId: "template-metrics-pin", audit: releaseAudit, rows,
      source: { kind: "git", repository: "Sangeok/harness-templates", commit: "a".repeat(40) },
    });
    assert.ok(published.ok);
    const releaseId = published.item.releaseId;
    const release = await db.templateRelease.findUniqueOrThrow({ where: { id: releaseId }, select: { sealedAt: true } });
    assert.ok(release.sealedAt);
    const owner = await db.user.create({ data: { githubId: 1001, login: "synthetic-template-owner" } });
    const project = await db.project.create({ data: {
      ownerUserId: owner.id, slug: "synthetic-template-project", name: "synthetic-template-project",
      repoOwner: "fixture-owner", repo: "fixture-repo", branch: "main",
    } });
    const pipeline = await db.pipeline.create({ data: { projectId: project.id, name: "Synthetic", createdBy: owner.id } });
    const version = await db.pipelineVersion.create({ data: {
      projectId: project.id, pipelineId: pipeline.id, version: 1, nodes: ["implement"], gates: [], format: "slots-v1", createdBy: owner.id,
    } });
    const backlog = await db.backlogItem.create({
      data: { projectId: project.id, key: "fixture-key", title: "synthetic backlog title", source: "fixture source", area: "dev" },
    });
    const board = await db.boardItem.create({
      data: { projectId: project.id, backlogItemId: backlog.id, agent: "dev", status: "done", reason: "fixture reason" },
    });
    const closedAt = await readDatabaseClockIn(db);
    const createdAt = release.sealedAt;
    const pin = { templateReleaseId: releaseId, templateLanguage: "en", templatePinnedAt: createdAt, templatePinOrigin: "run-start" };
    const endedRun = (entryId: string, pinned: boolean) => db.pipelineRun.create({ data: {
      boardItemId: board.id, versionId: version.id, node: "implement", entryId, createdAt,
      enteredAt: createdAt, closedAt, ...(pinned ? pin : {}),
    } });
    const completed = await endedRun("fixture-completed", true);
    const closed = await endedRun("fixture-closed", true);
    const unpinned = await endedRun("fixture-legacy", false);
    await db.transitionEvent.createMany({ data: [completed, unpinned].map(run => ({
      boardItemId: board.id, actor: "pipeline", actorId: run.id, note: "pipeline-completed:" + run.id, at: closedAt,
    })) });

    const operatorId = 2001;
    const session = randomBytes(32).toString("base64url");
    const signing = generateKeyPairSync("ed25519");
    const origin = "http://127.0.0.1:3901";
    const path = "/api/admin/v1/metrics/pipelines";
    await db.adminOperator.create({ data: { githubId: operatorId, active: true, permissions: ["pipelines.metrics"] } });
    await db.adminSession.create({ data: {
      operatorId, digest: hash(session), verified: true, touchedAt: closedAt, expiresAt: new Date(closedAt.getTime() + 300000),
    } });
    const savedEnv = process.env;
    process.env = {
      ...savedEnv, VERCEL_ENV: undefined, ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: origin,
      ADMIN_METRICS_EXCLUDED_GITHUB_IDS: "",
      ADMIN_VERIFY_KEY: signing.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    };
    try {
      const body = JSON.stringify({ from: koreanDay.format(createdAt), until: koreanDay.format(new Date(closedAt.getTime() + 86400000)) });
      async function metrics() {
        const now = String(Date.now()), nonce = randomUUID();
        const proof = sign(null, Buffer.from([
          "stagekeeper-admin-v1", "local", origin, "POST", path, now, nonce, hash(session), hash(body),
        ].join("\n")), signing.privateKey).toString("base64url");
        const response = await serveAdmin(new Request(origin + path, { method: "POST", body, headers: {
          host: new URL(origin).host, "x-admin-time": now, "x-admin-nonce": nonce, "x-admin-proof": proof, "x-admin-session": session,
        } }), db);
        assert.equal(response.status, 200);
        const raw = await response.text();
        for (const privateValue of [releaseId, project.id, owner.id, completed.id, closed.id, unpinned.id, ...rows.map(row => row.path)])
          assert(!raw.includes(privateValue));
        const result = JSON.parse(raw);
        assert.equal(result.state, "ready");
        return result.data;
      }
      const first = await metrics();
      const second = await metrics();
      const expected = hash("stagekeeper-template:" + releaseId).slice(0, 12);
      const elapsedMs = closedAt.getTime() - createdAt.getTime();
      const duration = { meanMs: elapsedMs, medianMs: elapsedMs, p95Ms: elapsedMs };
      assert.match(expected, /^[a-f0-9]{12}$/);
      assert.deepEqual(first.ended, { total: 3, completed: 2, eligible: 0, confirmed: 0 });
      assert.deepEqual(first.breakdown, [
        { dimension: "template", label: expected, total: 2, success: 1, failed: 0, unknown: 1, duration: { count: 2, ...duration } },
        { dimension: "template", label: "unknown", total: 1, success: 1, failed: 0, unknown: 0, duration: { count: 1, ...duration } },
      ]);
      assert.deepEqual(second.breakdown, first.breakdown);
      assert.equal(await db.adminAccessLog.count({ where: { operatorId, action: "metrics/pipelines", status: 200 } }), 2);
      assert.equal(await db.pipelineRun.count({ where: { boardItemId: board.id } }), 3);
    } finally {
      process.env = savedEnv;
    }
  });
});
