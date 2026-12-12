---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-11"
approved-by: "user:Sangeok"
approved-at: "2026-12-11"
approval-scope: "이 제안서의 공개 페이지 구현과 dev로의 PR 작성. PR 병합과 운영 반영은 따로 승인"
completed-at: "2026-12-11"
verification-summary: "check, test:fsd, test:server, verify:fsd·server·shared·design, test:architecture, build 통과. app:verify에서 세 경로, sitemap, 푸터 링크와 1280·375·다크 확인. 운영에서 세 경로 200 확인"
closed-at: null
closed-by: null
closed-reason: null
owners: ["user:Sangeok"]
related:
  - "docs/proposals/completed/2026-09-04-harness-platform-phase-4-entitlement.md"
  - "docs/conventions/product-copy.md"
  - "docs/conventions/design.md"
---

# 요금제, 개인정보 처리방침, 이용약관 공개 페이지를 만든다

## Summary

공개 페이지 셋(`/pricing`, `/privacy`, `/terms`)을 만들고, 랜딩과 docs의 푸터에서 연결한다.
요금제 페이지는 가격(Pro 월 $12, Max 월 $29, 연 결제 $120·$290)과 한도 비교표를 보여 준다.
결제는 이 제안에 없다. Pro와 Max의 구매 버튼 자리에는 눌리지 않는 "Available soon"을 둔다.
이 제안은 세 단계 가운데 첫째다. 둘째는 계정 삭제 기능, 셋째는 Polar 결제 연동이고 각각 따로 제안한다.

## Goal

- 방문자가 가입 전에 가격과 요금제별 한도를 본다.
- 서비스가 어떤 개인정보를 모으고 어디에 두는지, 어떤 조건으로 쓰는지 공개한다.
- Polar 계정 심사가 요구하는 가격·약관·처리방침이 사이트에 있다.
- 작업 유형: 공개 경로 추가, 공통 푸터 추가, 문구 규칙 갱신.

## Proposal Size

`proposal-size`: standard

선택 근거:

- 공개 경로(인증 없이 열리는 경로)를 셋 추가한다.
- 법적 동의와 개인정보 안내 문서를 새로 공개한다.
- 5개 이상 파일을 바꾼다.

## Current State

- 가격은 어디에도 없다. `/billing`(로그인 필요)이 한도 비교표와 "Pricing and checkout are being built. Plans are set by hand for now."를 보여 준다.
- 한도는 `packages/shared/plans/limits.mjs`에 있고, 표는 `src/fsd/entities/account-plan/model/plan-matrix.ts`가 그 값으로 만든다.
- 개인정보 처리방침과 이용약관이 없다. 계정 삭제 기능도 없다.
- 공개 경로는 `src/server/auth/config.base.ts`의 `PUBLIC_EXACT`(`/`, `/docs` 다섯)와 `/login`이다.
- 푸터는 랜딩(`landing-page.tsx`)과 docs(`docs-shell.tsx`)가 따로 가진다. 랜딩 푸터는 Stagekeeper · Docs · "Works with Claude Code · GitHub sign-in"이다.
- 요금제 도입 제안서(2026-09-04 완료)는 Polar 결제, 가격, 랜딩 가격표를 후속으로 미뤘다.
- 2026-12-10에 개발자 서비스 20곳의 첫 페이지를 받아 본 결과 요금제 20곳, 약관 19곳, 처리방침 18곳이 푸터에서 연결된다.

## Decisions

2026-12-11 대화에서 사용자가 정했다.

| 항목 | 결정 |
| --- | --- |
| 가격 | Pro 월 $12 또는 연 $120. Max 월 $29 또는 연 $290. 통화는 달러 |
| 순서 | 공개 페이지 → 계정 삭제 기능 → Polar 결제 연동. 각각 PR 하나 |
| 결제 전 버튼 | Free는 **Start free**. Pro와 Max는 눌리지 않는 **Available soon** |
| 환불 | 결제 후 14일 안에 요청하면 전액. 그 뒤로는 없음. 언제든 해지할 수 있고, 낸 기간이 끝날 때까지 쓴다 |
| 연락처 | `hamsoo159@gmail.com` |
| 운영 주체 | "Sangeok Ham, an individual based in the Republic of Korea" |
| 계정 삭제 | 설정 화면의 삭제 버튼(둘째 단계). 그 전까지 처리방침은 "이메일로 요청하면 30일 안에 삭제"로 적는다 |
| 언어 | 영어만 |
| 준거법 | 대한민국 법, 대한민국 법원(도시는 적지 않는다). 거주지의 강행 소비자 보호 규정은 그대로라는 문장을 함께 둔다 |

