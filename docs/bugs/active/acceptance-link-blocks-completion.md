---
status: "active"
stage: "confirmed"
resolution: null
severity: "high"
created-at: "2026-12-13"
completed-at: null
found-in: "ec4d595eee72c6ee21cdc79a0a97669b747e16de 기반 로컬 변경"
owners: ["Sangeok"]
related: ["docs/proposals/active/admin-local-acceptance.md","docs/bugs/active/admin-accepted-run-missing-confirmation.md","docs/ADR/0030-acceptance-report-run-link.md"]
primary-area: "server/pipeline"
observed-environments: ["local | registered MCP tool | PostgreSQL 17.12 | synthetic project owner"]
fixed-by: []
conclusion-summary: null
follow-up: []
---

# 인수 연결 표가 잠기면 정상 회원의 인수 보고도 취소된다

## Summary

회원의 정상 인수에 붙이는 통계용 기록만 사용할 수 없을 때도 원래 업무의 결과를 보존해야 한다. [실행의 귀속 결정](../../ADR/0030-acceptance-report-run-link.md)과 달리 쓰기 잠금이 길어지면 같은 트랜잭션의 필수 업무가 모두 취소됐다.

## Symptom

인수 대상과 주체가 유효한 최종 보고를 제출했으나 정상 종료와 인수 시각, 보고가 남지 않았다. 잠금을 해제한 뒤 재시도하면 성공한다. 기존 공개 버전과 무관한 로컬 변경이며 업무가 막히므로 high로 정했다.

## Reproduction

격리한 합성 PostgreSQL과 별도 시험용 작업만 사용한다. [승인한 추가형 이력](../../proposals/active/admin-local-acceptance.md#선택적인-인수-기록과-원래-회원-업무의-대기)에서 보조 연결 표의 쓰기를 일시 막고 기존 MCP 등록 도구로 최종 보고를 제출한다. 보조 표만 잠긴 사실과 회원 요청의 완료·취소를 대조한다. 전용 실험을 운영이나 공유 서비스에 적용하지 않는다.

## Evidence

| 상태 | 응답과 저장 |
| --- | --- |
| 정상 | 35.1ms에 성공. 보고·보드 인수·종료·전환·보조 연결 각 1건, 진단 확인 |
| 쓰기 제한 1,701.6ms | 27.2ms 시점에 대상 표 쓰기 대기 확인. 해제 후 1,707.9ms에 성공 |
| 쓰기 제한 16,606.3ms | 16,657.1ms에 트랜잭션 만료 P2028. 필수 결과와 연결이 모두 0건 |
| 해제 후 같은 작업 재제출 | 17ms에 모든 결과 한 건씩 기록 |

초기 검증 전후 55개 전체 이력, 공개 응용 표 61개 및 권한 지문은 동일하다.

## Cause

`src/server/pipeline/board-service.ts`의 `recordAcceptanceLink`가 저장점을 사용해 즉각적인 DB 기록 오류를 격리했다. 하지만 보조 표에 쓸 때까지 기다리는 동안 15초의 프로젝트 처리 기한이 끝나면 같은 트랜잭션의 보고와 완료도 보존할 수 없다. 관리용 감사 저장의 대기 시간 제한은 회원의 본체 요청에 적용되지 않는다.

## Fix

[PostgreSQL의 잠금 규칙](https://www.postgresql.org/docs/17/sql-lock.html)을 기준으로 기존 저장점 안에서 보조 연결 표에 실제 삽입에서 필요한 잠금만 즉시 확인한다. 다른 정상 입력과 함께 쓸 수 있는 범위로 제한하고 충돌 시 보조 기록만 포기한다. 기존 계약이나 승인·결과 시각·시간 제한·DB 전체 설정과 권한은 유지한다. 회원 업무를 재전송하거나 귀속을 소급 생성하지 않는다.

## Verification

| 조건 | 방법 | 현재 결과 |
| --- | --- | --- |
| 보조 표의 충돌 | 잠금 해제 전에 필수 업무 완료, 연결 0, 진단 미확인 | 수정 전 대기·취소 재현. 수정 후 1,701.7ms와 16,602.4ms의 잠금에서 각각 25.3ms·23.5ms에 회원 업무 정상 완료, 연결 0건 |
| 정상·동시 쓰기 | 새 작업에서 연결 1건, 같은 강도 쓰기 잠금과 공존, 기존 AgentRun 경로 | 호환되는 다른 쓰기 잠금에서 연결 1건, 충돌 해제 후 새 작업 24.2ms에 연결 1건과 진단 확인 |
| 롤백·거부·보존 | 바깥 거래 롤백, 외래 키 거부·재개·중복·삭제와 전체 원장 | 대상 12건, 별도 서버 경계 46건 통과. 55개 이력·61개 표·권한 불변 |

[후속 통합 인수의 판정과 증거](../../test-reports/completed/2026-12-13-admin-integration.md#evidence-registry)에서 격리 자료의 재검증 결과를 확인할 수 있다.

## Resolution

기존 저장점 내부에 보조 표 쓰기를 위한 `ROW EXCLUSIVE MODE NOWAIT`를 적용했다. 새 회귀는 이전 실행에서 실제 대기를 확인하고 실패했으며 보완 후 통과했다. 정적 검사와 타입·서버 경계를 대조했다. 실제 필수 보고의 잠금이나 서비스 전체 시간에 대한 보증은 없다. 개발 브랜치 병합 전까지 활성으로 둔다.

## Review Checklist

- [x] 원래 업무와 보조 관계만의 충돌을 구분했다.
- [x] 동일 조건의 복구와 잠금 중 정상 처리, 55개 이력의 회귀를 확인한다.
