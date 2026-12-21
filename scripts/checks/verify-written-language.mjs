import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

export const ENGLISH_SINCE = "2026-12-14T15:00:00Z";
const HANGUL = /\p{Script=Hangul}/u;
const COMMENT = "<!--[\\s\\S]*?(?:-->|(?![\\s\\S]))";
const FENCE = "^[ \\t>]*(`{3,}|~{3,})[^`\\n]*\\n[\\s\\S]*?(?:^[ \\t>]*\\1[`~]*[ \\t]*$|(?![\\s\\S]))";
const CODE_SPAN = "(?<!`)(`+)(?!`)(?:(?!\\n[ \\t]*\\n)[\\s\\S])+?(?<!`)\\2(?!`)";
const LINK_TARGET = "(?<=\\])\\([^()\\s]*\\)";
const NOT_PROSE = new RegExp([COMMENT, FENCE, CODE_SPAN, LINK_TARGET].join("|"), "gm");
const DESCRIPTION_LIMIT = 140;

export function koreanLines(text) {
  const prose = String(text ?? "").replace(/\r\n/g, "\n").replace(NOT_PROSE, span => span.replace(/[^\n]/g, " "));
  return prose.split("\n").flatMap((line, index) => (HANGUL.test(line) ? [index + 1] : []));
}

export function judgeLanguage(texts) {
  const checked = texts.filter(text => !(Date.parse(text.createdAt ?? "") < Date.parse(ENGLISH_SINCE)));
  const found = checked.flatMap(({ where, text }) => koreanLines(text).map(line => ({ where, line })));
  if (found.length) {
    const places = [...new Set(found.map(({ where, line }) => (where === "title" ? where : `${where} line ${line}`)))];
    return { state: "failure", description: `Write it in English and put quoted Korean in backticks: ${places.join(", ")}`.slice(0, DESCRIPTION_LIMIT), found };
  }
  return { state: "success", description: checked.length ? "No Korean text outside code" : "Written before the English rule", found };
}

function readTexts(values) {
  if (values.texts) {
    if (!values.author) throw new Error("--texts needs --author");
    return readFileSync(values.texts, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line)).filter(text => text.author === values.author);
  }
  const createdAt = values["created-at"];
  const texts = [];
  if (values.title !== undefined) texts.push({ where: "title", text: values.title, createdAt });
  if (values.body !== undefined) texts.push({ where: "body", text: readFileSync(values.body, "utf8"), createdAt });
  if (!texts.length) throw new Error('usage: node scripts/checks/verify-written-language.mjs [--title="<title>"] [--body <body file>]');
  return texts;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({
      options: { title: { type: "string" }, body: { type: "string" }, "created-at": { type: "string" }, texts: { type: "string" }, author: { type: "string" } },
      strict: true,
    });
    const result = judgeLanguage(readTexts(values));
    console.log(JSON.stringify(result));
    if (result.state !== "success") process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Language check failed");
    process.exitCode = 2;
  }
}
