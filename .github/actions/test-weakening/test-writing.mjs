import { appendFileSync } from "node:fs";
import { formatCounts, formatDiagnostic, runCli } from "../../../scripts/checks/test-writing/cli.mjs";

const MAX_ANNOTATIONS = 10;
const MAX_SUMMARY_FINDINGS = 100;
const escapeData = text => text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
const escapeProperty = text => escapeData(text).replaceAll(":", "%3A").replaceAll(",", "%2C");
const escapeHtml = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function report(result) {
  const counts = formatCounts(result);
  console.log(counts);
  const ordered = [
    ...result.diagnostics.filter(({ severity }) => severity === "error"),
    ...result.diagnostics.filter(({ severity }) => severity === "warning"),
  ];
  for (const { severity, file, line, column, rule, message, fix } of ordered.slice(0, MAX_ANNOTATIONS)) {
    console.log(`::${severity} file=${escapeProperty(file)},line=${line},col=${column},title=${escapeProperty(rule)}::${escapeData(`${message} ${fix}`)}`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    const shown = ordered.slice(0, MAX_SUMMARY_FINDINGS);
    const details = shown.map(diagnostic => escapeHtml(formatDiagnostic(diagnostic))).join("\n");
    const block = details ? `\n<pre>\n${details}\n</pre>\n` : "";
    const more = shown.length < ordered.length ? `\nRun npm run verify:test-writing with the same base to see all ${ordered.length} findings.\n` : "";
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Test writing checks\n\n${counts}\n${block}${more}`);
  }
}

const fail = message => console.log(`::error title=Test writing checks could not run::${escapeData(message)}`);
process.exitCode = runCli(process.argv.slice(2), { report, fail });
