---
status: "proposed"
date: "2026-12-13"
applies-to: ["prisma/schema.prisma","src/server/admin","src/server/auth","src/server/tokens","src/server/projects"]
decision-makers: ["repository maintainer"]
consulted: []
informed: []
supersedes: []
superseded-by: null
---

# 회원의 세션 무효화와 수동 플랜 조정을 본체에서 확정한다

## Context and Problem Statement

[운영자 승인](0023-operator-change-authorization.md)만으로 기기·웹 자격 또는 구독 원장의 일관성을 확보할 수 없다. 기기 연결 요청은 미수령 상태가 있고 실행기 자격은 상위 기기를 따른다. 프로젝트 선택과 구독은 기존 가용성 서비스에서 함께 처리한다.

## Scope

[회원 조치의 격리 검증](../proposals/active/admin-protected-changes.md#7b-회원의-접속-권한과-수동-플랜)에 한한다. 실제 회원 작업이나 실행 중인 프로세스 종료, 청구·결제사 조작은 수행하지 않는다.

## Decision Drivers

처리 전후 상태가 명확해야 하고 동시에 수령한 자격, 단일 기기와 웹 세션, 구독 제공자와 가용성 선택·기존 사용량의 관계를 검증해야 한다.

## Considered Options

쿠키 만료를 기다리는 방식, 모든 JWT를 저장하는 방식, 계정별 세션 버전을 사용하는 방식을 비교했다. 관리자 전용 플랜 변경과 기존 가용성 서비스 재사용도 비교했다.

## Decision Outcome

서버는 로그인 당시의 버전을 기억하고 이후 세션 갱신 시 승격하지 않는다. 전체 종료는 저장 버전 증가와 유효한 기기·실행기 및 미수령 승인 폐기를 같은 변경에 포함한다. 개별 해제는 선택한 기기 경계에만 적용한다. 기존 구독 동기화와 같은 가용성 결정과 쓰기를 한 트랜잭션에 주입한다. 수동 계정도 최신 빈 결제 대조 증거가 있을 때만 변경할 수 있고 이전 선택과 새 선택을 확인한다.

### Acceptance

로컬 합성 시험 범위다. 실제 정책·통지·복구·운영 적용이나 배포 승인을 대신하지 않는다.

### Consequences

웹 로그인과 승인 경계에서 서버 버전 대조가 필요하다. 기존 무버전 자격은 첫 회수 전까지만 쓸 수 있다. 계정별 조치 버전으로 같은 상태로 복귀한 뒤의 미리보기도 차단한다. 최신 결제 증거가 없는 회원은 변경할 수 없다.

### Confirmation

이전·현재 JWT와 승인·수령의 동시 처리, 기기·파생 자격의 접근, 기존 프로젝트 선택 변경과 수동·결제 구독 분리, 감사 실패의 원자성을 확인한다.

## Pros and Cons of the Options

단순 쿠키 만료는 다른 기기의 접근을 남긴다. 전체 JWT 원장 관리의 수집·정리 비용에 비해 회원 단위 버전은 전체 종료에 충분하다. 프로젝트 선택 로직을 복제하면 실제 플랜 처리와 미리보기의 기준이 달라질 수 있다.

## More Information

[Auth.js 세션 전략](https://authjs.dev/concepts/session-strategies) · [로그인과 세션 갱신](https://authjs.dev/reference/core#jwt) · [PostgreSQL 행 잠금](https://www.postgresql.org/docs/17/explicit-locking.html).
