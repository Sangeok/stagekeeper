---
status: "active"
stage: "confirmed"
resolution: null
severity: "medium"
created-at: "2026-12-13"
completed-at: null
found-in: "ec4d595eee72c6ee21cdc79a0a97669b747e16de 기반 관리자 인수 로컬 변경"
owners: ["Sangeok"]
related: ["docs/proposals/active/admin-local-acceptance.md"]
primary-area: "server/admin"
observed-environments: ["local | signed admin API | PostgreSQL 17.12 | aggregate reader"]
fixed-by: []
conclusion-summary: null
follow-up: []
---

# 감사 저장의 잠금이 풀릴 때까지 관리자 조회 실패가 늦어진다

## Summary

이미 대기 중인 DB 문장은 7.5초 트랜잭션 설정만으로 대기 중단이 보장되지 않았다. 관리자 조회의 응답이 늦어지지만 실제 정보는 반환되지 않았다.

## Symptom

현재 요청의 필수 감사가 불가능한 경우 자료를 반환하지 않고 어드민의 8초 요청 제한 전에 실패를 전달하는 것이 목표다. 시험에서 8초가 지나서도 본체는 감사 테이블 잠금에 대기했다. 서비스가 복구되면 다시 성공하지만 대기 중 조회가 자원을 붙잡아 medium으로 분류했다.

## Reproduction

합성 시험 DB와 별도 관리 세션에서 감사 테이블의 배타 잠금을 유지하고 정상 서명된 기간 집계 요청을 보낸다. 응답 본문·지연과 인증 처리용 nonce 및 감사 수, 일반 회원의 요청을 확인한다. 해제 이후 새 요청을 보낸다.

## Evidence

| 근거 | 위치 | 확인한 결과 |
| --- | --- | --- |
| 실제 서명 요청 | 10.3 격리 부하, 감사 잠금 유지 8,402.08ms | 8,407.70ms 후 빈 503과 캐시 금지, 임시 인증·감사 각 0건 |
| 격리와 복구 | 같은 환경의 일반 사용자 경로 6종과 해제 후 새 요청 | 일반 경로는 허용·거절 기대 상태, 관리자 복구는 166.97ms·200과 각 한 건 |
| 실행 경계 | `src/server/admin/handler.ts`의 요청 트랜잭션 | 조회 후 필수 감사 저장과 한 트랜잭션이며 7,500ms를 Prisma에 전달했다. |

## Cause

로컬 변경으로 도입된 읽기 경로에서 DB 자체의 잠금 대기를 별도로 제한하지 않았다. 기존 시험은 감사 쓰기 자체가 거절될 때 롤백을 확인했지만 오랜 잠금 중에 HTTP가 실제로 끝나는 시점은 보지 않았다. 임의의 모든 응답 지연의 원인으로 확대 해석하지 않는다.

## Fix

[한정된 조회 잠금 제한](../../proposals/active/admin-local-acceptance.md#관리자-조회의-잠금-대기-제한)을 사용한다. 데이터베이스 전역 설정과 기존 승인 업무를 바꾸지 않는다.

## Verification

| 확인할 조건 | 방법 | 현재 결과 |
| --- | --- | --- |
| 대기 중 실패 | 잠금을 유지한 상태와 해제 후 HTTP·감사를 대조 | 보완 전 8,407.70ms, 수정 후 잠금 중 1,556.21ms에 본문 없는 503. 롤백 후 복구 200과 이미 소비한 서명 재전송 403 |
| 권한·설정 및 원장 | 일반 세션·다른 연결·엄격한 기존 설정을 비교 | 0·5초·250ms와 연결 재사용, 감사 및 nonce 폐기, 일반 회원 경로 및 로그인 처리 검증. 최신 PostgreSQL 326건에 포함됨 |

55개 이력과 후속 기간 조회 최적화를 같이 적용한 부하 DB에서도 1,583.94ms에 빈 503이 돌아왔다. 잠금 해제 후 새 요청은 83.33ms에 성공했다. 실패 시 기록 0건, 정상 뒤 각 한 건과 재전송 403이 유지됐다.

[후속 통합 인수의 판정과 증거](../../test-reports/completed/2026-12-13-admin-integration.md#evidence-registry)에서 격리 자료의 재검증 결과를 확인할 수 있다.

## Resolution

반복 가능 읽기의 트랜잭션 지역 잠금 대기에만 1,500ms 이하를 적용했다. 짧은 설정은 유지했다. 실제 개별 잠금 시간을 전체 API에서의 절대 완료 기한으로 해석하지 않는다. 로컬 검증을 통과했으며 개발 브랜치 병합 전까지 활성으로 둔다.

## Review Checklist

- [x] 지연 응답과 원장 롤백을 확인했다.
- [x] 수정 후 실제 잠금·해제 전후를 대조한다.
