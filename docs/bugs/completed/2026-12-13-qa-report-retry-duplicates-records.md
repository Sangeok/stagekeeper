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
primary-area: "server/qa-report"
observed-environments:
  - "격리 macOS | 역할 HTTP 브리지와 MCP 처리기 | PostgreSQL 18.7 | qa-verifier"
fixed-by: ["https://github.com/Sangeok/stagekeeper/pull/674"]
conclusion-summary: "현재 열린 QA 실행의 동일한 제출은 원래 보고서를 반환하고, 상충하는 제출과 기존 중복 행에는 추가 보고나 이벤트를 기록하지 않는다."
follow-up: []
---

# 같은 QA 결과를 재전송하면 보고서와 전환 이벤트가 중복된다

## Summary

서버가 QA 보고서를 저장한 뒤 호출자가 응답을 잃으면 아직 열린 역할에서 같은 결과를 다시 보낼 수 있다.
같은 검증이 두 번 기록되며 다른 내용의 보고서도 추가될 수 있다.

## Symptom

같은 인계 결과라면 최초 등록을 확인할 수 있어야 한다. 실제로는 서로 다른 보고서 ID 두 개와
보고 이벤트 두 개가 생긴다. 역할 사용량은 그대로다. 보고 기록의 일관성에 영향을 준다.

## Reproduction

1. 격리 프로젝트의 현재 QA 역할을 보고 단계로 진행하고 인계할 파일을 커밋한다.
2. 정상 보고서 제출이 커밋된 직후 브리지 응답을 끊는다.
3. 같은 배정과 역할로 보고 단계를 다시 조회하고 다른 요청 ID로 같은 결과를 보낸다.
4. 같은 역할의 보고서 수와 해당 항목의 보고 이벤트를 센다. 두 연결에서 동시에 제출하는 경우도 대조한다.

## Evidence

2026-12-13, 기준 `d7b8dab0`의 별도 복사본에서 두 템플릿 채널과 세 판정 모두
보고서 수가 0 → 1 → 2로 늘었다. 다른 증거를 동시에 보낸 경우에도 두 요청이 모두 성공했다.
같은 관리형 시도와 호출 ID를 반복하면 기존 결과가 반환됐지만 호출 ID와 시도를 바꾸면
보고서가 세 건까지 생겼다. 실제 모델의 인계 중단에서 중복이 발생했다는 증거는 없다.

## Cause

`f0dd023e`의 `src/server/pipeline/board-query.ts`에서 QA 검증 후 새 보고서를 생성했다.
현재 `src/server/pipeline/board-service.ts`의 프로젝트 잠금은 동시 요청의 처리 순서를 정하지만
동일한 인계에 이미 결과가 있는지 확인하지 않았다. `ModelWriteReceipt`는 같은 시도·호출에만 적용된다.
기존 QA 판정 시험은 첫 제출과 인수 가능 여부를 확인한 뒤 역할을 닫아 전송 유실 구간을 지나쳤다.

## Fix

[제출 무결성 제안](../../proposals/completed/2026-12-13-qa-submission-integrity.md)에 따라
유효한 QA 제출을 프로젝트 트랜잭션에서 기존 보고와 비교한다. 같은 내용이면 원래 결과를
반환한다. 다른 내용이나 복수 행은 거부하고 과거 기록을 보존한다.
보고서 정정이 필요하면 명시적인 새 QA 실행을 사용한다.

## Verification

- 격리 PostgreSQL과 역할 HTTP 브리지에서 두 템플릿 채널의 통과·실패·차단 보고서를 저장한
  직후 HTTP 응답을 끊고 재전송했다. 여섯 조합 모두 원래 보고서 ID를 돌려줬고 보고서와
  전환 이벤트가 한 건씩 남았다.
- 두 연결의 동시 제출에서 같은 증거는 원래 결과를 공유했고, 다른 증거는 한 건만 저장됐다.
  과거 중복 두 건은 그대로 보존했다. 관리형 권한과 같은 시도·호출의 영수증 동작을 확인했고,
  서로 다른 시도·호출의 영수증 세 건에도 보고서는 한 건이었다.
- 회귀 시험은 재전송 전후 항목 수정 시각·역할·사용량을 대조했다. 조회의 무쓰기 검증은
  [제안서의 검증 결과](../../proposals/completed/2026-12-13-qa-submission-integrity.md#verification-results)에 남겼다.
  [제출·재개 회귀 시험](../../../tests/server/integration/qa-report-integrity.test.ts)

## Resolution

위 회귀 기준을 확인하고 [PR #674](https://github.com/Sangeok/stagekeeper/pull/674)를
`c95355d7`로 `dev`에 병합해 종결했다. 기존 중복 데이터는 보존하며 보고서를 바꿔야 할 때는
명시적 새 QA 실행을 사용한다.

## Review Checklist

- [x] 격리 실험과 실제 CI 관찰의 범위를 구분했다.
- [x] 관련 코드와 도입 시점, 회귀 조건을 적었다.
- [x] 인증 정보와 비공개 원문을 제외했다.
- [x] 회귀 시험 결과와 `dev` 병합을 확인했다.
