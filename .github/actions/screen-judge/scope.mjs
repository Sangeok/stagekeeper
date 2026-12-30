const HEADING = /^##\s+Screen checks\s*#*\s*$/i;
const FENCE = /^\s*(?:\x60{3}|~{3})/;
const SCENE = /^scene:[a-z0-9][a-z0-9-]*$/;
const ROUTE = /^\/(?:[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)?$/;
const ITEM = /^[-*+]\s+(?:\[(\d+)\]\s*)?(\S.*)$/;
const CHECKBOX = /^[-*+]\s+\[[ xX]\](?:\s|$)/;
const MAX_ITEMS = 60;
const MAX_TEXT = 600;
const MAX_TARGET_LENGTH = 180;
export const LOOK = /^\[look\]\s+(?=\S)/;
export const COMPARISON = /^(\S.*?)\s+(is exactly|starts with|contains|does not contain)\s+(?:"([^"]*)"|“([^“”]*)”)\.?$/;
const COMPARES = /\b(?:is exactly|starts with|contains?|does not contain)\s+["“]/;
const QUOTED = /"[^"]*"|“[^”]*”/g;
const TELLS_TEXT = /\b(?:says?|reads|mentions?|describes?|explains?|titled|labell?ed)\b|\b(?:names|states|lists)\s+(?:["“A-Z0-9]|(?:the|that|an?)\b)/;
const PLACE = /\s(?:under|below|above|in|inside|on|of|at|near|next to|beside|beneath|with|for|from|to)\s.*$/;
const LABEL_PART = /\b(?:button|link|tab|label|chip|badge|option|checkbox|toggle)s?$/i;
export const REASON = /^[ \t>*-]*(?:No screen change|Not captured):[ \t]*\S/im;
export const REQUIRED_WIDTHS = Object.freeze([375, 1280]);

export class ScreenScopeError extends Error {}

function invalid(reason) { throw new ScreenScopeError("Screen checks: " + reason); }

const validTarget = target => target.length <= MAX_TARGET_LENGTH &&
  (SCENE.test(target) || (ROUTE.test(target) && !target.split("/").some(piece => piece === "." || piece === "..")));

function checkForm(text) {
  const shown = JSON.stringify(text.slice(0, 60));
  if (LOOK.test(text)) {
    const words = text.replace(LOOK, "");
    if (/^\[\d+\]/.test(words)) invalid("write the width before [look] in " + shown + ".");
    if (COMPARES.test(words) || TELLS_TEXT.test(words.replace(QUOTED, '""'))) invalid("[look] is for color, size, position and state. Compare the text on the screen without [look] in " + shown + ".");
    return;
  }
  const compared = COMPARISON.exec(text);
  if (!compared) invalid('end each item with one of: is exactly "…", starts with "…", contains "…", does not contain "…"; or start it with [look] when no text can show it. Not ' + shown + ".");
  const [, part, relation, straight, curly] = compared;
  if (COMPARES.test(part)) invalid("compare one text in each item, not several in " + shown + ".");
  if (!(straight ?? curly).trim()) invalid("the quoted text is empty in " + shown + ".");
  const named = part.replace(QUOTED, '""').replace(PLACE, "").trim();
  if ((relation === "starts with" || relation === "contains") && LABEL_PART.test(named)) invalid('compare a button or another label with is exactly "…" in ' + shown + ".");
}

function sectionLines(markdown) {
  const lines = String(markdown ?? "").replace(/<!--[\s\S]*?(?:-->|$)/g, "").split(/\r?\n/);
  let fenced = false;
  let sections = 0;
  let inside = false;
  const collected = [];
  for (const line of lines) {
    if (FENCE.test(line)) fenced = !fenced;
    else if (!fenced && /^#{1,2}\s/.test(line)) {
      inside = HEADING.test(line);
      if (inside) sections += 1;
      continue;
    }
    if (inside) collected.push(line.trim());
  }
  if (sections > 1) invalid("use exactly one heading.");
  return sections ? collected.filter(Boolean) : null;
}

function readTargets(heading, known) {
  const targets = heading.split(",").map(target => target.trim().replace(/^\x60(.*)\x60$/, "$1"));
  for (const target of targets) {
    if (!validTarget(target)) invalid("name each screen by its exact address or scene:<name>, not " + JSON.stringify(target.slice(0, 40)) + ".");
    if (known && !known.has(target)) invalid("there is no screen " + target.slice(0, 80) + ".");
  }
  if (new Set(targets).size !== targets.length) invalid("one heading names a screen twice.");
  return targets;
}

export const checkKey = ({ target, width, text }) => JSON.stringify([target, width, text]);

export function readScreenChecks(markdown, known = null) {
  const section = sectionLines(markdown);
  const lines = section?.filter(line => !REASON.test(line)) ?? [];
  if (!section || (section.length && !lines.length)) return [];
  const checks = [];
  let targets = null;
  let itemsInGroup = 0;
  let number = 0;
  const closeGroup = () => { if (targets && !itemsInGroup) invalid("the heading " + targets.join(", ").slice(0, 60) + " has no item."); };
  for (const line of lines) {
    const heading = /^###\s+(.+?)\s*#*$/.exec(line);
    if (heading) {
      closeGroup();
      targets = readTargets(heading[1], known);
      itemsInGroup = 0;
      continue;
    }
    const item = CHECKBOX.test(line) ? null : ITEM.exec(line);
    if (!item) invalid("write only ### screen headings and one-line list items, not " + JSON.stringify(line.slice(0, 40)) + ".");
    if (!targets) invalid("an item comes before the first screen heading.");
    const [, width, text] = item;
    if (width && !REQUIRED_WIDTHS.includes(Number(width))) invalid("the width of an item is [375] or [1280].");
    if (text.length > MAX_TEXT) invalid("an item is longer than " + MAX_TEXT + " characters.");
    if (/^\[before the change\]/i.test(text)) invalid("say what the screen shows after the change.");
    checkForm(text);
    number += 1;
    itemsInGroup += 1;
    if (number > MAX_ITEMS) invalid("write at most " + MAX_ITEMS + " items.");
    for (const target of targets) {
      for (const each of width ? [Number(width)] : REQUIRED_WIDTHS) checks.push({ number, target, width: each, text });
    }
  }
  closeGroup();
  if (!checks.length) invalid("the section has no item.");
  if (new Set(checks.map(checkKey)).size !== checks.length) invalid("an item is repeated for the same screen and width.");
  return checks;
}

export const screenCheckTargets = checks => [...new Set(checks.map(check => check.target))].sort();

export const checksFor = (checks, screen) => checks.filter(check => check.target === screen.route && check.width === screen.width);

export function unansweredChecks(checks, screens) {
  return checks.filter(check => {
    const screen = screens.find(entry => entry.route === check.target && entry.width === check.width);
    return !screen?.answers.some(answer => answer.number === check.number && (answer.verdict === "held" || answer.verdict === "not_held"));
  });
}
