---
status: "active"
stage: "confirmed"
resolution: null
severity: "high"
created-at: "2026-12-13"
completed-at: null
found-in: "ec4d595eee72c6ee21cdc79a0a97669b747e16de 기반 어드민 연동 로컬 변경"
owners: ["Sangeok"]
related: ["docs/proposals/active/admin-local-acceptance.md", "docs/proposals/active/admin-period-dashboard.md", "docs/proposals/active/admin-pipeline-read.md", "docs/proposals/active/admin-usage-analytics.md"]
primary-area: "server/admin"
observed-environments: ["local | signed admin API | PostgreSQL 17.12 | aggregate reader"]
fixed-by: []
conclusion-summary: null
follow-up: []
---

# 긴 기간의 대시보드·분석·파이프라인 집계가 시간 내에 끝나지 않는다

## Summary

기간 종료 실행과 첫 실행 이후의 결과를 모으는 조회가 보드 전환 기록 전체를 수천 번 반복해 읽는다. 관리자가 허용된 90일과 직전 기간을 확인할 때 대시보드가 503이 되고 상세 집계도 기한을 넘었다. 합성 DB의 실행 계획까지 원인을 좁혔다.

## Symptom

- [요약 계약](../../proposals/active/admin-period-dashboard.md)은 1~90일을 지원한다. 허용된 권한과 기간이면 같은 시점의 합계와 현재값을 받을 수 있어야 한다.
- 최초 전체 집계의 90일과 직전 기간 요청은 9,595.31ms 후 빈 503이었다. 같은 기간에 분석 권한만 사용하면 55.48ms 후 200, 전체 권한으로 하루만 조회하면 143.45ms 후 200이었다. 첫 측정값은 운영 서비스의 시간 목표가 아니다.
- 별도 분석과 파이프라인 상세의 90일 요청도 검증 도구의 15초 대기 내에 끝나지 않았다. 실제 어드민의 8초 제한을 충족할 수 없으므로 긴 기간의 조회가 막힌다. 일자를 짧게 나누면 원래의 비율과 비교 조건을 유지하기 어렵다. 일부 짧은 기간의 대안이 있어 high로 분류한다.

## Reproduction

[격리 부하 제안](../../proposals/active/admin-local-acceptance.md)에 따라 로컬 전용 PostgreSQL의 53개 이력과 별도 운영자 인증으로 실행한다. 180일에 걸친 합성 계정 1,170개, 프로젝트 1,980개, 작업 실행 11,880개, 전환 31,680개, 단계 관측 23,760개와 별도 업무 자료를 넣었다. 새로 만든 부하 전용 환경 외에서 재현하지 않는다.

1. 새 프로덕션 빌드와 읽기 역할을 사용해 90일과 직전 90일의 서명된 대시보드 조회를 요청한다. 권한 한 개, 네 영역 전부와 짧은 기간의 응답을 비교한다.
2. 같은 기간의 분석, 실행 품질, 프로젝트, 결제, 운영을 각각 확인한다. 회원별 실행의 짧은 페이지도 별도로 확인한다.
3. 실제 집계의 읽기 SQL 세 개를 같은 데이터에서 `EXPLAIN (ANALYZE, BUFFERS)`로 대조한다. 결과의 범위와 서명·감사·기간 제한은 그대로 유지한다.

## Evidence

| 근거 | 위치 | 관찰 |
| --- | --- | --- |
| 대시보드의 90일 작업 부분 | `src/server/admin/dashboard-pipelines.ts`와 `pipeline-metrics-runs.ts`의 완료 판정 | 10,079.391ms, 공유 버퍼 적중 7,678,660회. TransitionEvent 전체 스캔 5,400회, 매번 평균 31,679행 제외 |
| 가입 후 결과 | `src/server/admin/usage-analytics-activation.ts`의 완료·인수 이전 집계 | 16,693.023ms, 버퍼 적중 13,038,451회. 같은 전환 원장 스캔 5,100회와 4,080회 |
| 상세 실행 품질 | `src/server/admin/pipeline-metrics-runs.ts`의 완료·폐기 판정 | 16,509.273ms, 버퍼 적중 15,298,334회. 각 5,400회 반복 |
| 제약과 저장 | `prisma/schema.prisma`의 TransitionEvent와 `src/server/admin/item-run-evidence.ts:10` | 실행마다 연결한 보드의 고정 전환과 기간을 확인한다. 관찰 시점에 보드 참조로 좁힐 인덱스가 없었다. |

