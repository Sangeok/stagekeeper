---
status: "completed"
stage: null
resolution: "fixed"
severity: "medium"
created-at: "2026-12-14"
completed-at: "2026-12-14"
found-in: "dev `eccb51ba`"
owners: ["user:Sangeok"]
related:
  - "docs/proposals/completed/2026-12-14-ci-screen-judge.md"
  - "docs/ADR/0019-judge-captured-screens-against-the-pr-summary.md"
  - "https://github.com/Sangeok/stagekeeper/pull/687"
  - "https://github.com/Sangeok/stagekeeper/pull/702"
primary-area: "ci/screen-judge"
observed-environments:
  - "로컬 | macOS | Claude Code CLI, claude-sonnet-5-5 | 화면 판정의 화면 호출"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/698"
conclusion-summary: "#698이 장면의 주소와 단계를 촬영 결과와 판정 메시지에 넣었고, 로컬 모델 시험 30/30과 연습 PR #702의 CI 판정에서 상태를 말하지 않는 이름의 장면이 맞게 판정됐다."
follow-up: []
---

# 화면 판정이 장면에서 무엇을 눌렀는지 모르고 장면 이름으로 짐작한다

## Summary

화면 판정은 장면을 찍은 사진을 물을 때 `scene:<이름>`과 사진 이름만 모델에게 준다. 장면이 어느 주소를 열고 무엇을 눌렀는지는 주지 않아,
모델이 장면 이름으로 상태를 짐작한다. 이름이 상태와 어긋나면 클릭 뒤의 상태를 말한 문장에 잘못 맞음이나 이 화면과 무관으로 답한다.
원인은 촬영 결과가 장면의 단계를 남기지 않고 판정 메시지가 그것을 싣지 않는 것이다. #698이 장면의 주소와 단계를 판정 메시지에 넣었고, 연습 PR #702의 CI 판정에서 확인했다.

## Symptom

- Expected: 판정은 장면 사진이 Summary의 "클릭한 뒤의 상태" 문장대로인지 답한다. AGENTS.md는 클릭한 뒤 보이는 것을 Summary에 쓰면
  장면을 더하라고 하고, [proposal](../../proposals/completed/2026-12-14-ci-screen-judge.md) 6절은 장면을 페이지처럼 판정한다.
- Actual: 다른 세션이 dev `eccb51ba`의 `judgeScreen`과 `screen-prompt.md`로 실험했다. 문장은 "⋯ 메뉴의 Disconnect repository…를
  고르면 확인 창이 열린다"와 "Cancel을 고르면 닫힌다" 두 개, `claude-sonnet-5-5`, 1280px, 상황마다 세 번 반복이다.
  - 장면이 Cancel 단계를 빠뜨렸는데 이름이 `project-disconnect-cancel`이면 두 번째 문장을 held로 답했다(3/3). 잘못된 통과다.
  - Cancel 뒤에도 창이 남는 고장을 absent로 답했다(6/6). 멈춰야 할 고장이 판단 불가로 지나간다.
  - 정상인데 이름이 `projects-1`이면 두 번째 문장을 absent로 답했다(3/3). 같은 이름에서 창이 열리지 않는 고장도 absent였다(3/3).
  - 맞은 판정은 30번 중 15번이었다. 같은 실험에서 주소와 단계를 글로 한 줄 더하자 30번 모두 맞았다.
- Impact: 장면을 쓰는 화면 PR에서 클릭 뒤 상태의 문장이 잘못 통과하거나, 고장이 판단 불가로 지나간다. 실제 PR에서 이 때문에 잘못
  통과한 사례는 아직 찾지 못했다.
- Severity: `medium`. 판정은 끝나지만 결과가 장면 이름에 따라 달라지고, 잘못된 통과는 아무도 알아채지 못한다.

## Reproduction

