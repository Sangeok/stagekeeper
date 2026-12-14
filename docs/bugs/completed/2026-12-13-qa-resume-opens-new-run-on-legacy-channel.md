---
status: "completed"
stage: null
resolution: "fixed"
severity: "medium"
created-at: "2026-12-13"
completed-at: "2026-12-13"
found-in: "d7b8dab0"
owners: []
related:
  - "docs/proposals/completed/2026-12-13-qa-submission-integrity.md"
  - "docs/architecture/qa-verifier.md"
  - "docs/architecture/protocol.md"
primary-area: "server/agent-next"
observed-environments:
  - "격리 macOS | 역할 HTTP 브리지와 MCP 처리기 | PostgreSQL 18.7 | qa-verifier"
fixed-by: ["https://github.com/Sangeok/stagekeeper/pull/674"]
conclusion-summary: "QA 재개 요청에 명시한 역할 실행 ID가 현재 열린 역할과 다르면 새 실행과 사용량 생성 전에 거부한다."
follow-up: []
---

# 구형 템플릿 채널에서 종료된 QA 역할을 지정한 조회가 새 실행을 만든다

## Summary

실패 또는 차단 보고를 마친 QA의 과거 실행 ID로 다시 읽으면 새 검증이 시작되면서 사용량이 늘 수 있다.
역할 브리지가 뒤늦게 응답을 거부해도 서버에 기록된 실행은 남는다.

## Symptom

특정 역할을 명시한 재개 요청은 해당 실행만 읽어야 한다. 종료된 역할을 명시해도 새 역할이 생기고
`wait/qa`가 `dispatch`로 바뀌었다. 사용자가 명시적으로 새 QA를 요청하지 않은 경우에도 발생했다.

## Reproduction

1. 템플릿 채널을 `legacy`, 파이프라인 형식을 `slots-v1`으로 설정한다.
2. QA 실패 또는 차단 결과를 등록하고 해당 보고 단계를 종료한다.
3. 같은 배정에서 종료된 QA의 `agentRunId`를 명시하고 결과 없는 `agent_next`를 보낸다.
4. 요청 전후의 역할·사용량·안내를 비교한다. 새 실행을 명시적으로 요청하는 정상 경로와 구분한다.

## Evidence

2026-12-13, `d7b8dab0` 격리 실험에서 과거 바인딩을 새 보고 전용 브리지에 주입했다.
실패·차단 각각에서 실행과 사용량은 1 → 2가 됐다. 브리지는 현재 단계가 검증 단계인 것을 보고
요청을 거부했다. 버전형 대조군과 인수 단계로 넘어간 통과 사례에서는 추가 쓰기가 없었다.
실제 자동 실행기가 이 요청을 보냈는지는 확인되지 않았다.

## Cause

`b7678a69`의 `src/server/agents/run-service.ts`에서 명시한 역할 실행 ID와 열린 실행의 일치를
버전형 채널에서만 확인했다. `src/server/agents/next.ts`는 결과와 열린 실행이 없으면 새 실행을 만들 수 있다.
이전 종료 receipt의 재전송은 이 경로를 통과하지 않아 종료 재호출 시험으로는 발견되지 않았다.

## Fix

[제출 무결성 제안](../../proposals/completed/2026-12-13-qa-submission-integrity.md)에 따라
채널에 관계없이 결과 없는 `agent_next`의 명시된 QA 실행 ID를 역할 생성 전에 확인한다.
사용자가 요청한 새 검증과 다른 역할의 기존 동작은 유지한다.

## Verification

- 구형·버전형 채널의 실패·차단에서 종료되거나 다른 역할 ID, 빈 ID, 알 수 없는 ID를
  지정하면 `stale`로 거부됐다. 전후 역할·단계·전환·사용량이 같았고 다음 안내는
  `wait/qa`였다. 구형 채널의 통과가 인수로 넘어간 뒤에도 과거 ID는 `stale`였고
  새 QA 실행과 사용량은 각각 0건이었다.
- 같은 열린 역할을 다시 조회하면 같은 단계를 받았다. 실행 ID 없이 명시적으로 다시
  시작하면 새 QA가 열리고 새 역할의 보고서는 별도로 저장됐다.
  [제출·재개 회귀 시험](../../../tests/server/integration/qa-report-integrity.test.ts)

## Resolution

위 회귀 기준을 확인하고 [PR #674](https://github.com/Sangeok/stagekeeper/pull/674)를
`c95355d7`로 `dev`에 병합해 종결했다. 실제 모델의 인계 중단은
[별도 검증 기록](./2026-12-15-codex-qa-report-handoff-does-not-finish.md)에서 추적한다.

## Review Checklist

- [x] 격리 실험과 실제 CI 관찰의 범위를 구분했다.
- [x] 관련 코드와 도입 시점, 회귀 조건을 적었다.
- [x] 인증 정보와 비공개 원문을 제외했다.
- [x] 회귀 시험 결과와 `dev` 병합을 확인했다.
