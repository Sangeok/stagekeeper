---
status: "proposed"
date: "2026-12-13"
applies-to: ["src/server/admin","src/server/account","src/server/auth","src/server/tokens","src/app","src/fsd","prisma/schema.prisma"]
decision-makers: ["repository maintainer"]
consulted: []
informed: []
supersedes: []
superseded-by: null
---

# 계정별 작업 중지와 지원 삭제의 적용·보관 경계를 나눈다

## Context and Problem Statement

[접속과 권한 변경](0024-member-access-and-plan.md)은 기존 자격을 회수한다. 회원의 새 로그인으로 업무 이용을 재개하는 것과 계정 관리 권리, 직접 삭제·지원 요청에 따른 삭제, 그리고 삭제 이후 감사 보존은 분리해야 한다.

## Scope

[승인된 로컬 합성 검증](../proposals/active/admin-protected-changes.md)만 다룬다. 실제 고객의 제한·본인 확인·통지와 삭제, 외부 서비스에 영향을 주는 업무와 실제 운영 데이터 정리를 실행하지 않는다.

## Decision Drivers

작업을 제한하면서 기존 계약 관리와 본인 탈퇴를 보호한다. 새로운 자격과 과거 인증의 효력을 구분해야 한다. 지원 요청자의 확인과 실행 관리자의 재인증을 별도로 요구한다. 원본과 동시에 끊어야 할 연결을 감사 나머지와 구분한다.

## Considered Options

웹 접속 일괄 거부와 계정 관리 예외, 지원 담당자의 단일 확인과 독립적으로 검증된 짧은 요청, 별도의 사용자 삭제 경로와 기존 삭제 트랜잭션 재사용을 검토했다.

## Decision Outcome

제한 시 [회원 접속 폐기](0024-member-access-and-plan.md)를 적용한다. 재로그인 이후 계정과 기존 구독을 관리할 수 있게 하고 그 밖의 보호된 작업, 콘텐츠와 인증된 기기 호출을 거부한다. 해제해도 기존 접속을 복원하지 않는다. 청구, 계약과 실행 결과를 임의로 바꾸지 않는다.

지원 요청은 회원과 상태에 한정해 독립적으로 발급한 합성 확인 자료가 필요하다. 별도 격리 허용 목록이 있고 외부 계약·연결이 없는 기본·수동 무료 합성 계정에만 제공한다. 실제 외부 처리가 필요한 계정을 이 경로로 삭제하지 않는다. 기존 계정 삭제의 DB 처리를 주입형 API로 재사용한다. 고객별 원본·지원 증빙은 제거하며 기존 삭제 증빙은 추가 정보를 넣지 않고 유지한다. 변경·읽기 감사와 그 밖의 이력에서 원래 회원·프로젝트 연결만 제거한다. 지원 조회와 탈퇴가 경합해도 원본이 남지 않아야 한다.

### Acceptance

실제 지원 채널, 사용 제한과 유료 고객의 업무 절차는 미승인이다. 기존 허용 경로와 일반 회원의 회귀를 먼저 확인한다.

### Consequences

웹 보호 작업과 계정 관리 진입을 분리하고 토큰·연동·지원에 별도 방어가 필요하다. 계정과 연결된 행에 대한 정리와 기존 감사 보관 기한 확인이 추가된다. 실제 운영의 정기 실행은 활성화하지 않는다.

### Confirmation

무효화 전후 로그인·웹·기기·연동·실행기, 잘못된 증빙·재시도·유료 및 연동 계정 거절, 동시 접근과 삭제, 감사·삭제 증빙 저장 실패 복구, 탈퇴 및 보관 경계일을 격리 자료로 검증한다.

## Pros and Cons of the Options

모든 웹 요청을 막으면 기존 구독 취소와 본인 삭제도 제한된다. 담당자가 본인을 확인했다고 직접 체크하는 방식은 외부 증거가 없다. 자체 삭제를 새로 만들면 향후 증빙과 삭제 규칙이 어긋날 수 있다. 지원 확인과 외부 계약 전제가 맞지 않으면 해당 변경은 차단한다.

## More Information

[기존 계정 삭제 기록](https://github.com/Sangeok/stagekeeper/commit/757d61253cee66a8071f4660e62c9f34b78ac0af) · [개인정보 처리방침](https://stagekeeper.dev/privacy) · [Polar 고객 포털](https://polar.sh/docs/features/customer-portal) · [OWASP 계정 복구용 확인 수단](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html).
