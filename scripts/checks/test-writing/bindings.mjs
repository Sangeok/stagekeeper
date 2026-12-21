import { posix } from "node:path";

const assertions = new Set([
  "deepEqual", "deepStrictEqual", "doesNotMatch", "doesNotReject", "doesNotThrow",
  "equal", "fail", "ifError", "match", "notDeepEqual", "notDeepStrictEqual",
  "notEqual", "notStrictEqual", "ok", "partialDeepStrictEqual", "rejects", "strictEqual", "throws",
]);
const groups = new Set(["describe", "suite"]);
const modifiers = new Set(["only", "skip", "todo"]);
const context = { kind: "context" };
const assertionHelper = { kind: "assertion-helper" };
const actionManifestHelpers = new Set(["assertActions"]);
const verificationHelpers = new Map([
  ["/tests/build-output/fixtures/action-manifest", actionManifestHelpers],
  ["/tests/build-output/fixtures/action-manifest.ts", actionManifestHelpers],
  ["/scripts/rehearsals/qa-handoff/fixture.mjs", new Set(["verifyBaseline", "verifyLedger"])],
]);

function runner(name, modifier) {
  if (groups.has(name)) return { kind: "group", name, modifier };
  if (name === "test" || name === "it") return { kind: "test", name, modifier };
  if (modifiers.has(name)) return { kind: "test", name: "test", modifier: name };
}

function member(binding, name) {
  if (binding?.kind === "runner-module" || (binding?.name === "test" && !binding.modifier && !binding.subtest)) {
    return runner(name === "default" && binding.kind === "runner-module" ? "test" : name);
  }
  if ((binding?.kind === "test" || binding?.kind === "group") && !binding.modifier && !binding.subtest && modifiers.has(name)) {
    return runner(binding.name, name);
  }
  if (binding?.kind === "context") {
    if (name === "assert") return { kind: "context-assert" };
    if (name === "test") return { kind: "test", name, subtest: true };
  }
  if (binding?.kind === "helper-module" && binding.names.has(name)) return assertionHelper;
  if (binding?.kind === "context-assert" && (assertions.has(name) || name === "snapshot" || name === "fileSnapshot")) {
    return { kind: "assertion", name };
  }
  if (binding?.kind === "assert-object" || binding?.kind === "assert-module") {
    if (name === "strict") return { kind: "assert-object", callable: true, strict: true };
    if (name === "default" && binding.kind === "assert-module") return { ...binding, kind: "assert-object", callable: true };
    if (assertions.has(name)) return { kind: "assertion", name, strict: binding.strict };
  }
}

function imported(file, specifier, name) {
  const builtin = specifier.replace(/^node:/, "");
  if (builtin === "test" && specifier === "node:test") {
    const namespace = { kind: "runner-module" };
    return name === "*" ? namespace : member(namespace, name);
  }
  if (builtin === "assert" || builtin === "assert/strict") {
    const namespace = { kind: "assert-module", strict: builtin.endsWith("/strict") };
    return name === "*" ? namespace : member(namespace, name);
  }
  if (specifier.startsWith(".")) {
    const names = verificationHelpers.get(posix.resolve("/", posix.dirname(file), specifier));
    if (names) {
      const namespace = { kind: "helper-module", names };
      return name === "*" ? namespace : member(namespace, name);
    }
  }
}

function lexicalChecker(ts, source) {
  const options = { allowJs: true, noLib: true, noResolve: true, types: [], target: ts.ScriptTarget.Latest };
  const host = {
    getSourceFile: name => name === source.fileName ? source : undefined,
    getDefaultLibFileName: () => "",
    getCurrentDirectory: () => "/",
    getDirectories: () => [],
    fileExists: name => name === source.fileName,
    readFile: () => undefined,
    getCanonicalFileName: name => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
  };
  return ts.createProgram([source.fileName], options, host).getTypeChecker();
}

export function unwrap(ts, node) {
  while (node && (
    ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)
    || ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node)
  )) node = node.expression;
  return node;
}

