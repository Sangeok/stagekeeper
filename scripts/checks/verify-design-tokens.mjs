import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const DESIGN = "docs/conventions/design.md";
const STYLESHEET = "src/app/globals.css";
const SOURCE = /\.(?:[cm]?js|jsx|ts|tsx)$/;
const TEST = /\.(?:test|spec)\.[^.]+$/;
const SKIP = new Set(["generated", "node_modules"]);
const TYPE_PROPERTIES = { "line-height": "lineHeight", "letter-spacing": "letterSpacing", "font-weight": "fontWeight" };
const TYPE_FIELDS = ["fontSize", "lineHeight", "letterSpacing", "fontWeight"];
const LIGHT = ":root";
const DARK = "@media (prefers-color-scheme: dark) > :root";
const SIZE_OVERRIDE = /(?<![\w-])(?:text-\[(?:\d|\.|clamp\(|min\(|max\(|calc\(|length:)[^\]\s]*\]|leading-\[[^\]\s]+\]|tracking-\[[^\]\s]+\]|max-w-\[\d+(?:\.\d+)?px\]|text-(?:base|lg|xl|[2-9]xl)(?![\w-])|type-display(?![\w-]))/g;

const TEXT_UNDERLINE = /(?<![\w-])(?:no-)?underline(?:-offset-[^\s"'`]+)?!?(?![\w-])/g;

const unquote = value => /^(["']).*\1$/.test(value) ? value.slice(1, -1) : value;
const normalize = value => String(value).replace(/\s+/g, " ").trim().toLowerCase();

export function parseDesignTokens(text) {
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text.replace(/\r\n/g, "\n"));
  if (!match) throw new Error(`${DESIGN}: missing front matter`);
  const root = {};
  const open = [{ indent: -1, node: root }];
  for (const line of match[1].split("\n")) {
    if (!line.trim()) continue;
    const pair = /^( *)([A-Za-z][\w-]*):(?: +(.+))?$/.exec(line);
    if (!pair) throw new Error(`${DESIGN}: front matter has an unsupported line "${line.trim()}"`);
    const [, spaces, key, value] = pair;
    while (open.at(-1).indent >= spaces.length) open.pop();
    const parent = open.at(-1).node;
    if (Object.hasOwn(parent, key)) throw new Error(`${DESIGN}: front matter repeats ${key}`);
    if (value === undefined) {
      parent[key] = {};
      open.push({ indent: spaces.length, node: parent[key] });
    } else parent[key] = unquote(value.trim());
  }
  for (const [name, step] of Object.entries(root.typography ?? {})) {
    if (typeof step !== "object") throw new Error(`${DESIGN}: typography.${name} must list its properties`);
  }
  return { colors: root.colors ?? {}, "colors-dark": root["colors-dark"] ?? {}, typography: root.typography ?? {}, containers: root.containers ?? {} };
}

export function parseCssTokens(css) {
  const tokens = { colors: {}, "colors-dark": {}, typography: {}, containers: {}, resetsTypeScale: false };
  const scope = [];
  let buffer = "";
  const declare = () => {
    const declaration = /^(--[\w*-]+)\s*:\s*([\s\S]+)$/.exec(buffer.trim());
    buffer = "";
    if (!declaration) return;
    const [, name, raw] = declaration;
    const value = raw.replace(/\s+/g, " ").trim();
    const where = scope.join(" > ");
    if (where === LIGHT) tokens.colors[name.slice(2)] = value;
    else if (where === DARK) tokens["colors-dark"][name.slice(2)] = value;
    else if (scope.length === 1 && scope[0].startsWith("@theme")) readTheme(tokens, name, value);
  };
  for (const char of css.replace(/\/\*[\s\S]*?\*\//g, "")) {
    if (char === "{") {
      scope.push(buffer.replace(/\s+/g, " ").trim());
      buffer = "";
    } else if (char === "}") {
      declare();
      scope.pop();
    } else if (char === ";") declare();
    else buffer += char;
  }
  return tokens;
}

function readTheme(tokens, name, value) {
  if (name === "--text-*") {
    tokens.resetsTypeScale = value === "initial";
    return;
  }
  const container = /^--container-([a-z0-9-]+)$/.exec(name);
  if (container) {
    tokens.containers[container[1]] = value;
    return;
  }
  const type = /^--text-([a-z0-9-]+?)(?:--(line-height|letter-spacing|font-weight))?$/.exec(name);
  if (!type) return;
  const step = tokens.typography[type[1]] ??= {};
  step[type[2] ? TYPE_PROPERTIES[type[2]] : "fontSize"] = value;
}

function compareValues(problems, path, documented, declared) {
  if (documented === undefined && declared === undefined) return;
  if (documented !== undefined && declared !== undefined && normalize(documented) === normalize(declared)) return;
  problems.push(`${path}: design.md says ${documented ?? "nothing"}, globals.css says ${declared ?? "nothing"}`);
}

function undocumented(problems, group, documented, declared) {
  for (const name of Object.keys(declared)) {
    if (!Object.hasOwn(documented, name)) problems.push(`${group}.${name}: globals.css defines it, design.md does not`);
  }
}

export function compareTokens(design, css) {
  const problems = [];
  if (!css.resetsTypeScale) problems.push("globals.css must reset Tailwind's type scale with --text-*: initial");
  for (const group of ["colors", "colors-dark"]) {
    for (const [name, value] of Object.entries(design[group])) compareValues(problems, `${group}.${name}`, value, css[group][name]);
    undocumented(problems, group, design[group], css[group]);
  }
  for (const [name, step] of Object.entries(design.typography)) {
    const declared = css.typography[name];
    if (!declared) {
      problems.push(`typography.${name}: design.md defines it, globals.css does not`);
      continue;
    }
    for (const field of TYPE_FIELDS) compareValues(problems, `typography.${name}.${field}`, step[field], declared[field]);
  }
  undocumented(problems, "typography", design.typography, css.typography);
  for (const [name, value] of Object.entries(design.containers)) compareValues(problems, `containers.${name}`, value, css.containers[name]);
  undocumented(problems, "containers", design.containers, css.containers);
  return problems;
}

export function findSizeOverrides(source) {
  return source.split("\n").flatMap((text, index) => [...text.matchAll(SIZE_OVERRIDE)].map(([value]) => ({ line: index + 1, value })));
}

export function findTextUnderlines(source) {
  return source.split("\n").flatMap((text, index) => [...text.matchAll(TEXT_UNDERLINE)].map(([value]) => ({ line: index + 1, value })));
}

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : sourceFiles(path);
    return entry.isFile() && SOURCE.test(entry.name) && !TEST.test(entry.name) ? [path] : [];
  });
}

export function inspectDesignTokens(root = repository) {
  const problems = compareTokens(
    parseDesignTokens(readFileSync(join(root, DESIGN), "utf8")),
    parseCssTokens(readFileSync(join(root, STYLESHEET), "utf8")),
  );
  for (const path of sourceFiles(join(root, "src"))) {
    const file = relative(root, path).replaceAll("\\", "/");
    const source = readFileSync(path, "utf8");
    for (const { line, value } of findSizeOverrides(source)) {
      problems.push(`${file}:${line}: ${value} is off the type scale or container tokens`);
    }
    for (const { line, value } of findTextUnderlines(source)) {
      problems.push(`${file}:${line}: ${value} draws a text underline`);
    }
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const problems = inspectDesignTokens();
    for (const problem of problems) console.error(problem);
    if (problems.length) {
      console.error(`Use the tokens in ${DESIGN} (text-caption … text-display-hero, max-w-app/marketing/docs/connect) and keep it in step with ${STYLESHEET}. Mark links and actions without a text underline.`);
      process.exitCode = 1;
    } else console.log("Design token check passed.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Design token check failed");
    process.exitCode = 1;
  }
}