- Preconditions: dev `eccb51ba`의 `.github/actions/screen-judge/`, 장면 사진 한 장(#687 촬영의 확인 창 사진과 그 창을 잘라 낸 사진)
- Steps: `judgeScreen`에 `route: "scene:<이름>"`인 결과와 위 두 문장을 주고, 장면 이름과 사진을 바꿔 가며 부른다.
- Result: 위 Actual과 같다. 메시지에는 `Screen: scene:<이름>`, 폭, 결과 종류, 사진 이름, 문장만 있다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 판정 메시지 | `.github/actions/screen-judge/model.mjs`의 `screenMessage` | 장면은 `entry.route`(`scene:<이름>`)만 적는다 |
| 촬영 기록 | `scripts/verify/screens.mjs`의 `manifest.json` 쓰기 | 장면은 `name`과 `signedIn`만 남기고, `compareCaptures`의 결과에는 장면 정보가 없다 |
| 모델 실험 | 다른 세션의 로컬 실험(75번 호출, 2026-12-14) | 지금 방식 15/30, 단계 글 30/30, 단계별 사진 15/15. 호출당 $0.014, $0.014, $0.023 |

## Cause

- Cause: 촬영 도구가 장면의 주소와 단계를 결과에 남기지 않고, `screenMessage`가 장면 이름만 보낸다.
- Introduced: 장면 촬영(#681)과 판정(#684)이 들어올 때부터다. 판정 지시문은 화면을 "주소를 열고 단계를 거친 장면"이라고 설명하지만 그 단계를
  받지 못한다.
- Why it was missed: 판정 연습 PR #687의 장면 이름(`project-disconnect-confirm`)이 상태를 그대로 말해, 이름으로 짐작해도 맞았다.

## Fix

- Approach: 촬영 도구가 장면마다 연 주소와 단계를 글로 바꿔 `manifest.json`에 적고(`describeScene`), `compareCaptures`가 장면 결과에 그
  장면이 있는 쪽마다 싣는다. `screenMessage`는 `Screen:` 줄 아래에 연 주소와 "사진을 찍기 전에 거친 단계"를 적는다. 지시문은
  주소와 단계도 PR에서 온 데이터라고 말한다.
- Alternatives: 단계마다 사진을 찍어 주기. 같은 실험에서 단계 글과 결과가 같았고(15/15) 호출당 비용이 60% 더 들었다.
- Affected files: `scripts/verify/scenes.mjs`, `scripts/verify/screens.mjs`, `.github/actions/screen-judge/model.mjs`,
  `.github/actions/screen-judge/screen-prompt.md`, 각 시험 파일, `docs/architecture/verification.md`, `docs/handbook/ci/screen-capture/index.html`
- Out of scope: 준비 SQL을 알리는 일. 장면 이름과 사진으로 틀린 사례를 아직 보지 못했다.
- Design change: [proposal](../../proposals/completed/2026-12-14-ci-screen-judge.md) 6절에 모델에 주는 것을 더했다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 장면의 주소와 단계가 글로 적힌다 | `scenes.test.mjs`의 장면 설명 시험 | Pass | 고치기 전에는 `describeScene`이 없어 실패했다 |
| 장면 결과에 쪽마다 주소와 단계가 실린다 | `screens.test.mjs`의 장면 결과 시험 | Pass | 고치기 전에는 `scene`이 없어 단언에서 실패했다 |
| 판정 메시지가 주소와 단계를 적는다 | `model.test.mjs`의 장면 메시지 시험 | Pass | 고치기 전에는 단언에서 실패했다 |
| 바뀐 메시지와 지시문으로 위 실험의 판정이 맞는다 | 로컬 모델 시험: 위 다섯 상황 × 장면 이름 둘(`projects-1`, 상태를 말하는 이름) × 세 번, 이 PR의 `judgeScreen`이 만든 메시지 그대로 | Pass | 30/30. 단계를 빠뜨린 장면은 두 문장 모두 absent, Cancel 뒤에도 창이 남는 고장은 not_held, `projects-1`의 정상 장면은 held. $0.45 |
| 바뀐 지시문에서 `[before the change]` 문장의 판정이 그대로다 | #695의 화면 시험 다시 돌리기(#694의 `/settings/devices` 두 폭, 1·2번 문장 표시) | Pass | 바른 사진 10/10 멈춤 없음, base와 head를 바꾼 사진 6/6 멈춤. #695 때와 같다. $0.49 |
| CI에서 장면을 바꾼 PR의 판정 메시지에 단계가 실린다 | 병합 뒤 연습 PR #702의 촬영과 판정(실행 49304740413, 49306512973) | Pass | 촬영 artifact의 report에 새 장면 `backlog-practice-1`은 head 쪽, 바뀐 장면 `backlog-remove-confirm`은 두 쪽 모두 주소와 단계가 실렸다. dev `c1c062a7`에서 돈 판정은 상태를 말하지 않는 이름의 새 장면을 두 폭 모두 held로 봤다. 판정 artifact는 모델에 보낸 메시지를 남기지 않아 메시지 원문은 보지 못했고, report에서 메시지를 만드는 길은 `model.test.mjs`가 고정한다 |

- Regression test: 위 세 시험.

## Resolution

- Outcome: `fixed`. 판정이 장면의 주소와 단계를 받아, 장면 이름이 아니라 거친 단계로 상태를 안다.
- Fix: #698(dev `c1c062a7`)
- Remaining risk: 장면의 준비 SQL은 알리지 않는다(Fix의 Out of scope). 준비로만 만든 상태는 Summary와 사진으로 판정한다.


