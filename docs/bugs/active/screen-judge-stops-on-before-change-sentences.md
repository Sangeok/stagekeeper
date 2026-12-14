---
status: "active"
stage: "fixing"
resolution: null
severity: "high"
created-at: "2026-12-14"
completed-at: null
found-in: "PR #694 head `e7e5e3b9`(dev `12725733`, 판정 강제 켬)"
owners: ["user:Sangeok"]
related:
  - "docs/proposals/active/ci-screen-judge.md"
  - "docs/ADR/0019-judge-captured-screens-against-the-pr-summary.md"
  - "https://github.com/Sangeok/stagekeeper/pull/694"
  - "https://github.com/Sangeok/stagekeeper/actions/runs/49222661064"
primary-area: "ci/screen-judge"
observed-environments:
  - "CI | GitHub Actions ubuntu-latest | Node 22 | screen-judge의 judge job"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/695"
conclusion-summary: null
follow-up: []
---

# 화면 판정이 바뀌기 전 화면을 설명한 이유 문장을 바뀐 화면과 맞춰 멈춘다

## Summary

PR Summary가 이유로 바뀌기 전 화면을 설명하면, 판정자는 그 문장을 "바뀌지 않는 문장"으로 뽑아 바뀐 뒤 화면과 맞춘다.
옛 문구는 사라졌으므로 그 화면이 🔴 Mismatch가 되고 판정이 멈춘다. 판정 강제가 켜진 뒤 처음 나온 실제 화면 PR #694가
화면은 모두 설명대로인데 이렇게 멈췄다. 원인은 문장 뽑기 지시문이 "이미 그랬던 화면"을 설명하는 문장도 뽑게 한 것이다.
수정 PR이 열려 있다.

## Symptom

- Expected: 판정은 이 PR 뒤에 화면이 보여 줄 것을 판정한다. 문장 뽑기는 "이 PR이 화면을 새로 또는 다르게 보이게 한다"는
  문장과 그대로 남는다는 문장을 다룬다([proposal](../../proposals/active/ci-screen-judge.md) 5절). 지시문도 이유는 빼라고 한다
  (`.github/actions/screen-judge/statements-prompt.md`).
- Actual: #694의 Summary 첫 문단 "The Connected devices page explained session approvals as letting a session "open a gate" and
  told people to turn them off "for a device that should not approve"."가 문장 1(`changes: false`)로 뽑혔다. `/settings/devices`
  두 폭에서 not_held("the page no longer has the 'open a gate' wording")가 되어 판정이 mismatch로 멈췄다(실행 49222661064).
  다른 문장 여섯은 모두 held였다. `complete`의 판정 확인은 `screen-judge-stopped`다.
- Impact: PR 템플릿은 Summary에 이유를 먼저 쓰라고 한다. 이유가 옛 화면을 설명하는 화면 PR은 화면이 맞아도 멈추고,
  사용자가 `judge-wrong`을 말해야 병합된다.
- Severity: `high`. 병합 흐름이 막히고, 넘기기 이유로만 우회할 수 있다.

## Reproduction

- Preconditions: dev `12725733`의 판정 도구, 화면 파일을 바꾼 dev 대상 PR
- Steps: Summary에 바뀌기 전 화면의 문구를 과거형으로 설명하는 이유 문장을 쓰고, 바뀐 화면의 새 문구를 적는다.
- Result: 이유 문장이 `changes: false`로 뽑히고, 그 화면이 not_held로 멈춘다(#694, 실행 49222661064).

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 실제 판정 | 실행 49222661064의 `judge.json` | 문장 1만 not_held, 문장 3~7은 held, 문장 2(옛 표 설명)는 /billing에서 held로 답해 판정이 문장마다 달랐다 |
| 문장 뽑기 지시문 | `.github/actions/screen-judge/statements-prompt.md:10` | "false when it only describes how a screen already was"가 옛 화면 설명을 뽑게 한다 |
| 화면 판정 지시문 | `.github/actions/screen-judge/screen-prompt.md:13` | 바뀌기 전 화면에 대한 문장을 어떻게 답할지 정하지 않아, 바뀐 뒤 화면과 맞춘다 |
| 상태 읽기 | `screenJudgeStatus`를 #694에 읽기만 함 | `screen-judge-stopped` |

## Cause

- Cause: 문장 뽑기 지시문이 `changes: false`를 "이미 그랬던 화면을 설명하는 문장"으로 정의해, 옛 화면을 과거형으로 설명한 이유
  문장도 뽑는다. 화면 판정 지시문은 그런 문장을 바뀐 뒤 화면에 대해 판정한다.
- Introduced: `55155c08`(PR #684, dev `67470e1a`)
- Why it was missed: 12-12 실험은 화면별 판정만 했고, 문장 뽑기 호출은 그 뒤에 정했다. 연습 PR #687과 #689의 Summary에는
  바뀌기 전 화면을 설명하는 문장이 없었다.

## Fix

- Approach:
  - 문장 뽑기 지시문: 이 PR 뒤에 화면이 보여 줄 것만 뽑고, 바뀌기 전 화면을 설명한 문장(Summary가 이유로 드는 문제)은 빼게 한다.
    `changes: false`는 그대로 남는다는 문장만 뜻한다.
  - 화면 판정 지시문: 바뀌기 전 화면에 대한 문장은 "absent"로 답하게 한다. 뽑기가 그런 문장을 놓쳐도 멈추지 않는다.
- Alternatives: PR 템플릿에서 이유에 옛 화면을 설명하지 말라고 하는 방법은 쓰는 사람에게 짐을 지우고 이미 열린 PR을 고치지 못해
  고르지 않았다.
- Affected files: `.github/actions/screen-judge/statements-prompt.md`, `.github/actions/screen-judge/screen-prompt.md`,
  `docs/handbook/ci/screen-capture/index.html`, `docs/proposals/active/ci-screen-judge.md`
- Out of scope: #694 자체. 그 PR은 다른 작업이고, 수정이 병합된 뒤 그 head를 다시 판정하면 풀린다.
- Design change: 없음. proposal 5절이 정한 문장 뽑기 범위를 지시문에 맞춘다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| #694의 이유 문장이 판정을 멈추지 않는다 | 고친 지시문으로 #694의 촬영 결과를 다시 판정한다 | Not verified yet | |
| 고친 뒤에도 바뀐 문구의 결함은 멈춘다 | 같은 판정에서 문장 3~6이 held로 남고, 연습 PR #689처럼 한 단어 결함이 not_held가 되는지 본다 | Not verified yet | |

- Regression test: 지시문의 동작은 모델이 정하므로 단위 시험으로 고정하지 않는다. 실제 판정으로 확인한다.

## Resolution

아직 닫지 않음.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
