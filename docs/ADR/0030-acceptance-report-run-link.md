---
status: "proposed"
date: "2026-12-13"
applies-to: ["src/server/pipeline","src/server/admin","prisma/schema.prisma","prisma/migrations"]
decision-makers: ["repository maintainer"]
consulted: []
informed: []
supersedes: []
superseded-by: null
---

# 실제 인수 트랜잭션에서 보고와 종료 실행을 연결한다

## Context and Problem Statement

[통합 인수에서 확인한 누락](../bugs/active/admin-accepted-run-missing-confirmation.md)처럼 최종 보고는 별도 AgentRun이 없어도 허용된다. 과거 보드의 상태로 어느 실행이 완료됐는지 인위적으로 연결할 수 없다.

## Scope

같은 보드의 열린 최종 인수 단계에서 주 실행자가 제출한 보고와 당시 종료한 실행의 관계만 보강한다. 기존 보고와 에이전트 연결, 입력과 출력 필드, 플러그인 버전·지시·권한은 유지한다. 운영 DB 반영은 별도다.

## Decision Drivers

고객이 완료한 사실과 보고의 귀속이 맞아야 한다. 별도 시도나 가짜 보고와 원문을 만들지 않는다. 연결 오류가 사용자의 실제 업무를 방해하거나 생성한 사실이 없는 성공을 주장하지 않아야 한다.

## Considered Options

가장 가까운 시각으로 추정, 새 에이전트 수행을 강제로 생성, 기존 출력에 링크 필드를 직접 추가, 서버에서 확인한 보조 관계만 별도 보존하는 방식을 비교했다.

## Decision Outcome

[인수 연결 계획](../proposals/active/admin-local-acceptance.md#인수-보고의-실제-실행-연결)에 따라 보고와 종료 실행의 두 참조 및 확인한 종료 시각만 기록한다. 동일한 실행 ID가 다시 열려 종료 시점이 달라진 경우를 분리한다. 기존 AgentRun 경로와 명시적인 관계의 합집합을 정의하고 실행마다 한 번만 센다.

### Acceptance

합성 본체의 신규 업무에 적용하고 이전 미연결 자료를 그대로 유지한다. 감독할 수 없는 이전 기록의 소급 추정은 허용하지 않는다.

### Consequences

최종 인수 제출의 일부 경로에 제한된 쓰기가 생긴다. 원천 기록을 제거하면 관계도 제거한다. 기존 산출물과 원본 보고는 유지한다. 보완 기록만 실패하면 원래 인수는 보호하고 해당 결과는 확인할 수 없는 상태로 남는다.

### Confirmation

기존과 신규 호출·원장·개별 및 기간, 다른 보드·재개, 거절·성공·저장 실패와 삭제 전파를 실제 합성 PostgreSQL에서 대조한다. 기존 출력에 내부 식별자가 추가되지 않아야 한다.

## Pros and Cons of the Options

보드에 남은 최근 시각은 새로운 실행과 과거 보고가 섞일 수 있다. 임의로 에이전트 수행을 만들면 시도·시간·이벤트 수가 변한다. 별도 관계는 이전 출력과 스키마 호환 범위를 좁게 보존할 수 있지만 참조와 종료 시점의 검증이 필요하다.

## More Information

[PostgreSQL 트랜잭션 저장점](https://www.postgresql.org/docs/17/sql-savepoint.html)과 [파이프라인 조회](../proposals/active/admin-pipeline-read.md)를 따른다.