## Scope

포함 범위:

- 공개 경로 `/pricing`, `/privacy`, `/terms`와 그 화면, 문구, 테스트
- 랜딩·docs·새 페이지가 함께 쓰는 공개 푸터
- `PUBLIC_EXACT`, `sitemap.ts`
- 한도 비교표를 요금제 페이지와 `/billing`이 함께 쓰도록 옮기는 일
- `/billing`의 안내 문장
- `docs/conventions/product-copy.md`의 새 절(요금제, 법적 문서)과 §16·§20의 푸터 규칙

제외 범위:

- 결제, Polar 연동, 구독 상태 화면(셋째 단계)
- 계정 삭제 기능(둘째 단계)
- 한도 값과 요금제 구성의 변경
- 쿠키 배너(분석·광고 쿠키를 쓰지 않는다), 한국어판, 환불 전용 페이지, 연락처 전용 페이지
- 상태 페이지, 변경 기록 페이지

## Proposal

### 1. 경로와 구성

| 경로 | 내용 | 폭 |
| --- | --- | --- |
| `/pricing` | 요금제 셋의 가격과 버튼, 한도 비교표, 자주 묻는 것 | `max-w-marketing` |
| `/privacy` | 개인정보 처리방침 | 본문 열 `max-w-3xl` |
| `/terms` | 이용약관 | 본문 열 `max-w-3xl` |

- 셋 다 정적 페이지이고 로그인 없이 열린다. `PUBLIC_EXACT`와 `sitemap.ts`에 넣는다.
- 머리는 기존 `SiteHeader` 위젯을 쓴다.
- 화면 코드는 `src/fsd/pages/pricing`과 `src/fsd/pages/legal`에 둔다. `src/app`에는 경로 파일만 둔다.

### 2. 공개 푸터

- 위젯 `src/fsd/widgets/site-footer`를 만들고 랜딩, docs, 새 페이지 셋이 함께 쓴다.
- 링크: **Docs** · **Pricing** · **Privacy** · **Terms** · 연락처 이메일(`mailto:`). 왼쪽에 Stagekeeper(`/`로 연결).
- 랜딩 푸터의 "Works with Claude Code · GitHub sign-in"과 docs 푸터의 **Get started**는 없앤다. 두 내용 모두 본문과 머리에 이미 있다.
- 랜딩 머리에 **Pricing** 링크를 **Docs** 옆에 둔다.

### 3. 요금제 페이지

- 위: 요금제 셋을 나란히 둔다. 이름, 가격, 한 줄 설명, 버튼.
  - Free: "$0". 버튼 **Start free**(로그인 상태면 **Open projects**).
  - Pro: "$12 per month" 아래 "or $120 per year". 버튼 자리에 눌리지 않는 **Available soon**.
  - Max: "$29 per month" 아래 "or $290 per year". 같은 표시.
- 가운데: 한도 비교표. `/billing`과 같은 표다.
- 아래: 자주 묻는 것 넷.
  - Claude 사용료는 포함되지 않는다. 에이전트는 사용자의 Claude Code와 사용자의 구독으로 돈다.
  - 결제는 아직 열리지 않았다. 열리면 Polar가 판매자로 결제를 처리한다.
  - 언제든 해지할 수 있고, 낸 기간이 끝날 때까지 쓴다.
  - 결제 후 14일 안에 요청하면 전액 환불한다.
