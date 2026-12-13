---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-12"
approved-by: "user:Sangeok"
approved-at: "2026-12-12"
approval-scope: "이 제안서의 구현과 dev로의 PR 작성. 샌드박스 확인, PR 병합, 운영 환경 변수 설정, 운영 반영, 결제 개시는 각각 따로 승인"
completed-at: "2026-12-13"
verification-summary: "로컬 검증 명령과 CI 통과. 샌드박스에서 구매, 복귀, 해지 예약, 해지 취소, 요금제 전환, 결제 실패, 환불 후 철회, 계정 삭제 확인. 2026-12-13 운영에서 결제를 열고 실제 카드로 Pro 월간을 사서 요금제 반영, 철회, 전액 환불 확인"
closed-at: null
closed-by: null
closed-reason: null
owners: ["user:Sangeok"]
related:
  - "docs/proposals/completed/2026-12-11-public-pricing-and-legal-pages.md"
  - "docs/proposals/completed/2026-12-12-account-deletion.md"
  - "docs/proposals/completed/2026-09-04-harness-platform-phase-4-entitlement.md"
  - "docs/conventions/product-copy.md"
---

# Polar 결제로 Pro와 Max를 판다

## Summary

Plan 화면(`/billing`)에서 Pro나 Max를 고르면 Polar 결제 화면으로 가고, 결제가 끝나면 요금제가 바뀐다.
요금제는 Polar가 보내는 웹훅을 계기로 서버가 Polar에서 구독을 다시 읽어 정한다.
해지, 카드 변경, 요금제 전환, 영수증은 Polar 고객 포털에서 한다.
계정을 지우면 Polar의 구독도 그 자리에서 끝난다.
이 제안은 유료 공개 세 단계의 셋째다. 첫째(공개 페이지)와 둘째(계정 삭제)는 운영에 있다.

## Goal

- 사용자가 운영자를 거치지 않고 Pro나 Max를 사고, 바꾸고, 해지한다.
- 결제 상태와 요금제가 어긋나지 않는다. 웹훅이 늦거나 순서가 바뀌거나 빠져도 같은 결과가 된다.
- 계정을 지운 뒤에 결제가 계속되지 않는다.
- Polar 설정이 없는 환경(로컬, 설정 전의 운영)은 지금과 똑같이 움직인다.
- 작업 유형: 서버 모듈 추가, 공개 웹훅 경로 추가, 데이터 모델 변경, 화면과 문구 변경, 법적 문서 갱신.

## Proposal Size

`proposal-size`: standard

선택 근거:

- 결제 흐름과 개인정보 흐름을 바꾼다.
- 인증 없이 열리는 경로(웹훅)를 하나 추가한다.
- 데이터 모델과 마이그레이션을 바꾼다.
- 계정 삭제 동작을 바꾼다.

## Current State

코드에서 확인한 것:

- 요금제는 `Subscription` 행(`userId` unique, `plan`, `source` 기본값 `"manual"`, `note`)이 정한다. 행이 없으면 Free다(`normalizePlan`).
- 요금제를 바꾸는 함수는 `changeUserPlan`(`src/server/projects/availability-service.ts`) 하나다. 한도가 줄면 같은 transaction에서 초과한 프로젝트를 사용 불가로 돌리고 기록을 남긴다. `source`는 `"manual"`로 고정해 쓴다. 지금 부르는 곳은 운영자 명령 `npm run plan:grant`와 리허설 스크립트다.
- 한도는 `packages/shared/plans/limits.mjs`에 있고 서버가 이미 강제한다. 이 제안은 한도를 바꾸지 않는다.
- `/billing`은 현재 요금제, 사용량, 한도 비교표와 "Checkout is being built. Plans are set by hand for now."를 보여 준다.
- `/pricing`의 Pro와 Max에는 눌리지 않는 "Available soon"이 있다. 가격은 `plan-prices.ts`에 있다.
- 약관과 처리방침은 "결제가 열리면 Polar가 판매자"라고 미래형으로 적는다. `product-copy.md` §22는 "Polar는 결제를 넣는 PR부터 위탁사로 적는다"고 적는다.
- 계정 삭제(`deleteUserAccount`)는 GitHub 토큰 폐기를 시도한 뒤 `User` 행을 지운다. `Subscription`은 cascade로 지워진다. Polar를 부르는 코드는 없다.
- `src/proxy.ts`의 matcher는 `/api`를 인증 확인에서 뺀다. GitHub 웹훅(`/api/github/webhook`)이 같은 방식으로 열려 있고, 서명 확인과 중복 제거(`GitHubWebhookDelivery`)를 직접 한다.
- 하루 한 번 도는 예약 작업은 `/api/cron/github-maintenance` 하나다(18:00 UTC).
- `User`는 이메일을 저장하지 않는다.
- 실행 환경은 Next 16.5, Node 26이다.

Polar 문서와 OpenAPI(`Polar-Version: 2026-10`)에서 확인한 것. 실제로 호출해 본 것은 아니다:

- 결제 화면은 `POST /v1/checkouts/`로 만든다. `products`에 상품 ID를 여럿 넣으면 고객이 그중 하나를 고른다. `external_customer_id`에 우리 사용자 ID를 넣으면 고객과 구독이 그 ID에 묶인다. 결제 화면 주소는 24시간 뒤 만료되고, 누를 때마다 새로 만들라고 한다.
- `success_url`로 돌아온 것은 결제 증거가 아니다. 문서가 그렇게 적는다.
- 웹훅은 `webhook-id`, `webhook-timestamp`, `webhook-signature` 헤더와 HMAC-SHA256 서명을 쓴다. 10초 안에 2xx를 받지 못하면 최대 10번 다시 보낸다. 순서는 보장하지 않는다. 연속 10개가 실패하면 그 엔드포인트를 끈다.
- `subscription.updated`는 활성화, 해지 예약, 해지 취소, 갱신, 결제 실패, 종료 때 모두 온다.
- 해지 예약: 구독은 `active`로 남고 `cancel_at_period_end`가 참이 된다. 기간이 끝나면 `canceled`가 된다.
- 갱신 결제 실패: 구독이 `past_due`가 되고 2, 7, 14, 21일째에 다시 시도한다. 모두 실패하면 `canceled`가 된다.
- 환불은 구독을 끝내지 않는다. 구독을 끝내려면 따로 철회해야 한다.
- 고객 포털 링크는 `POST /v1/customer-sessions/`로 만들고 1시간 뒤 만료된다. 포털에서 해지와 해지 취소, 카드 변경, 영수증 받기, 요금제 전환을 한다.
- `DELETE /v1/customers/external/{external_id}?anonymize=true`는 활성 구독을 즉시 끝내고 고객의 이메일, 이름, 청구 주소를 지운다. 되돌릴 수 없다. 이때 환불이 되는지는 문서에 없다.
- 샌드박스(`sandbox-api.polar.sh`)는 계정, 상품, 토큰이 운영과 따로다. 테스트 카드는 `4242 4242 4242 4242`다.
- 수수료는 거래마다 5% + 50¢이고, 미국 밖에서 발급된 카드는 1.5%가 더 붙는다.

