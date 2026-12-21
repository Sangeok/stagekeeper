---
status: "proposed"
date: "2026-12-13"
applies-to: ["prisma/schema.prisma","prisma/migrations","src/server/admin"]
decision-makers: ["repository maintainer"]
consulted: []
informed: []
supersedes: []
superseded-by: null
---

# 보드별 전환 조회에 단일 비고유 인덱스를 둔다

## Context and Problem Statement

[긴 기간 조회의 문제](../bugs/active/admin-long-period-reads-time-out.md)를 확인했다. 90일 집계에서 전환 기록을 수천 번 스캔했다. 보드별 완료·폐기 판정의 정확성을 유지하면서 같은 모양의 기존 조회도 개선해야 한다.

## Scope

보드 참조 필드의 기존 관계에 비고유 색인을 추가하고 격리된 합성 원장에서 확인한다. 원격 환경의 DDL·권한·출시와 기존 이력 수정은 포함하지 않는다.

## Decision Drivers

기존 호출과 숫자의 일치, 장기 조회의 응답 시간, 전환을 기록하는 고객 업무의 비용, 소유자 삭제와 복구의 영향을 함께 판단한다.

## Considered Options

보드 참조 한 열, 참조·유형·시각 세 열, 완료·폐기 쿼리를 집합 방식으로 재작성, 집계 캐시 및 시간 제한 연장을 비교했다. [외래 키와 색인](https://www.postgresql.org/docs/17/ddl-constraints.html)에서 구분한 대로 외래 키 자체로 참조하는 쪽에 색인이 생기지는 않는다.

## Decision Outcome

`TransitionEvent`의 `boardItemId` 한 열을 선택했다. 조회 대상의 시간 범위와 역할·주체·중복·소유 관계·미확인 처리에는 변경이 없다. [선정 실험](../proposals/active/admin-local-acceptance.md#90일-집계-시간-초과-보완)에서 단일·복합 후보의 계산 결과가 일치했고 단일 색인의 크기가 작았다.

### Acceptance

승인된 로컬 코드와 합성 시험에 한정한다. 운영 전 적용 방식과 잠금은 [CREATE INDEX](https://www.postgresql.org/docs/17/sql-createindex.html)를 기준으로 검토한다. 운영 승인은 별도다.

### Consequences

한 보드에 긴 이력이 몰리는 실제 분포에서 효과가 달라질 수 있다. 추가 공간, 전환 삽입·소유 관계 정리의 유지 비용과 일반 인덱스 생성 시 쓰기 대기를 검토해야 한다. 인덱스 존재만으로 성능을 보증하지 않는다.

### Confirmation

기존 53개 이후 새 이력과 빈 DB, PostgreSQL·PGlite, Prisma의 실제 스키마 검증, 동일 데이터와 비교 구간에서 서명된 요청과 계산값, 이전 실행 계획·쓰기 영향·삭제와 중복을 대조한다.

## Pros and Cons of the Options

복합 색인은 합성 실행에서 일부 더 빨랐지만 크기가 두 배 넘었다. 여러 소비자의 쿼리를 바꾸면 근거를 연결하는 계산의 회귀 범위가 커진다. 캐시와 제한 시간 연장은 반복 스캔을 해결하지 못하고 최신성이나 호출 대기를 악화시킬 수 있다. 실제 편중과 트래픽을 확인한 뒤 다시 검토한다.

## More Information

[복합 색인의 효용](https://www.postgresql.org/docs/17/indexes-multicolumn.html)과 [실행 계획·계측](https://www.postgresql.org/docs/17/sql-explain.html)을 참고한다.
