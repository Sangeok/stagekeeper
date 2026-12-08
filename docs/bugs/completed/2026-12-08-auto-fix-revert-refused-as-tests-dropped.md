---
status: "completed"
stage: null
resolution: "fixed"
severity: "medium"
created-at: "2026-12-07"
completed-at: "2026-12-08"
found-in: "3cd687ed"
owners: ["user:Sangeok"]
related:
  - "docs/investigations/completed/2026-12-08-post-merge-auto-fix-test-weakening-investigation.md"
  - "docs/proposals/completed/2026-12-08-post-merge-auto-fix-test-scope.md"
primary-area: "ci/post-merge-auto-fix"
observed-environments:
  - "코드 읽기 | origin/dev 3cd687ed | 실행으로 재현하지 않음"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/591"
conclusion-summary: "첫 실패 커밋을 통째로 되돌린 수정은 그 파일의 빠진 테스트를 세지 않고 범위 밖 되돌리기에서도 빠지도록 PR #591에서 고쳤다."
follow-up: []
---

# 자동 수정의 revert가 tests-dropped로 거절될 수 있다

## Summary

자동 수정 지시문은 원인이 된 병합 변경을 revert하라고 한다. 그런데 그 변경이 측정 파일에
테스트를 추가했다면, revert한 수정은 그 테스트를 빼므로 이름 대조에서 `tests-dropped`로
판정되고 PR이 열리지 않는다. 코드에서 추론했고 실행으로 재현하지 않았다.

## Symptom

- Expected: 원인 변경을 그대로 되돌린 수정은 측정을 통과하면 PR로 열린다. 근거:
  `.github/actions/post-merge-auto-fix/prompt.md`의 "When a merged change caused the failure,
  revert that change instead of working around it."와, 원인 커밋이 측정 파일을 바꿨을 때 붙는
  "When that merged change caused the failure, revert it first."(`fix.mjs:768`).
- Actual: 아직 확인하지 못함. 추론상 `tests-dropped`로 끝나고 PR이 열리지 않는다.
- Impact: 원인 변경이 측정 파일에 테스트를 추가한 경우에만 생긴다. 지시문이 요구하는 가장
  안전한 수정이 거절된다.
- Severity: medium. 흐름은 끝나지만 맞는 수정이 거절되고 실패가 사람에게 남는다.

## Reproduction

- Preconditions: 병합된 커밋이 측정 파일에 새 테스트를 추가하고, 그 테스트나 같은 파일의 다른
  테스트가 실패한다.
- Steps: 그 커밋을 revert한 패치를 준비된 변경(`prepared/`)으로 만들어 측정한다.
- Result: 아직 재현하지 못함.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| revert 안내 조건 | `fix.mjs:1236-1244`, `fix.mjs:768` | 첫 실패 커밋이 측정 파일을 바꿨을 때만 안내한다 |
| 이름 대조 | `fix.mjs:439`, `fix.mjs:565`, `fix.mjs:976-978` | 수정 전 모든 실행에서 돈 테스트가 수정 뒤 빠지면 `tests-dropped` |
| 수정 전 기준 | `fix.mjs:935` | 수정 전 측정은 패치를 적용하지 않은 기준 커밋, 즉 원인 커밋이 들어간 상태다 |

## Cause

- Cause: 아직 확정 전. 이름 대조는 수정 전에 돈 테스트가 빠지는 것을 모두 약화로 보는데, revert로
  빠지는 테스트는 약화가 아니라 원인 변경의 일부다.
- Introduced: 이름 대조가 들어온 커밋 768945a8(PR #457).
- Why it was missed: 연습 실행과 준비된 변경 가운데 revert한 수정이 없었다.

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | 측정 파일에 테스트를 추가한 커밋의 revert는 `tests-dropped`가 된다 | 위 Evidence | 준비된 변경으로 측정하는 단위 테스트 | likely |

## Fix

- Approach: 패치가 첫 실패 커밋의 revert 결과와 같으면 이름 대조와 범위 밖 되돌리기를 적용하지
  않는다.
- Alternatives: revert로 빠지는 테스트 이름만 대조에서 빼는 안. 원인 커밋이 추가한 테스트 이름을
  정확히 구해야 해서 복잡하다.
- Affected files: `.github/actions/post-merge-auto-fix/fix.mjs`, `fix.test.mjs`
- Out of scope: revert가 아닌 부분 되돌리기
- Design change: `docs/proposals/completed/2026-12-08-post-merge-auto-fix-test-scope.md` 5절
- 비교 방법(구현에서 정함):
  - 재현 잡이 첫 실패 커밋을 기준 트리에 되돌린 결과를 임시 인덱스로 만들고, 바뀌는 파일마다 결과 내용의
    blob id(지워지는 파일은 null)를 `reproduction.json`의 `revert`에 적는다. 병합 커밋은 `first^1`과의
    차이를 되돌린다. 되돌리기가 기준 트리에 깨끗하게 적용되지 않으면 적지 않는다.
  - 수정을 적용한 트리에서 그 파일이 하나도 빠짐없이 같은 내용일 때만 revert로 본다. 문서처럼 테스트와
    무관한 파일도 포함한다. 수정이 그 밖의 파일을 더 바꾸는 것은 허용한다.
  - revert로 보면 그 파일들은 범위 밖 되돌리기에서 빠지고, 측정 파일이나 다른 테스트 파일이 그 파일들에
    들면 그 파일의 `tests-dropped`를 세지 않는다. 그 밖의 파일은 지금처럼 판정한다.
  - 줄바꿈이 CRLF로 바뀐 작업 트리(Windows)도 같은 내용으로 본다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| revert 패치가 범위 밖 되돌리기 없이 그대로 남음 | `fix.test.mjs` "keeps a revert of the first failing commit whole and records it" | Passed | 임시 저장소에서 `git revert --no-commit`한 패치의 테스트 변경이 남고, 일부만 되돌린 패치는 테스트 변경이 버려짐 |
| revert 패치가 `tests-dropped` 없이 판정됨 | `fix.test.mjs` "does not count the tests a revert removes as dropped and says so" | Passed | revert 파일에 든 측정 파일·다른 테스트 파일만 빠진 테스트를 세지 않음 |
| 실제 실행에서 revert 정보가 만들어지고 안내됨 | 연습 실행 [47965467738](https://github.com/Sangeok/stagekeeper/actions/runs/47965467738)(#430) | Passed | 재현 잡이 첫 실패 커밋 c5f4e44e7be8의 revert를 계산했고, 기록과 지시문에 "Reverting the whole commit of the first failure ..." 안내가 나옴. 에이전트는 revert하지 않아 예외 판정 자체는 실제 실행에서 나오지 않음 |
| `check.yml` | 수정 PR #591의 `check` | Passed | PR #591 병합(81a9ef61) |

- Regression test: 위 단위 테스트

## Resolution

fixed. PR #591이 dev에 병합됐고 위 완료 기준을 확인했다. 실제 모델이 revert를 고른 실행은 아직 없어, 그 경우의 판정은 임시 저장소에서 `git revert`로 만든 패치를 쓰는 단위 시험으로 확인했다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정하지 못해 가설과 확인 방법을 남겼다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