## Decisions

이미 정해진 것(2026-12-11):

| 항목 | 결정 |
| --- | --- |
| 가격 | Pro 월 $12 또는 연 $120. Max 월 $29 또는 연 $290. 달러. Polar 상품 넷 |
| 환불 | 결제 후 14일 안에 요청하면 전액. 언제든 해지할 수 있고 낸 기간이 끝날 때까지 쓴다 |
| 계정 삭제 | 삭제 뒤에 결제가 계속되지 않아야 한다 |

2026-12-12 대화에서 사용자가 정한 것. 각 항목의 다른 선택을 함께 보고 골랐다:

| # | 항목 | 결정 | 고르지 않은 선택과 이유 |
| --- | --- | --- | --- |
| D1 | 결제를 시작하는 곳 | `/billing`에서만. `/pricing`의 Pro·Max 버튼은 `/billing`으로 보낸다 | `/pricing`에서 바로 결제 화면을 만들면 로그인 전 상태를 따로 처리해야 한다. 결제는 계정에 묶여야 하므로 로그인이 먼저다 |
| D2 | 요금제의 기준 | 웹훅은 "다시 읽어라"는 신호로만 쓰고, 서버가 Polar에서 그 사용자의 구독 목록을 읽어 요금제를 정한다 | 웹훅 내용을 그대로 적용하면 순서가 바뀐 웹훅이 옛 상태로 되돌릴 수 있다. 다시 읽으면 순서와 중복이 문제가 되지 않는다 |
| D3 | 갱신 결제 실패 중 | 요금제를 유지한다. Polar가 다시 시도를 끝내고 구독을 끝낼 때(최대 21일) Free가 된다. `/billing`에 결제 실패를 알린다 | 실패 즉시 Free로 내리면 카드 한 번 실패로 프로젝트가 사용 불가가 되고, 복구 뒤에 사용자가 프로젝트를 다시 골라야 한다. 유지하는 쪽의 비용은 최대 21일치 요금이다 |
| D4 | 해지·카드·영수증·요금제 전환 | Polar 고객 포털에 맡긴다. `/billing`에는 **Manage subscription** 버튼 하나만 둔다 | 직접 만들면 해지·전환·차액 계산 화면과 그 실패 처리를 모두 가져야 한다. 포털은 Polar가 유지한다 |
| D5 | 계정 삭제 | 삭제가 Polar 고객을 지우고(구독 즉시 종료, 개인정보 삭제) 그것이 성공해야 계정을 지운다. 확인 영역에 "구독이 지금 끝나고 남은 기간은 환불되지 않는다"를 보여 준다 | "먼저 해지하라"고 막으면, 해지 예약 뒤에도 구독이 기간 끝까지 살아 있어 최대 1년 동안 계정을 지울 수 없다. GitHub 토큰 폐기와 달리 여기서는 실패하면 삭제를 멈춘다 |
| D6 | 수동 부여와의 관계 | Polar 구독이 한 번도 없던 계정의 수동 부여(`source: "manual"`)는 건드리지 않는다. Polar 구독이 생기면 그때부터 Polar가 정한다 | 운영자가 준 요금제를 동기화가 Free로 덮으면 안 된다 |
| D7 | Polar SDK | `@polar-sh/sdk`의 기본 클라이언트와 서명 확인 함수(`validateEvent`)만 쓴다. 버전은 정확히 고정한다. `@polar-sh/nextjs`는 쓰지 않는다 | 직접 부르면 의존성이 없지만 요청·응답 필드를 문서를 보고 손으로 적어야 한다. SDK 1.6.0을 받아 읽은 결과: 딸린 의존성 없음, 내부 재시도 없음, 기본 시간 제한 5초, 실행 중 응답 검사 없음, API 버전 셋을 함께 담음. `@polar-sh/nextjs`의 결제 경로는 사용자 ID를 주소의 쿼리에서 읽어 세션과 대조하지 않으므로 쓸 수 없다 |
| D8 | 결제를 여는 방법 | 환경 변수 여덟이 모두 있을 때만 결제 버튼이 나온다. 하나라도 없으면 지금처럼 "Available soon"이다 | 코드를 먼저 병합하고, Polar 심사가 끝난 뒤 운영 값만 넣어 연다. 문제가 생기면 값을 빼서 닫는다 |
| D10 | 결제가 닫힌 동안의 법적 문서 | 결제 상태에 따라 문장이 바뀐다. 닫혀 있으면 지금의 미래형 문장, 열리면 현재형 문장이다. 시행일은 환경 변수 `POLAR_OPENED_ON`의 날짜를 쓴다 | 병합할 때 현재형으로 바꾸면 닫힌 기간에 문서가 없는 버튼과 쓰지 않는 위탁사를 말한다. 여는 날 문서 PR을 따로 내면 여는 일이 "값 넣기" 하나로 끝나지 않는다 |
| D9 | 14일 환불 | 운영자가 Polar 대시보드에서 환불하고 구독을 철회한다. 코드는 없다. 절차를 운영 문서에 적는다 | 환불 버튼을 만들면 14일 판정과 악용 방지를 코드로 가져야 한다. 요청은 이메일로 온다고 약관이 이미 적는다 |

## Scope

포함 범위:

- 서버 모듈 `billing`: 결제 화면 만들기, 포털 링크 만들기, 웹훅 처리, Polar와 맞추기, 고객 지우기
- 경로 `POST /api/polar/webhook`
- `Subscription`에 Polar 필드 추가, 웹훅 중복 제거 표
- `/billing`의 구매·관리 영역, `/pricing`의 버튼
- 계정 삭제에 Polar 고객 삭제를 넣는 일과 확인 문구
- 하루 예약 작업에서 Polar 구독을 다시 맞추는 일
- 약관, 처리방침, 요금제 질문, `product-copy.md`
- 운영 문서: 환경 변수, Polar 쪽 설정, 환불 절차

