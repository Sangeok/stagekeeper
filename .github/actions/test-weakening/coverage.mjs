import path from "node:path";

export const RELEASE_ONLY = Object.freeze(["tests/templates/"]);
export const FILTER_FLAGS = /--test-(?:skip-pattern|name-pattern|only|shard)\b/g;
const TEST_FILE = /\.test\.(?:mjs|cjs|js|ts|tsx|mts|cts)$/;
const INTEGRATION_SCRIPT = "scripts/test-server-integration.mjs";

export const isTestFile = file => TEST_FILE.test(file);

const NPM_CALL = /\bnpm (?:run(?:-script)? |run -s |test\b|t\b)([\w:.-]*)/g;

export function invokedScripts(scripts, workflow) {
  const invoked = new Set();
  const queue = [];
  const take = name => {
    if (!name || invoked.has(name) || !(name in scripts)) return;
    invoked.add(name);
    queue.push(name);
  };
  const scan = text => {
    for (const match of text.matchAll(NPM_CALL)) take(match[0].startsWith("npm test") || match[0].startsWith("npm t") ? "test" : match[1]);
  };
  scan(workflow);
  while (queue.length) scan(scripts[queue.shift()]);
  return invoked;
}

export function testPatterns(text) {
  const patterns = [];
  for (const line of text.split("\n")) {
    const at = line.indexOf("--test");
    if (at < 0) continue;
    for (const token of line.slice(at).replace(/\\?["']/g, " ").split(/\s+/)) if (!token.startsWith("-") && /\.test\./.test(token)) patterns.push(token);
  }
  return patterns;
}

export function integrationPatterns(text, ts) {
  const source = ts.createSourceFile(INTEGRATION_SCRIPT, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const patterns = [];
  const collect = node => {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && /\.test\./.test(node.text)) patterns.push(node.text);
    ts.forEachChild(node, collect);
  };
  const find = node => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === "integrationCommands") collect(node);
    else ts.forEachChild(node, find);
  };
  find(source);
  return patterns;
}

const matches = (file, pattern) => path.posix.matchesGlob(file, pattern.replace(/^\.\//, ""));

export function filterFlags(sources) {
  const found = [];
  for (const [where, text] of sources) for (const match of (text ?? "").matchAll(FILTER_FLAGS)) found.push({ where, flag: match[0] });
  return found;
}

export function unrunTests({ files, scripts, workflow, integration, tsconfig, typeOnly, ts }) {
  const invoked = invokedScripts(scripts, workflow);
  const patterns = [...testPatterns(workflow)];
  for (const name of invoked) patterns.push(...testPatterns(scripts[name]));
  if ([...invoked].some(name => scripts[name].includes(INTEGRATION_SCRIPT)) && integration !== null) patterns.push(...integrationPatterns(integration, ts));
  const typeChecked = [...invoked].some(name => /\btsc\b[^&|;]*--noEmit/.test(scripts[name]));
  const include = tsconfig?.include ?? [];
  const exclude = tsconfig?.exclude ?? [];
  const inTsc = file => include.some(pattern => matches(file, pattern)) && !exclude.some(pattern => file === pattern || file.startsWith(`${pattern}/`) || matches(file, pattern));
  const unrun = [];
  for (const file of files) {
    if (patterns.some(pattern => matches(file, pattern))) continue;
    if (RELEASE_ONLY.some(prefix => file.startsWith(prefix))) continue;
    if (typeChecked && /\.(?:ts|tsx|mts|cts)$/.test(file) && inTsc(file) && typeOnly(file)) continue;
    unrun.push(file);
  }
  return { unrun, invoked: [...invoked].sort(), patterns };
}

export const filterSources = ({ scripts, invoked, workflow, integration, npmrc }) => [
  [".github/workflows/check.yml", workflow],
  ...invoked.map(name => [`package.json script "${name}"`, scripts[name]]),
  [INTEGRATION_SCRIPT, integration],
  [".npmrc", npmrc],
];
