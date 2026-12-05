export const SCRATCH_TOOLS = { "plan-verifier": ["Write"] };

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/;
const TOOLS_LINE = /^tools:[ \t]*([^\r\n]*)/m;
const listTools = list => list.split(",").map(tool => tool.trim()).filter(Boolean);

function checkTools(body, logicalRole) {
  const front = FRONT_MATTER.exec(body);
  const line = front && TOOLS_LINE.exec(front[1]);
  const tools = line ? listTools(line[1]) : [];
  if (tools.length === 0 || tools.some(tool => tool.includes("*") || tool.startsWith("mcp__harness_owner"))) {
    throw new Error(`Claude role ${logicalRole} must list its tools without the approval server`);
  }
  return front;
}

export function renderClaudeRole(body, logicalRole) {
  const front = checkTools(body, logicalRole);
  const scratch = SCRATCH_TOOLS[logicalRole] ?? [];
  const header = front[0].replace(TOOLS_LINE, (line, list) => {
    const tools = listTools(list);
    const missing = scratch.filter(tool => !tools.includes(tool));
    if (missing.length === 0) return line;
    const at = tools.indexOf("Read") + 1;
    return `tools: ${[...tools.slice(0, at), ...missing, ...tools.slice(at)].join(", ")}`;
  });
  return header + body.slice(front[0].length);
}
