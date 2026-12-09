---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-08"
approved-by: "user"
approved-at: "2026-12-08"
approval-scope: "결정 1~6의 구현, 영향 파일 표의 변경, Verification Plan의 검증. 병합은 별도 지시."
completed-at: "2026-12-08"
verification-summary: "#594로 `dev`에 병합해 `main` `1647ee60`으로 승격했고, runbook 문구는 템플릿 R7(`2cf1c00`)로 활성화했다. 단위 시험과 CI 통합 시험(보류 직후 key 답, 개요 제외, 재개 뒤 `dispatch`)을 통과했다. 운영 재인수(`docs/test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md`)에서는 보류가 생기지 않아 보류 항목의 key 답을 관찰하지 못했다."
closed-at: null
closed-by: null
closed-reason: null
owners: ["user:Sangeok"]
related:
  - "docs/test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md"
  - "docs/bugs/completed/2026-12-08-pipeline-next-dispatches-held-item.md"
  - "docs/test-reports/completed/2026-12-07-codex-882ab0b-role-policy-regression.md"
  - "docs/proposals/completed/2026-10-13-hold-stays-until-resume.md"
---

# 보류된 항목의 `pipeline_next`가 소유자를 기다린다고 답하게 하기

## Summary

항목이 `on_hold`이면 그 키로 부른 `pipeline_next`가 보류 전 단계의 일(`dispatch`나 게이트 대기)을 답한다
([버그 문서](../../bugs/completed/2026-12-08-pipeline-next-dispatches-held-item.md)). 이 제안은 그 답을 새 대기 종류
`{ action: "wait", on: "hold", reason }`로 바꾼다. `reason`은 `board_propose`가 보류 항목을 거부할 때 이미 쓰는
문장 `on hold — only the owner resumes it, on the web`이다. key 없는 개요는 지금처럼 보류 항목을 싣지 않고,
서버가 이 답을 개요에서 한 번 더 걸러 옛 플러그인의 개요 검사기가 모르는 종류를 받지 않게 한다.

## Goal

- 보류된 항목의 키로 `pipeline_next`를 부르면 어느 노드에서 보류했든 소유자를 기다린다는 답이 온다.
- 소유자가 웹에서 재개하면 그 단계의 답(`dispatch` 등)이 다시 온다.
- 이미 설치된 플러그인(운영 0.6.30)이 새 답을 받아도 멈추거나 오류를 내지 않는다.
- 작업 유형: 서버 다음 일 규칙 변경, 개요 필터, 플러그인 진단 갱신, 문서·템플릿 문구 갱신.

비목표:

- 재개 뒤 어느 단계로 돌아갈지(지금 규칙 유지).
- 실행이 없던 보류 항목에 `pipeline_next`가 실행을 새로 여는 동작(`run-service.ts:193`). 답은 이 제안으로
  바뀌지만 실행을 여는 쓰기는 그대로 둔다.
- Codex 세션의 브라우저 조작(`2026-12-09-codex-session-drives-browser-for-owner-actions.md`).

실패로 보는 결과(기술적으로 동작해도):

- 설치된 0.6.30 플러그인의 watch·background 실행기가 개요 검사에서 멈춘다.
- 보류가 아닌 항목의 답이 바뀐다.

## Proposal Size

`proposal-size`: `standard`

선택 근거: MCP 도구 `pipeline_next`의 답 계약(`docs/architecture/protocol.md:277`의 닫힌 목록)이 바뀐다.

## Current State

- `decideNext`(`src/server/pipeline/run-rules.ts:84-99`)는 `status`를 입력으로 받지만 보지 않는다. 노드가 게이트면
  게이트 대기, `accept`면 인수, 그 밖에는 handoff·cap을 거쳐 `dispatch`를 답한다.
- 보류 전환은 실행을 닫지 않고 같은 노드에 새 entry를 연다(`src/server/pipeline/board-service.ts:729-752`).
  그래서 보류 직후 같은 키의 `pipeline_next`가 보류 전 노드의 `dispatch`를 준다(운영 관찰, 버그 문서 Evidence).
- key 없는 개요는 보류 항목을 싣지 않는다. 열린 항목은 `isOpen`이 `on_hold`를 빼고
  (`packages/app-core/pipeline/transitions.mjs:35`), 실행 중인 키도 `walkingKeys`가 `on_hold`를 뺀다
  (`src/server/pipeline/board-service.ts:201-207`). 다만 목록을 읽은 뒤 각 키의 답을 만드는 사이(`src/server/mcp/deps.ts:102-108`)에
  보류되면 그 항목이 개요에 실릴 수 있다.