- 가격 값은 `src/fsd/entities/account-plan/model/plan-prices.ts` 한 곳에 둔다.
- 비교표를 만드는 `plan-matrix.ts`를 `pages/billing/model`에서 `entities/account-plan/model`로 옮긴다. 같은 층의 slice끼리는 서로 가져올 수 없기 때문이다.
- `/billing`의 안내 문장을 "Checkout is being built. Plans are set by hand for now."로 바꾼다.
- 구현에서 줄인 것: 표 화면(`<table>`)은 두 페이지가 따로 그린다. `/billing`의 표는 현재 요금제 열을 표시하고 PR #658이 그 화면을 고치고 있어, 공용 화면으로 묶지 않았다. 같은 이유로 `/billing`의 **See pricing** 링크도 넣지 않았다. 머리의 **Pricing** 링크는 공개 페이지에만 있다.
- `scripts/checks/frontend-contract-owners.test.mjs`는 `planMatrix`와 `PlanRow`를 Billing 페이지 안에만 두도록 검사했다. 소비처가 둘이 되었으므로 `planMatrix`의 소유자를 `entities/account-plan`의 공개 API로 옮기고, `BILLING_NOTE`만 Billing 내부 계약으로 남긴다.

### 4. 개인정보 처리방침

코드와 운영 설정에서 확인한 사실만 적는다. 구현 때 아래 표의 각 줄을 코드와 다시 대조한다.

| 항목 | 내용 | 근거 |
| --- | --- | --- |
| 계정 | GitHub 숫자 ID와 아이디. 이메일과 이름은 저장하지 않는다 | `User` 모델, `auth/config.ts` |
| GitHub 연결 | 저장소 연결용 접근·갱신 토큰, 설치 ID | `GitHubConnection`, `GitHubInstallation` |
| 연결한 컴퓨터 | 이름, 운영체제, 연결 비밀값의 해시, 마지막 사용 시각 | `UserToken`, `DeviceConnectRequest` |
| 프로젝트 자료 | 백로그 항목, 보드 상태, 실행 기록, 보고서의 경로와 커밋, 파이프라인 설정 | `BacklogItem`, `BoardItem`, `AgentRun`, `Report` 등 |
| 요금제 | 요금제 이름과 부여 경로 | `Subscription` |
| 쿠키 | 로그인 세션 쿠키 하나(8시간). 분석·광고 쿠키 없음 | `config.base.ts` |
| 위탁 | Vercel(호스팅, 접속 기록, 랜딩 녹화 파일), Neon(데이터베이스, 미국 AWS us-east-2), GitHub(로그인, 저장소 연결) | 운영 설정 |
| 국외 이전 | 자료는 미국에 저장된다 | 위와 같다 |
| 보유 기간 | 계정이 있는 동안. Free의 기록 표시 기간(30일)은 표시 제한이지 삭제가 아니다 | 구현 때 확인 |
| 삭제 | 이메일로 요청하면 30일 안에 계정과 자료를 지운다. 요청에 GitHub 아이디를 적는다 | 둘째 단계 뒤에 "Settings에서 직접 삭제"로 바꾼다 |
| 권리 | 열람, 정정, 삭제, 처리 정지 요청과 연락처 | |
| 그 밖 | 16세 미만 대상이 아니다. 바뀌면 이 페이지에 날짜와 함께 올린다. 시행일 | |

- 확인 결과: 서버는 소스 코드를 저장하지 않는다. 항목 제목, 메모, 파일 경로, 커밋 해시, 작업 공간 경로, 실행기 상태 글을 저장한다(스키마의 `BacklogItem`·`BoardItem`·`Report`·`Workspace`·`Runner`).
- 확인 결과: 접속 IP는 기기 연결 요청에만, SHA-256 해시로 저장한다(`clientKeyOf`, `DeviceConnectRequest.clientKey`). 처리방침에 그대로 적었다.
- Polar는 셋째 단계에서 위탁 목록에 넣는다.

### 5. 이용약관

절 구성:

1. 서비스와 운영 주체
2. 계정: GitHub 로그인, 본인 책임
3. 사용자의 Claude Code와 구독: 에이전트는 사용자 컴퓨터에서 사용자의 Claude Code로 돈다. Anthropic과 GitHub의 약관은 사용자가 지킨다
4. 허용되지 않는 사용
5. 사용자 자료의 권리는 사용자에게 있다
6. 요금제와 결제: 가격은 `/pricing`. 유료 요금제는 결제가 열린 뒤에 살 수 있고, Polar가 판매자다. 자동 갱신, 해지, 14일 환불
7. 서비스 변경과 중단, 계정 해지
8. 보증의 부인과 책임의 한도
9. 준거법과 관할
10. 약관의 변경, 연락처, 시행일

