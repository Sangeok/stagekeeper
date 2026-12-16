import assert from "node:assert/strict";
import { it } from "node:test";
import ts from "typescript";
import { inspectTestWriting } from "./rules.mjs";

function inspect(text, file = "scripts/fixture.test.ts") {
  return inspectTestWriting({ text, file, ts });
}

const ruleIds = findings => findings.map(finding => finding.rule);

it("reports all four errors and three warnings with diagnostic locations and advice", () => {
  const findings = inspect([
    'import { test } from "node:test";',
    'import assert from "node:assert/strict";',
    'test("empty", () => { /* intentional placeholder */ });',
    'test("constant", () => { assert.ok(true); assert.equal(1, 1); });',
    'test.only("focused", () => assert.ok(result));',
    'test("discarded", () => { assert.rejects(run, /invalid/); });',
    'test("missing", () => run());',
    'test("repeated", () => assert.throws(run, /invalid/));',
    'test("repeated", () => assert.throws(run, "failure message"));',
  ].join("\n"));
  assert.deepEqual(findings.map(({ rule, severity, line, column }) => [rule, severity, line, column]), [
    ["empty-test", "error", 3, 21],
    ["constant-assertion", "error", 4, 26],
    ["focused-test", "error", 5, 1],
    ["discarded-assertion", "error", 6, 27],
    ["missing-assertion", "warning", 7, 1],
    ["duplicate-title", "warning", 9, 6],
    ["missing-error-condition", "warning", 9, 24],
  ]);
  assert.ok(findings.every(({ message, fix, key }) => message && fix && key));
});

it("uses actual assertion semantics and protects assertions that can exercise code", () => {
  const findings = inspect(`
    import { it } from "node:test";
    import loose from "node:assert";
    import strict from "node:assert/strict";
    it("loose equality passes", () => loose.equal(1, "1"));
    it("strict inequality passes", () => strict.notEqual(1, "1"));
    it("ifError passes", () => strict.ifError(undefined));
    it("negative zero differs", () => strict.strictEqual(-0, 0));
    it("actual may throw", () => strict.ok(read()));
    it("message may throw", () => strict.ok(true, describeResult()));
    it("verifies a failure", () => strict.fail("unexpected branch"));
    it("verifies an exception", () => strict.throws(() => loose.equal(1, 2), Error));
    it("runs observed code", () => { act(); strict.ok(true); });
    it("contains a real assertion", () => { strict.ok(true); strict.equal(read(), 1); });
    it("undefined is shadowed", (undefined) => strict.ifError(undefined));
  `);
  assert.deepEqual(findings.map(({ rule, line }) => [rule, line]), [
    ["constant-assertion", 5], ["constant-assertion", 6], ["constant-assertion", 7],
  ]);
});

it("reports constant literal containers only when their assertion is guaranteed to pass", () => {
  const findings = inspect(`
    import { it } from "node:test";
    import loose from "node:assert";
    import strict from "node:assert/strict";
    it("truthy array", () => strict.ok([]));
    it("truthy object", () => strict({ message: "fixed" }));
    it("deep equal objects", () => loose.deepEqual({ x: 1 }, { x: 1 }));
    it("deep strictly equal nested literals", () => strict.deepStrictEqual([{ x: [1] }, true], [{ "x": [1] }, true]));
    it("deeply compares differently ordered keys", () => strict.deepEqual({ a: 1, b: null }, { b: null, a: 1 }));
    it("different leaf", () => strict.deepEqual({ x: -0 }, { x: 0 }));
    it("different shape", () => strict.deepEqual([1], { 0: 1 }));
    it("different references", () => strict.strictEqual({ x: 1 }, { x: 1 }));
    it("function call", () => strict.ok([read()]));
    it("side effect in fail message", () => strict.ok([], message()));
    it("scope-dependent value", () => strict.ok({ external }));
    it("identifier value", () => strict.ok({ x: current }));
    it("getter property", () => strict.ok({ get x() { return read(); } }));
    it("spread properties", () => strict.ok({ ...external }));
    it("spread elements", () => strict.ok([...external]));
    it("computed property", () => strict.ok({ [read()]: 1 }));
    it("prototype setter", () => strict.deepEqual({ __proto__: null }, {}));
  `);
  assert.deepEqual(findings.map(({ rule, line }) => [rule, line]),
    [5, 6, 7, 8, 9].map(line => ["constant-assertion", line]));
});

