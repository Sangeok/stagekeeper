const simulator = document.querySelector("#simulator");
const controls = simulator.querySelector(".case-controls");
const picker = controls.querySelector("select");
const announcement = controls.querySelector("[role='status']");
const cases = [...simulator.querySelectorAll(".automation-case")];
const groups = new Map();

for (const example of cases) {
  const groupLabel = example.dataset.caseGroup;
  if (!groups.has(groupLabel)) {
    const group = document.createElement("optgroup");
    group.label = groupLabel;
    groups.set(groupLabel, group);
    picker.append(group);
  }

  const title = example.querySelector("h3").textContent;
  groups.get(groupLabel).append(new Option(title, example.id));
}

function showCase() {
  for (const example of cases) {
    example.hidden = example.id !== picker.value;
  }
}

picker.addEventListener("change", () => {
  showCase();
  const selected = cases.find(example => example.id === picker.value);
  const results = [...selected.querySelectorAll(".case-comparison > div")];
  announcement.textContent = results.map(result => {
    const label = result.querySelector("dt").textContent;
    const verdict = result.querySelector(".case-verdict").textContent;
    return `${label} ${verdict}.`;
  }).join(" ");
});

showCase();
controls.hidden = false;