제외 범위:

- 한도 값과 요금제 구성
- 체험 기간, 할인 코드, 팀 좌석, 사용량 과금
- 앱 안의 영수증 목록과 결제 내역 화면
- 결제 관련 이메일(Polar가 영수증과 결제 실패를 직접 보낸다)
- 한국어 화면, 원화 결제
- 사업자등록과 세무 처리

## Proposal

### 1. 설정

| 환경 변수 | 내용 |
| --- | --- |
| `POLAR_ACCESS_TOKEN` | 조직 토큰. 권한은 `checkouts:write`, `subscriptions:read`, `customer_sessions:write`, `customers:write` |
| `POLAR_WEBHOOK_SECRET` | 웹훅 서명 비밀값 |
| `POLAR_SERVER` | `sandbox` 또는 `production` |
| `POLAR_PRODUCT_PRO_MONTHLY`, `POLAR_PRODUCT_PRO_YEARLY`, `POLAR_PRODUCT_MAX_MONTHLY`, `POLAR_PRODUCT_MAX_YEARLY` | 상품 ID 넷 |
| `POLAR_OPENED_ON` | 결제를 여는 날짜(`YYYY-MM-DD`). 약관과 처리방침의 시행일로 쓴다(D10) |

- 설정을 읽는 함수 하나가 여덟 값을 확인한다. 모두 있고 형식이 맞으면 "결제 열림", 아니면 "결제 닫힘"이다(D8). 일부만 있으면 닫힘으로 보고 서버 로그에 한 줄 남긴다.
- SDK는 `@polar-sh/sdk/2026-10` 경로에서 가져온다. 이 경로가 요청의 API 버전을 정한다. 웹훅 엔드포인트의 버전도 같은 값으로 만든다.
- SDK를 부르는 코드는 `billing` 모듈의 한 파일에만 둔다. 나머지 코드는 그 파일이 내보내는 함수 넷(결제 화면 만들기, 포털 링크 만들기, 구독 목록 읽기, 고객 지우기)과 서명 확인만 쓴다. 테스트는 이 함수들을 가짜로 바꾼다.
- SDK는 응답을 실행 중에 검사하지 않는다. 요금제 판정에 쓰는 필드(구독 상태, 상품 ID, 기간이 끝나는 시각, 해지 예약 여부)는 그 파일에서 값을 확인하고, 형식이 다르면 Polar 호출 실패로 다룬다.
- 상품 ID에서 요금제와 주기를 찾는 표는 이 설정에서 만든다. 모르는 상품 ID의 구독은 요금제를 주지 않고 로그에 남긴다.

### 2. 데이터

`Subscription`에 추가한다. 모두 null을 허용하고, 수동 부여 행은 null로 남는다.

| 필드 | 내용 |
| --- | --- |
| `polarSubscriptionId` | Polar 구독 ID. unique |
| `polarStatus` | Polar의 구독 상태(`active`, `past_due`, `canceled` 등) |
| `billingInterval` | `month` 또는 `year` |
| `currentPeriodEnd` | 지금 기간이 끝나는 시각 |
| `cancelAtPeriodEnd` | 해지가 예약됐는지 |
| `syncedAt` | Polar에서 마지막으로 읽은 시각 |

새 표 `PolarWebhookDelivery`(`id` = `webhook-id`, `expiresAt`). `GitHubWebhookDelivery`와 같은 모양이고, 하루 예약 작업이 기한이 지난 행을 지운다.

- `source`는 `"manual"` 또는 `"polar"`다. `changeUserPlan`이 `source`와 위 필드를 받도록 고친다. 기본값은 지금처럼 `"manual"`이라 기존 호출은 그대로다.
- 이메일, 이름, 주소, 카드 정보는 저장하지 않는다. 그 값들은 Polar에만 있다.
- Polar에는 우리 `User.id`를 `external_customer_id`로 넘긴다. GitHub 아이디와 숫자 ID는 넘기지 않는다.
- 마이그레이션은 열과 표를 더하기만 한다. 지금 운영 중인 코드와 함께 써도 된다.

### 3. Polar와 맞추기 (D2, D3, D6)

함수 `syncSubscription(userId)` 하나가 요금제를 정한다. 웹훅, 결제 후 복귀, 하루 예약 작업이 모두 이 함수를 부른다.

1. `GET /v1/subscriptions/?external_customer_id={userId}`로 그 사용자의 구독을 읽는다.
2. 상태가 `active`, `trialing`, `past_due`인 구독 가운데 상품이 설정에 있는 것을 고른다. 여럿이면 Max가 Pro보다 앞이고, 같으면 기간이 늦게 끝나는 쪽이다.
3. 고른 구독이 있으면 그 요금제로 `changeUserPlan`을 부른다(`source: "polar"`와 2절의 필드).
4. 고른 구독이 없으면:
   - 행의 `source`가 `"polar"`이면 Free로 내린다. Polar 필드는 마지막 상태로 남긴다.
   - 행이 없거나 `source`가 `"manual"`이면 아무것도 바꾸지 않는다(D6).
5. Polar 호출이 실패하면 아무것도 바꾸지 않고 오류를 올린다. 요금제를 추측하지 않는다.

- 같은 결과를 다시 적용해도 달라지는 것이 없다. `changeUserPlan`은 이미 직렬화 transaction과 재시도를 가진다.
- 한도가 줄어드는 경우의 프로젝트 처리(가장 최근에 쓴 것부터 남긴다)는 기존 동작 그대로다.
- 해지 예약 중인 구독은 `active`이므로 기간이 끝날 때까지 요금제가 유지된다. 약관의 "낸 기간이 끝날 때까지 쓴다"와 같다.

### 4. 웹훅

`POST /api/polar/webhook`

