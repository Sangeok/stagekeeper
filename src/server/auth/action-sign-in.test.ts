import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import ts from "typescript";

const GUARDS = new Set(["requireAccount", "requireUser", "requireProjectOwner", "requireProjectWrite"]);
const OPEN_ACTIONS = [
  "src/app/(app)/settings/account/page.tsx signOut",
  "src/app/login/page.tsx signIn",
  "src/app/page.tsx signIn",
  "src/app/pricing/page.tsx signIn",
];

type ActionFunction = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction;
type FoundAction = { name: string; firstAwaited: string | null };

function hasUseServer(statements: readonly ts.Statement[]): boolean {
  const [first] = statements;
  return first !== undefined && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === "use server";
}

function isFunction(node: ts.Node | undefined): node is ActionFunction {
  return node !== undefined && (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node));
}

function serverActions(path: string, code: string): FoundAction[] {
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const local = new Map<string, ActionFunction>();
  const actions = new Map<ActionFunction, string>();
  for (const statement of source.statements) {
    const exported = hasUseServer(source.statements) && ts.canHaveModifiers(statement)
      && ts.getModifiers(statement)?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword);
    const named = ts.isFunctionDeclaration(statement) ? [[statement.name?.text ?? "default", statement] as const]
      : ts.isVariableStatement(statement) ? statement.declarationList.declarations.map(item => [item.name.getText(source), item.initializer] as const) : [];
    for (const [name, value] of named) {
      if (!isFunction(value)) continue;
      local.set(name, value);
      if (exported) actions.set(value, name);
    }
  }
  const firstAwaited = (fn: ActionFunction, visited: ReadonlySet<ActionFunction> = new Set()): string | null => {
    if (visited.has(fn)) return null;
    const visit = (node: ts.Node): string | null | undefined => {
      if (isFunction(node)) return undefined;
      const call = ts.isAwaitExpression(node) || ts.isReturnStatement(node) ? node.expression : undefined;
      if (call !== undefined && ts.isCallExpression(call)) {
        const name = call.expression.getText(source);
        const helper = local.get(name);
        if (helper !== undefined) return firstAwaited(helper, new Set([...visited, fn]));
        if (ts.isAwaitExpression(node)) return ts.forEachChild(call, visit) ?? name;
      }
      return ts.forEachChild(node, visit);
    };
    return fn.body === undefined ? null : (ts.isBlock(fn.body) ? ts.forEachChild(fn.body, visit) : visit(fn.body)) ?? null;
  };
  const findInline = (node: ts.Node): void => {
    if (isFunction(node) && node.body !== undefined && ts.isBlock(node.body) && hasUseServer(node.body.statements)) {
      actions.set(node, node.name?.text ?? firstAwaited(node) ?? "inline");
    }
    ts.forEachChild(node, findInline);
  };
  findInline(source);
  return [...actions].map(([fn, name]) => ({ name, firstAwaited: firstAwaited(fn) }));
}

const unguarded = (path: string, code: string): string[] =>
  serverActions(path, code).filter(action => !GUARDS.has(action.firstAwaited ?? "")).map(action => `${path} ${action.name}`);

const sources = readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter(file => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && !file.startsWith("generated"))
  .map(file => join("src", file).replaceAll("\\", "/"));

it("awaits the sign-in check first in every Server Action except signing in and out", () => {
  const found = sources.flatMap(path => serverActions(path, readFileSync(path, "utf8")));
  assert.ok(found.length > OPEN_ACTIONS.length, `expected the app's Server Actions, found ${found.length}`);
  assert.deepEqual(sources.flatMap(path => unguarded(path, readFileSync(path, "utf8"))).sort(), OPEN_ACTIONS);
});

it("reports an action that skips the check, runs it late or hides it in a callback", () => {
  const actionFile = (body: string) => `"use server"; ${body}`;
  assert.deepEqual(unguarded("skip.ts", actionFile("export async function save() { await write(); }")), ["skip.ts save"]);
  assert.deepEqual(unguarded("late.ts", actionFile("export async function save() { await write(); await requireUser(); }")), ["late.ts save"]);
  assert.deepEqual(unguarded("arrow.ts", actionFile("export const save = async () => write();")), ["arrow.ts save"]);
  assert.deepEqual(unguarded("callback.ts", actionFile("export async function save() { later(async () => { await requireUser(); }); }")), ["callback.ts save"]);
  assert.deepEqual(unguarded("inline.tsx", "export function Page() { return async () => { 'use server'; await write(); }; }"), ["inline.tsx write"]);
  assert.deepEqual(unguarded("helper.ts", actionFile("async function change() { await requireUser(); } export async function save() { return change(); }")), []);
});
