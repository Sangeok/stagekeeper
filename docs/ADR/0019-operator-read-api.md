---
status: "proposed"
date: "2026-12-12"
applies-to: ["src/server/admin", "src/app/api/admin", "prisma/schema.prisma"]
decision-makers: ["repository maintainer"]
consulted: []
informed: []
supersedes: []
superseded-by: null
---

# 운영자와 서비스 신원을 분리한 회원 조회 경계

## Context and Problem Statement

일반 회원 세션이나 프로젝트 소유권으로 고객 지원용 회원 검색을 허용할 수 없다. 조회 중 권한 회수와 감사 실패도 처리해야 한다.

## Scope

운영자 등록과 인증, 접근 범위, 회원 목록과 기본 상세, 사유가 필요한 주요 단계 조회에 한정한다.

## Decision Drivers

고객 데이터는 본체가 소유한다. 별도 운영 화면에 DB 연결 자격을 전달하지 않고, 등록하지 않은 운영자는 기본 거부한다.

## Considered Options

일반 로그인 재사용, 어드민의 DB 직접 조회, 본체의 별도 API를 비교했다.

## Decision Outcome

로컬 구현은 본체의 전용 API를 사용한다. Ed25519 서명으로 서비스 출처와 요청의 환경·시각·ID를 확인한다. 운영자는 등록 원본과 두 번째 인증을 거쳐 발급한 짧은 유휴 기간의 세션으로 확인한다. 현재 권한을 다시 검사하고, 민감 조회는 목적 코드를 요구한다. 감사 저장이 실패하면 조회 응답도 차단한다.

### Acceptance

격리된 데이터에만 적용했다. 실제 운영 개방은 별도 검토 대상이다.

### Consequences

일반 회원 테이블을 바꾸지 않고 운영자, 세션, 요청 중복 검사와 감사 기록을 별도 테이블에 저장한다. 등록·회수와 키·감사 보관 정책 관리가 추가된다. 이상이 확인되면 전용 경로를 닫고 세션을 회수한다. 기존 회원 데이터는 유지한다.

### Confirmation

운영자 생성·로그인, 권한 분리, OTP 재사용, 감사 실패, 회수와 만료를 격리 PostgreSQL에서 확인한다.

## Pros and Cons of the Options

일반 로그인을 재사용하면 가입 기록이 달라진다. 별도 DB 조회는 본체의 판정과 분리된다. 전용 API는 통신을 추가하지만 사용자와 운영자의 책임을 분리하고 조회 필드를 제한할 수 있다.

## More Information

[구현 계획](../proposals/active/admin-member-read.md) · [서버 경계](../architecture/server.md)

## Review Checklist

- [x] 회원 조회 응답에 작업 원문과 인증 비밀값을 넣지 않는다.
- [x] 일반 사용자 세션과 관리자 세션을 분리한다.
- [ ] 운영 등록, 자격 복구·교체와 감사를 검토한다.
