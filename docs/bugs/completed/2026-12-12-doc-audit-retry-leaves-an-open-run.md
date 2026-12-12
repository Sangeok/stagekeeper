---
status: "completed"
stage: null
resolution: "fixed"
severity: "medium"
created-at: "2026-12-12"
completed-at: "2026-12-12"
found-in: "5faf73f, 6236832e"
owners: []
related:
  - "docs/test-reports/completed/2026-12-12-background-and-doc-audit-regression.md"
  - "docs/bugs/active/doc-auditor-first-agent-next-refused-as-stale.md"
  - "docs/architecture/protocol.md"
  - "docs/proposals/active/doc-audit-bound-dispatch.md"
primary-area: "server/agent-next"
observed-environments:
  - "로컬 macOS | MCP Streamable HTTP | SDK 2.3.1, PostgreSQL 18.7 | doc-auditor"
fixed-by: ["https://github.com/Sangeok/stagekeeper/pull/666"]
conclusion-summary: "같은 배정에서 감사 완료 직후 다시 요청해도 사용량과 실행이 한 번만 기록된다."
follow-up: []
---

# 완료한 문서 감사 단계를 다시 열면 사용량이 늘고 두 번째 실행은 결과를 제출할 수 없다

## Summary

문서 감사를 마치고 메인 루프가 다음 단계를 조회하기 전에 같은 entry로 감사를 다시 요청하면 서버가
두 번째 실행을 만들고 사용량을 한 번 더 센다. 이어서 `pipeline_next`가 첫 실행을 근거로 파이프라인을
닫으면 두 번째 실행은 열린 채 재개와 결과 제출이 모두 막힌다.