### 6. 문구 규칙

- `product-copy.md`에 "Pricing — public `/pricing`"과 "Legal — public `/privacy`, `/terms`" 절을 추가한다. 가격, 버튼 이름, 푸터 링크 이름, 페이지 제목과 설명을 copy-lock으로 잠근다. 법적 문서의 본문은 docs 본문처럼 잠그지 않는다.
- §16의 푸터 줄과 §20의 "prices를 말하지 않는다"는 줄을 고친다. docs 본문은 계속 가격을 말하지 않고 `/pricing`으로 연결한다.

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `src/app/pricing/page.tsx`, `src/app/privacy/page.tsx`, `src/app/terms/page.tsx` | add | 경로 진입점 | low |
| `src/fsd/pages/pricing/`, `src/fsd/pages/legal/` | add | 화면과 문구 | low |
| `src/fsd/widgets/site-footer/` | add | 공개 페이지 공통 푸터 | low |
| `src/fsd/entities/account-plan/` | update | 가격 값 추가, 비교표 이동 | medium: PR #658이 같은 entity와 `billing-page.tsx`를 바꾼다 |
| `src/fsd/pages/billing/` | update | 표를 entity에서 가져오고 안내 문장을 바꾼다 | medium: 위와 같다 |
| `src/fsd/pages/landing/ui/landing-page.tsx`, `src/fsd/pages/docs/ui/docs-shell.tsx` | update | 푸터 교체, 머리 링크 | low |
| `src/fsd/shared/routes/` | add | 새 경로 값 | none |
| `src/server/auth/config.base.ts`, `public-routes.test.mjs` | update | 공개 경로 셋 추가 | medium: 인증 경계. 정확히 일치하는 경로만 연다 |
| `src/app/sitemap.ts` | update | 새 경로 포함 | none |
| `docs/conventions/product-copy.md` | update | 새 절과 잠금 | low |
| 각 slice의 테스트 | add/update | 문구 잠금, 공개 경로, 표 | none |
| `scripts/checks/frontend-contract-owners.test.mjs` | update | `planMatrix` 소유자를 entity 공개 API로 옮긴다 | low: 복제·비공개 경로·페이지 재수출 거부는 유지 |
| `docs/proposals/completed/` 세 문서 | update | 옮긴 테스트 파일로 가는 링크 4개 | none |
| `src/fsd/shared/config/operator.ts` | add | 연락처와 운영 주체 표기 한 곳 | none |

## Safety Analysis

- 새 페이지는 서버 자료를 읽지 않는 정적 화면이다. 데이터 구조, API, 플러그인은 바뀌지 않는다.
- 공개 경로는 `PUBLIC_EXACT`에 정확한 경로로만 넣는다. 접두사 일치가 아니라서 `/pricing/...` 같은 하위 경로는 열리지 않는다.
- 요금제 페이지는 구매 동작이 없다. **Available soon**은 버튼이 아니라 글이다.
- 한도 비교표는 위치만 옮기고 값과 줄은 그대로다. `/billing`의 표는 같은 결과를 낸다.
- 처리방침의 각 줄은 스키마와 설정에서 확인한 것만 적고, 확인하지 못한 두 가지(소스 코드 저장, IP 저장)는 구현 때 확인한 뒤에 적는다.

확인한 항목:

- [x] 앱 진입점과 라우팅 경계: 새 경로 셋, `proxy.ts`의 matcher는 그대로
- [x] 정적 `import` / `export from`: `plan-matrix` 이동에 따른 가져오기 변경
- [x] barrel export(`index.ts`) 경유 참조: `entities/account-plan`의 공개 API에 추가
- [x] 테스트와 스크립트 참조: `plan-matrix.test.ts`, `billing-page.test.ts`를 함께 옮기거나 고친다
- [x] API, 저장소, 분석 도구, 외부 SDK 영향: 없음. 새 의존성 없음
- [x] 출시된 plugin·서버와 함께 쓰는 상태: 바꾸지 않는다