1. 본문은 256KB까지만 읽는다. 결제가 닫힌 환경이면 503.
2. SDK의 `validateEvent`에 원본 본문, 헤더, 비밀값을 넘겨 서명과 시각(5분)을 확인한다. 틀리면 403. 서명은 맞지만 SDK가 모르는 이벤트 종류면 204로 끝낸다.
3. `data.customer.external_id`에서 사용자 ID를 읽는다. 없거나 그런 사용자가 없으면 204로 끝낸다(지워진 계정의 뒤늦은 웹훅).
4. `syncSubscription`을 부른다. 성공하면 `webhook-id`를 `PolarWebhookDelivery`에 적고 204. 실패하면 500을 돌려 Polar가 다시 보내게 한다.
5. 이미 적힌 `webhook-id`는 바로 204.

- Polar에서 받는 이벤트는 `subscription.created`와 `subscription.updated` 둘이다. 문서상 `updated`가 모든 상태 변화에 온다.
- 웹훅 본문의 상태 값은 쓰지 않는다. 사용자 ID만 읽는다.
- 서명 비밀값의 형식은 만든 시점에 따라 두 가지다(2026-09-08 이후는 Standard Webhooks 방식). SDK의 `validateEvent`가 두 형식을 모두 시도하므로 코드는 형식을 가리지 않는다(단위 테스트는 원문 키로 서명한 이벤트로 확인했다). 샌드박스에서 실제 웹훅으로 다시 확인한다.

### 5. 구매 (D1)

`/billing`에 서버 Action `startCheckout(plan)`을 둔다.

1. `requireUser`. 결제가 닫혀 있으면 실패를 돌려준다.
2. `syncSubscription`을 먼저 부른다. 이미 유료 구독이 있으면 결제 화면을 만들지 않고 포털로 보낸다. 구독이 둘 생기는 것을 막는다.
3. `POST /v1/checkouts/`: `products`는 그 요금제의 월간과 연간(월간이 먼저), `external_customer_id`는 사용자 ID, `success_url`은 `/billing?checkout_id={CHECKOUT_ID}`, `return_url`은 `/billing`, `customer_ip_address`는 요청의 IP.
4. 응답의 `url`로 보낸다. 주소는 저장하지 않는다.

결제 후 돌아왔을 때(`/billing?checkout_id=…`):

- 페이지가 `syncSubscription`을 한 번 부른 뒤 그린다. `checkout_id` 값은 쓰지 않는다. 돌아온 것 자체는 증거가 아니고, Polar에서 읽은 구독만 믿는다.
- 유료가 됐으면 "You are on Pro."가 보인다. 아직이면 "We are confirming your payment. Refresh in a moment."를 보여 준다.

두 탭에서 동시에 결제하면 구독이 둘 생길 수 있다. 3절의 규칙이 더 높은 요금제를 고르고, 하루 예약 작업이 "한 사용자에 유료 구독 둘"을 로그로 남긴다. 운영자가 하나를 환불하고 철회한다.

### 6. 관리 (D4)

서버 Action `openPortal()`: `POST /v1/customer-sessions/`(`external_customer_id`, `return_url` = `/billing`)을 부르고 `customer_portal_url`로 보낸다. 누를 때마다 새로 만들고 저장하지 않는다.

- 해지, 해지 취소, 카드 변경, 영수증, Pro↔Max와 월간↔연간 전환을 포털에서 한다.
- 전환의 차액 계산은 Polar 조직 설정을 따른다. 새 조직의 기본값은 차액을 다음 청구서에 넣는 방식이고, 주기가 바뀌면 즉시 청구한다.
- 포털에서 한 일은 웹훅으로 돌아와 3절을 거친다.

### 7. 화면

`/billing`:

| 상태 | 보이는 것 |
| --- | --- |
| Free, 결제 열림 | 요금제마다 가격과 버튼 **Get Pro** / **Get Max** |
| Free, 결제 닫힘 | 지금과 같다. 안내 문장도 그대로다 |
| 유료(Polar) | "Renews on {날짜}"와 **Manage subscription** |
| 해지 예약 | "Ends on {날짜}. You keep {요금제} until then."과 **Manage subscription** |
| 결제 실패 중 | "The last payment failed. Update your card to keep {요금제}."와 **Manage subscription** |
| 수동 부여 | 지금과 같다. 구매 버튼과 관리 버튼이 없다 |

`/pricing`:

- 결제가 열려 있으면 Pro와 Max의 "Available soon" 자리에 **Get Pro** / **Get Max** 링크가 온다. `/billing`으로 간다. 로그인하지 않았으면 로그인을 거쳐 `/billing`으로 간다.
- 질문 "When can I buy Pro or Max?"를 "How do I pay?"로 바꾼다. 답: 결제는 Polar가 판매자로 처리하고, 카드 정보는 Stagekeeper에 오지 않는다.

`/settings/account`:

- 유료 구독이 있으면 삭제 확인 영역에 한 줄을 더한다: "Your {요금제} subscription ends now. The rest of the paid period is not refunded."
- 환불 기간 안이면 지우기 전에 이메일로 환불을 요청하라는 문장을 함께 둔다.

정확한 문구는 구현 때 `product-copy.md`에 잠근다. 밑줄은 쓰지 않는다.

### 8. 계정 삭제 (D5)

`deleteUserAccount`의 순서를 바꾼다.

1. 행의 `source`가 `"polar"`이거나 `polarSubscriptionId`가 있으면 `DELETE /v1/customers/external/{userId}?anonymize=true`를 부른다.
   - 204 또는 404(고객 없음)면 계속한다.
   - 그 밖의 실패면 삭제를 멈추고 "Could not end your subscription. Try again, or write to {이메일}."을 돌려준다. 계정은 그대로다.
2. GitHub 토큰 폐기(지금과 같다. 실패해도 계속한다).
3. `User` 행 삭제와 삭제 기록(지금과 같다).

- 결제가 닫힌 환경에서 Polar 필드가 있는 행을 만나면 1번에서 멈춘다. 설정을 뺀 상태에서 구독자를 지우면 결제가 남기 때문이다.
- 운영자 명령 `npm run account:delete`도 같은 함수를 쓰므로 같은 순서를 따른다.
- 1번이 성공하고 3번이 실패하면 구독은 끝났는데 계정이 남는다. 다시 누르면 1번은 404로 지나가고 3번을 다시 한다. 그 사이의 웹훅이 요금제를 Free로 맞춘다.
- 모듈 방향: `account`가 `billing`을 쓴다. `billing`은 `projects`를 쓴다.

### 9. 하루 예약 작업

`/api/cron/github-maintenance`에 한 단계를 더한다.

