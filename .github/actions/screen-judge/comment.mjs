import { LOOK, checkKey } from "./scope.mjs";

export const MARKER = "<!-- screen-judge -->";
const LABEL = {
  mismatch: "🔴 Mismatch", "not-listed": "🟠 Not listed", "not-shown": "🟠 Not shown", incomplete: "🟠 Not shown", "not-checked": "🟣 Not checked", match: "🟢 Match",
};
const ORDER = { mismatch: 0, "not-listed": 1, incomplete: 2, "not-checked": 3, match: 4 };
const REASON = {
  undeclared: () => "screen files changed, but the description has no Screen checks and no reason line",
  uncovered: count => `${count} ${count === 1 ? "changed screen is" : "changed screens are"} not listed in Screen checks`,
  mismatch: count => `${count} ${count === 1 ? "screen does" : "screens do"} not match Screen checks`,
  "no-scene": count => `${count} ${count === 1 ? "check was" : "checks were"} not answered by the picture`,
  "basis-changed": () => "Screen checks changed after a stop",
  failure: (_, failure) => `the judge failed: ${failure}`,
};
const PROBLEM = {
  several: "says more than one thing; write one item for each",
  not_visible: "says something a picture cannot show",
  vague: "is vague; quote the full text on the screen",
};
const TEXT_NOTE = {
  added: "new text that no item mentions",
  removed: "text that is gone and that no item mentions",
  cut: "text cut off at the side",
};
const MAX_TEXT_NOTES = 10;
const MAX_CELL = 300;
const MAX_CHANGED_LINE = 600;
const MAX_CHANGED_LINES = 60;

export function escapeText(value, limit = MAX_CELL) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  const cut = text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
  return cut.replace(/[\\`*_\[\]#|<>&~]/g, character => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[character] ?? `\\${character}`);
}

export const codeText = (value, limit = 120) => String(value ?? "").replace(/[`|\s]+/g, " ").trim().slice(0, limit);

const short = sha => String(sha ?? "").slice(0, 7);
const quote = check => `${check.number}. "${escapeText(check.text)}"`;

function summaryLine(result) {
  const count = verdict => result.screens.filter(screen => screen.verdict === verdict).length;
  if (result.decision.stop) {
    const counts = { mismatch: count("mismatch"), uncovered: count("not-listed"), "no-scene": result.unanswered.length };
    return `**🔴 Stop**: ${result.decision.reasons.map(reason => REASON[reason](counts[reason], escapeText(result.failure))).join("; ")}.`;
  }
  const unchecked = count("not-checked");
  return unchecked ? `**🟣 Pass**: ${unchecked} ${unchecked === 1 ? "screen was" : "screens were"} not checked.` : "**🟢 Pass**";
}

function detailOf(screen, checks) {
  const shown = { mismatch: answer => answer.verdict === "not_held", incomplete: answer => answer.verdict !== "held", match: () => true }[screen.verdict];
  const picked = shown ? screen.answers.filter(shown) : [];
  const byNumber = new Map(checks.map(check => [check.number, check]));
  return {
    cited: picked.map(answer => quote(byNumber.get(answer.number))).join("<br>"),
    seen: [...picked.map(answer => `${answer.number}: ${escapeText(answer.seen)}${answer.split ? " (the two answers differed; the stricter one counts)" : ""}`), escapeText(screen.reason)].filter(Boolean).join("<br>"),
  };
}

function changedBasis(changes) {
  const entries = [
    ...changes.removed.map(text => ({ mark: "Removed", text })),
    ...changes.added.map(text => ({ mark: "Added", text })),
  ];
  const lines = ["#### What changed since the stop", ""];
  for (const { mark, text } of entries.slice(0, MAX_CHANGED_LINES)) lines.push(`- ${mark}: "${escapeText(text, MAX_CHANGED_LINE)}"`);
  if (entries.length > MAX_CHANGED_LINES) lines.push(`- ${entries.length - MAX_CHANGED_LINES} more changed lines are in \`judge.json\` of the judge run.`);
  for (const target of changes.scenes) lines.push(`- The steps or settings of \`${codeText(target)}\` changed.`);
  return [...lines, ""];
}