- 클라이언트가 key 답의 대기 종류를 다루는 방식(운영 `origin/main`과 `dev` 모두 같다):
  - Codex 포그라운드 실행기 `harness codex next|dispatch --key`: `dispatch`가 아니면 진단을 남기고 `paused`로 끝난다
    (`plugin/bin/harness-codex.mjs:185-188`).
  - 관리형 단계 실행 `harness-managed-step`: 준비된 일이 아니면 `reason`을 담아 `waiting`으로 끝난다
    (`plugin/bin/harness-managed-step.mjs:27-31`).
  - 진단 `managedWait`: 모르는 종류는 `no-ready-work`로 적는다(`plugin/runtime/managed-diagnostics.mjs:21-24`).
  - 개요 검사기 `validateItem`: 모르는 대기 종류를 거부한다(`plugin/runtime/execution/watch.mjs:163`). watch와 background
    실행기가 key 없는 개요에만 쓴다(`plugin/bin/harness-watch.mjs:357-363`, `plugin/bin/harness-background.mjs:714`).
  - Claude 메인 루프는 MCP 답을 모델이 읽는다. 런북 템플릿이 대기 종류별 행동을 적어 둔다(비공개 템플릿
    `en/CLAUDE.runbook.md`, `en/CODEX.runbook.md`).
- 서버 안에서 `nextFor`를 쓰는 곳은 MCP `pipeline_next`(`src/server/mcp/deps.ts:83`)와 게이트 승인 뒤 조언
  (`src/server/mcp/owner-deps.ts:12`)뿐이다. 답 모양을 검사하는 서버 스키마는 없다.

## Scope

포함:

- `decideNext`가 `status === "on_hold"`이면 다른 분기보다 먼저 보류 대기를 답한다.
- 개요가 보류 대기 답을 싣지 않는다.
- 플러그인 진단이 보류 대기를 `hold`로 적는다.
- 프로토콜 문서, 제품 문구 표, 버그 문서, 비공개 런북 템플릿 두 개.

제외:

- 위 비목표.
- 보류 전환이 실행을 다루는 방식(`resetRun`). 재개 경로가 같은 함수를 써서 바꾸지 않는다(버그 문서 Alternatives).

## Proposal

결정 1. 답의 모양은 새 대기 종류다.

```ts
{ key, node, version, action: "wait", on: "hold", reason: "on hold — only the owner resumes it, on the web" }
```

- `node`는 실행이 서 있는 노드이고, 실행이 닫혔으면 `null`이다. `version`은 지금과 같다.
- 고르지 않은 안:
  - 도구 오류로 거절: 보류는 정상 상태인데 Codex 실행기는 오류를 `codex-refused` 같은 실패로 보고한다.
  - 기존 답 재사용(`done`, `wait` on `gate`): 뜻이 틀려 모델이 다음 행동을 잘못 고른다.

결정 2. 판정 위치는 `decideNext`의 맨 앞이다. 게이트·accept·handoff·cap보다 먼저 보므로 모든 노드와 노드가
`null`인 경우를 함께 덮는다.

결정 3. `reason` 문장은 새로 만들지 않는다. `board_propose`의 보류 거부 문장(`src/server/pipeline/board-rules.ts:24`,
`docs/conventions/product-copy.md:817`)을 상수로 꺼내 두 곳이 같이 쓴다.

결정 4. 서버가 개요(`src/server/mcp/deps.ts:102-108`)에서 보류 대기 답을 뺀다. 목록을 읽은 뒤 보류된 경우에도 개요에
실리지 않으므로, 설치된 0.6.30의 개요 검사기는 새 종류를 받지 않는다. 플러그인의 개요 검사기는 바꾸지 않는다.

결정 5. 플러그인 진단 `managedWait`가 `on: "hold"`를 `hold`로 적는다. 지금은 `no-ready-work`로 적힌다.
플러그인 버전은 이미 `dev`에서 0.6.31로 올라가 있어 더 올리지 않는다.

결정 6. 비공개 런북 템플릿 두 개에 `wait` on `hold`의 행동을 한 줄씩 더한다: 멈추고, 항목이 보류되어 Inbox에서
기다린다고 소유자에게 알린다. 재개는 소유자만 웹에서 한다. 템플릿 저장소에 별도 PR로 내고 승격 때 같이 병합한다.
템플릿이 갱신되기 전에도 모델은 답의 `reason`을 읽는다.

## Affected Files

| 파일 | 변경 |
| --- | --- |
| `src/server/pipeline/run-rules.ts` | `PipelineNextResult`에 `on: "hold"` 추가, `decideNext` 맨 앞 판정 |
| `src/server/pipeline/run-rules.test.mjs` | 노드별 보류 답, 보류 아닌 답 불변 |
| `src/server/pipeline/board-rules.ts` | 보류 문장 상수 |
| `src/server/mcp/deps.ts` | 개요에서 보류 대기 답 제외 |
| `tests/server/integration/verify-stall.test.ts` | 보류 뒤 key 답, 개요 제외, 재개 뒤 `dispatch` |
| `plugin/runtime/managed-diagnostics.mjs`와 시험 | `hold` 진단 |
| `docs/architecture/protocol.md` | 답 종류 목록(:277)과 `on_hold` 재개 절(:826) |
| `docs/conventions/product-copy.md` | 보류 문장이 `pipeline_next` 답에도 쓰인다는 표기 |
| `docs/bugs/completed/2026-12-08-pipeline-next-dispatches-held-item.md` | 단계·검증 결과 |
| 비공개 `en/CLAUDE.runbook.md`, `en/CODEX.runbook.md` | `wait` on `hold` 한 줄(별도 PR) |

