---
status: "pending"
stage: "approved"
proposal-size: "standard"
created-at: "2026-12-23"
approved-by: "user"
approved-at: "2026-12-23"
approval-scope: "구현, 테스트, 문서와 dev 대상 PR 생성. dev 병합, main 승격, 시험 PR은 별도 승인."
completed-at: null
verification-summary: null
closed-at: null
closed-by: null
closed-reason: null
owners: []
related:
  - "docs/proposals/active/2026-12-18-shadow-screen-verdict.md"
  - "docs/ADR/0019-judge-captured-screens-against-the-pr-summary.md"
  - "docs/architecture/verification.md"
---

> #780의 원래 절차를 보존한 설계 기록이다. 기준 문구와 장면의 변경 표시를 계속 사용한다. 아래에 설명한 이미 끝난 판정에 대한 직접 승인과 CLI 예외는 변경된 기준의 실행 지침이 아니다. 현재 절차는 [일회성 재판정](../../architecture/verification.md#one-use-screen-rebaseline)이다.

# 화면 판정이 멈춘 뒤 바뀐 기준을 소유자가 승인할 수 있게 한다

## Summary

화면 판정이 불일치로 멈춘 뒤 기준을 바르게 고치면, 새 판정의 화면이 모두 맞아도 `stagekeeper/screen-verdict`는 계속 `failure`다.
저장소 소유자가 그 판정 하나를 PR 댓글로 승인하면 `success`가 되게 한다. 승인 없이 기준만 고쳐서 통과할 수는 없다.

## Goal

- 기준이 바뀐 것 말고는 문제가 없는 판정을 소유자가 승인할 수 있다.
- 소유자가 이전 기준과 새 기준의 차이를 보고 승인한다.
- 승인은 그 판정에만 유효하다. 본문, 커밋, 촬영, 판정이 바뀌면 다시 승인해야 한다.

## Proposal Size

`proposal-size`: standard

선택 근거: 병합 판단에 쓸 상태의 승인 규칙을 바꾸고, 파일 5개 이상을 고치며, main 승격이 있어야 완전히 동작한다.

## Current State

- `decide()`는 불일치나 장면 없음으로 멈추면 그때의 기준 해시를 `heldBasis`로 들고 간다. 다음 판정이 모두 맞아도 해시가 다르면
  `basis-changed`로 멈춘다. 설명만 고쳐 불일치를 없애지 못하게 하는 규칙이며(ADR-0019) 유지한다.
- `pr complete`에는 `--screen-judge-override intent-changed`가 있다. 앱 상태에는 같은 길이 없다. `makeReceipt()`가
  `basis-changed`를 `indeterminate`로 만들고, `ownerApproval()`은 `mismatch`의 `judge-wrong`만 받는다.
- 시험 PR #770에서 여섯 화면이 모두 맞았는데 `failure`였다(판정 51202368459). 이전 기준의 해시로 되돌려야만 풀린다.
- 설명을 고친 때만의 문제가 아니다. `## Screen checks`로 장면을 지정하면 장면 파일의 해시도 기준에 들어간다. 촬영 단계가 틀려
  불일치가 난 뒤 장면 파일만 고쳐도 `basis-changed`가 된다.

## Scope

포함 범위:

- 이유가 `basis-changed` 하나뿐이고 모든 화면이 `match`인 판정의 소유자 승인
- 판정 댓글에 이전 기준과 새 기준의 차이 표시

제외 범위:

- 필수 검사 지정과 ruleset 변경
- 본문 수정이나 기본 재실행 뒤 이전 상태가 약 30초 남는 문제
- 앱 상태에서 `screen-wrong`과 `not-capturable` 승인
- 촬영 도구(`scripts/verify/` 등)를 바꾼 화면 PR. 지금처럼 자동으로 통과하지 못한다.
- `heldBasis` 규칙과 `pr complete`의 넘기기

## Proposal

### 1. 영수증에 `basis-changed` 판정을 추가한다

다음을 모두 만족할 때만 `verdict: "basis-changed"`로 쓴다. 하나라도 어긋나면 지금처럼 `indeterminate`다.

