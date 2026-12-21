import assert from "node:assert/strict";
import { it } from "node:test";
import { firstOperatorTarget, parseFirstOperatorArgs } from "./first-operator-input";

const operatorId = 2_100_000_000;
const database = "postgresql://fixture@127.0.0.1:55432/stagekeeper_test_suite";
const environment = {
  ADMIN_LOCAL_FIRST_OPERATOR_ID: String(operatorId),
  ADMIN_REALM: "local",
  ADMIN_SERVICE_ORIGIN: "http://127.0.0.1:54738",
  DATABASE_URL: database,
  TEST_DATABASE_URL: database,
};

it("defaults to a preview and binds an apply to its exact action, target and revision", () => {
  assert.deepEqual(parseFirstOperatorArgs(["register", "--target", String(operatorId)]), { action: "register", operatorId });
  const apply = ["register", "--target", String(operatorId), "--apply", "--expect", "absent", "--confirm"];
  assert.deepEqual(parseFirstOperatorArgs([...apply, "register:2100000000:absent"]), {
    action: "register", operatorId,
    apply: { expectedRevision: null, confirmation: "register:2100000000:absent" },
  });
  assert.equal(parseFirstOperatorArgs([...apply, "activate:2100000000:absent"]), null);
  assert.equal(parseFirstOperatorArgs([...apply, "register:2100000001:absent"]), null);
  assert.equal(parseFirstOperatorArgs([...apply, "register:2100000000:0"]), null);
  assert.equal(parseFirstOperatorArgs(apply), null);
  assert.equal(parseFirstOperatorArgs(["register", "--target", String(operatorId), "--role", "admin"]), null);
  assert.equal(parseFirstOperatorArgs(["register", "--target", "-1"]), null);
});

it("requires one reserved positive target and matching isolated local connection", () => {
  assert.equal(firstOperatorTarget(operatorId, environment)?.name, "stagekeeper_test_suite");
  assert.equal(firstOperatorTarget(operatorId + 1, environment), null);
  assert.equal(firstOperatorTarget(1, { ...environment, ADMIN_LOCAL_FIRST_OPERATOR_ID: "1" }), null);
  assert.equal(firstOperatorTarget(operatorId, { ...environment, ADMIN_LOCAL_FIRST_OPERATOR_ID: "2100000000,2100000001" }), null);
  for (const url of [
    "postgresql://fixture@127.0.0.1:55432/stagekeeper_test_members",
    "postgresql://fixture@127.0.0.1:55432/stagekeeper",
    "postgresql://fixture@outside.invalid:55432/stagekeeper_test_suite",
    database + "?host=outside.invalid",
  ]) {
    assert.equal(firstOperatorTarget(operatorId, { ...environment, DATABASE_URL: url, TEST_DATABASE_URL: url }), null);
  }
  assert.equal(firstOperatorTarget(operatorId, { ...environment, TEST_DATABASE_URL: undefined }), null);
  assert.equal(firstOperatorTarget(operatorId, { ...environment, TEST_DATABASE_URL: database.replace("55432", "55433") }), null);
  assert.equal(firstOperatorTarget(operatorId, { ...environment, ADMIN_REALM: "production" }), null);
  assert.equal(firstOperatorTarget(operatorId, { ...environment, VERCEL: "1" }), null);
  assert.equal(firstOperatorTarget(operatorId, { ...environment, NODE_ENV: "production" }), null);
});