## Approval

승인 메모:

- 추가 조건 없음.
- 병합과 운영 반영은 따로 승인받는다.

## Execution Plan

1. PR #658의 상태를 확인한다. 병합됐으면 그 위에서 시작하고, 열려 있으면 `entities/account-plan`과 `billing-page.tsx`의 변경을 가장 나중에 한다.
2. 처리방침 사실 표의 각 줄과 확인하지 못한 두 가지를 코드와 대조한다.
3. 경로 값, 공개 경로, sitemap과 그 테스트.
4. 공개 푸터 위젯. 랜딩과 docs에 적용.
5. 가격 값과 비교표 이동. 요금제 페이지.
6. 처리방침과 약관 페이지.
7. `product-copy.md` 갱신과 문구 잠금 테스트.
8. 화면 확인(1280, 375, 다크)과 검증 명령.
9. dev로 PR.

## Verification Plan

실행할 검증:

```bash
npm run check
npm run test:fsd
npm run verify:fsd
npm run verify:server
npm run verify:shared
npm run verify:design
npm run test:architecture
npm run build
```

검증 기준:

- 모든 명령이 통과한다.
- 로그인하지 않은 브라우저에서 `/pricing`, `/privacy`, `/terms`가 열리고, `/pricing/x`와 `/billing`은 로그인으로 보낸다.
- `/sitemap.xml`에 새 경로 셋이 있다.
- 요금제 페이지의 표가 `/billing`의 표와 같은 값이다.
- 랜딩, docs, 새 페이지의 푸터 링크 넷과 이메일 링크가 맞는 곳으로 간다.
- 1280px, 375px, 다크 모드에서 가로 넘침이 없다.

## Verification Results

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| `npm run check` | pass | |
| `npm run test:fsd` | pass | 445개 |
| `npm run verify:fsd` · `verify:server` · `verify:shared` · `verify:design` | pass | |
| `npm run test:architecture` | pass | |
| `npm run test:server` | pass | |
| `npm run build` | pass | |
| 브라우저 확인(`app:verify`의 production build) | pass | 로그인 없이 세 경로 200, `/pricing/x`와 `/billing`은 로그인으로 307, sitemap에 세 경로, 다섯 화면의 푸터 링크, 1280·375·다크에서 가로 넘침 없음 |

## Risks and Rollback

잔여 리스크:

- 처리방침과 약관은 변호사가 검토하지 않았다. 유료 결제를 열기 전에 검토를 받을지는 운영자가 정한다.
- 한국 세무(사업자등록, 부가세)와 통신판매업 신고에 따른 표시 의무는 확인되지 않았다. 세무사 확인 결과에 따라 운영 주체 표기에 항목이 늘 수 있다.
- 개인 이메일 주소가 공개 페이지에 올라간다. 바꾸려면 주소 한 곳을 고친다.
- 가격을 공개한 뒤 결제가 열리기 전까지 Pro와 Max를 살 방법이 없었다. 2026-12-13에 결제가 열려 해소됐다(`2026-12-13-polar-checkout.md`).
- PR #658과 같은 파일을 바꾼다. 실행 순서로 충돌을 줄인다.

롤백 방법:

- PR을 revert한다. 데이터와 플러그인은 바뀌지 않으므로 revert로 끝난다.

## Completion or Closure Notes

완료 기록(`status: "completed"`일 때 작성):

- completed-at: 2026-12-11
- verification-summary: front matter와 Verification Results 참고
- implementation PR/commit: #659(`b9628fa6`). 이 문서를 옮긴 PR(브랜치 `harness/paid-launch-proposals-complete`)
- changed files summary: Affected Files와 같다. 결제 문장과 시행일은 뒤에 Polar 제안(D10)이 결제 상태에 따라 바꾸게 했다
- remaining follow-up: 처리방침과 약관의 변호사 검토 여부는 운영자가 정한다. 한국 세무 확인 결과에 따라 운영 주체 표기가 늘 수 있다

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