- 증거가 완전하고, 판정 실패·장면 없음·촬영 도구 변경이 없다.
- 멈춘 이유가 `basis-changed` 하나다.
- 판정한 화면이 하나 이상이고 모두 `match`다.
- `heldBasis`가 있고 현재 기준 해시와 다르다.

### 2. 소유자 댓글로 승인한다

```text
/stagekeeper intent-changed <확인값> <새 기준이 맞는 이유>
```

- `judge-wrong`의 확인 규칙을 그대로 쓴다: 실제 소유자의 사용자 ID, 판정 뒤에 새로 쓴 한 줄 댓글, 수정하지 않음, 이유 필수.
- 확인값은 저장소, 영수증 artifact ID, 영수증 전체의 해시다. 영수증에는 판정 전체의 해시가 있으므로 이전 기준과 새 기준에도 묶인다.
- 명령은 판정과 맞아야 한다. `mismatch`는 `judge-wrong`, `basis-changed`는 `intent-changed`만 받는다. 불일치한 화면을 의도 변경으로
  넘길 수 없다.
- 승인 전 상태 설명은 `Basis changed after a stop; owner must confirm the new intent`, 승인 뒤는
  `Owner confirmed this exact change of intent`다. 확인값은 지금처럼 shadow 실행 로그에 나온다.
- 댓글을 고치거나 지우면 다음 재조회에서 승인이 사라진다.

### 3. 무엇이 바뀌었는지 보여 준다

- 판정은 멈춘 기준의 원문을 `judge.json`에 `heldBasisText`로 함께 들고 간다. 이전 판정에 이 값이 없으면, 그 판정의 기준 해시가
  `heldBasis`와 같을 때 그 원문을 쓴다. 원문의 해시가 `heldBasis`와 다르면 쓰지 않는다.
- `basis-changed`면 판정 댓글에 빠진 줄과 더한 줄을 보여 준다. 장면 정의가 바뀌었으면 장면 이름을 적는다. PR 글은 지금처럼 이스케이프한다. 60줄까지 보이고 나머지 줄 수를 적는다.
- 이전 원문을 찾지 못하면 그렇다고 적는다.
- 영수증에는 원문을 넣지 않는다. 크기 제한이 있고 상태 판단에 필요하지 않다.

### 4. 승인한 뒤에도 이전 기준을 들고 간다

승인은 `heldBasis`를 지우지 않는다. 새 커밋이나 새 판정에는 새 승인이 필요하다. 멈춘 뒤의 새 push에 새 병합 승인을 요구하는 기존 규칙과 같다.

## Alternatives

| 대안 | 택하지 않은 이유 |
| --- | --- |
| 기준이 바뀌어도 화면이 맞으면 통과 | 설명을 고쳐 불일치를 지울 수 있다. ADR-0019가 막으려는 일이다 |
| 승인하면 `heldBasis`를 해제 | 이후 push가 다시 승인받지 않는다. 판정 도구가 댓글을 신뢰하고 읽어야 해 권한 경계도 넓어진다. 반복 승인이 실제로 부담이 되면 다시 검토한다 |
| 장면 파일을 기준 해시에서 제외 | 찍는 상태를 바꿔 불일치를 피할 수 있다 |
| 새 PR을 연다 | 지금 가능한 우회다. 이력이 끊기고, 필수 검사로 쓸 수 있는 절차가 아니다 |

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `.github/actions/screen-judge/shadow-policy.mjs` | update | 영수증 판정, 승인 명령, 상태 설명 | high: 성공 조건이 늘어난다 |
| `.github/actions/screen-judge/shadow.mjs` | update | 판정에 맞는 명령의 댓글을 읽고 명령을 로그에 적는다 | medium |
| `.github/actions/screen-judge/judge.mjs`, `verdict.mjs` | update | 이전 기준의 원문을 들고 간다. 멈춤 조건은 그대로다 | medium |
| `.github/actions/screen-judge/comment.mjs` | update | 기준의 차이를 표시한다 | low |
| 위 파일들의 테스트 | update | 아래 검증 기준 | low |
| `AGENTS.md`, `docs/architecture/verification.md`, shadow 제안서 | update | 승인 방법과 한계 | low |

