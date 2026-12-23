---
status: "completed"
stage: null
resolution: "fixed"
severity: "high"
created-at: "2026-12-21"
completed-at: "2026-12-21"
found-in: "c8f1653521defeb9095a0b5492f65bcfcdf4338a"
owners: []
related:
  - "docs/proposals/active/2026-12-18-shadow-screen-verdict.md"
  - "docs/architecture/verification.md"
  - "https://github.com/Sangeok/stagekeeper/pull/745"
primary-area: "tooling/pr-complete"
observed-environments:
  - "로컬 제어 체크아웃 | npm run pr -- complete 병합 준비 확인 | macOS arm64, Node.js 26.4.0, gh | 에이전트 세션"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/755"
conclusion-summary: "#755 이후 complete는 필수가 아닌 관찰용 화면 상태만 통과하지 못한 UNSTABLE PR을 CLEAN과 같이 보고 병합한다."
follow-up: []
---

# 관찰용 화면 판정 상태가 통과하지 못하면 `pr complete`가 `pr-not-ready`로 멈춘다

## Summary

#745가 더한 관찰용 커밋 상태 `stagekeeper/screen-verdict`가 실패나 대기로 남으면 GitHub는 PR의 병합
상태를 `UNSTABLE`로 둔다. `npm run pr -- complete`는 병합 상태가 `CLEAN`일 때만 병합하므로, 필수 검사와
화면 판정이 모두 통과한 화면 PR도 `pr-not-ready`로 멈춘다. 이 상태는 관찰 전용이고 병합 규칙을 바꾸지
않는다는 proposal과 `verification.md`의 기술과 다르다. [#755](https://github.com/Sangeok/stagekeeper/pull/755)가 2026-12-21 `dev`에 병합되어 고쳐졌다.

## Symptom

- Expected: [shadow proposal](../../proposals/active/2026-12-18-shadow-screen-verdict.md)의 Goal은 "기존 required CI,
  화면 첨부 요건, 로컬 `pr complete`와 작업 정리는 변경하지 않는다"고 쓴다. `verification.md`의 CI 표는
  `screen-verdict-shadow/reconcile`을 "관찰 전용, 병합 규칙 변경 없음", `screen-judge/controlled-rerun`을
  "관찰 상태만 기록, 병합 규칙 변경 없음"으로 적는다.
- Actual: 2026-12-21 열린 PR #743(head `eb534be0`)에서 통과하지 못한 항목은 `stagekeeper/screen-verdict`
  하나(`FAILURE`, "Capture failed, expired or has no artifact for this attempt")였고, GitHub 병합 상태는
  `UNSTABLE`이었다. `complete`는 `scripts/pr/github-merge.mjs`의 `preflight`에서 `mergeStateStatus !== "CLEAN"`이면
  `pr-not-ready`로 거절한다.
- Impact: 관찰용 상태가 실패하거나 대기 중인 화면 PR은 모두 `complete`로 병합할 수 없다. 촬영 회차 artifact가
  없거나, 판정이 끝나지 않았거나, 판정이 Mismatch인 경우다. 화면 판정이 성공했거나 사용자가 넘길 이유를 정한
  PR도 멈춘다. 에이전트는 `pr-not-ready`만 보고 원인을 PR의 다른 검사에서 찾게 된다.
- Severity: `high`. 병합이라는 핵심 흐름이 막힌다. 관찰용 상태가 다시 성공으로 바뀌기를 기다리거나 GitHub에서
  직접 병합하는 우회는 있지만, 저장소 절차의 병합 경로는 막힌다.

## Reproduction

- Preconditions: 필수 검사가 모두 통과했고, 필수가 아닌 `stagekeeper/screen-verdict`가 `FAILURE`나 `PENDING`인 dev PR
- Steps: `npm run pr -- complete --task <id> ... --pr <번호> --usage-ended`
- Result: `pr-not-ready`. #743은 다른 작업의 PR이라 `complete`를 실제로 실행하지 않았다. GitHub가 돌려준
  병합 상태와 코드의 거절 조건으로 판단했다. 수정 뒤의 판단은 아래 Verification의 읽기 전용 확인으로 했다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| #743의 상태 | GitHub GraphQL `statusCheckRollup`, 2026-12-21 | 23개 항목 가운데 통과하지 못한 것은 `stagekeeper/screen-verdict` 하나, `mergeStateStatus`는 `UNSTABLE` |
| 병합 조건 | `scripts/pr/github-merge.mjs`의 `preflight` | `mergeable === "MERGEABLE"`이고 `mergeStateStatus === "CLEAN"`일 때만 진행 |
| 상태 기록 | `.github/actions/screen-judge/shadow-policy.mjs`, `shadow.mjs` | `stagekeeper/screen-verdict`에 `success`, `pending`, `failure`, `error`를 기록 |
| 재촬영 원장 | `.github/actions/screen-judge/rerun-intent.mjs` | `stagekeeper/screen-rerun-intent`도 PR head에 기록되는 관찰용 상태 |

## Cause

- Cause: `complete`는 필수가 아닌 커밋 상태 `screens`, `language`, `test-changes`의 실패를 GitHub의 `UNSTABLE`
  병합 상태로 막는다. `CLEAN`만 받는 조건이 그 장치다. #745가 같은 종류의 필수가 아닌 상태를 관찰용으로
  더했지만 `complete`에 예외를 두지 않아, 관찰용 상태의 실패도 같은 방식으로 병합을 막는다.
- Introduced: `0c7b3e4a`(#745, 2026-12-18). `CLEAN` 조건은 `70b182a3`(2026-11-18)부터 있었다.
- Why it was missed: #745의 테스트는 shadow writer의 GitHub 응답만 흉내 낸다. `scripts/pr`의 테스트 fixture는
  병합 상태를 늘 `CLEAN`으로 두므로 관찰용 상태와 `complete`를 함께 검사한 테스트가 없었다. proposal의
  hosted 관찰 단계도 아직 진행 전이었다.

## Fix

- Approach: `complete`가 병합 준비를 읽을 때 필수가 아니면서 통과하지 못한 항목을 모은다. 그 항목이 모두
  관찰용 상태(이름이 `stagekeeper/screen-verdict` 또는 `stagekeeper/screen-rerun-intent`인 커밋 상태)일 때만
  `UNSTABLE`을 `CLEAN`과 같이 본다. 다른 항목이 하나라도 통과하지 못했거나, `UNSTABLE`인데 통과하지 못한
  항목을 찾지 못하면 지금처럼 `pr-not-ready`다. 관찰용 상태가 필수로 지정되면 required 항목으로 집계되어
  통과해야 한다. 이름 목록은 `scripts/pr/screen-judge-status.mjs`의 `OBSERVATIONAL_STATUSES`에 두고,
  shadow 코드가 쓰는 이름과 같은지 테스트로 확인한다.
- Alternatives: `UNSTABLE`을 모두 받으면 `screens`, `language`, `test-changes`의 실패도 놓치므로 고르지 않았다.
  shadow가 실패 대신 성공을 쓰거나 check run(`neutral`)으로 기록하게 바꾸면 관찰 목적과 #745의 설계를
  바꾸므로 고르지 않았다.
- Affected files: `scripts/pr/github-merge.mjs`, `scripts/pr/screen-judge-status.mjs`, `scripts/pr/merge.test.mjs`,
  `scripts/pr/screen-judge-status.test.mjs`, `docs/architecture/verification.md`, `docs/handbook/ci/screen-capture/index.html`
- Out of scope: shadow의 판정 정책과 필수 지정 결정
- Design change: 없음. 관찰 전용이라는 기존 계약을 `complete`에서 지키는 수정이다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 관찰용 상태만 통과하지 못한 `UNSTABLE` PR을 `complete`가 병합한다 | `scripts/pr/merge.test.mjs`의 unstable 병합 테스트 | 통과 | 2026-12-21 로컬 `npm run check`(1155개, 실패 0). 수정 전에는 이 테스트가 실패 |
| 다른 항목의 실패나 원인을 찾지 못한 `UNSTABLE`은 계속 `pr-not-ready`다 | 같은 테스트 | 통과 | 같은 실행. 목록 없음, 빈 목록, 다른 항목, 섞인 목록 네 경우 모두 병합 요청 없이 `pr-not-ready` |
| GitHub 응답에서 관찰용 상태와 다른 항목을 구분한다 | `scripts/pr/merge.test.mjs`의 GraphQL readiness 테스트 | 통과 | 같은 실행. 필수로 지정된 같은 이름의 상태는 required로 집계 |
| 실제 PR에서 관찰용 상태만 남은 경우를 병합 가능으로 읽는다 | 수정한 `inspectReadiness`로 #743을 읽기 전용 조회 | 통과 | 2026-12-21 head `eb534be0`: `UNSTABLE`, required 1개 모두 통과, 통과하지 못한 항목은 관찰용 상태 하나. `complete`는 실행하지 않음 |

- Regression test: 위 두 테스트와, 이름 목록이 shadow 코드와 같은지 보는 `scripts/pr/screen-judge-status.test.mjs`의 테스트

## Resolution

- Outcome: `fixed`. #755가 `dev`에 병합됐고(병합 커밋 `ea86a21b`) Verification의 네 기준을 모두 확인했다.
- Fix: [#755](https://github.com/Sangeok/stagekeeper/pull/755), 수정 커밋 `dca2c15b`, 병합 커밋 `ea86a21b`
- Remaining risk: 관찰용 상태가 실패한 PR을 실제로 `complete`가 병합한 사례는 닫을 때까지 없었다. 남은 빈틈은 GitHub가
  그 PR의 병합 요청을 받는지다. GitHub는 필수가 아닌 항목만 통과하지 못한 PR의 병합을 허용하므로 위험은 낮다.
  그런 PR에서 `complete`가 `pr-not-ready`나 병합 거절로 멈추면 새 버그 기록을 만든다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