- `source`가 `"polar"`인 행을 `syncedAt`이 오래된 순으로 최대 200개 다시 맞춘다. 빠진 웹훅과 꺼진 엔드포인트를 여기서 잡는다.
- 기한이 지난 `PolarWebhookDelivery`를 지운다.
- 결제가 닫혀 있으면 건너뛴다. 이 단계가 실패해도 GitHub 정리의 응답은 바꾸지 않고 로그만 남긴다.

### 10. 법적 문서와 문구

- 약관 "Plans and payment": 미래형 문장을 현재형으로 바꾼다. Polar가 판매자이고, 구독은 해지할 때까지 갱신되고, 해지와 카드 변경은 Plan 화면의 **Manage subscription**에서 한다.
- 처리방침: Polar를 위탁사 목록에 넣는다. 넘기는 것은 계정의 내부 ID와 결제를 시작한 요청의 IP다. Polar가 직접 받는 것은 이메일, 이름, 청구 주소, 결제 수단이다. Stagekeeper가 저장하는 것은 구독 ID, 상태, 주기, 기간이 끝나는 시각이다. 계정을 지우면 Polar의 고객 정보도 지워 달라고 요청하고, Polar는 세금 기록에 필요한 주문 기록을 익명으로 남긴다.
- 약관, 처리방침, 요금제 질문은 결제 상태에 따라 두 가지 모습을 가진다(D10). 닫혀 있으면 지금 문장과 지금 시행일이고, 열리면 위의 현재형 문장과 `POLAR_OPENED_ON`의 날짜다. 두 모습을 모두 테스트한다.
- 이 페이지들은 정적이라 환경 변수를 바꾼 뒤 다시 배포해야 바뀐다. Vercel은 환경 변수를 바꾸면 다시 배포해야 적용되므로 여는 절차와 같다.
- `product-copy.md` §21(버튼, 질문, Plan 화면), §22(Polar 문장), §23(삭제 확인 줄)을 고친다.

### 11. 운영 문서

`docs/architecture/verification.md` 또는 새 운영 절에 적는다.

- 환경 변수 여덟과 Polar 쪽 설정(상품 넷, 웹훅 엔드포인트와 이벤트 둘, 토큰 권한 넷, 포털의 요금제 전환 켜기).
- 환불 절차: Polar 대시보드에서 환불한 뒤 구독을 철회한다. 환불만으로는 구독이 끝나지 않는다.
- 결제를 닫는 방법: 운영 환경 변수에서 `POLAR_ACCESS_TOKEN`을 빼고 다시 배포한다. 닫기 전에 구독자가 있으면 계정 삭제가 멈추므로, 닫는 것은 사고 대응용이다.

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `src/server/billing/` (설정, Polar 호출, 서명 확인, 맞추기, `api.server.ts`, `contracts.ts`, 테스트) | add | 결제의 서버 쪽 전부 | medium: 외부 API. 테스트는 Polar 호출 함수를 가짜로 바꾼다 |
| `package.json`, `package-lock.json` | update | `@polar-sh/sdk`를 정확한 버전으로 추가 | medium: 결제 경로의 새 의존성. 출시가 잦다(3주에 7번) |
| `src/app/api/polar/webhook/route.ts` | add | 웹훅 진입점 | medium: 인증 없이 열린다. 서명과 크기 제한으로 막는다 |
| `prisma/schema.prisma`, 새 마이그레이션 | update/add | `Subscription` 필드, `PolarWebhookDelivery` | low: 더하기만 한다 |
| `scripts/rehearsals/rehearse-shared-distribution.mjs` | update | 검토된 마이그레이션 목록과 스키마 해시 | none |
| `src/server/projects/availability-service.ts`와 테스트 | update | `changeUserPlan`이 `source`와 Polar 필드를 받는다 | medium: 요금제 변경의 유일한 경로. 기본값으로 기존 호출을 지킨다 |
| `src/server/account/api.server.ts`, `deletion` 테스트 | update | 삭제 전에 Polar 고객을 지운다 | high: 되돌릴 수 없는 동작의 순서를 바꾼다 |
| `src/app/api/cron/github-maintenance/route.ts`와 테스트 | update | 다시 맞추기와 정리 | low |
| `scripts/checks/verify-server-boundaries.mjs`, `docs/architecture/server.md` | update | 새 모듈과 방향(`account → billing → projects`) | none |
| `src/app/(app)/billing/page.tsx`, `src/fsd/pages/billing/` | update | 구매·관리 영역, 복귀 처리 | medium |
| `src/fsd/features/`(구매, 포털 Action) | add | 서버 Action 둘 | low |
| `src/fsd/pages/pricing/` | update | 버튼과 질문 | low |
| `src/fsd/pages/account-settings/`, `src/app/(app)/settings/account/page.tsx`, `features/delete-account` | update | 구독 안내 줄, 실패 문구 | low |
| `src/fsd/pages/legal/model/` | update | 약관, 처리방침, 시행일 | medium: 법적 문서 |
| `docs/conventions/product-copy.md` | update | §21, §22, §23 | low |
| `docs/architecture/verification.md` | update | 운영 절차 | none |
| `tests/server/`(웹훅 경로, 통합) | add | 경로와 실제 DB에서의 맞추기 | none |

## Safety Analysis

- **돈이 걸린 판단은 한 곳에서 한다.** 요금제를 유료로 올리는 근거는 서버가 토큰으로 Polar에서 직접 읽은 구독뿐이다. 브라우저가 가져온 값(`checkout_id`, 복귀 주소)과 웹훅 본문의 상태 값은 쓰지 않는다.
- **웹훅 위조.** 서명과 5분 시각 확인을 통과해도 웹훅은 "다시 읽기"만 일으킨다. 위조가 성공해도 얻는 것은 Polar를 한 번 더 읽게 하는 것이다.
- **순서와 중복.** 다시 읽는 방식이라 어떤 순서로 몇 번 와도 결과가 같다.
- **Polar 장애.** 읽기가 실패하면 요금제를 바꾸지 않는다. 웹훅은 500을 돌려 다시 받고, 하루 예약 작업이 한 번 더 맞춘다.
- **결제 닫힘.** 환경 변수가 없으면 구매 버튼, 웹훅, 다시 맞추기가 모두 꺼지고 법적 문서도 지금 문장을 보여 준다. 수동 부여와 한도 강제는 그대로다.
- **수동 부여.** Polar 구독이 없는 `"manual"` 행은 맞추기가 건드리지 않는다. 리허설과 `plan:grant`는 지금처럼 움직인다.
- **계정 삭제.** Polar 호출이 실패하면 삭제를 멈춘다. 결제가 남은 채 계정만 사라지는 경우를 막는다.
- **사용자 ID를 밖에 넘긴다.** `User.id`는 뜻이 없는 임의 문자열이다. 계정을 지우면 Polar의 고객에서도 지워진다.
- **한도 축소.** 요금제가 내려갈 때의 프로젝트 처리는 기존 코드이고 이미 테스트가 있다.