새 권한, 시크릿, 워크플로, 외부 서비스는 없다.

## Safety Analysis

- **통과 범위:** 새 성공은 모든 화면이 맞고 소유자가 그 판정을 승인한 때뿐이다.
- **버전 혼재:** 이전 코드는 모르는 판정을 `failure`로 처리하므로 잘못 통과하지 않는다. 영수증 버전은 1을 유지한다.
- **main 의존:** 댓글과 `workflow_run` 이벤트는 main의 코드로 처리된다. dev에만 병합하면 승인 댓글이 자동 반영되지 않고, dev에서 수동으로
  만든 성공도 main의 다음 재조회가 `failure`로 되돌릴 수 있다. main 승격 뒤에야 완료로 본다.
- **계정 한계:** GitHub는 계정만 구분한다. 같은 계정을 쓰는 에이전트가 쓴 댓글도 소유자 댓글로 보인다. 승인 댓글은 사용자가 직접 쓰고,
  에이전트는 확인값과 바뀐 내용만 보여 준다고 `AGENTS.md`에 적는다. 기술적으로 막는 것은 아니다.
- **`pr complete`:** 앱 상태를 승인해도 판정 실행의 결론은 실패다. `complete`에는 계속 `--screen-judge-override intent-changed`가 필요하다.

## Approval

승인 메모: 시험 PR의 승인 댓글은 사용자가 직접 쓴다.

## Execution Plan

1. dev에서 새 작업 브랜치를 만들고 정책과 테스트를 먼저 고친다.
2. 이전 기준의 원문 전달과 댓글 표시를 더한다.
3. 문서를 고치고 PR의 CI를 확인한다.
4. 승인받아 dev에 병합한다.
5. 승인받아 main에 승격한다.
6. 병합하지 않는 시험 PR에서 실환경을 확인하고, 승인 댓글은 사용자가 쓴다.

## Verification Plan

```bash
node --test .github/actions/screen-judge/*.test.mjs
npm run verify:test-writing
npm run check
```

자동 테스트의 성공 기준:

- 승인 전 `failure`, 맞는 소유자 승인 뒤 `success`다.
- 다른 계정, 봇, 수정한 댓글, 판정 전 댓글, 틀린 확인값, 빈 이유, `judge-wrong` 명령은 통과하지 못한다.
- 불일치, 장면 없음, 판단 불가, 읽지 못한 이전 판정, 촬영 도구 변경, 비교 0건에는 `intent-changed` 확인값을 내지 않는다.
- 승인 뒤 본문, 커밋, 촬영, 판정이 바뀌면 성공을 재사용하지 않는다.
- 이전 정책 코드는 새 영수증을 통과시키지 않는다.
- 이전 기준이 여러 판정을 거쳐도 유지되고, 댓글이 정확한 차이를 이스케이프해서 보여 준다.

실환경의 성공 기준: 불일치 → 기준 수정과 재판정 → `failure` → 사용자 승인 댓글 → 수동 요청 없이 `success` → 댓글 삭제 → `failure`.

## Verification Results

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| `node --test .github/actions/screen-judge/*.test.mjs` | 114개 통과, 실패 0 | 2026-12-23, Node 22, macOS |
| `npm run verify:test-writing` | 오류 0, 경고 0 | 같은 환경 |
| `npm run check` | 1192개 통과, 실패 0, 건너뜀 8 | 같은 환경 |
| 시험 PR의 실환경 확인 | Not run yet | main 승격 뒤 |

## Risks and Rollback

잔여 리스크:

- 소유자가 차이를 읽지 않고 승인하면 틀린 기준이 통과한다.
- 판정 artifact는 30일 뒤 사라진다. 이전 판정을 읽지 못하면 이 승인도 쓸 수 없다.
- 이 변경만으로 필수 검사로 바꿀 수는 없다. 촬영 도구를 바꾼 화면 PR과, 일부 화면이 판단 불가인 PR은 여전히 통과할 길이 없다.

롤백 방법: 구현 PR을 되돌린다. main에 승격한 뒤라면 되돌린 커밋도 승격한다. 새 영수증은 이전 코드에서 `failure`로 남는다.
