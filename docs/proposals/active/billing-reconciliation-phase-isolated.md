---
status: "pending"
stage: "approved"
proposal-size: "standard"
created-at: "2026-12-30"
approved-by: "Sangeok"
approved-at: "2026-12-30"
approval-scope: "상위 계획의 설계 및 합성 자료 격리 구현·검증에 한정. 외부 호출과 게시, 운영 적용 제외"
completed-at: null
verification-summary: null
owners: ["Sangeok"]
related: ["billing-reconciliation"]
---

# 조직 결제 대조 6단계 구현 명세

## Summary

[상위 제안서](billing-reconciliation.md)의 01~13과 [ADR 0037](../../ADR/0037-organization-billing-reconciliation.md)을 구현 단위로 연결한다. PHASE_PLAN, HIGH-RISK. 이번 산출물은 7단계에서 외부 연결 없이 실행할 명세다. 제품 반영 여부는 8단계 비교 뒤 판단한다.

## Goal

무료 회원 증가와 거래 증가 비용을 구분한다. 거래 검증이 불완전하면 그 결과를 새 매출로 표시하지 않는다. 권한 판정과 결제 사실을 분리한다.

## Proposal Size

standard. 두 저장소의 응답 계약, 금액, 삭제와 동시 쓰기가 관련된다.

## Current State

- 본체 기준 `79327d40`, 시작 시 작업 트리 깨끗함. [evidence-production.ts](../../../src/server/billing/evidence-production.ts)는 최대 10명과 남은 시간 70초를 확인한다. [기존 스키마](../../../prisma/schema.prisma)의 BillingSnapshot → BillingAgreement → BillingMovement는 회원별 연쇄 삭제 구조다. 새 집계의 보존 근거로 사용할 수 없다.
- [handler.ts](../../../src/server/admin/handler.ts)의 metrics/billing과 metrics/dashboard는 [결제 집계](../../../src/server/admin/billing-metrics.ts)를 사용한다. billing.metrics가 없으면 결제는 403, 대시보드는 결제 부분 생략이다. 회원 상세의 개별 조회 권한·사유는 그대로 둔다.
- 어드민은 로컬 원격 추적 참조 origin/main 기준 브랜치를 읽었다. src/contracts/billing.ts의 strictObject와 src/contracts/dashboard.ts, src/server/stagekeeper/metrics.ts의 기간 검사를 보존한다. 현재 배포 버전과 같다고 가정하지 않는다.

## Scope

격리 실행은 본체 TypeScript 순수 모듈, 주입한 합성 응답과 시계, 메모리 DB, 양쪽 계약 시험에 한정한다. 새 파일은 아래의 제안 경로다. 실제 Prisma 스키마와 마이그레이션, 배포 라우트·Cron·웹훅·환경변수·구독 권한 경로는 수정하지 않는다. 어드민은 별도 깨끗한 기준 작업공간에서만 계약 시험을 추가한다.

## Proposal

다음 ID는 상위 번호의 검증 범위를 나타낸다. 충돌 시 ADR과 상위 제안서를 우선하고 해당 작업을 중지한다.

### REQ-BILL-001: 범위 검증과 복구

WHEN 동일 범위에 중복·역순 통지 또는 페이지 변경이 발생하면 시스템은 독립 검증을 통과한 범위만 한 번 게시해야 한다. 상위 02·03·06·08·12.

### REQ-BILL-002: 거래와 삭제

WHEN 거래 증거 또는 회원 자격이 바뀌면 당시 금액을 검증하고 개인 삭제와 기간 합계 보존 조건을 각각 적용해야 한다. 상위 01·04·05·07·10.

### REQ-BILL-003: 지표별 조회

WHEN 집계 기준 시각이나 검증 상태가 바뀌면 허용된 지표에 한해 값·시각·보류 사유를 함께 반환해야 한다. 상위 02·03·04·11.

### REQ-BILL-004: 비용과 지연

WHEN 무료 회원만 증가하면 동일 거래에 대한 요청과 원장 쓰기가 늘지 않아야 한다. 실패·미실행도 비용·지연 결과에서 구별해야 한다. 상위 09·11·12·13.

### INV-BILL-001: 게시 불변식

동일 조직·환경·원천·범위에서 유효한 실행 번호만 쓴다. 마지막 시도, 거래 발생, 검증 성공, 계산 시각을 분리한다. 지표의 유효 시각은 필수 원천 성공 시각의 최솟값이다. 실패·취소·단순 재계산은 성공 시각을 전진시키지 않는다.

### CON-BILL-001: 격리 경계