it("handles runner aliases, namespace properties, CommonJS bindings and options", () => {
  const findings = inspect(`
    import { describe as group, it as caseOf, only as focused } from "node:test";
    import * as runner from "node:test";
    import builtin from "node:test";
    import { ok as check } from "node:assert/strict";
    const alias = caseOf;
    group["only"]("suite", () => {});
    alias.only("alias", () => check(result));
    runner.default("option", { ["only"]: true }, () => check(result));
    builtin.test("enabled", { only: false }, () => check(result));
    runner.it("conditional", { only: process.platform === "win32" }, () => check(result));
    caseOf("overridden", { only: true, only: false }, () => check(result));
    caseOf("spread", { only: true, ...options }, () => check(result));
    focused("focused", () => check(result));
  `, "scripts/fixture.test.mjs");
  assert.deepEqual(findings.map(({ rule, line }) => [rule, line]), [
    ["focused-test", 7], ["focused-test", 8], ["focused-test", 9], ["focused-test", 14],
  ]);
  const commonJs = inspect(`
    const { test: common } = require("node:test");
    const { ok: check } = require("node:assert/strict");
    common("common", { only: !false }, () => check(result));
    function local(require) { require("node:test").only("not builtin", () => {}); }
  `, "scripts/fixture.test.cjs");
  assert.deepEqual(ruleIds(commonJs), ["focused-test"]);
});

it("uses lexical bindings when fixture strings or local functions resemble the built-ins", () => {
  const findings = inspect(`
    import * as nodes from "node:test";
    import assert from "node:assert/strict";
    const fixture = 'nodes.it.only("fixture", () => assert.ok(true));';
    function example(nodes) {
      nodes.it.only("local", () => {});
    }
    nodes.it("uses actual assertion", () => {
      assert.equal(run(), fixture);
      { const assert = { rejects() {} }; assert.rejects(run); }
      try { run(); } catch (assert) { assert.rejects(run); }
    });
    nodes.it("does not trust the name", () => {
      const assert = { equal() {} };
      assert.equal(1, 1);
      const assertShape = () => {};
      assertShape();
    });
    const fake = { test() {}, describe() {} };
    fake.test();
    fake.describe("local", { only: true }, () => {});
  `);
  assert.deepEqual(ruleIds(findings), ["missing-assertion"]);
});

it("checks dynamic titles, empty callbacks and absent callbacks without judging unknown callbacks", () => {
  const findings = inspect(`
    import { it } from "node:test";
    import { external } from "./helper";
    const empty = () => {};
    function block(): void { ; }
    it(title, empty);
    it(\`dynamic \${label}\`, block);
    it("no callback");
    it("still no callback", { skip: false });
    it("dynamic options", { skip: process.platform === "win32" });
    it("spread options", { ...options });
    it("computed options", { [optionName]: optionValue });
    it("explicitly skipped", { skip: "fixture" });
    it("planned", { todo: true }, () => {});
    it.skip("legacy blocks this declaration");
    it("unknown callback", external);
    it(external);
  `);
  assert.deepEqual(findings.map(({ rule, line }) => [rule, line]), [
    ["empty-test", 4], ["empty-test", 5], ["empty-test", 8], ["empty-test", 9],
  ]);
});

it("checks an explicit undefined callback for a named test with statically known options", () => {
  const findings = inspect(`
    import { test } from "node:test";
    test("no callback", { timeout: 100 }, undefined);
    test("known enabled", { skip: false }, undefined);
    test("explicitly skipped", { skip: true }, undefined);
    test("explicit todo", { todo: true }, undefined);
    test("dynamic skip", { skip: shouldSkip }, undefined);
    test("dynamic options", options, undefined);
    test("spread options", { ...options }, undefined);
    test("inherited skip", { __proto__: { skip: true } }, undefined);
    function local(undefined) {
      test("shadowed undefined", { timeout: 100 }, undefined);
    }
  `);
  assert.deepEqual(findings.map(({ rule, line }) => [rule, line]),
    [3, 4].map(line => ["empty-test", line]));
});

