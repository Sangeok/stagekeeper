export const MARKER = "<!-- screen-judge -->";
const LABEL = { mismatch: "🔴 Mismatch", "no-scene": "🟠 No scene", incomplete: "🟣 Incomplete", "not-checked": "🟣 Not checked", match: "🟢 Match" };
const ORDER = { mismatch: 0, incomplete: 1, "not-checked": 2, match: 3 };
const REASON = {
  mismatch: count => `${count} ${count === 1 ? "screen does" : "screens do"} not match the description`,
  "no-scene": count => `${count} ${count === 1 ? "statement has" : "statements have"} no scene`,
  "basis-changed": () => "the description or a linked document changed after a stop",
  failure: (_, failure) => `the judge failed: ${failure}`,
};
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
const quote = statement => `${statement.number}. ${statement.before ? "(before the change) " : ""}"${escapeText(statement.text)}"`;

function summaryLine(result) {
  if (result.decision.stop) {
    const counts = { mismatch: result.screens.filter(screen => screen.verdict === "mismatch").length, "no-scene": result.noScene.length };
    return `**🔴 Stop**: ${result.decision.reasons.map(reason => REASON[reason](counts[reason], escapeText(result.failure))).join("; ")}.`;
  }
  const unchecked = result.screens.filter(screen => screen.verdict === "not-checked").length;
  const incomplete = result.screens.filter(screen => screen.verdict === "incomplete").length;
  const notes = [];
  if (incomplete) notes.push(`${incomplete} ${incomplete === 1 ? "screen was" : "screens were"} incomplete`);
  if (unchecked) notes.push(`${unchecked} ${unchecked === 1 ? "screen was" : "screens were"} not checked`);
  return notes.length ? `**🟣 Pass**: ${notes.join("; ")}.` : "**🟢 Pass**";
}

function detailOf(screen, statements) {
  if (screen.reason && screen.verdict !== "mismatch") return { cited: "", seen: escapeText(screen.reason) };
  const wanted = screen.verdict === "mismatch" ? "not_held" : screen.verdict === "match" ? "held" : null;
  const picked = wanted ? screen.answers.filter(answer => answer.verdict === wanted) : [];
  if (!picked.length) return { cited: "", seen: "No statement is about this screen." };
  const byNumber = new Map(statements.map(statement => [statement.number, statement]));
  return {
    cited: picked.map(answer => quote(byNumber.get(answer.number))).join("<br>"),
    seen: [...picked.map(answer => `${answer.number}: ${escapeText(answer.seen)}`), escapeText(screen.reason)].filter(Boolean).join("<br>"),
  };
}

function changedBasis(changes) {
  const lines = ["#### What changed since the stop", ""];
  if (!changes) return [...lines, "The text of the earlier basis could not be read, so the change cannot be shown.", ""];
  const entries = changes.sections.flatMap(section => [
    ...section.removed.map(text => ({ name: section.name, mark: "Removed", text })),
    ...section.added.map(text => ({ name: section.name, mark: "Added", text })),
  ]);
  let name = null;
  for (const entry of entries.slice(0, MAX_CHANGED_LINES)) {
    if (entry.name !== name) lines.push(`- ${escapeText(entry.name)}`);
    name = entry.name;
    lines.push(`  - ${entry.mark}: "${escapeText(entry.text, MAX_CHANGED_LINE)}"`);
  }
  if (entries.length > MAX_CHANGED_LINES) lines.push(`- ${entries.length - MAX_CHANGED_LINES} more changed lines are in \`judge.json\` of the judge run.`);
  for (const target of changes.scenes) lines.push(`- The steps or settings of \`${codeText(target)}\` changed.`);
  if (!entries.length && !changes.scenes.length) lines.push("Only the order, the spacing or the source of the lines changed.");
  return [...lines, ""];
}

export function renderComment(result) {
  const lines = [MARKER, "### Screen judge", ""];
  lines.push(`Head \`${short(result.head)}\` · [capture run](${result.captureUrl}) · [judge run](${result.runUrl})`, "", summaryLine(result), "");
  if (result.basisWrittenHere.length) lines.push(`- The basis was written in this pull request: ${result.basisWrittenHere.map(path => `\`${codeText(path)}\``).join(", ")}.`);
  if (result.toolsChanged) lines.push("- This pull request changes the capture tools, so the head's own tools took these pictures.");
  if (result.unreadDocs.length) lines.push(`- Linked documents that could not be read: ${result.unreadDocs.map(path => `\`${codeText(path)}\``).join(", ")}.`);
  if (result.previousUnread) lines.push("- No earlier judgment of this pull request could be read, so a changed basis could not be checked.");
  if (lines.at(-1) !== "") lines.push("");
  if (result.decision.reasons.includes("basis-changed")) lines.push(...changedBasis(result.basisChanges));
  const screens = [...result.screens].sort((a, b) => ORDER[a.verdict] - ORDER[b.verdict] || a.name.localeCompare(b.name));
  if (screens.length) {
    lines.push("| Result | Screen | Width | Statement | What the picture shows |", "| --- | --- | --- | --- | --- |");
    for (const screen of screens) {
      const { cited, seen } = detailOf(screen, result.statements);
      lines.push(`| ${LABEL[screen.verdict]} | \`${codeText(screen.route)}\` | ${screen.width} | ${cited} | ${seen} |`);
    }
    lines.push("");
  } else if (!result.failure) {
    lines.push("No screen differs from the base, so no picture was judged.", "");
  }
  for (const statement of result.noScene) lines.push(`- ${LABEL["no-scene"]}: ${quote(statement)}`);
  if (result.noScene.length) lines.push("");
  if (result.statements.length) {
    lines.push("<details><summary>Statements the judge checked</summary>", "");
    for (const statement of result.statements) lines.push(`- ${quote(statement)} (${statement.summary ? "Summary" : escapeText(result.sourceNames[statement.source] ?? statement.source)})`);
    lines.push("", "</details>", "");
  }
  if (result.dropped.length) {
    lines.push("<details><summary>Quotes left out because the basis does not contain them</summary>", "");
    for (const entry of result.dropped) lines.push(`- "${escapeText(entry.text)}"`);
    lines.push("", "</details>", "");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
