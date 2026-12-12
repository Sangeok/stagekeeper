---
status: "pending"
stage: "approved"
proposal-size: "standard"
created-at: "2026-12-13"
approved-by: "user"
approved-at: "2026-12-13"
approval-scope: "그룹 A. QA 중복 등록과 구형 재개 시 추가 사용량을 차단하고, 제출 상태를 변경 없이 확인하는 API를 구현·검증해 dev에 통합한다."
completed-at: null
verification-summary: null
closed-at: null
closed-by: null
closed-reason: null
owners: []
related:
  - "docs/bugs/active/qa-report-retry-duplicates-records.md"
  - "docs/bugs/active/qa-resume-opens-new-run-on-legacy-channel.md"
  - "docs/bugs/active/codex-qa-report-handoff-does-not-finish.md"
  - "docs/architecture/qa-verifier.md"
  - "docs/architecture/protocol.md"
---

# QA 보고서 재제출과 인계 상태 확인

## Summary

보고서를 저장한 직후 응답을 잃어도 같은 QA 역할에 한 건만 남긴다. 과거 실행을 명시한
조회가 다른 역할을 만들지 못하게 하고, 제출과 역할 종료를 따로 관찰하는 경로를 제공한다.

## Goal

- 같은 요청의 결과를 재사용하고 다른 증거는 충돌로 처리한다.
- 종료한 역할을 과거 ID로 다시 열어 사용량을 늘리는 경로를 차단한다.
- 역할 생성이나 단계 전진 없이 현재 항목에 연결된 QA 보고 상태를 확인한다.

## Proposal Size

서버와 MCP 조회 계약을 다루는 standard 변경이다.

## Current State

`d7b8dab0` 격리 DB에서 같은 결과를 재전송하거나 동시에 제출하면 보고서와 전환 이벤트가 각각
두 건 생겼다. 관리형 영수증의 중복 방지 범위는 같은 시도와 같은 호출이다. 구형 템플릿 채널은
과거 QA 역할 ID를 보내도 새 역할을 열 수 있었다. `pipeline_next`는 실행을 전진시킬 수 있고
`agent_next`는 새 역할을 만들 수 있어 단순 제출 확인에 사용할 수 없다.

## Scope

기존 보고서 데이터는 변경하지 않는다. 일반 보고, 인수, 명시적인 새 QA 재시도와 다른 역할의 동작은 유지한다.
모델 재호출, 시간 제한 변경, 자동 인계 재개, 운영 DB 변경과 배포는 제외한다.

## Proposal

1. 기존 소유권·가용성·현재 배정·구현 대상·판정 검사를 유지한다. 기존 프로젝트 쓰기 트랜잭션에서
   열린 QA 역할 실행의 저장 결과를 확인한다. 이미 한 건이 있고 보드·역할·경로·보고서 커밋과
   정규화한 QA 내용이 모두 같으면 원래 결과를 반환한다. 다른 내용과 복수 행은 거부하고 원본을 보존한다.
   다른 실행의 보고서는 별개다. 클라이언트의 파일·해시 검증은 계속 적용한다.
2. 템플릿 채널에 관계없이 QA 인계가 실행 ID를 명시하면 같은 열린 역할에만 연결한다.
   일치하지 않으면 새 역할·단계·사용량 생성 전에 거부한다. 명시적으로 새 QA를 시작하는 기존 경로는 유지한다.
3. 기존 `board_get`에 선택 입력 `qaSubmission`을 추가한다. 항목 key, QA 역할 실행 ID와
   파이프라인 entry를 함께 대조한다. 지정한 경우에만 상태를 담은 별도 응답을 반환한다.
   미제출·등록 후 미종료·등록과 역할 종료·충돌·오래되거나 확인할 수 없는 배정을 구분한다.
   등록이나 종료가 곧 항목 인수를 의미하지 않는다. 일치 여부가 불명확하면 제출 가능으로 추정하지 않는다.
   상태는 저장 사실을 나타내며 재전송 허가가 아니다. 일반 호출 응답은 보존한다.

## Affected Files

- `src/server/pipeline/board-service.ts`, QA 조회 모듈과 공개 진입점
- `src/server/agents/run-service.ts`
- `src/server/mcp/tools.ts`, `src/server/mcp/deps.ts`
- 담당 서버 시험과 `tests/server/integration/`, 동작 규약과 버그 기록

## Safety Analysis

인증·프로젝트 범위·사용 가능 여부·요청 한도는 유지한다. 정상적인 인증·요청 집계는 계속 수행한다.
조회는 일관된 스냅샷에서 도메인 데이터를 읽기만 하며 보고서 원문·시나리오·인증 정보는 반환하지 않는다.
관리형 권한 만료·재전송·정산 제약과 기존 실행이 닫힌 뒤의 쓰기 거부를 유지한다.
구형 입력이 과거 역할을 명시한 경우 실행을 임의 대체하지 않는다.

## Approval

위 범위 밖의 자동 복구와 신규 비용 발생 실험은 별도 결정으로 남긴다.

## Execution Plan

수정 전 실패를 기록한 뒤 제출 및 재개 보호와 조회를 독립적으로 구현하고 통합한다.
관찰 결과와 실제 DB 상태를 대조한 후 dev 대상 PR에서 검증한다.

## Verification Plan

- 실제 PostgreSQL에서 두 연결·응답 유실·상이한 증거·기존 중복·다른 시도와 호출을 대조한다.
- 구형 및 버전형 채널에서 종료된 실패·차단의 재개 거부, 정상 재조회와 명시적 재시도, 사용량 불변을 확인한다.
- 미제출부터 저장·종료·단계 전진까지 조회를 반복해 실행·기한·보드·역할·사용량·이벤트가 바뀌지 않음을 확인한다.
  다른 사용자·프로젝트·항목·과거 배정·잘못된 입력과 일반 호출 호환성도 확인한다.
- 저장소의 구조 검사, 전체 검사, 타입·빌드와 CI를 실행한다.

## Verification Results

구현 전 격리 대조에서는 실행별 기존 행을 비교하는 후보로 중복을 막았다. 제품 검증 결과는 별도로 남긴다.

## Risks and Rollback

중복된 과거 행을 자동 삭제하지 않는다. 같은 실행의 증거를 바꾸려면 기존의 명시적 재검증 흐름을 사용한다.
상태를 알 수 없으면 자동으로 새 제출을 하지 않는다. 롤백 시 조회 소비자를 먼저 중지하고
기존 실행의 중복 보호를 해제할 때는 재전송을 보류한다.

## Completion or Closure Notes

QA 보고서 제출 경계와 실제 모델이 중단되는 문제는 구분해서 판정한다.

## Review Checklist

- [x] 기존 권한과 변경 범위, 거부 조건을 명시했다.
- [x] 실제 DB와 공개 도구 경계의 검증 조건을 정했다.
- [ ] 제품 검증과 잔여 범위를 기록한다.
