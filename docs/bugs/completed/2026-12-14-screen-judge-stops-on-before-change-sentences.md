---
status: "completed"
stage: null
resolution: "fixed"
severity: "high"
created-at: "2026-12-14"
completed-at: "2026-12-14"
found-in: "PR #694 head `e7e5e3b9`(dev `12725733`, 판정 강제 켬)"
owners: ["user:Sangeok"]
related:
  - "docs/proposals/completed/2026-12-14-ci-screen-judge.md"
  - "docs/ADR/0019-judge-captured-screens-against-the-pr-summary.md"
  - "https://github.com/Sangeok/stagekeeper/pull/694"
  - "https://github.com/Sangeok/stagekeeper/actions/runs/49222661064"
  - "https://github.com/Sangeok/stagekeeper/pull/702"
primary-area: "ci/screen-judge"
observed-environments:
  - "CI | GitHub Actions ubuntu-latest | Node 22 | screen-judge의 judge job"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/695"
conclusion-summary: "#695가 Summary의 바뀌기 전 문장을 표시해 base 사진으로 판정하게 했고, 로컬 모델 시험과 연습 PR #702의 CI 판정에서 그 문장이 base와 맞춰 판정되어 판정이 잘못 멈추지 않는 것을 확인했다."
follow-up: []
---

# 화면 판정이 바뀌기 전 화면을 설명한 이유 문장을 바뀐 화면과 맞춰 멈춘다

## Summary

PR Summary가 이유로 바뀌기 전 화면을 설명하면, 판정자는 그 문장을 "바뀌지 않는 문장"으로 뽑아 바뀐 뒤 화면과 맞춘다.
옛 문구는 사라졌으므로 그 화면이 🔴 Mismatch가 되고 판정이 멈춘다. 판정 강제가 켜진 뒤 처음 나온 실제 화면 PR #694가
화면은 모두 설명대로인데 이렇게 멈췄다. 원인은 문장 뽑기 지시문이 "이미 그랬던 화면"을 설명하는 문장도 뽑게 한 것이다.
#695로 고쳤고, 연습 PR #702의 CI 판정에서 확인했다.

## Symptom

- Expected: 판정은 이 PR 뒤에 화면이 보여 줄 것을 판정한다. 문장 뽑기는 "이 PR이 화면을 새로 또는 다르게 보이게 한다"는
  문장과 그대로 남는다는 문장을 다룬다([proposal](../../proposals/completed/2026-12-14-ci-screen-judge.md) 5절). 지시문도 이유는 빼라고 한다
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
  - 문장 뽑기는 Summary에서 바뀌기 전 화면을 설명한 문장(이 PR이 바꾸는 것, 이유로 든 문제)도 옮기고 `before: true`로 표시한다
    (`STATEMENTS_SCHEMA`, `statements-prompt.md`). 연결 문서는 화면이 어때야 하는지를 말하므로, 코드가 연결 문서 문장의 `before`를
    늘 false로 둔다(`numberStatements`). `changes`는 이 PR이 화면을 새로 또는 다르게 보이게 한다는 문장에만 true다.
  - 화면별 호출은 그 문장 앞에 `[before the change]`를 붙여 받고(`screenMessage`), 그 문장을 base 사진만으로, 나머지를 head 사진으로
    판정한다(`screen-prompt.md`). 댓글도 그 문장에 "(before the change)"를 붙인다(`comment.mjs`).
  - 한 문장에 문제와 "그대로"가 섞이면 둘로 나눠 문제 부분만 표시하라는 예시를 지시문에 넣었다. 아래 3차 실험에서 이 예시가 없으면
    섞인 "그대로" 부분이 5회 중 3회 표시됐다.
- Alternatives:
  - 처음 고친 방식은 바뀌기 전 화면 문장을 뽑지 않았다. 사용자가 2026-12-14에 그 방식이 판정을 느슨하게 하는지 물었고, 확인해 보니
    모델이 바뀐 뒤를 말하는 문장을 바뀌기 전으로 잘못 보면 그 문장은 검사 없이 지나갔고 기록도 남지 않았다. 아래 모델 시험에서 #691의
    연결 문서 문장(지난 proposal의 Goal과 Verification Plan)이 5회 중 4회 "바뀌기 전"으로 분류됐으므로, 그 방식이면 실제로 빠졌을 것이다.
  - 연결 문서 문장에도 표시를 허용한 판은 같은 시험에서 그 문장들을 base 사진과 맞추게 되어, head에서 깨진 것을 놓칠 수 있었다.
    그래서 표시를 Summary 문장으로 좁혔다.
  - PR 템플릿에서 이유에 옛 화면을 설명하지 말라고 하는 방법은 쓰는 사람에게 짐을 지우고 이미 열린 PR을 고치지 못해 고르지 않았다.
