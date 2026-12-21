import { isDeepStrictEqual } from "node:util";
import { createBindings, unwrap } from "./bindings.mjs";

const rules = {
  "empty-test": ["error", "This test has no executable body.", "Add assertions that verify the behavior named by the test."],
  "constant-assertion": ["error", "This test contains only assertions that always pass on literal values.", "Assert an observable result of the code under test."],
  "focused-test": ["error", "This registration enables focused execution.", "Remove the focus setting and run the entire test file."],
  "discarded-assertion": ["error", "This assertion's Promise is discarded.", "Await or return the Promise, or join it with the work the test awaits."],
  "duplicate-title": ["warning", "A registration in this group already uses this static title.", "Give each case a title that identifies its distinct behavior."],
  "missing-error-condition": ["warning", "This assertion accepts any thrown or rejected error.", "Provide a matcher for the expected error."],
  "missing-assertion": ["warning", "This test has no recognized assertion or subtest.", "Check an observable outcome or verify that the helper asserts it."],
};

const asynchronous = new Set(["rejects", "doesNotReject"]);
const comparesEqual = new Set(["equal", "strictEqual", "deepEqual", "deepStrictEqual"]);
const comparesUnequal = new Set(["notEqual", "notStrictEqual", "notDeepEqual", "notDeepStrictEqual"]);
const strictComparisons = new Set(["strictEqual", "deepStrictEqual", "notStrictEqual", "notDeepStrictEqual"]);

function primitive(ts, expression, bindings) {
  const node = unwrap(ts, expression);
  if (!node) return;
  if (bindings.isStaticString(node)) return { value: node.text };
  if (ts.isNumericLiteral(node)) return { value: Number(node.text) };
  if (node.kind === ts.SyntaxKind.TrueKeyword) return { value: true };
  if (node.kind === ts.SyntaxKind.FalseKeyword) return { value: false };
  if (node.kind === ts.SyntaxKind.NullKeyword) return { value: null };
  if (bindings.isUndefined(node)) return { value: undefined };
  if (ts.isPrefixUnaryExpression(node)) {
    const inner = primitive(ts, node.operand, bindings);
    if (!inner) return;
    if (node.operator === ts.SyntaxKind.ExclamationToken) return { value: !inner.value };
    if (node.operator === ts.SyntaxKind.MinusToken && typeof inner.value === "number") return { value: -inner.value };
    if (node.operator === ts.SyntaxKind.PlusToken && typeof inner.value === "number") return inner;
  }
}

function literal(ts, expression, bindings) {
  const node = unwrap(ts, expression);
  if (ts.isArrayLiteralExpression(node)) {
    const elements = node.elements.map(element => literal(ts, element, bindings));
    if (elements.every(Boolean)) return { value: elements.map(element => element.value), compound: true };
    return;
  }
  if (ts.isObjectLiteralExpression(node)) {
    const properties = [];
    for (const property of node.properties) {
      if (!ts.isPropertyAssignment(property) || ts.isComputedPropertyName(property.name) || property.name.text === "__proto__") return;
      const element = literal(ts, property.initializer, bindings);
      if (!element) return;
      properties.push([property.name.text, element.value]);
    }
    return { value: Object.fromEntries(properties), compound: true };
  }
  return primitive(ts, node, bindings);
}

function assertionOf(bindings, call, locals) {
  const binding = bindings.resolve(call.expression, locals);
  if (binding?.kind === "assert-object" && binding.callable) return { kind: "assertion", name: "ok" };
  if (binding?.kind === "assertion" || binding?.kind === "assertion-helper") return binding;
}

function alwaysPasses(ts, call, binding, bindings) {
  const values = call.arguments.map(argument => literal(ts, argument, bindings));
  if (!values.length || values.some(value => !value)) return false;
  const [actual, expected] = values;
  switch (binding.name) {
    case "ok":
      return Boolean(actual.value);
    case "ifError":
      return actual.value === null || actual.value === undefined;
    default: {
      if (!expected) return false;
      if (actual.compound || expected.compound) {
        return (binding.name === "deepEqual" || binding.name === "deepStrictEqual")
          && isDeepStrictEqual(actual.value, expected.value);
      }
      const isStrict = binding.strict || strictComparisons.has(binding.name);
      const equal = isStrict ? Object.is(actual.value, expected.value) : actual.value == expected.value;
      return (comparesEqual.has(binding.name) && equal) || (comparesUnequal.has(binding.name) && !equal);
    }
  }
}

function bodyStatements(ts, body) {
  if (!ts.isBlock(body)) return [body];
  return body.statements.filter(statement =>
    !ts.isEmptyStatement(statement) && !ts.isTypeAliasDeclaration(statement) && !ts.isInterfaceDeclaration(statement));
}

