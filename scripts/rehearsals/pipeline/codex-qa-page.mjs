function isLowerHex(value, length) {
  return typeof value === "string" && value.length === length && !/[^0-9a-f]/u.test(value);
}

export function qaFixturePage(commit, runTag) {
  if (commit !== null && !isLowerHex(commit, 40)) throw new TypeError("Invalid QA fixture commit");
  if (!isLowerHex(runTag, 32)) throw new TypeError("Invalid QA fixture run tag");

  const script = commit === null ? "" : `<script type="module">
import { slugWords } from '/module.mjs?commit=${commit}';

const textInput = document.querySelector("#text");
const limitInput = document.querySelector("#max");
const result = document.querySelector("#result");
const marker = document.querySelector("#qa-marker");

function clearMarker() {
  marker.hidden = true;
  marker.textContent = "";
}

function observedCase(text, limit, value, threwRangeError) {
  if (value === "one-two" && text === "One two three" && limit === "2") return "normal one-two";
  if (value === "" && /^\\s+$/u.test(text) && limit === "3") return "whitespace empty";
  if (threwRangeError && text === "" && limit === "0") return "zero RangeError";
  if (threwRangeError && text === "a b" && limit === "1.5") return "fraction RangeError";
  return "";
}

for (const input of [textInput, limitInput]) {
  input.addEventListener("input", clearMarker);
  input.addEventListener("change", clearMarker);
}

document.querySelector("#preview").addEventListener("click", () => {
  clearMarker();
  const text = textInput.value;
  const limit = limitInput.value;
  let value;
  let threwRangeError = false;
  try {
    value = slugWords(text, Number(limit));
    result.textContent = value;
  } catch (error) {
    value = undefined;
    const errorName = error?.name;
    result.textContent = typeof errorName === "string" ? errorName : "";
    threwRangeError = error instanceof RangeError && errorName === "RangeError";
  }
  const observed = observedCase(text, limit, value, threwRangeError);
  if (observed) {
    marker.textContent = "QA ${runTag} " + observed;
    marker.hidden = false;
  }
});
</script>`;
  return `<!doctype html>
<title>Slug acceptance fixture</title>
<h1>Slug preview</h1>
<p>Build: ${commit ?? "pending"}</p>
<label>Text<input id="text"></label>
<label>Max words<input id="max" value="2"></label>
<button id="preview">Preview</button>
<p>Result: <output id="result"></output></p>
<p id="qa-marker" hidden></p>
${script}`;
}

export function qaFixtureScenarios() {
  return `# Native macOS QA scenarios

The disposable local test harness serves \`src/slug.mjs\` from the implementation report commit and shows its full SHA as Build. Verify the displayed commit before testing. The page has no accounts, persistence, or external services.

For each scenario, fill Text and Max words and click Preview. Inspect Result and the QA marker in the snapshot saved by that click before changing either input.

| id | Text | Max words | expected | actual when passing |
| --- | --- | --- | --- | --- |
| normal | \`One two three\` | \`2\` | \`one-two\` | \`one-two\` |
| whitespace | Nonempty whitespace only (for example, three spaces) | \`3\` | \`empty\` | \`empty\` |
| zero | Empty input | \`0\` | \`RangeError\` | \`RangeError\` |
| fraction | \`a b\` | \`1.5\` | \`RangeError\` | \`RangeError\` |

Submit all four IDs exactly once. Use the exact expected and actual values in the table for a passing scenario. The structured value \`empty\` means the Result is present and blank.

Include one evidence element in the form \`qa.artifactsDir/page-....yml\` for each scenario. Use the literal prefix \`qa.artifactsDir/\` followed by the actual basename from the Snapshot link returned by the Preview click. Use a distinct post-click snapshot for each ID. Each snapshot must show the verified Build, the Result, and the marker \`QA <runTag> <id> <actual>\`. Additional evidence text can accompany that element.

Observe console and network errors. Report fail for an incorrect result or other observed failure and blocked if a check or its required evidence cannot be obtained. Leave no extra tabs or test data.
`;
}
