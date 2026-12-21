---
status: "active"
stage: "confirmed"
resolution: null
severity: "medium"
created-at: "2026-12-13"
completed-at: null
found-in: "ec4d595eee72c6ee21cdc79a0a97669b747e16de 기반 로컬 작업과 59ae0e4d 통합 후보"
owners: ["Sangeok"]
related: ["docs/proposals/active/admin-local-acceptance.md","docs/proposals/active/admin-service-operations.md"]
primary-area: "tests/server/integration"
observed-environments: ["local | PostgreSQL 17.12 | Node.js"]
fixed-by: []
conclusion-summary: null
follow-up: []
---

# 운영 지표 시험이 DB 이름 대신 같은 이름의 사용자를 변경한다

## Summary

운영 지표의 실제 접속 대상과 설정을 다르게 만드는 시험에서 역할 이름이 데이터베이스 이름과 같으면 설정 대상이 그대로였다.

## Symptom

운영 지표 응답의 보류와 자료 비노출을 확인하는 조건이 실패한다. 접근 범위를 벗어난 실제 자료나 외부 통신은 없었다.

## Reproduction

별도 PostgreSQL의 허용된 합성 DB와 같은 이름의 역할로 전용 시험을 실행한다. 일반 주소에서 사용자명과 데이터베이스 이름을 같게 둔다. 운영 지표의 서명된 요청에서 등록되지 않은 이름 또는 실제 연결과 다른 시험 DB 이름만 설정한 경우를 확인한다.

## Evidence

기존 `tests/server/integration/admin-operations.test.ts`의 서명된 운영 조회 시험에서 167번째 줄의 상태 비교가 실패했다. 348건 중 347건이 성공하고 1건이 실패했다. 실제 DB 이름을 반환하는 쿼리의 대상과 두 대체 주소의 경로가 같았다. 실제 연결값은 기록하지 않는다.

## Cause

설정 문자열의 첫 번째 일치 항목만 치환했다. 사용자명 앞에도 슬래시가 있어서 이름이 같으면 경로보다 먼저 바뀐다. 의도한 대상 불일치를 만들지 못했다.

## Fix

[로컬 인수](../../proposals/active/admin-local-acceptance.md)와 [운영 지표](../../proposals/active/admin-service-operations.md)의 현재 계약을 유지한다. 변경 대상은 이 시험 파일에서 대체 주소를 만드는 부분과 그 검증이다. URL 객체의 경로만 설정하고 원래 사용자 및 연결 대상의 다른 부분을 보존한다. 합성 동명 표본으로 경로만 바뀌는지 확인한다. 접속 원문을 실패 메시지에 넣지 않는다. 기존 보류 상태와 빈 자료 단언, 쿼리·조각 및 호스트 변경 거부 검사를 그대로 둔다.

## Verification

수정 전과 같은 이름의 합성 역할 및 DB, 둘의 이름이 다른 경우를 모두 확인한다. 원래의 실패 조건, 시험 입력의 무결성, 정상·보류·권한 거부·감사의 결과를 함께 비교한다. 시험을 건너뛰거나 제품·설정·검사 강도를 바꾸지 않는다.

## Resolution

로컬 검증과 개발 브랜치 병합을 분리한다. 개발 브랜치에 병합한 뒤 검증 결과를 대조할 때까지 활성으로 유지한다.

## Review Checklist

- [x] 시험의 주소와 실제 접속 DB가 의도와 달리 그대로인 조건을 확인했다.
- [x] 과거 이력 및 제품 런타임을 보존하고 동일한 시험 판정을 적용한다.
