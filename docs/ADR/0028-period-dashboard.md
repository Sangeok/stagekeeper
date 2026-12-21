---
status: "proposed"
date: "2026-12-13"
applies-to: ["src/server/admin","tests/server/integration"]
decision-makers: ["repository maintainer"]
consulted: []
informed: []
supersedes: []
superseded-by: null
---

# 종합 집계에서 시각과 원천을 고정하고 허용한 항목만 보낸다

## Context and Problem Statement

관리자의 첫 실행률, 작업 실행과 금액을 따로 읽으면 권한과 조회 시점이 다를 수 있다. 여러 전체 상세 응답을 브라우저로 옮기는 경우 한 화면에서 사용하지 않는 자료도 포함된다. [조회 제안](../proposals/active/admin-period-dashboard.md)에 따라 기간과 시점 자료를 분리한다.

## Scope

관리자 서명 경로, 기존 합성 환경과 관리자 시험에 한정한다. 실제 데이터·공개용 분석 서비스·신규 수집·회원별 접근은 제외한다.

## Decision Drivers

같은 권한 조합과 한 조회 시각, 동일한 날짜 경계와 분모, 사용자 식별자 비노출, 미측정·관찰 중·실제 0과 다른 시점의 구분을 우선한다.

## Considered Options

화면이 상세 응답을 모으는 방법, 각자 집계한 장기 요약을 따로 저장하는 방법과 본체의 한 요청에서 필요한 항목만 전달하는 방법을 비교했다.

## Decision Outcome

분석 권한이 있는 세션에서 한 번의 반복 가능 읽기와 기준 시각을 사용한다. 추가 권한별로 허용한 집계만 계산한다. 회원·프로젝트와 실행, 계약, 관측의 기존 표현을 재사용한다. 비교는 같은 길이의 마감된 날짜에 한하며 현재 상태의 과거 값은 추정하지 않는다.

### Acceptance

합성 자료를 사용한 로컬 검증만 위임받았다. 권한 확대, 실제 배포와 운영 자료 사용은 승인 범위에 없다.

### Consequences

기존 API의 계산 규칙을 공용으로 사용하고 요청 단위 감사와 시간 제한을 유지한다. 현재 상태 조회가 느려지면 별도로 측정하고 실제 병목만 줄인다. 실제 동기화가 없는 결제·운영 지표는 의미를 설명한다.

### Confirmation

교차 권한과 원천별 결과, 기간과 날짜 길이·부분 날짜, 잘못된 입력·감사 실패·미승인 자료·기록 불변 및 실제 로컬 성능을 검증한다.

## Pros and Cons of the Options

상세 응답 병합은 구현 경로가 짧아도 시각과 원천이 다를 수 있다. 중간 자료 저장은 회수와 삭제를 늦출 수 있다. 별도 집계 경로는 권한과 기준을 맞추지만 한 번의 장애가 전체 응답에 영향을 줄 수 있다.

## More Information

[사용 분석](../proposals/active/admin-usage-analytics.md), [실행 집계](../proposals/active/admin-pipeline-read.md), [결제](../proposals/active/admin-billing-evidence.md), [관측](../proposals/active/admin-service-operations.md)을 전제로 한다.
