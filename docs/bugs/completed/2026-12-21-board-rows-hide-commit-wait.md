---
status: "completed"
stage: null
resolution: "fixed"
severity: "low"
created-at: "2026-12-21"
completed-at: "2026-12-21"
found-in: "dev `c8f16535`"
owners: ["user:Sangeok"]
related:
  - "docs/proposals/completed/2026-12-21-implemented-label-and-commit-wait-rows.md"
primary-area: "web/board"
observed-environments:
  - "사용자 프로젝트 | Board 화면 | 클라이언트 미상 | impl-verifier"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/754"
conclusion-summary: "Board의 Activity·Team 줄이 커밋 대기를 주인의 차례로 보이게 고쳤고, 단위 테스트와 #754 화면 촬영의 데모 K-8로 세 완료 기준을 확인했다."
follow-up: []
---

# Board의 Activity·Team 줄이 커밋 대기를 보여 주지 않는다

## Summary

에이전트가 커밋을 넘긴 뒤(`agent_next` outcome `handoff`) 배너는 "ITEM-05 is waiting for your commit"이라고 하지만,
같은 화면의 Activity 줄은 "waiting for impl-verifier · impl-verify"(최근 60분 안이면 "working: impl-verifier · impl-verify"),
Team 줄은 "impl-verifier Ready for ITEM-05"라고 한다. Board 로더가 실행 사실의 `handoff`를 줄에 넘기지 않아서다.
모든 단계의 핸드오프에 같은 일이 생긴다. 원인을 확인했고 [제안서](../../proposals/completed/2026-12-21-implemented-label-and-commit-wait-rows.md)와 함께 #754에서 고쳤다.

## Symptom

- Expected: 커밋 대기 중인 항목은 Board 어디서나 주인의 차례로 읽힌다. 배너(§5)와 항목 상세 상태 줄(§11)은
  "waiting for your commit"을 쓴다(`docs/conventions/product-copy.md` §5, §11).
- Actual: Activity 줄은 다음 슬롯 에이전트를 기다린다거나 일하는 중이라고 쓰고, Team 줄은 그 에이전트가 준비됐다고 쓴다.
  §6에는 커밋 대기 줄 형식이 없다.
- Impact: 핸드오프가 있는 모든 항목. 주인은 같은 화면에서 서로 다른 두 상태를 읽고, 에이전트를 기다릴 수 있다.
- Severity: `low`. 배너가 올바른 다음 행동을 보여 주므로 흐름은 막히지 않고 표시만 어긋난다.

## Reproduction

- Preconditions: 항목의 열린 AgentRun 마지막 단계가 `handoff`이고 그 시각이 항목 `updatedAt`보다 뒤다.
- Steps: Board를 연다.
- Result: 배너는 커밋 대기, Activity·Team 줄은 슬롯 에이전트 대기·작업 중으로 표시된다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 사용자 화면 | 이 대화의 Board 캡처 | 배너 "ITEM-05 is waiting for your commit", Activity "waiting for impl-verifier · impl-verify", Team "impl-verifier Ready for ITEM-05" |
| 실행 사실 | `src/server/pipeline/current-execution-query.ts` `loadExecutionFacts` | `handoff`를 계산해 돌려준다 |
| Board 로더 | `src/fsd/pages/project-board/api/project-board.server.ts` | 줄에 `gate`·`node`·`dispatched`·`activeAt`·`acceptanceFailed`만 넘기고 `handoff`는 넘기지 않는다 |
| 줄 문구 | `src/fsd/pages/project-board/model/briefing.ts` `activityItem`, `teamState` | 슬롯 노드면 `waiting for <slot> · <node>`, Team은 `Ready for`/`Working on` |
| 60분 규칙 | `packages/app-core/execution/runner-status.mjs:5` `WORKING_TIMEOUT_MS` | 핸드오프 단계 시각도 활동으로 세므로 60분 동안 "working"으로 읽힌다 |

## Cause

- Cause: 배너와 항목 상세는 `handoff`를 읽지만 Board의 Activity·Team 줄은 읽지 않는다. 줄 형식도 §6에 정해져 있지 않다.
- Introduced: `c253dbb7`·`06bead42`(2026-09-07)에서 핸드오프와 배너 문구를 추가할 때 Board 줄은 바뀌지 않았다.
- Why it was missed: Board 테스트(`briefing.test.mjs`)의 줄 픽스처에 `handoff`가 없고, 데모 데이터에도 커밋 대기 항목이 없었다.

## Fix

- Approach: Board 로더가 `handoff` 유무를 줄에 넘기고, Activity 줄은 `waiting for your commit · <node>`, Team 줄은
  `Waiting for your commit on <KEY>`로 쓴다. 같은 에이전트에 일하거나 준비된 항목이 있으면 그것을 먼저 보인다.
- Alternatives: 줄을 배너 문구로 통째로 바꾸는 안은 Activity의 짧은 줄 형식과 맞지 않아 고르지 않았다.
- Affected files: 제안서의 Affected Files 참고
- Out of scope: 서버 파이프라인과 저장 상태 값
- Design change: [2026-12-21-implemented-label-and-commit-wait-rows.md](../../proposals/completed/2026-12-21-implemented-label-and-commit-wait-rows.md)

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 커밋 대기 항목의 Activity 줄이 `waiting for your commit · <node>` | `briefing.test.mjs` "commit waits", 데모 K-8 화면 | 통과 | 단위 테스트, [#754](https://github.com/Sangeok/stagekeeper/pull/754) 화면 촬영의 `/p/demo` |
| Team 줄이 `Waiting for your commit on <KEY>`이고 일·준비 항목이 먼저 | `briefing.test.mjs` "commit waits" | 통과 | 단위 테스트, #754 화면 촬영의 `/p/demo`(impl-verifier 줄) |
| 핸드오프 뒤 60분 안에도 커밋 대기로 읽힘 | `briefing.test.mjs` "commit waits" | 통과 | 단위 테스트. 고치기 전 `briefing.ts`에서는 새 테스트 4개 중 3개가 단언에서 실패했다 |

- Regression test: `src/fsd/pages/project-board/model/briefing.test.mjs`의 "commit waits" 묶음과 데모 데이터 K-8

## Resolution

[#754](https://github.com/Sangeok/stagekeeper/pull/754)가 `dev`에 병합됐다(병합 커밋 `2b665a74`). Verification의 세 완료 기준을 모두 확인했다.

- Outcome: `fixed`
- Fix: Board 로더가 실행 사실의 `handoff` 유무를 줄에 넘기고, Activity 줄은 `waiting for your commit · <node>`, Team 줄은
  `Waiting for your commit on <KEY>`로 쓴다. 같은 에이전트에 일하거나 준비된 항목이 있으면 그것을 먼저 보인다.
- Remaining risk: `main` 승격 전까지 운영 화면에는 반영되지 않는다. 실제 프로젝트의 핸드오프 화면은 데모 데이터와 단위 테스트로만 확인했다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
