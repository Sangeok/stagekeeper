const scenarios = document.getElementById("scenarios");
const issueLabel = document.getElementById("issue-label");
const issueState = document.getElementById("issue-state");
const issueReason = document.getElementById("issue-reason");
const issueAction = document.getElementById("issue-action");

function selected(name) {
  return scenarios.querySelector(`input[name="${name}"]:checked`).value;
}

function exampleIssue(scenario) {
  if (scenario === "passed") {
    const label = "post-merge:rerun-passed";
    if (selected("change") === "test") {
      return {
        label,
        state: "자동 수정 대상, PR 열림",
        reason: "dev에서 실패했다가 재실행에서 통과한 첫 실패입니다. 재현을 건너뛰고 에이전트가 고쳤고, 수정안은 시험 코드만 바꿨습니다.",
        action: "PR에서 원인의 근거와 시험이 약해지지 않았는지 읽고 병합하거나 닫습니다.",
      };
    }
    return {
      label,
      state: "자동 수정 대상, 기록만",
      reason: "dev에서 실패했다가 재실행에서 통과한 첫 실패입니다. 수정안이 제품 코드를 바꿨고, 수정 전 측정에서 실패가 다시 나오지 않아 효과를 확인하지 못했습니다.",
      action: "이슈의 시도 기록에서 원인과 수정안을 읽고, 맞으면 사람이 PR로 옮깁니다. 같은 실패가 다시 나면 CI가 이슈에 추가합니다.",
    };
  }

  if (scenario === "failed") {
    const label = "post-merge:rerun-failed";
    if (selected("latest") === "passed") {
      return {
        label,
        state: "해결 여부 확인",
        reason: "실패했던 커밋의 재실행도 실패했습니다. 그 뒤 같은 작업의 가장 최근 검사는 통과했습니다.",
        action: "담당자가 해결 여부를 확인합니다. 해결됐다면 이슈에 원인과 조치를 기록하고 닫습니다.",
      };
    }
    return {
      label,
      state: "자동 수정 대상",
      reason: "재실행과 같은 작업의 가장 최근 검사가 모두 실패했습니다. 이 경우에는 한 건으로도 대상이 됩니다.",
      action: "병합한 변경이 원인이면 먼저 되돌립니다. 다른 원인이라면 실패 로그를 확인하고, 자동 수정이 켜져 있으면 재현 결과를 살펴보세요.",
    };
  }

  if (selected("recovered") === "yes") {
    return {
      state: "이슈 자동 종료",
      reason: "작업 시작이나 준비 단계에서 실패했지만, 재실행 또는 이후 검사에서 같은 작업이 통과했습니다.",
      action: "CI가 이슈를 닫으므로 담당자가 따로 닫을 필요가 없습니다.",
    };
  }
  return {
    state: "작업 복구 대기",
    reason: "테스트를 실행하기 전에 실패했습니다. CI는 같은 작업이 통과할 때까지 이슈를 열어 둡니다.",
    action: "실패가 반복되면 러너가 시작됐는지, 어느 준비 단계에서 멈췄는지 실행 로그를 확인하세요.",
  };
}

function updateIssue() {
  const scenario = selected("scenario");
  for (const fieldset of scenarios.querySelectorAll("[data-scenario]")) {
    fieldset.hidden = fieldset.dataset.scenario !== scenario;
  }
  const issue = exampleIssue(scenario);
  issueLabel.hidden = !issue.label;
  issueLabel.textContent = issue.label ?? "";
  issueState.textContent = issue.state;
  issueReason.textContent = issue.reason;
  issueAction.textContent = issue.action;
}

scenarios.addEventListener("change", updateIssue);
updateIssue();
scenarios.hidden = false;