실제 및 가짜 인증값 생성·조회, 외부 전송과 DB 연결을 금지한다. 인증 결과는 상태 코드로 주입한다. 개인 원문, 토큰, 결제 수단, 상세 오류 본문을 저장하거나 출력하지 않는다. 허용된 조직·환경이 일치하지 않으면 중단한다.

### 저장 구조와 이행

아래는 격리 시험용 논리 테이블이다. 시각은 UTC timestamptz, 보고일은 KST, 구간은 시작 포함·끝 제외다. 금액은 USD 정수 센트(bigint)로 보관하고 API 안전 정수 범위를 넘으면 보류한다. 다른 통화는 합산하지 않는다.

| 테이블 | 키와 최소 필드 | 제약 |
|---|---|---|
| ReconcileScope | 조직·환경·원천·구간 PK, generation, leaseUntil, cursor, attemptedAt, verifiedAt, reason | 만료 시 조건부 인수로 번호 증가. 만료 또는 번호 불일치 시 쓰기 0건 |
| ReconcileRun | 범위 FK + 번호 PK, 상태, 호출·재시도·변경 행·대기 시간 | 실행당 한 행, 상세 응답 없음. 시험 종료 시 폐기 |
| PendingEvent | 조직·환경·이벤트 키 PK, 회원 FK, 원천·대상 키, 도착 순번 | 검증된 통지만 중복 제거. 처리 시작 순번 이후 도착분은 다음 회차로 유지 |
| CandidateFact | 범위·번호·종류·거래 키 PK, 회원 FK, 주문·계약 키, 사건 시각, 금액·세금·상태·가격 근거 | 공개 경로 접근 금지. 인수 시 이전 후보는 재검증 후 새 번호로 옮김 |
| VerifiedFact | 조직·환경·종류·거래 키 PK, 후보와 같은 사실 필드, 계약 주기와 유효 구간 | 계약 가격 이력 키에는 적용 시작도 포함. 같은 내용은 쓰지 않음. 회원·시각 및 주문 키 인덱스 |
| MetricPublication | 조직·환경·지표·기간 PK, 값, asOf, verifiedAt, 상태, 사유, 검증 세대 | 마지막 정상값과 보류 상태를 함께 유지. 기간·지표로 조회. 회원 참조 없음 |

회원 FK는 삭제 연쇄 적용. 삭제와 게시 양쪽에서 같은 회원 잠금을 같은 순서로 잡고 자격을 재검사한다. 삭제 시 개인 후보·이벤트·사실과 개인을 유추할 수 있는 캐시를 제거한다. 기간 전체 합계 보존 허용 여부는 기본 거부다. 단일 거래·희소 집단·인접 기간 차감 위험을 검토한 합성 허용 목록만 남긴다. 승인된 과거 합계를 남은 회원으로 다시 계산하거나 양쪽을 합산하지 않는다. 영향을 확인할 수 없는 늦은 환불은 보류한다.

실제 전환 후보는 별도 추가형 마이그레이션으로만 준비한다. 새 표를 비운 상태에서 독립 대조하고 기존 관측값으로 완료 시각을 채우지 않는다. 스키마 적용·자료 복사·삭제는 이번 범위 밖이다.

### API 계약과 호환 순서

격리 시험에서는 기존 metrics/billing 및 metrics/dashboard 입력의 from·until과 대시보드 compare를 유지한다. 제안한 내부 요청 선택자 billingVersion=2는 서버 간에만 사용한다. 누락 시 기존 v1 응답을 바이트 수준으로 보존한다. 미지원 값은 400이다. 실제 라우트를 연결하지 않고 순수 어댑터로 시험한다.

- 결제 응답은 version=2, timezone=Asia/Seoul, from, until, asOf, metrics를 반환한다. 대시보드는 별도 버전의 검사기에서 billing 부분만 같은 형식의 허용된 부분집합으로 읽는다. 매출액과 환불액은 별도 지표다. 예시 값은 합성 자료다.

```json
{
  "version": 2, "timezone": "Asia/Seoul", "from": "2026-12-20", "until": "2026-12-31",
  "asOf": "2026-12-30T03:00:00Z",
  "metrics": {
    "paidCents": {"state":"ready","value":20900,"verifiedAt":"2026-12-30T02:00:00Z","reason":null},
    "refundedCents": {"state":"withheld","value":880,"verifiedAt":"2026-12-29T03:00:00Z","reason":"dispute"}
  }
}
```