확인한 항목:

- [x] 앱 진입점과 라우팅 경계: 새 경로는 `/api/polar/webhook` 하나. `proxy.ts`의 matcher는 그대로이고 `/api`는 이미 제외돼 있다
- [x] 정적 `import` / `export from`: 새 모듈의 공개 입구는 `api.server.ts`와 `contracts.ts`
- [x] barrel export(`index.ts`) 경유 참조: 새 feature의 `index.server.ts`
- [x] 테스트와 스크립트 참조: `changeUserPlan`을 부르는 리허설 스크립트 둘과 `grant-plan.ts`는 기본값으로 그대로 움직인다
- [x] 런타임 side effect 또는 초기화 코드: 설정은 부를 때 읽는다. 모듈을 불러오는 것만으로 Polar를 부르지 않는다
- [x] API, 외부 SDK 영향: 새 의존성은 `@polar-sh/sdk` 하나(딸린 의존성 없음). 외부 호출은 Polar API 넷
- [x] 출시된 plugin·서버와 함께 쓰는 상태: plugin은 바뀌지 않는다. `Subscription`의 새 열은 null을 허용해 지금 운영 중인 서버가 무시한다

확인하지 못한 것:

- Polar의 실제 동작. 위의 Polar 사실은 문서와 OpenAPI에서 읽은 것이고, 샌드박스에서 실행해 확인하는 것이 실행 계획 5단계다.
- 고객 삭제가 남은 기간을 환불하는지. 문서에 없다. 샌드박스에서 환불하지 않는 것을 확인했고(아래 "샌드박스 확인 결과"), 삭제 확인 문구는 그대로다.
- `past_due` 구독이 구독 목록 API에 그 상태로 나오는지. 스키마에는 있다.

## Approval

승인 메모:

- 결정 D1~D10은 2026-12-12에 사용자가 하나씩 골랐다.
- 샌드박스 확인은 운영자의 샌드박스 준비가 끝난 뒤 따로 승인받아 실행한다. 그 전까지 Polar의 실제 동작은 미확인으로 남는다.
- PR 병합, 운영 환경 변수 설정, 운영 반영, 결제 개시는 각각 따로 승인받는다.

## Execution Plan

1. 설정 읽기, Polar 호출, 서명 확인과 그 테스트.
2. 스키마와 마이그레이션, `changeUserPlan` 확장, `syncSubscription`과 테스트.
3. 웹훅 경로, 하루 예약 작업, 계정 삭제 순서와 테스트.
4. `/billing`, `/pricing`, `/settings/account` 화면과 Action, 문구 잠금, 약관과 처리방침.
5. 샌드박스 확인. 운영자가 준비한 샌드박스 값으로 구매, 복귀, 해지 예약, 해지 취소, 요금제 전환, 결제 실패 카드, 환불 후 철회, 계정 삭제를 실행한다.
6. 검증 명령, 화면 확인(1280, 375, 다크), dev로 PR.
7. (따로 승인) 병합, 운영 DB 마이그레이션, 운영 반영. 이때는 결제가 닫힌 상태다.
8. (따로 승인) Polar 심사가 끝난 뒤 운영 값을 넣고 결제를 연다. 실제 카드로 한 번 사고 환불한다.

운영자가 준비할 것:

- 5단계 전: Polar 샌드박스 조직, 상품 넷, 토큰, 웹훅 엔드포인트. 웹훅은 공개 주소가 필요하므로 Vercel 미리보기 배포의 주소를 쓰거나 `polar webhook listen`을 쓴다.
- 8단계 전: Polar 운영 조직의 심사 통과, 상품 넷, 토큰, 웹훅 엔드포인트, Vercel 운영 환경 변수.

## Verification Plan

실행할 검증:

```bash
npm run check
npm run test:fsd
npm run test:server
npm run verify:fsd
npm run verify:server
npm run verify:shared
npm run verify:design
npm run test:architecture
npm run build
```

검증 기준:

- 모든 명령이 통과한다.
- 단위 테스트: 서명이 틀리거나 시각이 5분을 넘으면 거부한다. 같은 `webhook-id`는 한 번만 처리한다. 구독 목록의 각 조합(없음, active, 해지 예약, past_due, canceled, 둘 이상, 모르는 상품)에서 요금제가 3절대로 나온다. 수동 부여 행은 바뀌지 않는다. Polar 읽기가 실패하면 아무것도 바뀌지 않는다.
- 계정 삭제 테스트: Polar 고객 삭제가 실패하면 `User` 행이 남는다. 404면 계속한다. Polar 필드가 없는 계정은 Polar를 부르지 않는다.
- 결제가 닫힌 환경에서 화면과 동작이 지금과 같다(기존 테스트와 화면 캡처 비교).
- 샌드박스에서 실행 계획 5단계의 여덟 경우가 각각 기대한 요금제와 화면을 낸다.
- 1280px, 375px, 다크 모드에서 가로 넘침이 없다.

## Verification Results

2026-12-12, 작업 브랜치 `harness/polar-checkout-proposal`에서 실행했다.

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| `npm run check` | 통과 | 858개 중 850 통과, 8 건너뜀(기존) |
| `npm run test:fsd` | 통과 | 476개 |
| `npm run test:server` | 통과 | 함께 둔 테스트 559개, `tests/server` 183개 |
| `npm run verify:fsd`, `verify:server`, `verify:shared`, `verify:design` | 통과 | |
| `npm run test:architecture` | 통과 | 740개 중 733 통과, 7 건너뜀(기존) |
| `npm run build` | 통과 | |
| 화면 확인 | 통과 | `npm run app:verify`에 가짜 `POLAR_` 값을 넣어 열린 상태를 띄웠다. 요금제·약관·처리방침·Plan 화면의 여섯 상태·계정 화면을 1280px, 375px, 다크에서 보았고 가로 넘침은 0이다. 구독 상태는 시험 DB의 행을 바꿔 만들었다 |
| 실패 경로 | 통과 | 가짜 토큰으로 **Get Pro**를 누르면 Polar 샌드박스가 거부하고 "Couldn't reach the payment service. Try again."이 보인다 |
| 통합 테스트 | 실행 안 함 | 이 컴퓨터에 PostgreSQL이 없다. CI가 실행한다 |
| 샌드박스 확인 | 통과 | 2026-12-12에 실행했다. 결과는 아래 "샌드박스 확인 결과"에 있다 |

