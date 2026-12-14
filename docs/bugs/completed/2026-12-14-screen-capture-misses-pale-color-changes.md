---
status: "completed"
stage: null
resolution: "fixed"
severity: "medium"
created-at: "2026-12-14"
completed-at: "2026-12-14"
found-in: "dev `eccb51ba`(촬영 도구는 #639의 `83a6fa4c`부터 같음)"
owners: ["user:Sangeok"]
related:
  - "docs/proposals/completed/2026-12-10-ci-screen-capture.md"
  - "docs/ADR/0017-capture-changed-screens-in-ci.md"
  - "https://github.com/Sangeok/stagekeeper/pull/694"
  - "https://github.com/Sangeok/stagekeeper/pull/702"
primary-area: "ci/screen-capture"
observed-environments:
  - "로컬 | macOS | Node 26, playwright-core Chromium | 촬영 도구 비교 단계"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/697"
conclusion-summary: "#697이 촬영 비교의 threshold를 0.01로 낮췄고, 연습 PR #702의 CI 촬영에서 예전 기준으로는 0 px이던 옅은 배경 바꿈이 두 폭 모두 바뀜으로 나왔으며, 바꾸지 않은 50개는 같음, 불안정은 0이었다."
follow-up: []
---

# 옅은 색 사이의 변화를 화면 촬영이 같음으로 본다

## Summary

화면 촬영의 비교 단계는 배경이나 칸의 색이 옅은 디자인 색끼리 바뀐 화면을 "같음"으로 분류한다. 같음인 화면은 댓글 목록과
artifact에 들어가지 않고 화면 판정도 묻지 않으므로, PR 작성자와 판정 모두 그 변화를 보지 못한다. 원인은 다른 픽셀을 세는
`pixelmatch`의 threshold 0.1이 디자인 색 쌍의 4분의 1가량보다 크다는 것이다. #697이 threshold를 0.01로 낮췄고, 연습 PR #702의 CI 촬영에서 확인했다.

## Symptom

- Expected: base와 head의 사진에서 보이는 색이 바뀐 화면은 "바뀜"이다. 완료된
  [proposal](../../proposals/completed/2026-12-10-ci-screen-capture.md) §5는 다른 픽셀이 1 이상이면 바뀜이라고 하고,
  화면 판정은 바뀜인 화면만 묻는다.
- Actual: 바뀐 픽셀이 수십만 개여도 다른 픽셀이 0으로 세어져 같음이 된다. #694의 촬영 사진 `pricing.1280`의 흰색
  (`#ffffff`) 픽셀 209,000개를 `--risk-soft`(`#fbeaea`)나 `--ground`(`#fbfaf8`)로 바꾸면 `diffImages`가 0을 돌려준다.
- Impact: 배경, 강조 칸, 칸의 테두리처럼 옅은 색을 바꾸는 화면 PR에서 그 화면이 댓글 목록, artifact, 판정에서 모두 빠진다.
  실제 PR에서 이 때문에 빠진 사례는 아직 찾지 못했다. 같음인 화면은 사진을 남기지 않아 지난 실행으로는 셀 수 없다.
- Severity: `medium`. 촬영과 판정은 끝나지만 바뀐 화면을 같음으로 보고해, 판정이 통과해도 그 화면은 확인되지 않은 상태로 남는다.

## Reproduction

