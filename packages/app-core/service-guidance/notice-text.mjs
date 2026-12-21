/**
 * @param {unknown} text
 * @param {number} limit
 * @returns {text is string}
 */
export function isServiceNoticeText(text, limit) {
  return typeof text === "string" && text.length >= 1 && text.length <= limit && text === text.trim()
    && /^[A-Za-z0-9 .,?'()-]+$/.test(text) && /[A-Za-z]/.test(text)
    && !/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,63}\b/i.test(text)
    && !/\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(text);
}
