---
status: "completed"
stage: null
resolution: "fixed"
severity: "medium"
created-at: "2026-12-07"
completed-at: "2026-12-08"
found-in: "539d1fa1 (운영 서버)"
owners: ["user:Sangeok"]
related:
  - "docs/test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md"
  - "docs/proposals/completed/2026-12-08-pipeline-next-held-item.md"
  - "docs/test-reports/completed/2026-12-07-codex-882ab0b-role-policy-regression.md"
  - "docs/bugs/completed/2026-12-07-codex-role-refusal-hides-reason.md"
primary-area: "server/pipeline-next"
observed-environments:
  - "production | Codex CLI 0.174.0 | macOS ARM64 | 소유자 포그라운드 세션"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/594"
conclusion-summary: "보류된 항목의 key `pipeline_next`가 보류 전 단계를 지시하지 않고 소유자를 기다리는 `hold` 대기로 답하고 개요에서는 빠지게 고쳤다(#594). 단위·통합 시험으로 확인했고, 운영에서는 재인수 중 보류가 생기지 않아 관찰하지 못했다."
follow-up: []
---

# 보류된 항목에 `pipeline_next`가 보류 전 단계의 일을 지시한다

## Summary

항목이 `on_hold`로 보류된 뒤 그 항목 키로 `pipeline_next`를 부르면, 서버가 보류 전 단계에 아직 있는
것처럼 답한다. 관찰한 경우는 계획 역할의 보류 직후로, 계획 단계를 새 entry로 `dispatch`하라고 답했다.
보류 처리가 실행 커서를 같은 단계에 연 채로 두고, 다음 일을 정하는 `decideNext`가 보드 상태를 보지
않기 때문이다. 코드상 모든 보류가 같은 경로를 지나므로 다른 단계의 보류에도 같은 답이 나온다. 원인은
코드로 확인했고 [제안서](../../proposals/completed/2026-12-08-pipeline-next-held-item.md)대로
[#594](https://github.com/Sangeok/stagekeeper/pull/594)에서 고쳤다.

## Symptom

- Expected: 보류 항목은 소유자가 재개하거나 백로그에서 지울 때까지 쉰다
  (`docs/architecture/protocol.md:817-821`). 재개는 사람만 웹에서 한다(`:283`, `:672-673`).
  key 없는 `pipeline_next`의 `items`는 이미 보류 항목을 뺀다(`src/server/mcp/deps.ts:102-108`,
  `src/server/pipeline/board-service.ts:201-207`). 통합 시험도 보류 항목이 "소유자를 기다린다"고 적는다
  (`tests/server/integration/verify-stall.test.ts:146`).
- Actual: 2026-12-07 04:24:33Z에 `app-dev` 계획 역할이 ITEM-01을 `planning → on_hold`로
  보류하고 끝났다. 04:24:52Z에 같은 세션이 부른 `harness codex next --key ITEM-01`이
  `{"action":"dispatch","node":"plan","agent":"app-dev", …}`를 돌려줬다. entry는 방금 끝난
  계획 실행과 다른 새 값이었다. Codex 모델은 보드 상태와 다르다고 보고 보드를 따로 조회한 뒤 멈췄다.
- Impact: 항목 키로 다음 일을 다시 묻는 클라이언트가 영향을 받는다. Codex 포그라운드 실행기는
  `harness codex dispatch --key`가 받은 답이 `dispatch`이면 역할을 띄운다
  (`plugin/bin/harness-codex.mjs:151-153`, `:166-178`, `:211`). 아래는 관찰하지 않았고 코드로 본 추론이다.
  - 관리 모델 경로가 아니면 역할이 뜨고, 그 역할의 첫 `agent_next`가 `item-on-hold`로 거부된다
    (`src/server/agents/run-service.ts:85-89`). 관리 모델 경로는 보류 항목의 실행 허가를 거부한다
    (`src/server/pipeline/model-execution.ts:64`, `:134`, `:184`).
  - `implementing`에서 보류하면 구현 역할을 `dispatch`한다. `in_review`에서 보류하면 계획 검증 노드가 있는
    그래프에서는 계획 검증 역할을 `dispatch`한다.
  - 보류 전 노드가 게이트(`before-plan`, `before-implement`)이면 게이트 승인을 기다린다고 답한다.
- Severity: `medium`. 보류는 지켜지지만(역할의 `agent_next`가 거부된다) 서버의 다음 일 응답이 보드
  상태와 다른 잘못된 결과를 남긴다.

## Reproduction

- Preconditions: `planning` 상태인 항목과 배정된 계획 역할. 관찰은 slots-v1 파이프라인에서 했다. 코드상
  형식이 null인 옛 실행도 entry만 없을 뿐 같은 답이 나온다.
- Steps:
  1. 계획 역할이 `board_transition({ key, to: "on_hold", result })`로 보류하고 끝난다.
  2. 같은 항목 키로 `pipeline_next({ key })`를 부른다.
- Result: `action: "dispatch"`, `node: "plan"`, 새 entry가 온다.

운영에서 한 번 관찰했다. 같은 조건으로 다시 실행하지는 않았다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 운영 관찰 | [재확인 보고서](../../test-reports/completed/2026-12-07-codex-882ab0b-role-policy-regression.md)의 F1, E5 | 보류 약 20초 뒤 같은 키의 `next`가 `dispatch`를 돌려줌 |
| 운영 DB 읽기 전용 조회 | 같은 보고서의 E2 | 04:24:33Z `planning → on_hold`, actor `agent` |
| 보류가 실행을 연 채로 둠 | `src/server/pipeline/board-service.ts:482`, `:729-752` | `hold`이면 `resetRun`을 부르고, 대응 노드가 없으면 노드를 그대로 둔 채 새 entry와 `closedAt: null`로 실행을 연다(`:751`) |
| 보류 상태의 노드 | `packages/app-core/pipeline/pipeline.mjs:148-157` | `cursorForStatus`는 `on_hold`에 `null`을 돌려준다 |
| 다음 일 결정 | `src/server/pipeline/run-service.ts:333-369`, `src/server/pipeline/run-rules.ts:84-99` | `nextFor`는 상태를 넘기지만 `decideNext`는 상태를 보지 않고 노드만으로 답을 정한다 |
| 역할 쪽 거부 | `src/server/agents/run-service.ts:85-89` | 결과 없이 시작한 `agent_next`는 항목이 `on_hold`이면 `item-on-hold`로 거부된다 |

## Cause

- Cause: 보류 전환은 성공하면 언제나 `resetRun`을 부르고, `resetRun`은 `on_hold`에 대응하는 노드가 없으면
  기존 노드에 새 entry를 열고 실행을 닫지 않는다. 이어서 `nextFor`가 그 열린 실행으로 `decideNext`를
  부르는데, `decideNext`는 이미 받는 `status`를 보지 않아 보류 전 노드의 답(`dispatch` 또는 게이트 대기)을 준다.
- Introduced: `38f17b6e`(2026-09-10). `pipeline_next`가 커서로 다음 일을 정하는 `decideNext`와, 보류 때
  같은 노드로 실행을 다시 여는 `resetRun`이 이 커밋에서 함께 들어왔다.
- Why it was missed: `decideNext` 시험(`src/server/pipeline/run-rules.test.mjs`)에 보드 상태가 `on_hold`인
  경우가 없다. 보류 시험(`tests/server/integration/verify-stall.test.ts:146-180`, `:182-210`)은 key 없는 준비
  목록과 재개 뒤 커서만 보고, 보류 중에 항목 키로 묻지 않는다. `tests/server/integration/hold-propose.test.ts`는
  제안만 본다. 클라이언트는 보통 보류 뒤 멈추므로 같은 키로 다시 묻는 경로가 드물다.

## Fix

- Approach: `decideNext`가 이미 받는 `status`를 보고, `on_hold`이면 게이트·accept·handoff 분기
  (`src/server/pipeline/run-rules.ts:86-92`)보다 먼저 소유자를 기다린다는 답을 준다. 이 방법은 모든 노드와
  실행이 없던 보류 항목(`src/server/pipeline/run-service.ts:193`)을 함께 덮는다.
- Alternatives: 보류 때 `resetRun`이 실행을 열지 않게 하는 방법은 재개 경로(`resume`)가 같은 함수를 쓰고,
  실행을 새로 만드는 경로를 덮지 못해 고르지 않는다. 실행기가 `board_get`으로 보류를 확인하는 방법은 서버
  응답이 계속 보드와 어긋나 고르지 않는다.
- Affected files: `src/server/pipeline/run-rules.ts`와 시험, `docs/architecture/protocol.md:277`. 답의 모양에
  따라 클라이언트 `plugin/runtime/execution/watch.mjs:136-163`, `plugin/runtime/managed-diagnostics.mjs:21-24`,
  `plugin/bin/harness-codex.mjs`, Codex 스킬과 runbook 템플릿
- Out of scope: 재개 뒤의 단계 선택
- Design change: 필요하다. `pipeline_next`의 답 종류는 `docs/architecture/protocol.md:277`에 닫힌 목록으로
  적혀 있다. 설치된 플러그인의 개요 검사기는 모르는 대기 종류를 거부하므로
  (`plugin/runtime/execution/watch.mjs:163`), 같은 검사를 key 답에 쓰거나 보류 항목을 개요에 넣으면 설치본이
  멈출 수 있다. [제안서](../../proposals/completed/2026-12-08-pipeline-next-held-item.md)가 새 대기 종류 `hold`를 더하고, 서버가
  개요에서 그 답을 걸러 설치본의 개요 검사기가 받지 않게 정했다(2026-12-08 승인).

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| `plan`·`implement`·`verify` 노드에서 보류한 항목의 키로 `pipeline_next`를 부르면 `dispatch`가 아닌 대기 답이 온다 | 단위·통합 시험 | 통과(로컬과 CI, 수정 전 실패 확인) | `run-rules.test.mjs` "a held item waits for the owner at every node, …"(#594 `check` [47953272842](https://github.com/Sangeok/stagekeeper/actions/runs/47953272842)의 `ok 123`), `verify-stall.test.ts` "a role's hold makes the item's key answer wait …"(같은 실행의 통합 시험 `ok 194`) |
| 게이트 노드에서 보류한 항목에 게이트 대기가 아닌 보류 대기 답이 온다 | 단위 시험 | 통과(로컬과 CI, 수정 전 실패 확인) | 같은 `run-rules` 시험의 `before-plan`·`before-implement` |
| 소유자가 재개하면 그 단계의 `dispatch`가 다시 온다 | 통합 시험 | 통과(CI) | `verify-stall.test.ts` 같은 시험(`ok 194`) |
| key 없는 `pipeline_next`의 결과는 바뀌지 않는다 | 기존 시험과 단위 시험 | 통과(로컬과 CI) | `run-rules.test.mjs` "the overview leaves out held items and keeps every other answer"(`ok 124`), 기존 `verify-stall` 보류 시험 |
| 설치된 Claude·Codex 플러그인이 새 답을 받아도 멈추거나 오류를 내지 않는다 | 코드 확인, 플러그인 시험, 운영 재인수 | 통과 | 0.6.30(`origin/main`)의 Codex 실행기·관리형 단계 실행은 key 답의 모르는 대기를 `paused`·`waiting`으로 받는다. 개요는 서버가 거른다. 새 진단은 `managed-diagnostics.test.mjs`에서 `hold`. [재인수 보고서](../../test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md) T4에서 0.6.31 Codex가 고친 서버로 항목을 끝까지 진행했다(보류 없는 경로) |

- Regression test: 위 단위·통합 시험.

## Resolution

- Outcome: `fixed`. 수정이 `dev`에 병합됐고 Verification의 완료 기준을 모두 확인했다.
- Fix: [#594](https://github.com/Sangeok/stagekeeper/pull/594), 병합 커밋 `14f6008b`. `main` `1647ee60`으로 승격했다.
  메인 루프가 `hold` 답에서 할 일을 적은 runbook은 템플릿 R7(`2cf1c00`)로 활성화했다.
- Remaining risk: 운영에서 보류된 항목의 key 답은 보지 못했다. 재인수 중 보류가 생기지 않았고, 보류를 일부러
  만들려면 웹 전용 동작(백로그 추가)이 필요해 하지 않았다([재인수 보고서](../../test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md)의 T5). 서버 동작은 통합
  시험이, 설치된 클라이언트가 새 답에 멈추지 않는 것은 위 코드 확인이 대신한다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