- Preconditions: `scripts/verify/screens.mjs`의 `diffImages`가 `threshold: 0.1`이고, `npm ci`로 `pixelmatch`와 `pngjs`가 있다.
- Steps: 화면 사진 하나를 읽어 한 디자인 색의 픽셀을 다른 옅은 디자인 색으로 바꾼 뒤 원래 사진과 `diffImages`로 비교한다.
- Result: `pixels`가 0이다. 같은 사진에서 `--rule`(`#e0dddb`)을 흰색으로 바꾼 17,878개는 그대로 센다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 단일 사진 재현 | #694 촬영 artifact의 `pricing.1280.head.png` | 흰색 209,000개를 `#fbeaea`나 `#fbfaf8`로 바꾸면 0, `#e0dddb`를 흰색으로 바꾼 17,878개는 17,878 |
| 디자인 색 쌍 | `src/app/globals.css`의 밝은·어두운 색 | 4×4 단색 사진으로 비교하면 서로 다른 색 쌍 34개가 같음이었다. 밝은 색 65쌍 중 17쌍, 어두운 색 65쌍 중 13쌍의 색 거리가 threshold 0.1보다 작다. 가장 가까운 쌍은 `--ground`와 `--paper`(0.019)다 |
| 실제 화면의 색 바꿈 | 로컬 macOS에서 dev `eccb51ba`를 찍은 52개 사진 | 일곱 가지 색 바꿈을 200픽셀 넘게 적용한 202건 중 threshold 0.1은 116건을 0으로 셌다. 0.01은 0건이다 |
| 실행 사이의 흔들림 | 앱을 네 번 띄워 찍은 사진(두 번은 dev 그대로, 두 번은 아래 Alternatives의 아바타 그림 실험) | 실행 안의 두 사진 네 쌍과 같은 코드의 실행 사이 두 쌍, 모두 여섯 번 비교했다. `/connect`만 세 번 아바타 원의 테두리 37~52개 픽셀이 색 값 한 단계(예: 237↔238) 달랐고, 색 거리는 최대 0.0039다. 나머지 51개 화면은 여섯 번 모두 바이트까지 같았다 |
| CI의 흔들림 | [ADR-0017](../../ADR/0017-capture-changed-screens-in-ci.md)의 시험 기록(#625) | 고정 시계를 쓴 Linux job 6개에서 18개 화면이 모두 바이트까지 같았다 |

## Cause

- Cause: `scripts/verify/screens.mjs`의 `diffImages`가 `pixelmatch`에 `threshold: 0.1`을 준다. 이 값은 YIQ 색 거리의
  기준이고, 거리가 이보다 작은 픽셀은 다른 픽셀로 세지 않는다. 옅은 디자인 색끼리는 거리가 0.019~0.1이라 하나도 세지
  않는다. `sameImage`가 같은 함수를 써서 두 번 찍은 사진의 불안정 판정도 같은 기준이다.
- Introduced: #639의 `83a6fa4c`(2026-12-09). threshold 값은 `pixelmatch`의 기본값이고, proposal은 macOS에서 `/connect`의 두
  사진이 바이트는 다르고 다른 픽셀은 0이었다는 관찰로 불안정 판정을 이 기준에 맞췄다.
- Why it was missed: 시험은 색 값 한 단계 차이가 같음이고 흰색과 검은색이 다름인지만 봤다. 연습 PR #640과 첫 실제 화면 PR
  #645는 글자를 바꿔 대비가 큰 변화만 있었다.

## Fix

- Approach: threshold를 0.01로 낮춘다. 색 값 한 단계 흔들림(최대 0.0039)은 세지 않고, 가장 가까운 디자인 색 쌍(0.019)은 센다.
  base와 head의 비교, 두 번 찍은 사진의 불안정 판정, 판정에 주는 차이 사진이 모두 같은 기준을 쓴다.
- Alternatives:
  - 파일 내용이 다르면 바뀜으로 보고 `pixelmatch`는 차이 사진에만 쓰기: `/connect`의 한 단계 흔들림 때문에 로컬에서는 비교
    여섯 번 중 세 번 그 화면이 바뀜이나 불안정이 된다. 차이 사진은 여전히 0.1로 그려 옅은 변화가 빨갛게 표시되지 않아,
    판정이 받는 차이 사진이 비어 보인다.
  - threshold 0: `/connect`의 흔들림 중 5~11개 픽셀을 센다.
  - 흔들림의 원인을 없애기: 브라우저가 끊는 아바타 그림을 고정 회색 그림으로 바꿔 두 번 더 띄워 찍었지만, 한 번은 같은 자리의
    흔들림이 남았다. 원인을 없애지 못해 고르지 않았다.
- Affected files: `scripts/verify/screens.mjs`, `scripts/verify/screens.test.mjs`, `docs/architecture/verification.md`,
  `docs/handbook/ci/screen-capture/index.html`
- Out of scope: 장면의 단계를 판정에 글로 알리는 일(다른 PR), 어두운 테마 촬영
- Design change: 없음. 다른 픽셀을 세는 방식은 그대로이고 기준 값만 바꾼다. 완료된 proposal의 0.1은 당시 결정으로 두고 이
  문서가 바꾼 값을 기록한다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| `globals.css`의 서로 다른 두 색은 어느 쌍이든 다름이다 | `screens.test.mjs`의 디자인 색 시험 | Pass | 고치기 전에는 34쌍이 같음으로 나와 단언에서 실패했다 |
| 색 값 한 단계 흔들림은 같음이다 | `screens.test.mjs`의 반올림 시험 | Pass | `/connect`에서 관찰한 두 색 쌍 |
| 같은 코드의 촬영끼리 바뀜이나 불안정이 없다 | 로컬 macOS에서 네 번 찍은 사진을 새 기준으로 비교 | Pass | 실행 안의 두 사진 52개씩 네 번, 같은 코드의 실행 사이 두 쌍 모두 같음 |
| 실제 화면의 옅은 색 바꿈을 센다 | 같은 사진에 색 바꿈 202건 | Pass | 0으로 센 것 116건에서 0건 |
| CI(Linux)에서 PR이 바꾸지 않은 화면이 바뀜이나 불안정으로 나오지 않는다 | 병합 뒤 연습 PR #702의 촬영 댓글(실행 49304740413) | Pass | PR이 바꾸지 않은 50개가 모두 같음이었고, 불안정은 0이었다 |
| CI(Linux)에서 실제 화면의 옅은 색 바꿈을 센다 | 같은 연습 PR에서 확인 패널 배경을 `--ground`에서 `--risk-soft`로 바꿨다 | Pass | 그 장면이 1280px 72953 px, 375px 32263 px 바뀜으로 나왔다. 받은 두 사진을 예전 기준 0.1로 비교하면 두 폭 모두 0 px였다 |

- Regression test: `scripts/verify/screens.test.mjs`의 두 시험. 디자인 색이 더해지거나 바뀌어 기준보다 가까운 쌍이 생기면
  디자인 색 시험이 실패한다.

## Resolution

- Outcome: `fixed`. 옅은 디자인 색끼리의 바꿈이 바뀜으로 나오고, 같은 코드의 촬영은 같음으로 남는다.
- Fix: #697(dev `000b1e6d`)
- Remaining risk: CI에서 색 값 두 단계 이상의 흔들림이 있으면 그 화면이 바뀜이나 불안정으로 나온다. 같음으로 숨지 않고 댓글에
  드러나는 쪽이다. 연습 PR #702의 CI 촬영에서는 그런 화면이 없었다.