- Remaining risk: Summary에서 "그대로 남는다"는 문장을 모델이 "바뀌기 전"으로 잘못 표시하고 그 PR이 그것을 깨뜨리면, 그 문장은 base
  사진과만 맞춰져 놓친다. 사진만으로는 "고친 이유가 사라졌다"와 "남아야 할 것이 사라졌다"를 구별할 수 없어 분류에 기댄다. 댓글이 표시를
  보여 주므로 사람이 볼 수 있다. 시험에서 실제 PR의 "그대로" 문장 45건과 일부러 헷갈리게 쓴 "그대로" 문장·부분 75건(마지막 지시문)
  가운데 표시된 것은 없었다. 반대로 이유 부분에 표시가 빠지면 #694처럼 잘못 멈춘다. 마지막 지시문에서 이런 일은 Summary가 옛 문구가 사라졌는지
  말하지 않아 판단이 갈리는 이유 문장에서만 15회 중 2회 있었고, 사라졌다고 분명히 쓴 판에서는 10회 중 0회였다. 잘못 멈추면 사용자가
  `judge-wrong`으로 넘긴다.
- Affected files: `.github/actions/screen-judge/statements-prompt.md`, `.github/actions/screen-judge/screen-prompt.md`,
  `.github/actions/screen-judge/model.mjs`, `.github/actions/screen-judge/comment.mjs`와 각 시험,
  `docs/handbook/ci/screen-capture/index.html`, `docs/proposals/completed/2026-12-14-ci-screen-judge.md`
- Out of scope: #694 자체. 그 PR은 다른 작업이고, 이 수정 전에 다른 세션이 병합했다(dev `ab0d8b16`). 모델이 화면 문장을 아예
  뽑지 않는 경우는 이 결함 전부터 있던 일이라 이 수정이 바꾸지 않는다.
- Design change: 없음. proposal 5절이 정한 문장 뽑기에 "바뀌기 전" 표시를 더하고 5절에 적었다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| "바뀌기 전" 표시가 화면별 호출과 댓글까지 전해지고, 연결 문서 문장에는 붙지 않는다 | `model.test.mjs`, `comment.test.mjs`의 새 시험 | Pass | 고치기 전 코드에서 시험 세 개가 단언으로 실패하고 고친 뒤 통과 |
| #694의 이유 문장이 판정을 멈추지 않는다 | #694는 병합돼 dev에서 다시 판정할 수 없어, #694의 Summary와 촬영 사진(실행 49221742244)으로 판정의 모델 단계를 로컬에서 돌렸다 | Pass | 아래 2차 시험 |
| 바뀐 뒤 문장은 그대로 검사된다 | 같은 시험 | Pass | 아래 2차 시험 |
| 연결 문서 문장이 "바뀌기 전"으로 빠지지 않는다 | 같은 시험의 #691 문장 뽑기 | Pass | 1차 Fail, 2차 Pass |
| CI에서 바뀌기 전 문장이 표시되고 base 사진으로 판정된다 | 병합 뒤 연습 PR #702의 판정(실행 49306512973) | Pass | Summary의 "Before this change, ..." 문장만 `before: true`로 뽑혔고, 두 폭 모두 base 사진과 맞춰 held였다. 같은 판정에서 바뀐 뒤 문장은 head와 맞춰 held였고, 연결 문서 문장에는 표시가 붙지 않았다 |

1차 시험(2026-12-14, 커밋 `d4b8c857`, `claude-sonnet-5-5`, 42회, 약 1.03달러):

- 문장 뽑기 #694 10회: 이유 문장 1·2번은 10회 모두 "바뀌기 전", 새 문구 문장 3~6번과 "그대로" 문장 7번은 10회 모두 표시 없음.
  #689 5회: 표시된 문장 없음. #691 5회: Summary의 이유 문장(지금은 0초부터 다시 재생된다, 바꾸는 옛 규칙)은 맞게 표시됐지만,
  연결 문서 문장이 5회 중 4회 "바뀌기 전"으로 표시됐다.
- `/settings/devices` 판정, 맞는 사진(1280·375 각 5회): 10회 모두 mismatch 없음(이유 문장은 base에서 held, 새 문구는 head에서 held).
- base와 head를 뒤바꾼 사진(각 3회): 6회 모두 이유 문장과 새 문구가 not_held로 멈춤.
- 새 문구 문장에 일부러 "바뀌기 전"을 붙인 경우(각 3회): 1280은 3회 모두 base와 맞춰 not_held로 멈췄고, 375는 3회 모두 표시를
  무시하고 head와 맞춰 held였다. 어느 쪽이든 검사 없이 지나가지는 않았다. 수정판은 지시문에 "base 사진만으로 판정한다"를 더했다.