- metrics의 키는 paidCents, refundedCents, paidTaxCents, refundedTaxCents, payments, refunds, payers, mrrCents, arrCents, eligible, converted, observing, startingAccounts, retainedAccounts 중 요청 화면에서 정한 집합이다. 예시는 두 지표만 요청한 어댑터 시험이다. 결제 전체는 전부 필수, 대시보드 시험은 eligible·converted·observing 세 개만 사용한다. 미지원 필드는 거부한다. 실제 화면별 기존 지표와 일별·플랜별 내역은 v1에 유지하고 동등성 확인 전 교체하지 않는다.
- ready는 검증된 정수와 시각, 사유 null이다. 검증된 0도 포함한다. stale은 36시간 초과 시 마지막 값·시각과 expired를 표시한다. withheld는 미완료 사유(dispute, ownership, price, incomplete, budget)와 동일 범위 직전 값·시각을 함께 제공한다. 이전 값이 없으면 unknown과 값·시각 null이다. 미완료는 지연보다 우선한다. 영향 범위가 불명이면 모든 지표를 보류하고 새 값은 하나도 게시하지 않는다. 보존 금지 자료는 과거 값도 반환하지 않는다.
- 파생 지표는 의존 항목 중 하나라도 미확정이면 같은 기준일의 이전 결과를 사용한다. 서로 다른 세대의 분자·분모를 결합하지 않는다. v2 스키마 오류·기간 불일치는 502, 세션 만료는 401, 권한 거부는 기존 403 또는 섹션 생략을 유지한다. 재요청 시 취소된 이전 응답을 표시하지 않는다. 조회는 no-store, 외부 결제 요청 0회다.
- 향후 적용 순서는 양쪽 파서와 고정 표본 검증 → 본체의 선택적 응답 지원 → 어드민의 명시적 요청이다. 실패하면 선택자를 끄고 이전 안전 조건을 적용한다. 버전 오류를 0원으로 변환하지 않는다.

## Affected Files

본체 경로는 src/server/billing/ 기준이다. 아래 신규 파일과 같은 위치의 *.test.ts만 기본 쓰기 대상이다. 기존 evidence-source.ts, evidence-facts.ts, evidence-store.ts, evidence-eligibility.ts, webhook.ts, api.server.ts는 동등성 비교용이다. src/app/api/cron/github-maintenance/route.ts와 src/server/admin/{handler,billing-metrics,dashboard-metrics}.ts 및 prisma/schema.prisma는 후속 연결 지점이다.

어드민의 후속 연결 지점은 src/server/stagekeeper/{metrics,dashboard}.ts, src/contracts/{billing,dashboard}.ts, src/fsd/entities/billing/coverage.tsx, src/fsd/pages/billing/ui/revenue.tsx다. 기존 운영 화면과 회원 상세는 유지한다.

## Safety Analysis

원천은 구독·주문·결제·환불·분쟁 다섯 목록이다. 각 모의 어댑터는 범위, 기준 시각, 페이지, 다음 위치, 독립 대조 근거를 반환한다. 주문 생성일은 과거 환불이나 수정의 근거가 아니다. 실제 다섯 목록 모두 동일 시점 보장이나 독립 대조 근거가 미확인이다. 시험에서는 별도 고정 기대 집합과 ID·상태·금액·참조를 비교한다. 원천 응답으로 기대 집합을 만들지 않는다. 근거가 없으면 비교 결과만 기록한다.

## Approval