[#513 조사](../active/doc-auditor-first-agent-next-refused-as-stale.md) 중 별도로 재현했다.
#513의 원래 실행에서 같은 순서로 요청했다는 근거는 없다.

## Symptom

- `agent_next`가 작업과 receipt를 발급한 실행은 해당 단계에서 끝까지 결과를 제출할 수 있어야 한다.
  [MCP 계약](../../architecture/protocol.md)의 `agent_next`와 `pipeline_next` 항목이 이 흐름을 설명한다.
- 두 번째 실행이 받은 receipt로 결과를 보내면 서버는
  `stale: call pipeline_next and agent_next without outcome; do not resubmit old work with new ids`를 반환한다.
  해당 실행의 `closedAt`은 여전히 비어 있다.
- 파이프라인은 완료되지만 사용량이 추가로 기록되고 처리할 수 없는 실행이 남으므로 심각도는 medium이다.
  운영 발생 빈도와 실제 사용자 영향은 확인되지 않았다.

## Reproduction

두 커밋을 각각 격리된 PostgreSQL에 마이그레이션한 뒤 한 단계짜리 합성 역할 템플릿을 발행했다.
`tests/server/integration/template-release-support.ts`의 템플릿과
`scripts/rehearsals/pipeline/pipeline-smoke-steps.mjs`의 `PIPELINE_STEPS`를 사용했다.
Pro 프로젝트에 게이트 없이 정의를 저장하고 `slots-v1`의 `accept`부터 시작했다.
로컬 MCP HTTP 경로로 다음 순서를 실행했다.

1. 메인 루프가 `report_submit`으로 수락하고 `pipeline_next`에서 `doc-audit`의 entry를 받는다.
2. `doc-auditor`가 프로젝트와 설치 정보, 받은 entry로 `agent_next`를 호출한다. 항목 key는 생략한다.
   받은 receipt로 `outcome=ok`를 제출해 첫 실행을 끝낸다. 여기까지 사용량은 1이다.
3. 아직 `pipeline_next`를 호출하지 않은 상태에서 같은 entry로 2번의 첫 요청을 한 번 더 보낸다.
   `agentRunId`, receipt, outcome은 보내지 않는다. 다른 실행 ID를 가진 receipt가 발급되고 사용량은 2가 된다.
4. 메인 루프가 `pipeline_next`를 호출한다. 응답은 `done`이며 `pipeline-completed` 이벤트는 한 건이다.
5. 두 번째 실행의 결과를 해당 receipt와 함께 보낸다. 서버는 요청을 거부하며 같은 entry에 연결된
   두 실행 중 하나만 닫혀 있다. 최신 코드의 거부 조건은 `pipeline-closed`다.

첫 실행이 닫히기 전에 두 클라이언트가 동시에 처음 요청하면 같은 receipt를 받고 실행은 하나만 생긴다.
첫 실행이 닫힌 뒤 3번에서 종료된 `agentRunId`를 함께 보내면 `agent-run-differs`로 거부된다.
이 두 대조 조건에서는 두 번째 실행이 생기지 않는다.

## Evidence

아래 위치는 `6236832e` 기준이다. 같은 순서의 HTTP 시험에서 `5faf73f`와 `6236832e` 모두
두 번째 실행 생성과 사용량 증가, 이후의 거부를 확인했다.

| 관찰 | 근거 |
| --- | --- |
| 첫 요청은 열린 실행만 찾고, 없으면 새 실행을 만든다 | `src/server/agents/run-service.ts:97-110`, `src/server/agents/next.ts:134-150` |
| 새 실행을 만들 때 사용량도 함께 늘어난다 | `src/server/agents/run-service.ts:135-145` |
| 같은 entry의 닫힌 실행이 하나라도 있으면 단계 완료로 본다 | `src/server/pipeline/run-service.ts:256-262` |
| 다음 단계 조회가 부모 실행을 닫고 entry를 교체한다 | `src/server/mcp/deps.ts:77-83`, `src/server/pipeline/board-service.ts:705-727` |
| 닫힌 부모 실행에 대한 후속 요청은 거부된다 | `src/server/agents/run-service.ts:85-89` |

## Cause

`agent_next`는 열려 있는 실행이 없으면 새 실행을 시작할 수 있다고 본다. 반면 `pipeline_next`는
같은 entry에서 이미 닫힌 실행 하나로 완료를 판단한다. 첫 감사 종료와 파이프라인 전진 사이에는
두 조건이 동시에 성립한다. 이 순서는 동시 요청 없이도 재현된다.

열린 실행 조회와 닫힌 실행 기반의 완료 판정은 `ce19203bf`에 들어왔다. 사용량 증가 코드는
`d29d722f9`에서 확인할 수 있다. 두 커밋 각각에서 증상을 재현한 것은 아니다.
기존 `src/server/agents/next.test.ts:355-367`은 완료 뒤 새 실행을 여는 일반 동작을 확인한다.
`src/server/pipeline/run-service.test.ts:110-119`는 완료 조회 조건을 확인한다.
두 검사는 같은 entry를 재사용한 뒤 부모가 닫힐 때 두 번째 실행의 상태를 확인하지 않는다.

## Fix

- `src/server/agents/run-service.ts`에서 새 감사를 만들기 전에 같은 배정으로 이미 끝난 실행을
  조회한다. 끝난 실행이 있으면 새 사용량을 기록하지 않고 메인 루프에서 다음 단계를 조회하도록 안내한다.
- 파이프라인이 닫힌 뒤의 거부 검사만 완화하면 이전 단계의 결과가 반영될 수 있다.
- 일반 독립 실행과 새 entry의 요청은 범위에서 제외한다.
  [배정 고정과 재시도 처리 제안](../../proposals/active/doc-audit-bound-dispatch.md)에 서버와 클라이언트의
  처리 순서, 응답 유실 실험과 완료 기준을 기록했다.

## Verification

| 완료 기준 | 방법 | 결과 |
| --- | --- | --- |
| 같은 완료 entry를 다시 읽어도 사용량이 늘지 않는다 | 위 2~3번에서 사용량과 실행 수 비교 | 수정 전 2회, 수정 후 1회 |
| 부모가 완료된 뒤 결과를 제출할 수 없는 열린 감사 실행이 없다 | 위 4~5번에서 실행 행과 완료 이벤트 확인 | 열린 감사 0건, 완료 이벤트 1건 |
| 완료 전 동시 요청은 같은 실행을 쓰고 새 단계는 새 감사를 허용한다 | 두 클라이언트와 서로 다른 entry로 각각 실행 | 동시 호출과 반복 슬롯 모두 통과 |

2026-12-12에 `tests/server/integration/doc-audit-dispatch.test.ts`를 격리된 PostgreSQL 18.7에서
실행했다. 서버는 이미 종료된 감사의 배정에 새 실행을 만들지 않고 메인 루프에 재조회를 안내한다.
커밋 `43b436e9`에서도 같은 프로젝트의 두 감사에서 첫 읽기와 완료 응답을 각각 유실시켰다.
한 단계와 두 단계 시험 모두 사용량 2회, 완료 이벤트 2건, 열린 감사 0건으로 끝났다.
병합 뒤 같은 서버 코드와 마이그레이션으로 `npm run test:server:integration`을 실행했다.
격리된 PostgreSQL 18.7에서 재시도·독립 실행과 반복 슬롯·입력 교정 세 시험을 포함해 211건이 통과했다.

## Resolution

[PR #666](https://github.com/Sangeok/stagekeeper/pull/666)이 `dev`에 병합됐다.
수정 전 두 번째 실행을 만들던 순서에서 완료한 감사의 사용량과 완료 이벤트가 각각 한 건으로 유지된다.
[#513](https://github.com/Sangeok/stagekeeper/issues/513)의 최초 거부 조건은 이 시험으로 판별할 수 없다.

## Review Checklist

- [x] 제목과 파일 이름에 증상을 적었다.
- [x] 기대 동작과 실제 동작, 재현 조건과 근거를 구분했다.
- [x] 관련 코드가 들어온 시점과 기존 시험의 범위를 기록했다.
- [x] 완료 기준을 실행 수, 사용량과 완료 이벤트로 확인할 수 있다.
- [x] 토큰, 계정 식별자, 개인정보와 비공개 원문을 넣지 않았다.
- [x] 문서 위치와 상태가 일치한다.
