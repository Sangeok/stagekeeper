const COMMENT = /<!--[\s\S]*?(?:-->|$)/g;
const FENCE = /^\s*(```|~~~)/;
const DOC = /docs\/(?:bugs|proposals)\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9._-]+\.md/g;
const MAX_DOCS = 6;

export function section(markdown, title) {
  const lines = String(markdown ?? "").replace(COMMENT, "").split(/\r?\n/);
  const heading = new RegExp(`^##\\s+${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*#*\\s*$`, "i");
  const collected = [];
  let inside = false;
  let fenced = false;
  for (const line of lines) {
    if (!fenced && /^#{1,2}\s/.test(line)) {
      if (inside) break;
      inside = heading.test(line);
      continue;
    }
    if (FENCE.test(line)) fenced = !fenced;
    if (inside) collected.push(line);
  }
  return collected.join("\n").trim();
}

export function linkedDocs(related) {
  const found = [];
  for (const match of String(related ?? "").replace(COMMENT, "").matchAll(DOC)) {
    if (!found.includes(match[0])) found.push(match[0]);
  }
  return found.slice(0, MAX_DOCS);
}

export function expectedLines(markdown) {
  const lines = String(markdown ?? "").replace(COMMENT, "").split(/\r?\n/);
  const picked = [];
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^(\s*)[-*]\s+Expected:\s*(.*)$/i.exec(lines[index]);
    if (!match) continue;
    const parts = [match[2]];
    while (index + 1 < lines.length && /^\s+\S/.test(lines[index + 1]) && lines[index + 1].search(/\S/) > match[1].length && !/^\s*[-*]\s+[A-Z][\w ]*:/.test(lines[index + 1])) {
      index += 1;
      parts.push(lines[index].trim());
    }
    picked.push(parts.join(" ").trim());
  }
  return picked.filter(Boolean).join("\n");
}

export function docBasis(path, markdown) {
  if (path.startsWith("docs/bugs/")) return expectedLines(markdown);
  return ["Goal", "Verification Plan"]
    .map(title => [title, section(markdown, title)])
    .filter(([, text]) => text)
    .map(([title, text]) => `## ${title}\n\n${text}`)
    .join("\n\n");
}

export function plain(text) {
  return String(text ?? "")
    .replace(COMMENT, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/gm, "")
    .replace(/[*_`~]+/g, "")
    .replace(/\|/g, " ")
    .replace(/[\u{2018}\u{2019}]/gu, "'")
    .replace(/[\u{201C}\u{201D}]/gu, '"')
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export const foundIn = (statement, source) => {
  const needle = plain(statement);
  return needle.length > 0 && plain(source).includes(needle);
};
