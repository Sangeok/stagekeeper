import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COMPARISON, LOOK, checksFor } from "./scope.mjs";

const MAX_LENGTH = 100_000;
const NAME = /^[\w-][\w.-]*$/;

export function readScreenText(captureDir, entry, side) {
  if (!entry.pictures?.[side] || !NAME.test(entry.name)) return null;
  try {
    const { text, outline, cut } = JSON.parse(readFileSync(join(captureDir, "images", `${entry.name}.${side}.json`), "utf8"));
    if (typeof text !== "string" || typeof outline !== "string" || text.length + outline.length > MAX_LENGTH) return null;
    return { text, outline, cut: Array.isArray(cut) ? cut.filter(line => typeof line === "string") : [] };
  } catch {
    return null;
  }
}

const linesOf = text => text.split("\n").map(line => line.replace(/[^\S\t]+/g, " ").trim()).filter(Boolean);

export function shownText({ text, outline }) {
  const disabled = [...new Set([...outline.matchAll(/- button "((?:[^"\\]|\\.)*)"[^\n]*\[disabled\]/g)].map(match => match[1]))];
  return [...linesOf(text), ...(disabled.length ? ["", `Disabled buttons: ${disabled.map(name => `"${name}"`).join(", ")}`] : [])].join("\n");
}

const bare = text => String(text).normalize("NFC").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[\s"\\]+/g, "").toLowerCase();

function comparison(statement) {
  const match = LOOK.test(statement.text) ? null : COMPARISON.exec(statement.text);
  return match && { relation: match[2], quoted: match[3] ?? match[4] };
}

export function decidedByText(statements, screenText) {
  const everything = bare(screenText.text + screenText.outline);
  return statements.flatMap(statement => {
    const compared = comparison(statement);
    if (!compared || compared.relation === "does not contain" || everything.includes(bare(compared.quoted))) return [];
    return [{ number: statement.number, verdict: "not_held", seen: `Compared without the model: "${compared.quoted}" is nowhere in the text of this screen.` }];
  });
}

const without = (lines, others) => {
  const known = new Set(others.map(bare));
  return [...new Map(lines.filter(line => bare(line) && !known.has(bare(line))).map(line => [bare(line), line])).values()];
};

export function textNotes({ report, captureDir, checks }) {
  const notes = new Map();
  for (const entry of report.results ?? []) {
    const listed = checksFor(checks, entry);
    if (!["changed", "added"].includes(entry.result) || !listed.length) continue;
    const head = readScreenText(captureDir, entry, "head");
    if (!head) continue;
    const base = readScreenText(captureDir, entry, "base");
    const quotes = listed.map(comparison).filter(Boolean).map(compared => bare(compared.quoted)).filter(Boolean);
    const unmentioned = line => !quotes.some(quoted => bare(line).includes(quoted) || quoted.includes(bare(line)));
    const [after, before] = [head, base].map(side => (side ? linesOf(side.text) : []));
    const found = {
      added: base ? without(after, before).filter(unmentioned) : [],
      removed: base ? without(before, after).filter(unmentioned) : [],
      cut: without(head.cut, base?.cut ?? []),
    };
    for (const [kind, lines] of Object.entries(found)) {
      for (const text of lines) {
        const key = JSON.stringify([entry.route, kind, bare(text)]);
        const note = notes.get(key) ?? { route: entry.route, kind, text, widths: [] };
        notes.set(key, { ...note, widths: [...note.widths, entry.width].sort((a, b) => a - b) });
      }
    }
  }
  return [...notes.values()];
}
