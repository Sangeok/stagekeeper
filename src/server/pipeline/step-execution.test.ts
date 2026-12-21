import assert from "node:assert/strict";
import { it } from "node:test";
import { createStepRegistry, type StepContract } from "@harness/app-core/pipeline/step-contract";
import { executeStep } from "./step-execution";

type Service = Parameters<typeof executeStep>[1];
type Snapshot = NonNullable<Awaited<ReturnType<Service["read"]>>>;

const text = (value: unknown) => typeof value === "string";
const isReview = (value: unknown, input: unknown) => !!value && typeof value === "object" && "artifactRevision" in value
  && typeof value.artifactRevision === "string" && value.artifactRevision === input && "verdict" in value && value.verdict === "approved";

const transform: StepContract = {
  ref: { type: "normalize-copy", revision: 1 },
  capabilities: [], resumable: false, acceptsInput: text, acceptsResult: text,
};
const review: StepContract = {
  ref: { type: "review-design", revision: 1 },
  capabilities: ["read-design"], resumable: true, acceptsInput: text, acceptsResult: isReview,
};

function fixture(contract: StepContract, input: unknown, inputRevision: string | null, perform: Service["perform"]) {
  let current: Snapshot = {
    entry: { runId: "run-a", entryId: "entry-a", receipt: 0, inputRevision },
    step: contract.ref, phase: "ready", input, currentInputRevision: inputRevision,
  };
  const granted = new Set(contract.capabilities);
  const ownerDecisions = new Set<string>();
  const recorded: Parameters<Service["record"]>[2][] = [];
  let attempts = 0;
  const allowed = (capabilities: readonly string[]) => capabilities.every(capability => granted.has(capability));
  const service: Service = {
    read: async runId => runId === current.entry.runId ? current : undefined,
    allows: async (_snapshot, capabilities) => allowed(capabilities),
    perform: async snapshot => { attempts++; return perform(snapshot); },
    record: async (entry, capabilities, outcome) => {
      if (entry.entryId !== current.entry.entryId || entry.receipt !== current.entry.receipt) return "stale-entry";
      if (entry.inputRevision !== current.currentInputRevision) return "stale-input";
      if (!allowed(capabilities)) return "permission-denied";
      if (contract === review && outcome.status === "completed" && !ownerDecisions.has(JSON.stringify([entry.entryId, entry.inputRevision]))) {
        return "decision-required";
      }
      recorded.push(outcome);
      current = { ...current, entry: { ...current.entry, receipt: current.entry.receipt + 1 }, phase: outcome.status === "waiting" ? "waiting" : "closed" };
      return "recorded";
    },
  };
  return {
    service, recorded, granted, entry: () => current.entry, attempts: () => attempts,
    recordOwnerDecision: (revision: string) => ownerDecisions.add(JSON.stringify([current.entry.entryId, revision])),
    changeInput: (revision: string) => { current = { ...current, currentInputRevision: revision }; },
  };
}

it("normalizes text in one bound step without a report and refuses a duplicate result with no new attempt", async () => {
  const f = fixture(transform, "  Hello   world ", null, async ({ input }) => ({ status: "completed", result: String(input).trim().replace(/ +/g, " ") }));
  const registry = createStepRegistry([transform]);
  const entry = f.entry();
  assert.deepEqual(await executeStep(registry, f.service, entry), { status: "recorded", outcome: { status: "completed", result: "Hello world" } });
  assert.deepEqual(await executeStep(registry, f.service, entry), { status: "rejected", reason: "stale-entry" });
  assert.equal(f.attempts(), 1);
  assert.deepEqual(f.recorded, [{ status: "completed", result: "Hello world" }]);
});

