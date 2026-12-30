import { writeFileSync } from "node:fs";

function readVisible(root) {
  const seen = element => {
    const style = getComputedStyle(element);
    return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) !== 0;
  };
  const cut = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.data.replace(/\s+/g, " ").trim();
    if (!text || !node.parentElement || !seen(node.parentElement)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1) continue;
    let left = 0;
    let right = document.documentElement.clientWidth;
    let hidden = false;
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (style.overflowX === "visible") continue;
      const edge = parent.getBoundingClientRect();
      if (edge.width <= 1 || edge.height <= 1) hidden = true;
      left = Math.max(left, edge.left);
      right = Math.min(right, edge.right);
    }
    if (!hidden && (box.left < left - 1 || box.right > right + 1)) cut.push(text);
  }
  return { text: root.innerText, cut: [...new Set(cut)] };
}

export const textPath = picture => picture.replace(/\.png$/, ".json");

export async function saveScreenText(locator, picture) {
  try {
    const outline = await locator.ariaSnapshot({ timeout: 10_000 });
    const visible = await locator.evaluate(readVisible);
    writeFileSync(textPath(picture), `${JSON.stringify({ ...visible, outline })}\n`);
  } catch (error) {
    console.warn(`The text of ${picture} was not saved: ${String(error?.message ?? error).split("\n")[0]}`);
  }
}
