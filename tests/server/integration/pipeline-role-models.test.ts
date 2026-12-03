import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { it } from "node:test";
import { createBoardService, preparePipelineRun, readModelAdvice, modelCommand, savePipelineDefinition, saveProjectModels, withModelTool } from "../../../src/server/pipeline/api";
import type { ModelControl } from "../../../src/server/pipeline/contracts";
import { MODEL_ROUTING_PROTOCOL } from "../../../packages/shared/execution/model-selection.mjs";
import { connections, fixture, cleanup } from "./support";

it("pins per-client defaults, rejects stale previews and scopes model writes to one verifier and plan round", async t => {
  const pool = connections(2), [db, second] = pool.all;
  t.after(() => pool.disconnect());
  const previous = process.env.STAGEKEEPER_MODEL_ROUTING;
  process.env.STAGEKEEPER_MODEL_ROUTING = "on";
  t.after(() => { if (previous === undefined) delete process.env.STAGEKEEPER_MODEL_ROUTING; else process.env.STAGEKEEPER_MODEL_ROUTING = previous; });
  const f = await fixture(db, { plan: "max", status: "done" });
  t.after(() => cleanup(db, f.userId));
  const host = "fixture-host";
  await db.modelCatalog.createMany({ data: [
    { projectId: f.projectId, host, client: "codex", models: ["model-a","model-b"] },
    { projectId: f.projectId, host, client: "claude", models: ["opus","opus-resolved"], aliases: { opus: "opus-resolved" } },
  ] });
  const defaults = await saveProjectModels(db, f.projectId, f.userId, 0, { codex: "model-a", claude: null });
  assert.equal(defaults.ok, true);
  const steps = ["plan","verify","implement","accept"], slots = Object.fromEntries(steps.map(s => [s, randomUUID()]));
  const modelPolicy = { version: 1 as const, slots, workflow: { client: "codex" as const, model: null }, overrides: { [slots.verify]: { client: "claude" as const, model: "opus" } } };
  const identity = { projectId: f.projectId, userId: f.userId }, definition = { steps, gates: ["before-implement"], modelPolicy };
  const saved = await savePipelineDefinition(db, { ...identity, pipelineId: null, name: "Release", expectedVersion: 0, definition });
  assert.ok(saved.status === "success", JSON.stringify(saved));
  const legacy = await savePipelineDefinition(db, { ...identity, pipelineId: saved.pipelineId, expectedVersion: 1, definition: { steps, gates: [] } });
  assert.equal(legacy.status, "error");
  const board = createBoardService(db);
  async function requestForRun() {
    const preview = await preparePipelineRun(db, f.projectId, f.userId, saved.status === "success" ? saved.pipelineId : "");
    assert.ok(preview.ok);
    return { pipelineId: preview.item.pipelineId, graphKey: preview.item.graphKey, targetKind: "backlog" as const, targetId: f.backlogItemId, agent: "dev", expectedUpdatedAt: null };
  }
  const before = await requestForRun();
  assert.ok((await saveProjectModels(db,f.projectId,f.userId,1,{codex:"model-b",claude:null})).ok);
  assert.equal((await board.startPipeline(f.projectId, f.userId, before)).ok,false);
  const nextRequest = await requestForRun();
  assert.notEqual(nextRequest.graphKey,before.graphKey);
  const started = await board.startPipeline(f.projectId, f.userId, nextRequest);
  assert.ok(started.ok, JSON.stringify(started));
  assert.ok((await saveProjectModels(db,f.projectId,f.userId,2,{codex:"model-a",claude:null})).ok);
  const next = await readModelAdvice(db, f.projectId, f.key, "codex");
  assert.ok(next); assert.deepEqual(next.owner, {client:"codex",model:"model-b"});
  const run = await db.pipelineRun.findUniqueOrThrow({where:{id:next.entry.runId}});
  const entryId = randomUUID();
  await db.boardItem.update({where:{id:run.boardItemId},data:{status:"in_review",planPath:"docs/plans/K-1.md",planCommit:"a".repeat(40)}});
  await db.pipelineRun.update({where:{id:run.id},data:{node:"verify",entryId}});
  await db.transitionEvent.create({data:{boardItemId:run.boardItemId,actor:"agent",note:"plan",from:"planning",to:"in_review"}});
  const advice = await readModelAdvice(db, f.projectId, f.key, "codex");
  assert.ok(advice);
  assert.deepEqual(advice.role,{client:"claude",model:"opus"});
  assert.equal((await readModelAdvice(db, f.projectId, f.key, "claude", host))?.wait?.state, "owner");
  assert.equal((await readModelAdvice(db, f.projectId, f.key, "codex", "another-host"))?.wait?.state, "installation");
  const scope = { projectId:f.projectId, tokenId:"test" };
  const request = (actor:string): ModelControl => ({ protocol:MODEL_ROUTING_PROTOCOL,action:"reserve",client:"codex",session:randomUUID(),mode:"foreground",
    host,kind:"item",entry:advice.entry,actor,requestId:randomUUID(),proof:{id:randomUUID(),secret:randomBytes(32).toString("hex")} });
  const a=request("main-loop"),b=request("main-loop");
  const results=await Promise.all([modelCommand(db,f.projectId,"test",a),modelCommand(second,f.projectId,"test",b)]);
  assert.equal(results.filter(row=>row.ok).length,1);
  const owner=results[0].ok?a:b;
  assert.ok((await modelCommand(db,f.projectId,"test",{...owner,action:"activate",observedModel:"model-b"})).ok);
  const verifier={...request("plan-verifier"),session:owner.session,parent:owner.proof};
  assert.ok((await modelCommand(db,f.projectId,"test",verifier)).ok);
  assert.equal((await modelCommand(db,f.projectId,"test",{...verifier,action:"activate",observedModel:"unknown",resolvedModel:"unknown"})).ok,false);
  assert.ok((await modelCommand(db,f.projectId,"test",{...verifier,action:"activate",observedModel:"opus-resolved",resolvedModel:"opus-resolved"})).ok);
  assert.equal((await modelCommand(db, f.projectId, "test", { ...verifier, action: "finish", state: "done" })).ok, false);
  assert.equal((await modelCommand(db, f.projectId, "test", { ...owner, action: "finish", state: "done" })).ok, false);
  const input={key:f.key,path:"docs/plans/K-1.md",commit:"b".repeat(40)};
  const ungranted=await withModelTool(scope,"plan_submit",input,()=>board.submitPlan(f.projectId,input,"token:test"));
  assert.equal(ungranted.ok,false);
  const spoof=await withModelTool(scope,"plan_submit",{...input,modelProof:verifier.proof},()=>board.submitPlan(f.projectId,input,"token:test"));
  assert.equal(spoof.ok,false);
  assert.equal((await db.boardItem.findUniqueOrThrow({where:{id:run.boardItemId}})).planCommit,"a".repeat(40));
  await db.pipelineRun.update({ where: { id: run.id }, data: { node: "before-implement", entryId: randomUUID() } });
  const advanced = await modelCommand(db, f.projectId, "test", { ...owner, action: "check" });
  assert.ok(advanced.ok);
  assert.equal(advanced.item.state, "advanced");
  assert.equal((await modelCommand(db, f.projectId, "test", { ...verifier, action: "check" })).ok, false);
  assert.equal((await modelCommand(db, f.projectId, "other-token", { ...owner, action: "check" })).ok, false);
});