it("detects unconditioned exception assertions but honors matcher forms", () => {
  const findings = inspect(`
    import { it } from "node:test";
    import checks from "node:assert";
    import * as strict from "node:assert/strict";
    const { throws: expectFailure } = checks.strict;
    it("unconditioned", async () => {
      expectFailure(run);
      expectFailure(run, "message");
      expectFailure(run, \`message \${hint}\`);
      expectFailure(run, undefined, "message");
      expectFailure(run, null);
      await strict.rejects(run);
    });
    it("conditioned", async () => {
      expectFailure(run, /limit/);
      expectFailure(run, RangeError);
      expectFailure(run, { code: "LIMIT" });
      expectFailure(run, error => error.code === "LIMIT");
      expectFailure(run, expectedError);
      expectFailure(...supplied);
      await strict.rejects(run, /limit/, "message");
      await strict.doesNotReject(run);
      checks.doesNotThrow(run);
    });
  `);
  assert.deepEqual(findings.map(({ rule, line }) => [rule, line]),
    [7, 8, 9, 10, 11, 12].map(line => ["missing-error-condition", line]));
});

it("distinguishes discarded promises from awaited, returned, stored or combined promises", () => {
  const findings = inspect(`
    import { it } from "node:test";
    import { rejects as reject, doesNotReject as succeed } from "node:assert/strict";
    it("drops", () => {
      reject(run, /limit/);
      (void succeed(run));
    });
    it("returns", () => reject(run, /limit/));
    it("awaits", async () => { await (reject(run, /limit/)); });
    it("returns explicitly", () => { return succeed(run); });
    it("awaits later", async () => {
      const pending = reject(start(), /limit/);
      unblock();
      await pending;
    });
    it("combines", async () => { await Promise.all([reject(run, /limit/), succeed(other)]); });
  `);
  assert.deepEqual(findings.map(({ rule, line }) => [rule, line]), [
    ["discarded-assertion", 5], ["discarded-assertion", 6],
  ]);
});

it("keeps duplicate static titles local to the direct group and checks nested test contexts", () => {
  const findings = inspect(`
    import { test, describe } from "node:test";
    function suite() {
      test("duplicate", context => context.assert.ok(value));
      test(\`duplicate\`, ({ assert: check }) => check.ok(value));
      test("parent", async ctx => {
        await ctx.test("duplicate", child => child.assert.snapshot(value));
        await ctx.test("focused child", { only: true }, child => child.assert.ok(value));
      });
    }
    describe("first group", suite);
    describe("other group", () => test("duplicate", ctx => ctx.assert.ok(value)));
    test("conditional skip", ctx => {
      if (process.platform === "win32") { ctx.skip("requires fixture"); return; }
      const { assert: check } = ctx;
      check.ok(value);
    });
  `);
  assert.deepEqual(findings.map(({ rule, line }) => [rule, line]), [
    ["duplicate-title", 5], ["focused-test", 8],
  ]);
});

it("follows called local helpers across bindings and ignores unused declarations", () => {
  const findings = inspect(`
    import { it } from "node:test";
    import { equal as check } from "node:assert/strict";
    function called(verify) { verify(run(), 1); }
    const testCallback = () => called(check);
    it("delegates to a local verification helper", testCallback);
    it("does not use the defined assertion", () => {
      function unused() { check(run(), 1); }
      run();
    });
    it("transfers context", context => {
      const helper = lease => lease.assert.equal(run(), 1);
      helper(context);
    });
  `);
  assert.deepEqual(ruleIds(findings), ["missing-assertion"]);
});