구현하며 정한 것:

- 수동 부여 요금제의 Plan 화면 문장은 결제가 열려 있으면 "This plan was set by hand and has no subscription. To change it, write to {이메일}."이다. "Checkout is being built"는 닫힌 상태에서만 보인다.
- 알려진 웹훅 이벤트는 종류와 관계없이 고객의 사용자 ID가 있으면 그 사용자의 구독을 다시 읽는다. 모르는 종류는 읽지 않고 204로 답한다.
- 웹훅 전달 기록은 7일 뒤에 지운다.
- 결제에서 돌아온 요청은 구독을 다시 읽은 뒤 `/billing`으로 한 번 더 이동한다. Polar가 복귀 주소에 `customer_session_token`을 덧붙이기 때문이다(샌드박스에서 확인). 구독이 아직 보이지 않으면 `/billing?notice=confirming`으로 이동해 확인 중 안내를 보인다.

### 샌드박스 확인 결과

2026-12-12, `origin/dev`의 `8f6722e0`을 `npm run app:verify`로 띄우고 Polar 샌드박스 조직(상품 넷, 권한 넷의 토큰)에 연결했다.
웹훅은 Polar CLI 3.7.0의 `polar webhook listen`으로 로컬 앱에 전달했다. 환불과 철회는 Polar 대시보드에서 했다.

| 경우 | 결과 | 확인한 것 |
| --- | --- | --- |
| 구매 | 통과 | **Get Pro**가 월간과 연간을 함께 보이는 Polar 결제 화면을 연다. 테스트 카드 결제 뒤 요금제가 Pro가 된다 |
| 복귀 | 통과 | `/billing`으로 돌아오고 "Renews on January 12, 2027."이 보인다 |
| 해지 예약 | 통과 | 포털에서 해지하면 "Ends on January 12, 2027. You keep Pro until then."이 보인다 |
| 해지 취소 | 통과 | 포털의 **Keep subscription** 뒤 다시 "Renews on …"이 보인다 |
| 요금제 전환 | 통과 | 포털에서 Pro 월간을 Max 월간으로 바꾸면 바로 Max가 된다 |
| 결제 실패 | 통과 | 첫 결제의 거절 카드는 결제 화면에서 막히고 Free가 유지된다. 갱신 실패는 구독이 `past_due`가 되고 "The last payment failed. Update your card to keep Pro."가 보이며 Pro가 유지된다. 정상 카드를 기본으로 바꾸면 Polar가 다시 청구해 `active`로 돌아온다 |
| 환불 후 철회 | 통과 | 주문을 전액 환불하고 구독을 즉시 해지하면 요금제가 Free가 되고 구매 버튼이 다시 보인다 |
| 계정 삭제 | 통과 | 연간 구독 중 삭제하면 Polar 고객이 지워지고 구독이 그 자리에서 끝난다. 환불은 없다 |

갱신 실패는 이렇게 만들었다. 정상 카드로 구독하고, 포털에서 청구 때 거절되는 Stripe 테스트 카드(`4000 0000 0000 0341`)를 기본으로 바꾼 뒤,
`subscriptions:write` 토큰으로 `PATCH /v1/subscriptions/{id}`의 `current_billing_period_end`를 몇 분 뒤로 옮긴다.
주기가 넘어간 뒤 청구까지 15분이 걸렸다. Polar 문서에 샌드박스용으로 적힌 절차는 아니다.

확인된 Polar의 동작:

- 서명 검증은 CLI가 준 비밀값으로 통과했고 모든 전달이 204를 받았다. 앱용 토큰의 권한 넷으로 결제 시작, 구독 조회, 포털, 고객 삭제가 모두 됐다.
- 고객 삭제는 남은 기간을 환불하지 않는다. 삭제 확인 문구는 그대로 둔다. 지워진 고객의 이름과 이메일은 익명 값으로 바뀌고 주문 기록은 남는다.
- 청구지가 대한민국이면 가격에 부가세가 포함된다($12 중 $1.09).
- 요금제를 올리면 새 요금제가 바로 적용되고 차액은 다음 청구서에 더해진다(조직 설정의 기본값).
- 구매자 이메일은 메일을 받는 도메인이어야 한다.

확인하지 않은 것: 재시도가 모두 실패한 뒤의 종료(문서상 21일째). 앱이 받는 것은 구독 종료이고, 그 경로는 환불 후 철회와 계정 삭제에서 확인했다.

### 운영 확인 결과