function constantAssertion(ts, statement, bindings, locals) {
  const value = ts.isExpressionStatement(statement) || ts.isReturnStatement(statement) ? statement.expression : statement;
  const call = unwrap(ts, value);
  if (!call || !ts.isCallExpression(call)) return;
  const assertion = assertionOf(bindings, call, locals);
  if (assertion && alwaysPasses(ts, call, assertion, bindings)) return call;
}

function hasNoErrorCondition(ts, call, bindings) {
  const [subject, expected] = call.arguments;
  if (subject && ts.isSpreadElement(subject)) return false;
  const condition = unwrap(ts, expected);
  return !condition || condition.kind === ts.SyntaxKind.NullKeyword || bindings.isUndefined(condition)
    || bindings.isStaticString(condition) || ts.isTemplateExpression(condition);
}

function isDiscarded(ts, call) {
  let value = call;
  while (value.parent && (unwrap(ts, value.parent) === unwrap(ts, value) || ts.isVoidExpression(value.parent))) {
    value = value.parent;
  }
  return value.parent && ts.isExpressionStatement(value.parent);
}

function isRegistration(binding) {
  return binding?.kind === "test" || binding?.kind === "group";
}

function hasAssertions(ts, body, bindings, locals, onFinding) {
  const inspected = new Set();
  let found = false;

  function visit(node, scope) {
    if (ts.isFunctionLike(node)) return;
    if (ts.isCallExpression(node)) {
      const registration = bindings.resolve(node.expression, scope);
      if (isRegistration(registration)) {
        found = true;
        return;
      }
      const assertion = assertionOf(bindings, node, scope);
      if (assertion) {
        found = true;
        if (asynchronous.has(assertion.name) && isDiscarded(ts, node)) onFinding("discarded-assertion", node);
        if ((assertion.name === "throws" || assertion.name === "rejects") && hasNoErrorCondition(ts, node, bindings)) {
          onFinding("missing-error-condition", node);
        }
      }
      const helper = bindings.functionOf(node.expression);
      if (helper) visitFunction(helper, bindings.withArguments(helper, node.arguments, scope));
      for (const argument of node.arguments) visitArgument(argument, scope);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && (ts.isPropertyAccessExpression(node.left) || ts.isElementAccessExpression(node.left))) {
      const callback = bindings.functionOf(node.right);
      if (callback) visitFunction(callback, scope);
    }
    ts.forEachChild(node, child => visit(child, scope));
  }

  function visitArgument(argument, scope) {
    const callback = bindings.functionOf(argument);
    if (callback) visitFunction(callback, scope);
    const options = unwrap(ts, argument);
    if (!ts.isObjectLiteralExpression(options)) return;
    for (const property of options.properties) {
      if (ts.isMethodDeclaration(property)) visitFunction(property, scope);
      if (ts.isPropertyAssignment(property)) visitArgument(property.initializer, scope);
    }
  }

  function visitFunction(callback, scope) {
    if (inspected.has(callback)) return;
    inspected.add(callback);
    visit(callback.body, scope);
  }

  visit(body, locals);
  return found;
}

function optionKey(ts, property, bindings) {
  if (!property.name) return;
  if (!ts.isComputedPropertyName(property.name)) return property.name.text;
  const key = unwrap(ts, property.name.expression);
  if (bindings.isStaticString(key)) return key.text;
}

function optionProperty(ts, options, name, bindings) {
  if (!options || !ts.isObjectLiteralExpression(options)) return;
  for (let i = options.properties.length - 1; i >= 0; i--) {
    const property = options.properties[i];
    const key = optionKey(ts, property, bindings);
    if (key === undefined) return;
    if (key === name) return property;
  }
}

function registrationOf(ts, call, binding, bindings) {
  if (!isRegistration(binding)) return;
  const [first, second, third] = call.arguments.map(argument => unwrap(ts, argument));
  const callbackFirst = bindings.functionOf(first);
  const optionsFirst = first && ts.isObjectLiteralExpression(first);
  const callbackArgument = callbackFirst ? first : optionsFirst ? second : third ?? second ?? first;
  const callback = callbackFirst ?? bindings.functionOf(callbackArgument);
  const title = callbackFirst || optionsFirst ? undefined : first;
  const options = optionsFirst ? first : second;
  const only = optionProperty(ts, options, "only", bindings);
  const focus = only && ts.isPropertyAssignment(only) && primitive(ts, only.initializer, bindings)?.value === true ? only : undefined;
  const skipOptions = ["skip", "todo"].flatMap(name => optionProperty(ts, options, name, bindings) ?? []);
  const skipValues = skipOptions.map(option => ts.isPropertyAssignment(option) ? primitive(ts, option.initializer, bindings) : undefined);
  const disabled = binding.modifier === "skip" || binding.modifier === "todo" || skipValues.some(value => Boolean(value?.value));
  const named = first && (bindings.isStaticString(first) || ts.isTemplateExpression(first));
  const defaultCallback = call.arguments.length <= 2 || (call.arguments.length === 3 && named && bindings.isUndefined(third));
  const definitelyNoCallback = defaultCallback && (!first || optionsFirst || named)
    && (!second || bindings.isUndefined(second) || ts.isObjectLiteralExpression(second));
  const maybeDisabled = disabled || skipValues.some(value => !value)
    || (options && ts.isObjectLiteralExpression(options) && options.properties.some(property => {
      const key = optionKey(ts, property, bindings);
      return key === undefined || key === "__proto__";
    }));
  return { ...binding, title, callback, focus, disabled, missingBody: !callback && definitelyNoCallback && !maybeDisabled };
}