it("checks callbacks stored in instance members and passed through option objects", () => {
  const findings = inspect(`
    import { it } from "node:test";
    import assert from "node:assert/strict";
    function setup(fixture) {
      fixture.state.perform = async () => { await assert.rejects(reason); };
      fixture.state["close"] = () => { assert.doesNotReject(run); };
    }
    it("installs callbacks", () => {
      function unused() { assert.rejects(run); }
      const fixture = makeFixture({
        onSettled: () => { assert.throws(run); },
        onClosed() { assert.rejects(run, /invalid/); },
      });
      setup(fixture);
      fixture.other = assert => { assert.rejects(run); };
      assert.equal(fixture.effect, true);
    });
    it("scopes nested tests", async ctx => {
      await ctx.test("child", async () => {
        makeFixture({ async onSettled() { await assert.rejects(run); } });
        assert.ok(fixture.effect);
      });
    });
    it("a lone unused declaration is not evidence", () => {
      function unused() { assert.equal(read(), 1); }
      run();
    });
  `);
  assert.deepEqual(findings.map(({ rule, line }) => [rule, line]), [
    ["missing-error-condition", 5],
    ["discarded-assertion", 6],
    ["missing-error-condition", 11],
    ["discarded-assertion", 12],
    ["missing-error-condition", 20],
    ["missing-assertion", 24],
  ]);
});

it("reports a shared helper assertion once at its source location", () => {
  const findings = inspect(`
    import { it } from "node:test";
    import assert from "node:assert/strict";
    function checkFailure() { assert.throws(run); }
    it("first caller", () => { checkFailure(); checkFailure(); });
    it("second caller", () => checkFailure());
  `);
  assert.deepEqual(findings.map(({ rule, line }) => [rule, line]), [["missing-error-condition", 4]]);
});

it("recognizes only the repository verification helpers with their expected import paths", () => {
  const actions = `
    import { it } from "node:test";
    import { assertActions as check } from "./fixtures/action-manifest";
    it("checks shipped action", () => check(actionPath, exports));
  `;
  assert.deepEqual(inspect(actions, "tests/build-output/pipeline-change.test.ts"), []);
  assert.deepEqual(ruleIds(inspect(actions, "tests/server/pipeline-change.test.ts")), ["missing-assertion"]);

  const qa = `
    import { it } from "node:test";
    import * as qa from "./fixture.mjs";
    it("verifies baseline", () => qa.verifyBaseline(fixture));
    it("verifies ledger", () => qa.verifyLedger(fixture, after, advice));
  `;
  assert.deepEqual(inspect(qa, "scripts/rehearsals/qa-handoff/fixture.test.mjs"), []);
  assert.deepEqual(ruleIds(inspect(qa, "scripts/rehearsals/pipeline/fixture.test.mjs")), ["missing-assertion", "missing-assertion"]);
});

it("keeps stable diagnostic keys through unrelated lines and spacing and retains repeated occurrences", () => {
  const before = inspect(`
    import { it } from "node:test";
    import assert from "node:assert/strict";
    it(\`waits for \${name}\`, () => { assert.rejects(run); });
    it(\`waits for \${name}\`, () => { assert.rejects(run); });
  `);
  const after = inspect(`
    import { it } from "node:test";
    import assert from "node:assert/strict";

    it(\`waits for \${name}\`, () => {
      prepare();
      assert.rejects( run );
    });
    it(\`waits for \${name}\`, () => { assert.rejects(
      run
    ); });
  `);
  assert.equal(before.length, 4);
  assert.equal(new Set(before.map(({ key }) => key)).size, 1);
  assert.deepEqual(after.map(({ key }) => key), before.map(({ key }) => key));
  assert.notDeepEqual(after.map(({ line }) => line), before.map(({ line }) => line));
});

it("allows type-only files and fails with the path and parser error for malformed files", () => {
  assert.deepEqual(inspect('import type { TestContext } from "node:test";\nexport type Context = Pick<TestContext, "name">;'), []);
  assert.throws(() => inspect('import { it } from "node:test";\nit("broken", () => {'),
    /scripts\/fixture\.test\.ts:2:\d+.*'}' expected/);
});
