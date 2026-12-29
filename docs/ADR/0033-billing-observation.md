---
status: "proposed"
date: "2026-12-13"
applies-to: ["src/server/billing","src/server/admin","prisma/schema.prisma"]
decision-makers: ["repository maintainer"]
consulted: []
informed: []
supersedes: []
superseded-by: null
---

# 구독 이용 권한과 결제 사실을 분리해 대조한다

## Context and Problem Statement

현재 구독 행은 서비스에 적용할 권한을 나타낸다. 수동으로 Pro를 부여하거나 유료 상품을 체험하는 경우, 결제에 다시 도전하는 경우에도 권한이 유지될 수 있다. 주문별 성공·실패·부분 환불과 여러 계약이 함께 있는지 판정할 다른 근거가 필요하다.

## Scope

격리된 합성 자료, 샌드박스의 기존 시험 거래 대조, 본체 내부 최소 저장과 인가된 운영자 조회에 적용한다. 운영 경로는 기본 상태에서 꺼져 있다. 기존 [구매와 구독 처리](https://github.com/Sangeok/stagekeeper/blob/b1a2e65a57be5cccb7b932017b4f4c11a2876e89/docs/proposals/completed/2026-12-13-polar-checkout.md)의 가격·구매·승인·환불·탈퇴 절차를 바꾸지 않는다.

## Decision Drivers

실제 확인한 양수 결제액과 상품의 이용 권한을 구분한다. 같은 주문을 여러 번 알려도 중복 처리하지 않는다. 전송 원문·고객 연락처·결제 수단을 원장과 운영자 응답에 포함하지 않는다.

## Considered Options

구독 행 확장, 요청마다 결제사 직접 조회, 검증한 별도 최소 원장을 비교했다.

## Decision Outcome

[원장 대조](../proposals/active/admin-billing-evidence.md)를 분리한다. [주문](https://polar.sh/docs/features/orders)·[환불](https://polar.sh/docs/features/refunds)·[구독](https://polar.sh/docs/features/subscriptions)의 소유와 상품을 대조한 완전한 결과만 갱신한다. [웹훅 재전송](https://polar.sh/docs/integrate/webhooks/delivery)과 누락을 고려해 통지별 합산을 피하고 동일 자료·오래된 자료의 덮어쓰기를 차단한다. 개별 조회에는 별도의 권한과 구조화한 사유를 확인한다.

### Acceptance

2026-12-29 기존 샌드박스 거래의 읽기 전용 대조와 비활성 운영 경로 구현을 검토했다. 별도 조회 자격을 본체에만 두고, 어드민이 열릴 때마다 결제사에 요청하지 않는다. 추가 DB 기동을 줄이기 위해 기존 유지보수 시간에 맞추며 대상 수와 예상 요청량부터 확인한다. [운영 절차](../architecture/verification.md#운영-결제-원장-동기화)를 따른다. 신규 구매·환불 시험, 운영 고객 정보 사용·보관 정책·운영 배포는 승인 범위에서 제외한다.

### Consequences

수동 권한의 표시와 실제 결제를 각각 대조할 수 있다. 자료 갱신이 늦거나 누락된 경우 기간 합계를 제한해야 한다. 회원 삭제 시 원장도 연쇄 정리되는 구조를 합성 자료에서 확인한다. 기존 매출을 장부처럼 보존해야 하는 정책은 검토되지 않았다.

### Confirmation

동시·역순·누락 시도와 재전송·재대조, 양수 납부와 부분 환불, 0원·세금과 연간 환산, 기초 계약의 실제 종료와 회원 유지, 삭제·불완전·거부·감사·조회 사유를 별도 합성 자료로 검증한다.

## Pros and Cons of the Options

구독 한 행의 확장으로는 복수 계약이나 환불을 잃기 쉽다. 요청마다 외부 자료를 읽으면 응답 시간과 가용성이 결제사에 종속된다. 별도 근거의 검증과 대조 비용을 감수해 조회 권한과 실제 거래의 쓰기 경계를 분리한다.

## More Information

[서버 역할](../architecture/server.md) · [측정과 행동 분리](0032-isolated-usage-measurement.md)

## Review Checklist

- [x] 실제 납부와 적용 권한, 기간 수금과 월 환산을 구별한다.
- [x] 합성 대상 격리와 원문 비노출을 적용한다.
- [ ] 운영 전에 회계·보관·계정 삭제 및 외부 대조 범위를 검토한다.
