import { SUITE_CALLS, TEST_CALLS, calleeChain } from "./assertions.mjs";

const SKIP_NAMES = new Set(["skip", "todo"]);
const TEST_NAMES = new Set([...TEST_CALLS, ...SUITE_CALLS]);

const scriptKind = (ts, file) => (/\.tsx$/.test(file) ? ts.ScriptKind.TSX : /\.(?:ts|mts|cts)$/.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS);

export function constantValue(ts, node) {
  if (ts.isParenthesizedExpression(node)) return constantValue(ts, node.expression);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return { value: true };
  if (node.kind === ts.SyntaxKind.FalseKeyword) return { value: false };
  if (node.kind === ts.SyntaxKind.NullKeyword) return { value: null };
  if (ts.isIdentifier(node) && node.text === "undefined") return { value: undefined };
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return { value: node.text };
  if (ts.isNumericLiteral(node)) return { value: Number(node.text) };
  if (ts.isPrefixUnaryExpression(node)) {
    const inner = constantValue(ts, node.operand);
    if (!inner) return null;
    if (node.operator === ts.SyntaxKind.ExclamationToken) return { value: !inner.value };
    if (node.operator === ts.SyntaxKind.MinusToken && typeof inner.value === "number") return { value: -inner.value };
  }
  return null;
}

const isTestCall = chain => Boolean(chain) && (TEST_NAMES.has(chain[0]) || chain.at(-1) === "test");

const isConditional = (ts, node) =>
  ts.isIfStatement(node) || ts.isConditionalExpression(node) || ts.isCaseClause(node) || ts.isDefaultClause(node) || ts.isCatchClause(node) ||
  (ts.isBinaryExpression(node) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind));

const callbackOf = (ts, call) => [...call.arguments].reverse().find(argument => ts.isArrowFunction(argument) || ts.isFunctionExpression(argument));

export function literalSkips(text, file, ts) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(ts, file));
  if (source.parseDiagnostics?.length) return null;
  const found = [];
  const add = (node, kind) => found.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, kind });
  const visit = (node, context, conditional) => {
    if (ts.isCallExpression(node)) {
      const chain = calleeChain(ts, node.expression);
      if (chain && chain.length >= 2 && SKIP_NAMES.has(chain.at(-1)) && (TEST_NAMES.has(chain.at(-2)) || chain.at(-2) === "test")) add(node, `${chain.join(".")}()`);
      else if (chain && chain.length === 2 && context && chain[0] === context && SKIP_NAMES.has(chain[1]) && !conditional) add(node, `${chain.join(".")}() outside a condition`);
      if (isTestCall(chain)) {
        for (const argument of node.arguments) {
          if (!ts.isObjectLiteralExpression(argument)) continue;
          for (const property of argument.properties) {
            if (!ts.isPropertyAssignment(property) || !property.name || !SKIP_NAMES.has(property.name.text)) continue;
            const constant = constantValue(ts, property.initializer);
            if (constant && constant.value) add(property, `{ ${property.name.text}: ${property.initializer.getText(source)} }`);
          }
        }
        const callback = callbackOf(ts, node);
        if (callback) {
          for (const argument of node.arguments) if (argument !== callback) visit(argument, context, conditional);
          const parameter = callback.parameters[0]?.name;
          const inner = parameter && ts.isIdentifier(parameter) ? parameter.text : null;
          visit(callback.body, inner, false);
          return;
        }
      }
    }
    const nested = conditional || isConditional(ts, node);
    ts.forEachChild(node, child => visit(child, context, nested));
  };
  visit(source, null, false);
  return found;
}
