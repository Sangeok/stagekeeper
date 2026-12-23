---
status: "completed"
stage: null
resolution: "fixed"
severity: "medium"
created-at: "2026-12-22"
completed-at: "2026-12-23"
found-in: "145fdf1c1dd84bfe4885ffab8fe85616dc75e1aa"
owners: []
related:
  - "docs/proposals/active/2026-12-18-shadow-screen-verdict.md"
  - "docs/architecture/verification.md"
  - "https://github.com/Sangeok/stagekeeper/pull/764"
primary-area: "ci/screen-verdict"
observed-environments:
  - "GitHub | dev PR shadow 상태 | hosted Actions | 화면 판정 발행기"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/766"
conclusion-summary: "#766 이후 일반 판정이 성공이나 불일치로 끝나면 수동 요청 없이 화면 판정 상태가 갱신된다."
follow-up: []
---

# 화면 판정 종료 뒤에도 shadow 상태가 대기에 남는다

## Summary

캡처가 자동 시작한 일반 판정의 성공·불일치 뒤에 `stagekeeper/screen-verdict`가 대기에 남았다.
별도의 dev shadow 실행으로 현재 판정 증거가 정상 반영됐다. 일반 판정 종료 뒤 자동 재조회가 누락되는 경로를 확인했으며,
명시적인 종료 통지와 정확한 실행의 종료 확인을 추가한다.

## Symptom

- Expected: 일반 화면 판정 실행이 끝나면 현재 PR의 검증된 최신 증거에 따라 shadow 상태가 갱신된다. [화면 판정 제안](../../proposals/active/2026-12-18-shadow-screen-verdict.md)의 재조회 계약을 따른다.
- Actual: PR #764의 일반 화면 판정 성공·불일치 실행이 끝난 뒤 `pending` 상태가 남았다. 재실행 뒤에도 같은 현상을 확인했다. dev shadow를 수동 시작하면 상태가 갱신됐다.
- Impact: 실제 판정 결과가 PR의 관찰 상태에 자동 반영되지 않아 사용자가 별도 재조회를 요청해야 했다.
- Severity: 관찰 상태에 대한 결함이며 기존 required CI 및 PR 완료 검사는 별도다. 수동 shadow 실행으로 관찰 상태를 복구할 수 있다.

## Reproduction

