---
status: "active"
stage: "fixing"
resolution: null
severity: "medium"
created-at: "2026-12-14"
completed-at: null
found-in: "연습 PR #687 head `efbcb2ff`(판정 PR #684, dev `67470e1a`)"
owners: ["user:Sangeok"]
related:
  - "docs/proposals/active/ci-screen-judge.md"
  - "docs/ADR/0019-judge-captured-screens-against-the-pr-summary.md"
  - "https://github.com/Sangeok/stagekeeper/pull/687"
  - "https://github.com/Sangeok/stagekeeper/actions/runs/49200292955"
primary-area: "ci/screen-judge"
observed-environments:
  - "CI | GitHub Actions ubuntu-latest | Node 22 | screen-judge의 judge job"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/688"
conclusion-summary: null
follow-up: []
---

# 화면 판정 실행 이름에 PR 번호와 head가 빠진다

## Summary

화면 판정 workflow의 실행 이름이 `screen judge #<pr> <head>`가 아니라 `screen judge`로만 붙는다. `complete`의 판정 확인과
판정의 "이전 판정 찾기"는 둘 다 이 이름으로 실행을 찾으므로, 판정이 끝나도 판정이 없는 것으로 읽고 기준 글 바뀜을 잡지 못한다.
원인은 workflow의 `run-name` 값에 따옴표가 없어 ` #` 뒤가 YAML 주석이 된 것이다. 수정 PR이 열려 있다.

## Symptom

- Expected: 판정 실행의 이름은 `screen judge #<pr> <head>`다(`.github/actions/screen-judge/judge.mjs:25`의 `runName`,
  [proposal](../../proposals/active/ci-screen-judge.md)). `complete`와 이전 판정 찾기는 이 이름으로 실행을 고른다.
- Actual: 연습 PR #687의 head `efbcb2ff`에서 촬영 job이 판정을 시작했고, 판정은 🟢 Pass로 성공했지만 실행 이름은
  `screen judge`였다(실행 49200292955). 같은 PR에 `scripts/pr/screen-judge-status.mjs`를 강제 켬으로 읽기만 하자
  `{"refusal":"screen-judge-missing","override":null}`이 나왔다.
- Impact:
  - 이전 판정 찾기가 같은 PR의 앞선 판정을 하나도 찾지 못한다. 그래서 Summary를 고쳐 다시 판정해도 늘 첫 판정처럼 다뤄,
    기준 글 바뀜 멈춤이 동작하지 않는다.
  - 강제를 켜면 화면을 바꾼 모든 PR의 `complete`가 `screen-judge-missing`으로 거부된다. 지금은 강제가 꺼져 있어 병합을
    막지는 않는다.
- Severity: `medium`. 판정과 댓글은 나오지만, 기준 글 바뀜 확인이 조용히 꺼지고 `complete`가 판정 결과를 확인할 수 없다.

## Reproduction

- Preconditions: dev의 `screen-judge.yml`이 `55155c08`의 내용
- Steps: 화면 파일을 바꾼 dev 대상 PR을 열어 촬영 job이 판정을 시작하게 하거나,
  `gh workflow run screen-judge.yml --ref dev -f pr=<n> -f head=<sha> -f capture_run=<id>`로 직접 시작한다.
- Result: 실행 목록의 이름이 `screen judge`다. YAML 해석기(`js-yaml`)로 파일을 읽어도 `run-name`이 `screen judge`로 나온다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 연습 실행 | 실행 49200292955 | `display_title`이 `screen judge`, 결론 success, 댓글은 🟢 Pass |
| workflow | `.github/workflows/screen-judge.yml:2` | 따옴표 없는 값에서 공백 뒤 `#`부터 YAML 주석이 된다 |
| 이전 판정 찾기 | `.github/actions/screen-judge/judge.mjs:153` | `screen judge #<pr> `로 시작하는 이름만 고른다 |
| `complete`의 판정 확인 | `scripts/pr/screen-judge-status.mjs:34` | `display_title`이 `screen judge #<pr> <head>`와 같은 실행만 고른다 |
| 상태 읽기 | 연습 PR #687에 `screenJudgeStatus`를 `enforced: true`로 읽기만 함 | 판정 성공 뒤에도 `screen-judge-missing` |

## Cause

- Cause: `run-name: screen judge #${{ inputs.pr }} ${{ inputs.head }}`는 따옴표가 없어, YAML이 ` #` 뒤를 주석으로 버리고
  `screen judge`만 값으로 읽는다.
- Introduced: `55155c08`(PR #684, dev `67470e1a`)
- Why it was missed: 시험은 `runName()`의 결과와, 가짜 GitHub가 돌려주는 `display_title`만 봤다. workflow 파일의 `run-name`이
  `runName()`과 같은지 확인한 시험이 없었다. 판정 PR의 실제 확인은 #682의 artifact에 판정 스크립트를 직접 돌린 것이라
  workflow가 붙이는 이름을 거치지 않았다.

## Fix

- Approach: `run-name` 값을 큰따옴표로 감싼다. workflow 파일의 `run-name`을 읽어 `runName()`과 같은 이름이 되는지 보는 시험을
  `judge.test.mjs`에 더한다.
- Alternatives: 이름의 `#`을 빼는 방법은 `runName()`, `complete`, 문서를 모두 바꿔야 해서 고르지 않았다.
- Affected files: `.github/workflows/screen-judge.yml`, `.github/actions/screen-judge/judge.test.mjs`
- Out of scope: 이름 없이 남은 연습 PR #687의 첫 판정(실행 49200292955)은 그대로 둔다. 이후 판정이 그 실행을 찾지 못하는 것은
  수정 전 실행이라 생기는 일이다.
- Design change: 없음. 정해진 이름을 맞춘다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| workflow의 `run-name`이 `runName()`과 같은 이름을 만든다 | `node --test .github/actions/screen-judge/judge.test.mjs` | Pass | 고치기 전 파일에서 `actual: 'screen judge'`로 실패했고, 따옴표를 넣은 뒤 통과했다 |
| 실제 판정 실행의 이름이 `screen judge #<pr> <head>`다 | 수정 병합 뒤 연습 PR #687에 커밋을 올려 판정을 돌린다 | Not verified yet | |
| `complete`의 판정 확인이 그 실행을 찾는다 | 연습 PR에 `screenJudgeStatus`를 강제 켬으로 읽기만 한다 | Not verified yet | |

- Regression test: `judge.test.mjs`의 "the workflow names each run the way complete and later judgments look for it"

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