export function createBindings({ ts, source, file }) {
  const checker = lexicalChecker(ts, source);
  const declarationOf = node => checker.getSymbolAtLocation(node)?.declarations?.[0];
  const isConst = declaration => Boolean(declaration.parent.flags & ts.NodeFlags.Const);

  function identifierBinding(declaration, locals, resolving) {
    if (!declaration || resolving.has(declaration)) return;
    if (locals.has(declaration)) return locals.get(declaration);
    if (ts.isImportSpecifier(declaration)) {
      const clause = declaration.parent.parent;
      if (!clause.isTypeOnly && !declaration.isTypeOnly) {
        return imported(file, clause.parent.moduleSpecifier.text, (declaration.propertyName ?? declaration.name).text);
      }
    } else if (ts.isImportClause(declaration) && !declaration.isTypeOnly) {
      return imported(file, declaration.parent.moduleSpecifier.text, "default");
    } else if (ts.isNamespaceImport(declaration) && !declaration.parent.isTypeOnly) {
      return imported(file, declaration.parent.parent.moduleSpecifier.text, "*");
    } else if (ts.isVariableDeclaration(declaration) && isConst(declaration)) {
      resolving.add(declaration);
      const binding = resolve(declaration.initializer, locals, resolving);
      resolving.delete(declaration);
      return binding;
    } else if (ts.isBindingElement(declaration) && ts.isObjectBindingPattern(declaration.parent)) {
      const owner = declaration.parent.parent;
      if (ts.isVariableDeclaration(owner) && isConst(owner) && !declaration.dotDotDotToken) {
        resolving.add(declaration);
        const key = (declaration.propertyName ?? declaration.name).text;
        const binding = member(resolve(owner.initializer, locals, resolving), key);
        resolving.delete(declaration);
        return binding;
      }
    }
  }

  function resolve(expression, locals, resolving = new Set()) {
    const node = unwrap(ts, expression);
    if (!node) return;
    if (ts.isIdentifier(node)) return identifierBinding(declarationOf(node), locals, resolving);
    if (ts.isPropertyAccessExpression(node)) return member(resolve(node.expression, locals, resolving), node.name.text);
    if (ts.isElementAccessExpression(node) && isStaticString(node.argumentExpression)) {
      return member(resolve(node.expression, locals, resolving), node.argumentExpression.text);
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require"
        && !declarationOf(node.expression) && node.arguments.length === 1 && isStaticString(node.arguments[0])) {
      return imported(file, node.arguments[0].text, "default");
    }
  }

  function isStaticString(node) {
    return node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node));
  }

  function functionOf(expression) {
    const node = unwrap(ts, expression);
    if (!node) return;
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return node;
    if (!ts.isIdentifier(node)) return;
    const declaration = declarationOf(node);
    if (!declaration) return;
    if (ts.isFunctionDeclaration(declaration) && declaration.body) return declaration;
    if (ts.isVariableDeclaration(declaration) && isConst(declaration)) {
      const initializer = unwrap(ts, declaration.initializer);
      if (initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))) return initializer;
    }
  }

  function withParameters(callback, parameters, locals) {
    const scope = new Map(locals);
    callback.parameters.forEach(({ name }, index) => {
      const binding = parameters[index];
      if (!binding) return;
      if (ts.isIdentifier(name)) {
        scope.set(declarationOf(name), binding);
      } else if (ts.isObjectBindingPattern(name)) {
        for (const element of name.elements) {
          if (element.dotDotDotToken || !ts.isIdentifier(element.name)) continue;
          const child = member(binding, (element.propertyName ?? element.name).text);
          if (child) scope.set(declarationOf(element.name), child);
        }
      }
    });
    return scope;
  }

  return {
    isStaticString,
    resolve,
    functionOf,
    isUndefined: node => ts.isIdentifier(node) && node.text === "undefined" && !declarationOf(node),
    withTestContext: (callback, locals) => withParameters(callback, [context], locals),
    withArguments: (callback, args, locals) => withParameters(callback, args.map(arg => resolve(arg, locals)), locals),
  };
}
