---
status: "proposed"
date: "2026-12-13"
applies-to: ["src/server/operations","src/server/admin","prisma/schema.prisma","src/app/api/service-guidance","src/fsd"]
decision-makers: ["repository maintainer"]
consulted: []
informed: []
supersedes: []
superseded-by: null
---

# 공지와 표시 설정의 승인, 회원용 읽기와 서비스 이용을 분리한다

## Context and Problem Statement

[운영 관측](0022-aggregated-service-signals.md)은 서버 장애와 시험 경보의 원장이다. 고객용 안내의 노출 시각과 중단 및 게시 권한을 미리 결정하지 않으면 장애 판정과 회원의 실제 접근이 달라진다.

## Scope

[격리된 관리 변경](../proposals/active/admin-protected-changes.md)만 다룬다. 일반 서비스의 실제 회원·운영 도메인과 유료 동작, 외부 발송과 자동 배포는 포함하지 않는다.

## Decision Drivers

현재 효력이 있는 공지를 사용자의 업무 가까이에 표시한다. 공지나 설정 조회에 실패해도 기존 서비스와 인증·구독·기기 관리 절차를 유지한다. 승인한 동작은 전후 상태와 담당자, 확인 목적과 결과를 재검증할 수 있어야 한다.

## Considered Options

감시 이벤트를 바로 공지로 쓰는 방식, 주기적인 외부 배포로 문구를 교체하는 방식, 본체에 유효기간이 있는 일정과 한정된 두 설정을 두는 방식을 비교했다.

## Decision Outcome

프로젝트 목록과 연결된 기기 화면의 일정만 지원한다. 같은 화면에 겹치는 시간은 등록을 막고 시작 전 취소와 시작한 이후 조기 종료를 구분한다. 표시 권한이 없는 계정·주소에는 결과를 보내지 않는다. 관리자 동작은 [미리보기와 작업 승인](0023-operator-change-authorization.md)의 원본 검증과 재인증·중복 방지·감사 범위를 사용한다. 고객 요청은 본체가 직접 읽어 화면과 시각에 유효한 내용만 반환한다.

새 설정은 프로젝트 시작 문서 링크와 앞으로 등록하는 점검 안내의 사전 노출 간격 두 가지다. 이미 예약된 점검은 해당 등록 시각의 적용 간격을 유지한다. 복원은 마지막 상태를 다시 판정하고 별도 이력으로 남긴다.

### Acceptance

전용 합성 운영자와 고객만 사용하는 로컬 검증에 한정한다. 실제 고객 공지·서비스 중단이나 자격별 실험을 허용하지 않는다.

### Consequences

고객용 표시가 활성화된 경우에만 별도 읽기 요청이 생긴다. 열려 있는 화면이 변화를 즉시 전달받는다고 보장하지 않는다. 기한과 취소의 판정은 DB 시각을 사용하고 표시의 기준을 신뢰할 수 없으면 기존 페이지를 유지한다.

### Confirmation

예약·시작·노출·만료 경계와 충돌, 앞선 설정의 고정과 복원, 숨긴 페이지와 초점 복귀, 운영 도구 장애와 사용자 동작, 권한·인증·이력·중복 및 잘못된 값 차단을 확인한다.

## Pros and Cons of the Options

운영 수신과 고객 표시의 책임 분리는 문안 검토와 일정 관리가 따로 필요하다. 담당자의 확인 없이 장애 분류를 공지하거나 모든 유저 기능을 함께 바꾸는 위험을 줄인다. 제한된 설정은 배포 전 승인, 인증이나 구독 변경을 대신할 수 없다.

## More Information

[GitLab 페이지별 안내](https://docs.gitlab.com/administration/broadcast_messages/) · [Statuspage의 점검 일정](https://support.atlassian.com/statuspage/docs/schedule-maintenance/) · [OpenFeature의 기본값과 오류 처리](https://openfeature.dev/specification/sections/flag-evaluation/) · [LaunchDarkly의 설정 복원](https://launchdarkly.com/changelog/restore-previous-flag-version/).