[ADR 승인 조건](../../ADR/0037-organization-billing-reconciliation.md#acceptance)을 따른다. 실제 조직 조회, 재식별 위험 판정과 보유 기간, 외부 경보 전달 및 전환은 별도 검토한다.

## Execution Plan

순서는 01 → 02 → 03 → 04다. 각 작업은 앞선 검증을 통과한 격리 결과를 입력으로 받는다. 새 모듈은 제품 진입점에서 가져오지 않는다.

### TASK-BILL-01: 범위와 처리 권한

- satisfies: REQ-BILL-001
- verified-by: VFY-BILL-01

reconciliation-scope.ts와 reconciliation-store.ts를 추가한다. acquire(scope, now)로 실행 번호를 얻고 외부 대기 중에는 트랜잭션을 닫는다. 100행 단위로 후보와 진행 지점을 함께 저장한다. 인수 후 독립 검증이 없는 페이지 번호만으로 재개하지 않는다. 최근 구간과 가장 오래된 미완료 구간에 번갈아 처리 기회를 주고 취소·기한 만료 시 게시를 금지한다. 마지막 게시 트랜잭션에서 실행 번호와 유효 시각을 다시 확인한다.

### TASK-BILL-02: 거래와 자격의 최종 검증

- satisfies: REQ-BILL-002
- verified-by: VFY-BILL-02

reconciliation-facts.ts와 reconciliation-publish.ts를 추가한다. 통지는 재조회 대상으로만 쓰고 원주문·고객·계약·상품 및 결제·환불 연결을 검산한다. 성공한 양수 납부와 성공한 환불을 사건일별로 분리한다. 과거 가격과 현재 계약이 다르면 당시 증거를 확인한다. 타 조직, 소유 불명, 분쟁, 복수 항목, 세금 불일치는 영향 범위와 사유로 반환한다. 최종 자격 확인 후 변경분·지표·성공 시각을 한 번에 커밋한다. 중복 수신이나 늦게 끝난 실행은 덮어쓰지 못한다.

### TASK-BILL-03: 시각과 표시 계약

- satisfies: REQ-BILL-003
- verified-by: VFY-BILL-03

본체 src/server/admin/billing-publication.ts 및 어드민 src/contracts/billing-publication.ts와 각각의 인접 시험을 추가한다. 마지막 계산 이후 가입·제외·탈퇴·계약 종료·168시간 경계를 통과한 집단을 갱신한다. 과거 납부 수정은 해당 사건일과 전환·유지 집단을 무효화한다. 기간 결제자는 중복 제거하고 일별 인원을 합산하지 않는다. 기존 정책과 같은 계약 집합으로 ARR을 계산하며 연간 금액을 월별로 중복 반영하지 않는다. 비율 분모 0은 미산출로 표시한다.

### TASK-BILL-04: 비용 및 실패 관측

- satisfies: REQ-BILL-004
- verified-by: VFY-BILL-04

reconciliation-budget.ts와 reconciliation-run.ts를 추가한다. 주입한 시계와 호출 기록으로 상품·페이지·상세·재시도를 포함해 80회, 외부 대기 60초 미만을 적용한다. 기존 잔여 시간 70초 진입 조건과 저장 여유 10초를 지킨다. 429·5xx·시간 초과만 최대 두 번 재시도하고 지시 대기 시간이 예산을 넘으면 중단한다. 401·403은 즉시 실패다. 03시 예약과 별개로 04시 미완료 감지, 마지막 성공 후 30시간의 복구 판단, 36시간 초과 지연 판정을 순수 함수로 시험한다. 구독 권한 요청은 별도 계수하고 동일 범위·권한·시점·필드·완전성이 입증되지 않으면 공유하지 않는다.

## Verification Plan

### VFY-BILL-01: 중단과 경쟁

- verifies: REQ-BILL-001

reconciliation-scope.test.ts와 reconciliation-store.test.ts에서 두 실행의 인수·만료·취소·중간 실패를 교차시킨다. 후보와 위치의 부분 커밋 0건, 이전 작업자의 게시 0건이어야 한다. [1,2,5,4]가 두 번 일치해도 독립 기준 [3,1,5,4]와 다르면 성공 시각이 유지돼야 한다. 중단 전 구간의 환불도 재검증한다.

### VFY-BILL-02: 금액과 삭제

- verifies: REQ-BILL-002

reconciliation-facts.test.ts와 reconciliation-publish.test.ts에서 10명 표본의 결제 5건·4명, 수금 20,900센트, 환불 880센트, 세금 제외 차액 18,200센트를 대조한다. 순서 변경·누락·재처리 후 원장 추가 변경 0행, 탈퇴와 게시 경합 후 개인 행 0건, 위험 표본의 잔여 합계 0행이어야 한다. 승인된 합계는 20,900센트를 유지한다.

### VFY-BILL-03: 양쪽 계약

- verifies: REQ-BILL-003

양쪽 billing-publication.test.ts에 같은 합성 JSON을 공급한다. v1 엄격 파서 회귀, v2 상태별 값과 시각, 401·403·502, 권한 없는 대시보드, 미확인과 0 구분을 검사한다. 전환은 168시간 직전 1ms 포함·정각 제외, 성숙 5명 중 2명·관찰 3명이다. 거래가 없어도 계약 만료 후 반복 매출과 대상 집단이 갱신되어야 한다. 실제 화면 전환 전 별도 tests/e2e/billing.spec.ts에서 지연 표시·재진입·기간 변경을 확인한다.

### VFY-BILL-04: 운영 한도 모의

- verifies: REQ-BILL-004

reconciliation-budget.test.ts와 reconciliation-run.test.ts에서 무료 회원 0·1·10·11·100·1천·1만·10만 명을 추가한다. 유료 10명과 97행 고정 시 기본 조회 9회, 최초·반복·한 행 변경·반복 쓰기는 97·0·1·0이다. 독립 검증 비용은 별도로 더한다. 5,728행 63회와 11,460행 120회 예상치에서 1초 지연 또는 한도 초과 시 게시하지 않는다. 80번째와 81번째, 60초 정각, HTTP 200 속 실패, 36시간과 1ms 초과를 구분한다. 별도 권한 처리와 DB 활성 구간의 중첩을 기록한다.

## Verification Results

[4단계 결과](../../investigations/active/polar-reconciliation.md)를 기대값으로 사용했다. 2026-12-30 로컬 격리 결과는 다음과 같다. 제품 경로는 연결하지 않았다.

| 작업 | 로컬 커밋 | 관찰 결과 |
|---|---|---|
| 01 | `8faed024` | 10건. 독립 자료 불일치, 미래 시각, 인수·취소·만료 시 잘못된 게시를 거부했다. |
| 02 | `ac96d56d` | 누적 29건. 20,900센트 수금과 880센트 환불을 검산했다. 탈퇴 경합 이후 개인 행 0건, 허용 기간의 전체 수금만 유지했다. |
| 03 | 본체 `6ee491e4`, 어드민 격리 계약 | 본체 12건, 어드민 기존·신규 계약 21건. 별도 임시 교차 검사 12건에서 본체 JSON을 양쪽 화면 계약으로 확인했다. 실제 브라우저 검사는 제외했다. |
| 04 | `daaa4214` | 추가 14건, 본체 통합 55건. 분쟁이 없는 5,728행을 4개 독립 구간으로 나눠 80회씩 두 회차에 완료했다. 첫 회차에 전체 완료 시각은 없었다. 36시간을 1ms 초과하면 전체 성공을 보류했다. |

**계수 해석**. 위 97·0·1·0은 주문과 실패 시도를 포함한 원천 행의 모의 변경 수다. 실제 격리 원장에 반영된 검증 사실은 계약 10건, 성공 납부 40건, 환불 2건으로 52·0·1·0행이었다. 무료 회원을 10만 명까지 늘려도 소형 표본은 기본 9회와 독립 검증 5회가 필요했다. 구독 권한 조회는 별도다. 회원별 계산을 재사용해도 통계 입력은 전수 순회하므로 운영 조회 비용이 일정하다는 결론은 낼 수 없다.

**재검증 범위**. 설치된 tsx 로더로 본체 src/server/billing/reconciliation-*.test.ts 및 src/server/admin/billing-publication.test.ts, 어드민의 기존 결제·대시보드 및 신규 계약 시험을 실행했다. 대상 strict 타입과 린트는 통과했다. 전체 공유 경계 검사는 기존 Prisma 생성 파일 참조 200건, 어드민 전체 타입 검사는 Next 생성 타입 참조 7건이 미해결이다. Map 시험은 실제 PostgreSQL의 FK·잠금·격리 수준을 입증하지 않는다. 독립 대조 자료, 기간별 보존 허용 여부, 실행 시계는 합성 입력이다. 다음 비교에서는 원천 독립성, 누적 처리량과 36시간 내 반복 완료 가능성, 가입자 순회 비용을 별도로 검증한다.

## Risks and Rollback

격리 단계는 시험 DB 폐기만으로 종료한다. 운영 전환 전 원천별 완전성 근거, 실측 비용, 재식별 검토, 독립 경보와 원장 단독 복구, 양쪽 버전 호환성을 확인한다. 11명 이상은 기존 경로가 보류하므로 장애 시 강제 복귀하지 않는다. 안전하게 게시할 수 있는 직전 결과가 없으면 미확인으로 남긴다.

## Completion or Closure Notes

구현 인계 시 GPT-6.2-Sol xhigh는 기준 커밋·작업 트리·AGENTS.md 및 관련 아키텍처를 먼저 대조한다. 첫 작업은 01만 맡는다. 인접 시험은 설치된 node --import tsx --test로 경로를 명시해 실행한다. 범위 변경이나 인증값이 필요하면 중지한다. 작업별 경로, 명령, 종료 코드, 기대값과 실제값, 미검증 항목을 반환하고 메인이 검토한 뒤 다음 작업으로 진행한다.

## Review Checklist

- [x] 상위 13개 항목과 7개 결정을 작업·검증 단위로 연결했다.
- [x] 격리 구현과 운영 전환 조건을 분리했다.
- [x] 격리 시험 네 묶음과 두 저장소의 계약 검증 결과를 검토했다.
- [ ] 실제 이전 경로와의 전체 대조 및 전환 조건을 확인했다.