2026-12-12에 `ec4d595e`(이 제안의 구현)와 `8291dac1`(복귀 주소 수정, #669)을 차례로 `main`에 올렸다. 운영 DB에는 그 전에 `20261212060000_polar_subscription`을 적용했다. 이때까지 결제는 닫혀 있었다.
Polar 운영 조직은 2026-12-13에 심사를 통과했다. 같은 날 `POLAR_OPENED_ON=2026-12-13`을 넣고 다시 배포해 결제를 열었다.

| 경우 | 결과 | 확인한 것 |
| --- | --- | --- |
| 열림 | 통과 | `/pricing`에서 "Checkout is not open yet"이 사라지고 Pro와 Max가 `/billing`으로 간다. 약관과 처리방침이 "Effective December 13, 2026"을 보인다. 서명 없는 웹훅 요청은 403이다 |
| 실제 구매 | 통과 | 운영자가 한국 카드로 Pro 월간을 샀다. 청구액은 $12(부가세 $1.09 포함)다. 웹훅이 서명 확인을 통과했고 요금제가 Pro(`polar`, `active`, 월간, 기간 끝 2027-01-12)가 됐다 |
| 철회와 환불 | 통과 | Polar 대시보드에서 구독을 즉시 철회하고 주문을 전액 환불했다. 철회의 웹훅도 처리됐다. Polar는 결제 수수료를 돌려주지 않는다 |

시험 계정과 그 영향:

- 시험에는 운영자 본인의 계정을 썼다. 손으로 붙인 Max이고 사용 중인 프로젝트가 넷이라, 결제 버튼이 보이도록 행의 요금제만 SQL로 Free로 바꿨다.
- 그 상태에서는 사용 중인 프로젝트(4)가 Free 한도(1)를 넘어 `changeUserPlan`이 `ProjectIntegrityError`를 냈다. 웹훅은 약 1분 30초 동안 500을 받았고, 결제에서 돌아온 요청도 구독을 맞추지 못해 확인 중 안내를 보였다.
- 행을 Max로 되돌리자 Polar의 다음 재시도가 Pro를 적용했다. 시험 뒤 행은 처음 값(Max, `manual`, 메모)으로 되돌렸고 사용 중인 프로젝트 넷은 그대로다.
- 실제 사용자는 이 상태가 되지 않는다. 결제는 한도를 올리기만 하고, 손으로 붙인 요금제의 Plan 화면에는 결제 버튼이 없다.

결제 뒤 복귀:

- Polar 결제 화면은 결제 성공, 주문 생성, 웹훅 전달 성공을 모두 본 뒤에 복귀 주소로 보낸다. 15초 안에 셋이 갖춰지지 않으면 Polar의 확인 화면으로 갔다가 결제가 끝나는 대로 복귀 주소로 보낸다(Polar 공개 소스의 `clients/packages/checkout/src/hooks/fulfillment.ts`와 `clients/apps/web/src/hooks/checkout.ts`).
- 그래서 보통은 돌아왔을 때 DB가 이미 새 요금제다. 복귀 요청의 다시 읽기는 웹훅이 늦거나 실패할 때를 덮는다.
- 확인 중 안내는 웹훅과 복귀 요청의 다시 읽기가 둘 다 실패할 때만 보인다. 서버 오류나 Polar 장애일 때라, 화면이 스스로 다시 확인해도 결과가 같다.
- 운영의 복귀 요청이 다시 읽기를 거친 것은 로그로 보았다(`Could not read the subscription after checkout`). 다시 읽기가 실패해도 복귀 처리는 이동할 경로를 돌려주므로, 그 요청은 `/billing?notice=confirming`으로 이동했고 주소에서 토큰이 빠졌다. 주소창은 직접 보지 않았다.
- 로그인이 풀린 채 돌아오면 로그인 화면 주소에 토큰이 남았다. 로그인 화면으로 보내는 proxy가 원래 주소의 질의를 로그인 주소와 `callbackUrl`에 그대로 옮겼기 때문이다. 결제 개시 뒤(2026-12-13) 로그아웃 상태 요청으로 찾았고, 로그인 화면으로 보낼 때 `callbackUrl`만 넘기고 거기서 `customer_session_token`을 빼도록 고쳤다(브랜치 `harness/login-callback-token`).

## Risks and Rollback

잔여 리스크:

- 약관과 처리방침의 결제 문장은 변호사가 검토하지 않았다.
- 한국 세무(사업자등록, 부가세, 통신판매업 신고)는 확인되지 않은 채 결제를 열었다(2026-12-13). 세무사 확인이 남아 있다.
- 결제 실패 중 최대 21일 동안 유료 기능을 쓴다(D3).
- 계정 삭제는 남은 기간을 환불하지 않는다(D5). 사용자가 환불 기간 안에 지우면 이메일로 환불을 요청해야 한다.
- Polar가 웹훅 엔드포인트를 끄면(연속 10개 실패) 하루 예약 작업이 맞출 때까지 최대 하루 늦는다.
- Polar API 버전은 분기마다 바뀐다. 고정한 버전이 지원에서 빠지기 전에 올려야 한다.
- `@polar-sh/sdk`는 출시가 잦은 초기 패키지다. 버전을 고정하고, 올릴 때 변경 내용을 읽는다.

롤백 방법:

- 결제만 닫기: 운영 환경 변수를 빼고 다시 배포한다. 이미 산 사람의 요금제는 마지막 상태로 남고, Polar에서의 청구는 계속된다. 닫은 동안은 운영자가 Polar 대시보드에서 직접 처리한다.
- 코드 되돌리기: PR을 revert한다. 추가한 열과 표는 남겨도 옛 코드가 무시한다. 구독자가 있는 상태에서 되돌리면 계정 삭제가 Polar 구독을 끝내지 않으므로, 되돌리기 전에 구독자를 Polar에서 확인한다.

## Completion or Closure Notes

완료 기록(`status: "completed"`일 때 작성):

- completed-at: 2026-12-13
- verification-summary: front matter와 Verification Results 참고
- implementation PR/commit: #665(`ba2435c5`) 구현, #669(`3a7c4c2c`) 복귀 주소 수정. 운영 반영 `ec4d595e`, `8291dac1`(2026-12-12), 결제 개시 2026-12-13. 이 문서를 옮긴 PR(브랜치 `harness/paid-launch-proposals-complete`)
- changed files summary: Affected Files와 같다. #669가 `src/app/(app)/billing/page.tsx`와 `src/fsd/shared/routes/billing.ts`에 복귀 처리(다시 읽은 뒤 `/billing` 또는 `/billing?notice=confirming`으로 이동)를 더했다
- remaining follow-up: 한국 세무 확인. 약관과 처리방침의 변호사 검토 여부는 운영자가 정한다. 고정한 Polar API 버전(`2026-10`)이 지원에서 빠지기 전에 올린다. 지원 메일을 `stagekeeper.dev` 주소로 바꾸면 Polar 대시보드의 메일 도메인 경고가 사라진다(선택)

## Review Checklist

- [x] 모든 `{placeholder}`를 처리했고, pending 문서의 완료/닫힘 전용 `TBD` 외에는 현재 상태에 맞게 갱신했다.
- [x] `status`는 `pending`, `completed`, `closed`만 사용했다.
- [x] 문서 위치와 `status`가 일치한다.
- [x] `stage`는 pending 문서에서만 사용했다.
- [x] `proposal-size`는 standard다.
- [x] 승인 기록은 front matter를 단일 기준으로 사용한다.
- [x] 변경 범위와 제외 범위가 명확하다.
- [x] 영향 파일별 작업과 판단 근거가 적혀 있다.
- [x] 검증 계획과 롤백 방법이 있다.