it("resumes the same review entry only while the pinned design is current", async () => {
  const registry = createStepRegistry([review]);
  const wait = { status: "waiting", reason: "Needs an owner decision" };
  const approval = { status: "completed", result: { artifactRevision: "design-v1", verdict: "approved" } };
  for (const edit of [false, true]) {
    const f = fixture(review, "design-v1", "design-v1", async ({ phase }) => phase === "ready" ? wait : approval);
    const started = f.entry();
    assert.deepEqual(await executeStep(registry, f.service, started), { status: "recorded", outcome: wait });
    const resumable = f.entry();
    assert.equal(resumable.entryId, started.entryId);
    f.recordOwnerDecision("design-v1");
    if (edit) f.changeInput("design-v2");
    const next = await executeStep(registry, f.service, resumable);
    if (edit) {
      assert.deepEqual(next, { status: "rejected", reason: "stale-input" });
      assert.equal(f.attempts(), 1);
      assert.deepEqual(f.recorded, [wait]);
    } else {
      assert.deepEqual(next, { status: "recorded", outcome: approval });
      assert.deepEqual(f.recorded, [wait, approval]);
    }
  }
});

it("rejects unregistered revisions and a malformed input without invoking an adapter", async () => {
  const f = fixture(transform, { text: "Wrong input type" }, null, async () => ({ status: "completed", result: "unused" }));
  const newer = { ...transform, ref: { ...transform.ref, revision: 2 } };
  assert.equal(createStepRegistry([transform]).resolve({ type: transform.ref.type, revision: "1" }), undefined);
  assert.deepEqual(await executeStep(createStepRegistry([newer]), f.service, f.entry()), { status: "rejected", reason: "unsupported-contract" });
  assert.deepEqual(await executeStep(createStepRegistry([transform]), f.service, f.entry()), { status: "rejected", reason: "invalid-input" });
  assert.equal(f.attempts(), 0);
  assert.deepEqual(f.recorded, []);
});

it("rechecks current capability on resume and when recording an outcome", async () => {
  const registry = createStepRegistry([review]);
  const wait = { status: "waiting", reason: "Needs an owner decision" };
  const f = fixture(review, "design-v1", "design-v1", async () => wait);
  assert.deepEqual(await executeStep(registry, f.service, f.entry()), { status: "recorded", outcome: wait });
  f.granted.clear();
  assert.deepEqual(await executeStep(registry, f.service, f.entry()), { status: "rejected", reason: "permission-denied" });
  assert.equal(f.attempts(), 1);
  assert.deepEqual(f.recorded, [wait]);

  const pending = fixture(review, "design-v1", "design-v1", async () => {
    pending.granted.clear();
    return { status: "completed", result: { artifactRevision: "design-v1", verdict: "approved" } };
  });
  assert.deepEqual(await executeStep(registry, pending.service, pending.entry()), { status: "rejected", reason: "permission-denied" });
  assert.deepEqual(pending.recorded, []);
});

it("does not treat a review adapter approval as the owner decision", async () => {
  const f = fixture(review, "design-v1", "design-v1", async () => ({ status: "completed", result: { artifactRevision: "design-v1", verdict: "approved" } }));
  assert.deepEqual(await executeStep(createStepRegistry([review]), f.service, f.entry()), { status: "rejected", reason: "decision-required" });
  assert.deepEqual(f.recorded, []);
});

it("does not record unstructured or wrong-revision review evidence or an undeclared wait", async () => {
  const reviewAttempt = fixture(review, "design-v1", "design-v1", async () => ({ status: "completed", result: "approved" }));
  assert.deepEqual(await executeStep(createStepRegistry([review]), reviewAttempt.service, reviewAttempt.entry()),
    { status: "rejected", reason: "invalid-result" });
  assert.deepEqual(reviewAttempt.recorded, []);

  const wrongRevision = fixture(review, "design-v1", "design-v1", async () => ({ status: "completed", result: { artifactRevision: "design-v2", verdict: "approved" } }));
  assert.deepEqual(await executeStep(createStepRegistry([review]), wrongRevision.service, wrongRevision.entry()),
    { status: "rejected", reason: "invalid-result" });
  assert.deepEqual(wrongRevision.recorded, []);

  const transformAttempt = fixture(transform, "text", null, async () => ({ status: "waiting", reason: "unexpected question" }));
  assert.deepEqual(await executeStep(createStepRegistry([transform]), transformAttempt.service, transformAttempt.entry()),
    { status: "rejected", reason: "invalid-result" });
  assert.deepEqual(transformAttempt.recorded, []);
});
