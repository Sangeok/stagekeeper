---
status: "active"
stage: "confirmed"
resolution: null
severity: "medium"
created-at: "2026-12-13"
completed-at: null
found-in: "1a83ce507ed5ae92c8569b78fb9591ad7d26fa78 기반 통합"
owners: ["Sangeok"]
related: ["docs/proposals/active/admin-local-acceptance.md"]
primary-area: "prisma/schema"
observed-environments: ["local | PostgreSQL 17.12 | Prisma 7.10.1"]
fixed-by: []
conclusion-summary: null
follow-up: []
---

# 초기화권의 ID 기본값을 Prisma가 서로 다른 식으로 판단한다

## Summary

초기화권을 포함한 운영자 API 검증에서 설치 경로가 다른 데이터베이스의 객체가 서로 일치해도 Prisma가 ID 기본값에 한 건의 차이를 보고했다.

## Symptom

마이그레이션 적용과 상태 확인은 성공한다. 이력의 최종 상태와 스키마 선언을 비교하면 초기화권 ID의 기본값 변경을 제시한다.

## Reproduction

PostgreSQL 17.12 합성 시험 환경 세 곳에서 최초 43개 적용 후 56개로 갱신하는 경우, 초기화권을 포함한 44개에서 56개로 갱신하는 경우, 빈 DB에 56개를 적용하는 경우를 대조한다. 실제 객체·이력 및 Prisma가 스키마에서 읽은 기본값을 비교한다.

## Evidence

세 경우의 PostgreSQL 카탈로그가 같은데도 Prisma의 차이 검사 종료 코드는 모두 2였다. 차이는 `UsageResetPass.id`의 생성 식 한 개다. 신규 회원의 지급이나 기존 사용 이력 손실은 이 차이에서 확인되지 않았다.

## Cause

DB가 반환하는 식에서는 `gen_random_uuid()` 함수를 한 쌍의 괄호로 감싸고 그 결과를 text로 변환한다. 기존 Prisma 선언에는 함수 바깥쪽 괄호가 없다. 표현이 다르므로 비교기가 기본값 변경으로 표시했다.

## Fix

[통합 인수](../../proposals/active/admin-local-acceptance.md)에서 Prisma의 해당 기본값 문자열만 DB가 반환하는 형태에 맞춘다. 기존 SQL·형식·지급 기준과 저장된 값을 수정하거나 DB에 재적용하지 않는다.

## Verification

세 경로의 스키마 차이가 모두 없어야 한다. 기존 마이그레이션의 체크섬, 최초 지급·재실행 시 수량, 기존 소진 상태와 인수 이력을 비교한다. 수정 전후의 SQL 차이 출력은 실행하지 않는다.

## Resolution

개발 브랜치에 병합한 뒤 외부 검증을 대조하기 전까지 활성으로 둔다.

## Review Checklist

- [x] 같은 DB 객체가 단일 표현 차이로 표시되는 현상을 재현했다.
- [x] 스키마 선언에만 수정을 한정했다.