## Safety Analysis

- 보류가 아닌 항목: 판정이 `status === "on_hold"`에만 걸리므로 답이 바뀌지 않는다. 기존 `run-rules` 시험이 그대로
  통과해야 한다.
- 설치된 0.6.30: key 답의 새 종류는 Codex 실행기와 관리형 단계 실행이 `paused`·`waiting`으로 받는다(Current State).
  개요는 결정 4로 새 종류를 싣지 않는다.
- 보류 보존: 역할의 `agent_next`는 지금도 `item-on-hold`로 거부되고, 관리형 실행 허가도 보류 항목을 거부한다
  (`src/server/pipeline/model-execution.ts:64`). 이 변경은 그 거부 앞에서 잘못된 `dispatch` 답을 없앤다.
- 쓰기: `decideNext`는 순수 함수다. 개요 필터는 읽기 결과만 거른다.

## Approval

2026-12-08 사용자가 결정 1~6을 그대로 승인했다("진행해").

## Execution Plan

1. `run-rules` 시험을 먼저 쓰고 실패를 확인한 뒤 `decideNext`와 상수를 고친다.
2. 개요 필터와 `managedWait`를 시험과 함께 고친다.
3. 통합 시험을 `verify-stall.test.ts`의 보류 시험 옆에 더한다. 로컬에 PostgreSQL이 없어 CI에서 확인한다.
4. 문서를 갱신하고 전체 검증을 돌린 뒤 PR을 낸다.
5. 템플릿 저장소 PR을 낸다.
6. 승격 때 `pipeline-smoke`(이번 승격에 이미 필요)와 Codex 재인수에서 확인한다.

## Verification Plan

| 완료 기준 | 방법 |
| --- | --- |
| `plan`·`implement`·`verify`·`impl-verify`·`qa`·`accept`·게이트 노드와 `null` 노드에서 보류한 항목에 보류 대기 답이 온다 | 단위 시험(`run-rules.test.mjs`) |
| 보류가 아닌 항목의 답은 바뀌지 않는다 | 기존 단위 시험 |
| 보류 직후 같은 키의 `pipeline_next`가 보류 대기를 주고, 개요에는 그 항목이 없고, 재개 뒤 `dispatch`가 다시 온다 | 통합 시험(CI) |
| 진단이 `hold`로 적힌다 | 플러그인 시험 |
| 설치된 0.6.30이 새 답에 멈추지 않는다 | `origin/main` 코드 경로 확인(Current State)과 개요 필터 시험 |
| 운영에서 보류 항목의 key 답이 보류 대기다 | Codex 재인수(보류가 생기면) |

## Verification Results

| 완료 기준 | 결과 | 근거 |
| --- | --- | --- |
| 노드별 보류 대기 답(게이트·`null` 포함) | 통과(로컬, 수정 전 `wait` on `handoff` 답으로 실패 확인) | `run-rules.test.mjs` "a held item waits for the owner at every node, …" |
| 보류 아닌 답 불변, 개요 제외 | 통과(로컬, 수정 전 실패 확인) | 기존 `run-rules` 시험, "the overview leaves out held items and keeps every other answer" |
| 보류 직후 key 답·개요 제외·재개 뒤 `dispatch` | 통과(CI, #594 `check` [47953272842](https://github.com/Sangeok/stagekeeper/actions/runs/47953272842)의 통합 시험 `ok 194`) | `verify-stall.test.ts` "a role's hold makes the item's key answer wait …" |
| 진단 `hold` | 통과(로컬, 수정 전 `no-ready-work`로 실패 확인) | `managed-diagnostics.test.mjs` |
| 설치된 0.6.30 호환 | 코드 확인 | Current State의 `origin/main` 경로 |
| 운영 확인 | 관찰 못 함 | [재인수 보고서](../../test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md) T5: 재인수 중 보류가 생기지 않았다. 보류를 일부러 만들려면 웹 전용 동작(백로그 추가)이 필요해 하지 않았다 |

## Risks and Rollback

- 위험: 다른 클라이언트가 key 답의 대기 종류를 엄격히 검사하면 새 종류에서 멈춘다. 저장소의 클라이언트에는 그런
  검사가 없음을 확인했다(Current State).
- 롤백: PR을 되돌리면 이전 답으로 돌아간다. 데이터 구조 변경이 없다.

## Completion or Closure Notes

- completed-at: 2026-12-08
- verification-summary: front matter와 같다. 세부 결과는 Verification Results에 있다.
- implementation PR/commit: [#594](https://github.com/Sangeok/stagekeeper/pull/594)(병합 `14f6008b`). `main` `1647ee60`으로 승격했다.
  runbook 문구는 템플릿 R7(`2cf1c00`)로 활성화했다.
- remaining follow-up: 없음. 운영의 보류 항목 답은 보류가 생기는 다음 Codex 확인에서 본다.

## Review Checklist

- [x] 목적, 범위, 제외 범위가 있다.
- [x] 영향 파일과 안전 근거가 있다.
- [x] 검증 계획이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 템플릿 원문이 없다.