function syntaxKey(ts, source, node) {
  const tokens = [];
  function visit(child) {
    if (ts.isJSDoc(child)) return;
    const children = child.getChildren(source);
    if (children.length) {
      for (const nested of children) visit(nested);
    } else if (child.kind !== ts.SyntaxKind.SyntaxList && child.getWidth(source) > 0) {
      tokens.push(child.getText(source));
    }
  }
  visit(node);
  return tokens;
}

function parseSource(ts, text, file) {
  const source = ts.createSourceFile(`/${file}`, text, ts.ScriptTarget.Latest, true);
  const first = source.parseDiagnostics[0];
  if (!first) return source;
  const { line, character } = source.getLineAndCharacterOfPosition(first.start ?? 0);
  throw new Error(`${file}:${line + 1}:${character + 1} ${ts.flattenDiagnosticMessageText(first.messageText, " ")}`);
}

function scopeOf(path = []) {
  return { path, titles: new Set() };
}

export function inspectTestWriting({ text, file, ts }) {
  const source = parseSource(ts, text, file);
  const bindings = createBindings({ ts, source, file });
  const diagnostics = [];
  const assertionFindings = new WeakMap();
  const deferred = [];
  const registeredCallbacks = new Set();
  const activeCallbacks = new Set();
  const keyOf = node => syntaxKey(ts, source, node);

  function add(rule, node, path, detail) {
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
    const [severity, message, fix] = rules[rule];
    diagnostics.push({ rule, severity, line: line + 1, column: character + 1, message, fix, key: JSON.stringify([path, detail]) });
  }

  function inspectBody(call, registration, testScope, locals) {
    const { callback, missingBody } = registration;
    if (!callback) {
      if (missingBody) add("empty-test", call, testScope.path, "empty");
      return;
    }
    const { body } = callback;
    const statements = bodyStatements(ts, body);
    if (!statements.length) {
      add("empty-test", body, testScope.path, "empty");
      return;
    }
    const constants = statements.map(statement => constantAssertion(ts, statement, bindings, locals));
    if (constants.every(Boolean)) {
      add("constant-assertion", constants[0], testScope.path, constants.map(keyOf));
      return;
    }
    const asserted = hasAssertions(ts, body, bindings, locals, (rule, node) => {
      const seen = assertionFindings.get(node) ?? new Set();
      if (seen.has(rule)) return;
      seen.add(rule);
      assertionFindings.set(node, seen);
      add(rule, node, testScope.path, keyOf(node));
    });
    if (!asserted) add("missing-assertion", call, testScope.path, "missing");
  }

  function walkRegistration(call, registration, parent, locals) {
    const { kind, modifier, title, callback, focus, disabled } = registration;
    const staticTitle = bindings.isStaticString(title);
    const label = staticTitle ? ["static", title.text] : title ? ["dynamic", keyOf(title)] : ["implicit", callback?.name?.text];
    const testScope = scopeOf([...parent.path, [kind, label]]);
    if (staticTitle) {
      const titleKey = JSON.stringify([kind, title.text]);
      if (parent.titles.has(titleKey)) add("duplicate-title", title, testScope.path, "duplicate");
      parent.titles.add(titleKey);
    }
    if (modifier === "only") add("focused-test", call.expression, testScope.path, "modifier");
    if (focus) add("focused-test", focus, testScope.path, "option");
    const scope = callback && kind === "test" ? bindings.withTestContext(callback, locals) : locals;
    if (kind === "test" && !disabled) inspectBody(call, registration, testScope, scope);
    if (callback) {
      registeredCallbacks.add(callback);
      if (!activeCallbacks.has(callback)) {
        activeCallbacks.add(callback);
        walk(callback.body, testScope, scope);
        activeCallbacks.delete(callback);
      }
    }
  }

  function walk(node, parent, locals) {
    if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)) {
      deferred.push({ node, parent, locals });
      return;
    }
    if (ts.isCallExpression(node)) {
      const registration = registrationOf(ts, node, bindings.resolve(node.expression, locals), bindings);
      if (registration) {
        walkRegistration(node, registration, parent, locals);
        return;
      }
    }
    ts.forEachChild(node, child => walk(child, parent, locals));
  }

  walk(source, scopeOf(), new Map());
  for (const { node, parent, locals } of deferred) {
    if (node.body && !registeredCallbacks.has(node)) walk(node.body, parent, locals);
  }
  return diagnostics.sort((left, right) => left.line - right.line || left.column - right.column);
}