function listedChecks(checks, added) {
  const late = new Set(added);
  const groups = new Map();
  for (const check of checks) {
    const key = JSON.stringify([check.number, check.target]);
    const group = groups.get(key) ?? { check, widths: [], late: false };
    group.widths.push(check.width);
    group.late ||= late.has(checkKey(check));
    groups.set(key, group);
  }
  return [...groups.values()].map(({ check, widths, late: isLate }) =>
    `- ${quote(check)} · \`${codeText(check.target)}\` · ${widths.join(" and ")}${isLate ? " · **added after the first judgment**" : ""}`);
}

function textNoteLines(notes) {
  return Object.entries(TEXT_NOTE).flatMap(([kind, label]) => {
    const found = notes.filter(note => note.kind === kind);
    const lines = found.slice(0, MAX_TEXT_NOTES).map(({ route, widths, text }) => `- \`${codeText(route)}\` at ${widths.join(" and ")} has ${label}: "${escapeText(text)}"`);
    return found.length > MAX_TEXT_NOTES ? [...lines, `- ${found.length - MAX_TEXT_NOTES} more with ${label} are in \`judge.json\` of the judge run.`] : lines;
  });
}

function warningLines({ warnings, proposals, checks, textNotes }) {
  const lines = [];
  if (!warnings) lines.push("- The wording of the description could not be reviewed. This does not change the result.");
  const byNumber = new Map(checks.map(check => [check.number, check]));
  for (const { number, problem } of warnings?.items ?? []) lines.push(`- Item ${quote(byNumber.get(number))} ${PROBLEM[problem]}.`);
  for (const { source, text } of warnings?.unlisted ?? []) lines.push(`- Not graded, only in ${escapeText(source)}: "${escapeText(text)}"`);
  lines.push(...textNoteLines(textNotes));
  if (proposals.length) lines.push(`- Linked proposals are not graded: ${proposals.map(path => `\`${codeText(path)}\``).join(", ")}.`);
  return lines.length ? ["#### Warnings", "", "These do not change the result.", "", ...lines, ""] : [];
}

export function renderComment(result) {
  const lines = [MARKER, "### Screen judge", ""];
  lines.push(`Head \`${short(result.head)}\` · [capture run](${result.captureUrl}) · [judge run](${result.runUrl})`, "", summaryLine(result), "");
  if (result.toolsChanged) lines.push("- This pull request changes the capture tools, so the head's own tools took these pictures.");
  if (result.previousUnread) lines.push("- An earlier judgment of this pull request could not be read, so a change to Screen checks after a stop could not be checked.");
  if (lines.at(-1) !== "") lines.push("");
  if (result.decision.changes) lines.push(...changedBasis(result.decision.changes));
  const screens = [...result.screens].sort((a, b) => ORDER[a.verdict] - ORDER[b.verdict] || a.name.localeCompare(b.name));
  if (screens.length) {
    lines.push("| Result | Screen | Width | Item | What the picture shows |", "| --- | --- | --- | --- | --- |");
    for (const screen of screens) {
      const { cited, seen } = detailOf(screen, result.checks);
      lines.push(`| ${LABEL[screen.verdict]} | \`${codeText(screen.route)}\` | ${screen.width} | ${cited} | ${seen} |`);
    }
    lines.push("");
  } else if (!result.failure) {
    lines.push("No screen differs from the base and Screen checks names none, so no picture was judged.", "");
  }
  for (const check of result.unanswered) lines.push(`- ${LABEL["not-shown"]}: ${quote(check)} on \`${codeText(check.target)}\` at ${check.width}`);
  if (result.unanswered.length) lines.push("");
  const looks = [...new Set(result.checks.filter(check => LOOK.test(check.text)).map(check => check.number))];
  if (looks.length) lines.push(`Look at the pictures of ${looks.length === 1 ? "item" : "items"} ${looks.join(", ")} yourself: \`[look]\` items are judged by appearance, not by text.`, "");
  if (result.checks.length) lines.push("<details><summary>Screen checks</summary>", "", ...listedChecks(result.checks, result.added), "", "</details>", "");
  if (!result.failure) lines.push(...warningLines(result));
  return `${lines.join("\n").trimEnd()}\n`;
}
