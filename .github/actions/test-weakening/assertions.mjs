export const TEST_CALLS = new Set(["it", "test"]);
export const SUITE_CALLS = new Set(["describe", "suite", "context"]);

export const calleeChain = (ts, expression) => {
  const names = [];
  let node = expression;
  while (node) {
    if (ts.isIdentifier(node)) {
      names.unshift(node.text);
      return names;
    }
    if (ts.isPropertyAccessExpression(node)) {
      names.unshift(node.name.text);
      node = node.expression;
      continue;
    }
    return null;
  }
  return null;
};

export const isLiteral = (ts, node) =>
  ts.isStringLiteral(node) || ts.isNumericLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isRegularExpressionLiteral(node) || node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword || node.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(node) && node.text === "undefined") || (ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand));

export const textOf = (ts, node) => (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null);

export function assertionCounts(text, file, ts) {
  const kind = /\.tsx$/.test(file) ? ts.ScriptKind.TSX : /\.ts$|\.mts$|\.cts$/.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  if (source.parseDiagnostics?.length) return null;
  const functions = new Map();
  const collect = node => {
    if (ts.isFunctionDeclaration(node) && node.name) functions.set(node.name.text, node);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) functions.set(node.name.text, node.initializer);
    ts.forEachChild(node, collect);
  };
  collect(source);
  const isAssertion = call => {
    const chain = calleeChain(ts, call.expression);
    if (!chain) return false;
    const direct = chain[0] === "assert" || chain[1] === "assert" || (chain.length === 1 && chain[0] === "expect");
    return direct && !(call.arguments.length > 0 && call.arguments.every(argument => isLiteral(ts, argument)));
  };
  const asserting = new Map();
  const helperAsserts = (name, seen = new Set()) => {
    if (asserting.has(name)) return asserting.get(name);
    if (seen.has(name) || !functions.has(name)) return false;
    seen.add(name);
    const found = count(functions.get(name), seen) > 0;
    asserting.set(name, found);
    return found;
  };
  function count(node, seen = new Set()) {
    let total = 0;
    const visit = child => {
      if (ts.isCallExpression(child)) {
        if (isAssertion(child)) total += 1;
        else if (ts.isIdentifier(child.expression) && helperAsserts(child.expression.text, seen)) total += 1;
      }
      ts.forEachChild(child, visit);
    };
    ts.forEachChild(node, visit);
    return total;
  }
  const tests = {};
  const walk = (node, prefix) => {
    if (ts.isCallExpression(node)) {
      const chain = calleeChain(ts, node.expression);
      const name = textOf(ts, node.arguments[0]);
      const body = [...node.arguments].reverse().find(argument => ts.isArrowFunction(argument) || ts.isFunctionExpression(argument) || (ts.isIdentifier(argument) && functions.has(argument.text)));
      const head = chain?.[0];
      const last = chain?.at(-1);
      if (name !== null && body && chain && (SUITE_CALLS.has(head) || (chain.length > 1 && SUITE_CALLS.has(last)))) {
        ts.forEachChild(ts.isIdentifier(body) ? functions.get(body.text) : body, child => walk(child, [...prefix, name]));
        return;
      }
      if (name !== null && body && chain && (TEST_CALLS.has(head) || last === "test")) {
        const target = ts.isIdentifier(body) ? functions.get(body.text) : body;
        let key = [...prefix, name].join(" > ");
        for (let index = 2; key in tests; index++) key = `${[...prefix, name].join(" > ")} #${index}`;
        tests[key] = count(target);
        ts.forEachChild(target, child => walk(child, [...prefix, name]));
        return;
      }
    }
    ts.forEachChild(node, child => walk(child, prefix));
  };
  walk(source, []);
  return tests;
}

export function emptiedTests({ files, before, after, ts }) {
  const emptied = [];
  for (const file of files) {
    const old = before(file);
    const now = after(file);
    if (old === null || now === null) continue;
    const was = assertionCounts(old, file, ts);
    const is = assertionCounts(now, file, ts);
    if (!was || !is) continue;
    for (const [test, counted] of Object.entries(was)) if (counted > 0 && is[test] === 0) emptied.push({ file, test });
  }
  return emptied;
}
