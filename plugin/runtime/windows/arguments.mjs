export function quoteWindowsArgument(value) {
  if (value !== "" && !/[\s"]/.test(value)) return value;
  let out = "\"", slashes = 0;
  for (const ch of value) {
    if (ch === "\\") { slashes++; continue; }
    if (ch === "\"") { out += "\\".repeat(slashes * 2 + 1) + "\""; slashes = 0; continue; }
    out += "\\".repeat(slashes) + ch;
    slashes = 0;
  }
  return out + "\\".repeat(slashes * 2) + "\"";
}