## Cause

개별 실행에는 유효한 상관 조회를 큰 집계 안에서 실행 건별로 사용했다. 관찰한 세 실행 계획에서 실제 디스크 읽기와 임시 파일 읽기는 0이었고, 이미 메모리에 있는 전체 전환 기록을 다시 확인했다. 확인 대상은 미커밋 로컬 집계 구현이다. 개별 합성 자료에서는 날짜·권한·완료 판정을 검증했으나 수천 건이 같은 쿼리에서 처리될 때의 반복량을 측정하지 못했다. 별도 도입 커밋은 없다.

## Fix

[보드 참조 단일 색인](../../ADR/0029-transition-lookup-index.md)을 선택했다. 조회식과 시간 한도는 유지하고 54번째 추가 이력 한 건으로 반영했다. 같은 분포에서 애플리케이션, 사용자 권한과 고객 업무 자료를 유지했다.

## Verification

| 완료 조건 | 방법 | 현 상태 |
| --- | --- | --- |
| 90일과 직전 기간 조회 | 같은 표본·역할에 서명 요청을 다시 보내고 예상 합계와 비교 | 54번째 이력에서 어드민 20/20 성공, p50 187.87ms·p95 198.54ms |
| 중복과 이전 결과 보존 | 분석·실행·요약의 숫자와 역할별 미노출을 비교 | 권한별 독립 수치가 일치했고 동일시점 집계 90일 비교 20/20, 91일은 20회 모두 400 |
| 서비스 쓰기 영향 | 실제 조회 계획·동시 부하·회원·작업 영향과 이전 이력 불변 대조 | DB 지문 유지, 전환 추가 p50은 두 조건 모두 0.10ms. 동시 세션 2개에서 40/40과 일반 경로 유지 |

### 같은 55개 이력에서 재측정

색인 적용 이후 일부 긴 기간에서 다시 발생한 반복 조인을 [다섯 조회에 한정](../../proposals/active/admin-local-acceptance.md#반복-조인이-발생한-기간-조회의-범위-한정)해 완화했다. 실제 Prisma 바인딩과 18개 결과가 동일했다. 어드민 경유 90일·직전 p95는 변경 전 3회 1,624.31ms에서 변경 후 20회 253.52ms였다. 전자는 표본의 최댓값이다. 변경 후 중앙값은 247.85ms, 최대 271.11ms다. 두 세션 40건의 성공과 감사가 일치했다. PostgreSQL 재기동 이후 같은 90일·직전 본체 첫 조회 283.66ms, 추가 3회 최대 340.79ms를 확인했다. 운영체제 파일 캐시는 남았다. 54개 이력의 최초 결과와 섞지 않는다.

[후속 통합 인수의 판정과 증거](../../test-reports/completed/2026-12-13-admin-integration.md#evidence-registry)에서 격리 자료의 재검증 결과를 확인할 수 있다.

## Resolution

로컬 전용 PostgreSQL 315건과 별도 PGlite 54개 이력을 검증했다. 최초 90일 집계의 반복 전체 스캔은 보드별 탐색으로 줄었다. 어드민의 승인·감사 잠금 중 지연은 독립적인 결함으로 분리했다. 개발 브랜치 병합 전까지 활성으로 유지한다.

## Review Checklist

- [x] 기간·역할과 실제 오류를 대조했다.
- [x] 같은 전환 표의 반복 스캔을 확인했다.
- [x] 변경 후 범위와 비용, 통합 시험과 복구 기준을 대조한다.