2차 시험(2026-12-14, 커밋 `207f5ef1`, 같은 구성 42회, 약 1.03달러):

- 문장 뽑기 #694 10회: 이유 문장 1·2번 10회 모두 "바뀌기 전", 새 문구와 "그대로" 문장은 10회 모두 표시 없음. #691 5회: 연결 문서
  문장의 표시 0회, Summary의 이유 문장만 표시. #689 5회: 표시 없음. Summary의 "그대로" 문장 25건 모두 표시 없음.
- 맞는 사진 10회 모두 mismatch 없음, 뒤바꾼 사진 6회 모두 멈춤.
- 일부러 잘못 표시한 새 문구 문장: 1280은 3회 모두 멈췄고, 375는 지시문을 강하게 한 뒤에도 3회 모두 head와 맞춰 held였다. 그 문장이
  검사 없이 지나간 것은 아니므로 남은 위험을 늘리지 않는다.

3차 실험(남은 위험, 2026-12-14, 문장 뽑기만): 헷갈리는 "그대로" 문장을 넣은 가짜 Summary 6개(영어 3, 한국어 3)를 만들고, 문장마다
이유·바뀐 뒤·그대로를 미리 정한 뒤 5회씩 돌렸다. 과거형("kept its title", "바뀌지 않았습니다"), "예전처럼"("As before", "이전과 같이"),
이유 문장 속 "그대로" 부분("already listed the plan names", "이미 세 요금제를 보여 줬지만")을 넣었다.

| 지시문 | 회수, 비용 | 순수 "그대로" 문장 | 이유 문장 속 "그대로" 부분 | 이유 부분 | #694 |
| --- | --- | --- | --- | --- | --- |
| `f92d0d4c` | 30회, 0.21달러 | 65건 모두 표시 없음 | 영어 5회 중 3회 표시, 한국어 0회 | 30건 모두 표시 | 재지 않음 |
| 섞인 문장 예시 추가 | 35회, 0.34달러 | 65건 모두 표시 없음 | 10건 모두 표시 없음 | EN1 앞부분 5회 중 1회 표시 없음 | 5회 모두 맞음 |
| 예시 문구 다듬음(최종) | 35회, 0.33달러 | 65건 모두 표시 없음 | 10건 모두 표시 없음 | EN1 앞부분 5회 중 1회 표시 없음 | 5회 모두 맞음 |

EN1 앞부분("The Connected devices page told people to turn session approvals off ...")은, EN1의 바뀐 뒤 문장이 새 문단이 생겼다고만
하고 옛 문구가 사라졌다고는 하지 않아 판단이 갈린다. 이를 가르려고 최종 지시문으로 20회(0.16달러)를 더 돌렸다. 바뀐 뒤 문장에
"in place of that sentence"를 붙여 옛 문구가 사라졌다고 분명히 쓴 판은 이유 앞부분이 10회 모두 표시됐고(둘로 나눈 3회 포함),
원래 판은 10회 중 1회 표시가 없었다. 나머지 문장은 20회 모두 맞았다. 그래서 지시문은 그대로 두고 남은 위험에 적었다.

1·2차 화면별 판정 시험은 표시를 미리 정해 고정한 #694 문장을 넣었으므로, 문장 뽑기 지시문이 바뀌어도 입력이 같다. 화면 판정
지시문과 코드는 2차 시험 뒤 바뀌지 않았다.

- Regression test: `.github/actions/screen-judge/model.test.mjs`와 `comment.test.mjs`가 표시가 전해지는 길과 연결 문서에 표시가 붙지
  않는 것을 고정한다. 모델이 표시를 맞게 붙이는지는 단위 시험으로 고정할 수 없어 위 시험으로 확인한다.

## Resolution

- Outcome: `fixed`. Summary의 바뀌기 전 문장이 표시되어 base 사진으로 판정되고, 그 문장 때문에 판정이 잘못 멈추지 않는다.
- Fix: #695(dev `eccb51ba`)
- Remaining risk: Fix의 Remaining risk 그대로다. 표시가 빠지면 #694처럼 잘못 멈추고 사용자가 `judge-wrong`으로 넘긴다. "그대로"
  문장에 표시가 잘못 붙으면 그 문장은 base 사진과만 맞춰진다. 어느 쪽이든 댓글이 표시를 보여 준다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