- Preconditions: dev와 main에 관찰용 shadow 및 전용 앱 발행기가 들어간 상태, 열린 dev 대상 화면 변경 PR, 현재 head의 캡처·판정 증거.
- Steps: 캡처 작업이 일반 `screen-judge`를 자동 시작한 뒤 판정 종료와 PR 관찰 상태를 확인한다. 120초 넘게 상태 반영을 기다린다. 같은 head에서 수동 shadow를 실행해 상태를 다시 확인한다.
- Result: PR #764의 성공·불일치 각각에서 자동 상태 갱신 누락을 관찰했고 수동 shadow로 복구했다. 소유자가 직접 시작한 일반 판정의 대조 실행에서는 자동 상태 갱신을 관찰했다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| PR | [#764](https://github.com/Sangeok/stagekeeper/pull/764) | 화면 변경의 관찰 상태 |
| 성공 판정과 복구 | [판정 50979822703](https://github.com/Sangeok/stagekeeper/actions/runs/50979822703), [수동 shadow 50980389728](https://github.com/Sangeok/stagekeeper/actions/runs/50980389728) | 자동 갱신 누락 뒤 수동 재조회로 상태 반영 |
| 불일치 판정과 복구 | [판정 50975467084 회차 1](https://github.com/Sangeok/stagekeeper/actions/runs/50975467084/attempts/1), [회차 2](https://github.com/Sangeok/stagekeeper/actions/runs/50975467084/attempts/2), [수동 shadow 50976049787](https://github.com/Sangeok/stagekeeper/actions/runs/50976049787) | 실패 및 재실행 뒤에도 관찰된 자동 갱신 누락, 수동 재조회로 상태 반영 |
| 소유자 dispatch 대조 | [판정 50981256997](https://github.com/Sangeok/stagekeeper/actions/runs/50981256997), [자동 shadow 50981480750](https://github.com/Sangeok/stagekeeper/actions/runs/50981480750) | 05:30:00 UTC 판정 성공, 05:30:02 자동 재조회 시작, 05:30:48 match 발행 |
| 통제된 재촬영 뒤 판정과 복구 | [캡처 50977936297 회차 2](https://github.com/Sangeok/stagekeeper/actions/runs/50977936297/attempts/2), [판정 50983877879](https://github.com/Sangeok/stagekeeper/actions/runs/50983877879), [수동 shadow 50984467250](https://github.com/Sangeok/stagekeeper/actions/runs/50984467250) | 05:47:02 UTC match 종료 뒤 05:49:14 관찰까지 새 자동 재조회 없음. 수동 재조회가 05:50:06 성공 상태를 게시하고 05:50:09 예약 원장을 해제함 |

## Cause

- Cause: 기존 `screen-judge.yml`의 일반 판정 종료 뒤에 명시적인 재조회 dispatch가 없다. 캡처가 Actions 토큰으로 시작한 판정이 종료됐는데도 자동 재조회가 현재 완료 증거를 반영하지 못한 실행을 확인했다. main에서 앞서 시작한 `workflow_run` 재조회는 판정 완료보다 먼저 끝난 사례가 있었다. GitHub의 완료 이벤트 전달 또는 처리 누락의 세부 원인은 아직 확정하지 못했다.
- Introduced: 초기 shadow 구현 커밋 `0c7b3e4a378005adb0a100e61c0f0d1089518d3b`부터 일반 판정의 직접 종료 통지 경로는 없었다. `0b5dae3b0daf99575cbe5b06d64dc2c98566ca65`의 PR 이벤트 통지 추가 뒤에도 일반 판정은 `workflow_run`에 의존했다.
- Why it was missed: 발행기·상태 정책 시험은 현재 증거를 다시 읽는 동작과 권한을 다뤘다. 기존 hosted 수동 재조회는 정상 동작했고, Actions 토큰으로 자동 시작된 일반 판정의 종료부터 관찰 상태 갱신까지를 확인하는 사례가 없었다.

## Fix

- Approach: 일반 dev 판정 job의 성공·실패 뒤 별도 통지 job으로 dev shadow를 시작하고 실행 ID·회차만 전달한다. 수신 job이 최신 실행의 저장소·경로·회차와 종료를 유한 시간 동안 확인한 뒤 기존 발행기의 재조회를 허용한다. 입력 없는 기존 실행 경로는 대기하지 않는다.
- Alternatives: 기존 `workflow_run` 이벤트와 수동 복구에만 의존하면 관찰한 누락이 남는다. 판정 job에 상태 발행 자격을 부여하는 방식은 기존 발행 환경의 격리를 깨므로 채택하지 않는다.
- Affected files: `.github/workflows/screen-judge.yml`, `.github/workflows/screen-verdict-shadow.yml`, `.github/actions/screen-judge/screen-verdict-wakeup.test.mjs`, `docs/architecture/verification.md`.
- Out of scope: 판정·영수증·예외 승인·통제된 재촬영 정책, required 전환, GitHub 기본 재실행 동작 강제, 본문·댓글 수정 직후의 반영 간격.
- Design change: [화면 판정 제안](../../proposals/active/2026-12-18-shadow-screen-verdict.md)의 일반 판정 종료 뒤 재조회 통지.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 일반 판정 성공·실패 뒤 격리된 통지가 실행되고 통지 실패가 판정 결론을 바꾸지 않음 | workflow 구조, CLI 대역 시험 | 로컬 통과 | 수정 전 두 YAML에서 새 시험 10개가 job 누락 단언으로 실패, 수정 뒤 10개 모두 통과 |
| 해당 회차 종료까지 대기하고 오래된 회차·잘못된 출처·실패한 조회는 발행기로 진행하지 않음. 기존 수동·이벤트 연결 및 발행 그룹 유지 | API·시계 대역, workflow 계약 및 기존 발행기 시험 | 로컬 통과 | `node --test`로 화면 판정·자동 수정 관련 시험 208개 통과, `npm run test:architecture` 1,065개 통과·7개 건너뜀, workflow 정적 검사 통과 |
| 캡처가 시작한 일반 판정의 성공·불일치 뒤 별도 수동 shadow 없이 상태가 반영됨 | hosted dev PR의 실행 ID·회차 및 상태 기록 대조 | 통과: 성공 판정은 종료 29초 뒤 `success`, 불일치 판정은 51초 뒤 `failure` | [#770](https://github.com/Sangeok/stagekeeper/pull/770). 판정 51009025266과 shadow 51009378891, 판정 51017123322와 shadow 51017416283 |

- Regression test: `.github/actions/screen-judge/screen-verdict-wakeup.test.mjs`에서 통지·대기 job의 누락과 입력, API 응답, 발행기 진행 조건을 재현한다.

## Resolution

- Outcome: `fixed`. #766이 `dev`에 병합됐고 Verification의 기준을 모두 확인했다.
- Fix: [#766](https://github.com/Sangeok/stagekeeper/pull/766), 병합 커밋 `5c867bf8`
- Remaining risk: GitHub 기본 재실행에서는 통지 job이 실행되지 않을 수 있다. PR 기준·댓글 편집 직후의 갱신 시간차와 API·이벤트 장애가 남는다. required로 지정할 근거는 아직 확보하지 않았다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
