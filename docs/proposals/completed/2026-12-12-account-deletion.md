---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-11"
approved-by: "user:Sangeok"
approved-at: "2026-12-11"
approval-scope: "이 제안서의 계정 삭제 구현과 dev로의 PR 작성. PR 병합과 운영 반영은 따로 승인"
completed-at: "2026-12-12"
verification-summary: "check, test:fsd, test:server, verify:fsd·server·shared·design, test:architecture, build, 삭제 통합 테스트 통과. app:verify에서 삭제, 로그아웃, 지워진 계정의 쿠키와 기기 토큰, 운영자 명령 확인. 운영 DB 마이그레이션 적용 뒤 /account-deleted 200 확인"
closed-at: null
closed-by: null
closed-reason: null
owners: ["user:Sangeok"]
related:
  - "docs/proposals/completed/2026-12-11-public-pricing-and-legal-pages.md"
  - "docs/proposals/completed/2026-12-13-polar-checkout.md"
  - "docs/conventions/product-copy.md"
  - "docs/conventions/design.md"
---

# 설정 화면에서 계정을 직접 삭제한다

## Summary

새 화면 `/settings/account`에 계정 삭제와 로그아웃을 둔다.
삭제는 GitHub 아이디를 입력해 확인하면 바로 실행되고 되돌릴 수 없다.
계정과 그 계정의 모든 자료(프로젝트, 기록, 연결한 컴퓨터, GitHub 연결, 요금제)가 지워진다.
남는 것은 삭제 시각과 GitHub 숫자 ID의 키 있는 해시뿐이고, 1년 뒤에 지운다.
이 제안은 유료 공개 세 단계 가운데 둘째다. 셋째는 Polar 결제 연동이고 따로 제안한다.

## Goal

- 사용자가 운영자에게 요청하지 않고 자기 계정과 자료를 지운다.
- 개인정보 처리방침의 삭제 안내가 실제 기능과 맞는다.
- 로그인할 수 없는 사용자의 이메일 삭제 요청을 운영자가 같은 삭제 함수로 처리한다.
- 작업 유형: 화면 추가, 서버 동작 추가, 데이터 모델 추가(표 하나), 인증 확인 보강, 문구 규칙 갱신.

## Proposal Size

`proposal-size`: standard

선택 근거:

- 되돌릴 수 없는 삭제 동작을 추가한다.
- 인증 확인(`requireUser`)과 데이터 모델을 바꾼다.
- 5개 이상 파일을 바꾼다.

## Current State

- 계정 삭제 코드는 없다. 프로젝트 연결 해제(`disconnectProject`)만 있다.
- 처리방침은 "이메일로 요청하면 30일 안에 삭제"라고 적는다(`privacy-sections.ts`). `product-copy.md` §22는 "Settings에 삭제 기능이 생길 때까지"라고 적는다.
- 설정 경로는 `/settings/devices` 하나다. 머리(`AppHeader`)의 오른쪽에 **Devices**, 요금제 표시, GitHub 아이디가 있다.
- 로그아웃 수단이 없다. `src/server/auth/index.ts`는 `auth`, `handlers`, `signIn`만 내보낸다.
- `User`는 GitHub 숫자 ID와 아이디를 가진다. 이메일은 저장하지 않는다. 계정 행은 GitHub 로그인 순간에만 만들어진다(`auth/config.ts`의 `jwt`).
- 사용자 자료를 가진 모든 표는 `User`에서 `onDelete: Cascade`로 닿는다. 닿지 않는 표는 `Template` 계열 다섯과 `GitHubWebhookDelivery`이고, 사용자 자료가 없다.
- 닿는 표 사이의 `NoAction` 관계는 넷이다: `PipelineRun.modelWorkRun`, `PipelineRun.sourceWorkRun`, `PipelineRun.continuedFromRun`, `ModelAttempt.parent`. 모두 한 프로젝트 안의 관계다. Postgres는 `NO ACTION`을 문장 끝에 검사하므로 통과할 것으로 보지만, 실제 DB에서 실행해 본 적은 없다.
- 프로젝트에는 소유자 한 명만 있다. 멤버 표가 없다.
- `requireUser()`는 세션 쿠키만 확인한다. 계정 행이 있는지는 보지 않는다. 세션은 8시간짜리 JWT라서, 다른 브라우저의 쿠키는 삭제 뒤에도 남는다.
- `authorized`(`config.base.ts`)는 쿠키가 있는 요청이 `/login`에 오면 `/projects`로 보낸다.
- GitHub: `disconnectList`(`connection-service.ts`)가 연결을 멈추고 저장된 토큰을 GitHub에서 폐기한 뒤 `{ stopped, providerRevoked }`를 돌려준다. 서버에는 앱 비공개 키가 없어 앱 설치를 지울 수 없다.
- 에이전트 요청은 매번 기기 토큰을 DB에서 찾아 인증한다(`tokens/user-query.ts`). 토큰이 없으면 401이고, 플러그인은 "The server refused this device's connection (401). Run /harness:init or $harness-init to connect it again."을 보여 준다(`harness-watch.mjs`).
- 하루 한 번 도는 정리 작업이 있다: `/api/cron/github-maintenance`(`vercel.json`, `0 18 * * *`).
- 운영자 스크립트의 선례: `scripts/grant-plan.ts`.
- `npm run app:verify`는 자체 테스트 DB를 띄운다. 연쇄 삭제를 로컬 브라우저 확인에서 실제 DB로 실행할 수 있다. 서버 통합 테스트는 CI에서만 돈다.

## Decisions

2026-12-11 대화에서 사용자가 정했다.

| 항목 | 결정 |
| --- | --- |
| 삭제 시점 | 확인하면 바로 지운다. 유예 기간과 복구는 없다 |
| 화면 | 새 화면 `/settings/account`. 머리에 링크를 둔다 |
| 에이전트가 일하는 중 | 막지 않는다. 확인 영역에 진행 중인 항목 수와 "삭제하면 멈춘다"를 보여 준다 |
| GitHub 앱 설치 | 서버가 지우지 않는다. 완료 화면과 처리방침에서 GitHub 설정에서 지우라고 안내한다. 저장된 토큰은 서버가 폐기한다 |
| 토큰 폐기 실패 | 삭제는 그대로 진행한다. 완료 화면에서 GitHub 설정에서 접근을 지우라고 알린다 |
| 삭제 기록 | 삭제 시각과 GitHub 숫자 ID의 키 있는 해시만. 아이디, 프로젝트, 요금제는 남기지 않는다 |
| 기록 보관 | 1년 |
| 유료 구독 | 이 작업에 없다. Polar 제안서가 "삭제 전에 구독을 해지한다"를 필수 조건으로 가진다. 확인 영역은 요금제도 잃는다고 적는다 |
| 확인 방식 | GitHub 아이디를 입력해야 삭제 버튼이 켜진다 |
| 재가입 뒤 사용량 | 삭제 후 다시 가입하면 사용량이 0부터 시작한다. 알려진 한계로 둔다 |
| 해시 키 | `AUTH_SECRET`에서 파생한다. 새 환경 변수를 만들지 않는다 |
| 로그아웃 | 새 화면에 **Sign out** 버튼을 둔다 |
| 운영자 삭제 | 이메일 요청을 처리하는 스크립트를 이 범위에 넣는다 |

작성자가 정하고 사용자에게 알린 것:

- 삭제된 계정의 남은 쿠키로 들어오면 쿠키를 지우고 로그인 전 화면으로 보낸다.
- 재가입은 막지 않는다. 새 빈 Free 계정이 된다.
- 삭제 전에 GitHub에 다시 로그인하게 하는 절차는 넣지 않는다.

## Scope

포함 범위:

- `/settings/account` 화면: 로그아웃, 계정 삭제
- 계정 삭제 서버 동작과 삭제 기록 표, 1년 지난 기록의 정리
- `requireUser`의 계정 존재 확인과 쿠키를 지우는 경로
- 삭제 뒤 완료 화면
- 운영자용 삭제 스크립트
- 처리방침의 삭제 절, 보유 기간 절, 시행일
- `product-copy.md`의 새 절과 §4·§22, `design.md`의 입력 확인 규칙
- 모든 관계 경로가 `Cascade`인지 보는 스키마 검사

제외 범위:

- 유료 구독의 해지와 환불(Polar 제안서)
- GitHub 앱 설치의 서버 측 삭제
- 삭제 유예와 복구, 자료 내보내기
- 재가입 뒤 사용량 복원
- 이용약관(삭제를 처리방침에 맡기는 문장이 그대로 맞다)
- 플러그인(401 안내 문구가 이미 맞다. 플러그인 버전은 올리지 않는다)

## Proposal

### 1. 화면 `/settings/account`

- 머리(`AppHeader`)의 GitHub 아이디를 `/settings/account`로 가는 링크로 바꾼다. 새 낱말을 머리에 더하지 않는다.
- 화면은 두 구역이다.
  - **Sign out**: 버튼 하나. 누르면 세션 쿠키를 지우고 `/`로 보낸다.
  - **Delete account**: 지워지는 것의 목록, 진행 중인 항목 수, 입력 칸, 삭제 버튼.
- 지워지는 것의 목록: 프로젝트와 그 백로그·보드·기록·파이프라인 설정, 연결한 컴퓨터, GitHub 저장소 연결, 요금제. 저장소와 그 안의 파일은 사용자 것이며 건드리지 않는다고 적는다.
- 진행 중인 항목이 있으면 그 수와 "삭제하면 에이전트가 멈춘다"를 보여 준다. 무엇을 진행 중으로 셀지는 보드의 상태 정의를 따르며 구현 때 정한다.
- 입력 칸: 화면에 입력할 아이디를 그대로 보여 주고, 저장된 `login`과 같아야 버튼이 켜진다. 서버도 같은 값을 다시 비교한다. 저장된 아이디는 마지막 로그인 때의 값이므로 GitHub에서 이름을 바꾼 사용자도 화면에 보이는 값을 입력하면 통과한다.
- 화면 코드는 `src/fsd/pages/account-settings`와 `src/fsd/features/delete-account`에 둔다. `src/app`에는 경로 파일만 둔다.

### 2. 삭제 동작

서버 함수 하나(`src/server/account/`)가 화면의 서버 동작과 운영자 스크립트에서 함께 불린다.

1. 사용자 행을 읽는다. 없으면 이미 지워진 것으로 끝낸다.
2. GitHub 연결이 있으면 `disconnectList`로 연결을 멈추고 토큰을 폐기한다. 결과의 `providerRevoked`를 기억한다. 실패해도 멈추지 않는다.
3. 한 트랜잭션에서 삭제 기록을 쓰고 `User` 행을 지운다. 나머지 표는 DB가 연쇄로 지운다.
4. 화면에서 불렸으면 세션 쿠키를 지우고 완료 화면으로 보낸다.

- 삭제 도중이나 직후에 도착한 에이전트 요청은 토큰이 없어 401로 끝난다. 삭제 직전에 인증을 통과한 요청의 쓰기는 외래 키가 거부한다. 자료는 남지 않는다.
- 서버 기록에는 내부 사용자 ID만 남긴다. 아이디와 GitHub ID는 적지 않는다.

### 3. 삭제 기록

새 표 `AccountDeletion`:

| 열 | 내용 |
| --- | --- |
| `id` | 식별자 |
| `githubIdHash` | `HMAC-SHA-256(키, GitHub 숫자 ID)`. 키는 `AUTH_SECRET`에서 용도 문자열로 파생한다 |
| `deletedAt` | 삭제 시각 |

- 용도: 삭제 요청이 처리되었다는 증빙, 같은 계정의 반복 삭제 확인.
- `User`와 관계를 두지 않는다. 아이디, 프로젝트, 요금제는 적지 않는다.
- `AUTH_SECRET`을 바꾸면 그 전의 기록은 같은 GitHub ID와 대조할 수 없게 된다. 기록은 남는다.
- 기존 하루 정리 작업(`/api/cron/github-maintenance`)이 `deletedAt`이 1년 지난 행을 지운다. 새 예약 작업을 만들지 않는다.
- 마이그레이션은 표 하나를 더한다. 운영 중인 `main`과 함께 써도 된다.

### 4. 지워진 계정의 남은 쿠키

- `requireUser`가 세션을 확인한 뒤 계정 행이 있는지 본다. 한 요청 안에서는 한 번만 조회한다.
- 행이 없으면 `/login`이 아니라 `/api/auth/session-ended`로 보낸다. 이 경로는 세션 쿠키를 지우고 `/`로 보낸다.
- `/login`으로 바로 보내면 안 된다. `authorized`가 쿠키가 있는 요청을 `/login`에서 `/projects`로 돌려보내 무한 반복이 된다. 접근 규칙은 `/api`에 적용되지 않는다.
- 화면과 서버 동작은 모두 `requireUser`를 거친다. `auth()`를 직접 읽는 곳은 `pricing`, 랜딩, `api/github/request.ts`(이미 계정 행을 확인한다)다. `pricing`과 랜딩은 로그인 여부로 버튼만 바꾸므로 그대로 둔다.
- 이 경로는 NextAuth의 `signOut`을 쓴다. `src/server/auth/index.ts`가 `signOut`을 내보낸다.

### 5. 완료 화면

- 삭제가 끝나면 로그인 없이 열리는 완료 화면으로 보낸다. 경로는 `/account-deleted`이고 `PUBLIC_EXACT`에 넣는다. sitemap에는 넣지 않는다.
- 내용: 계정과 자료가 지워졌다. Stagekeeper GitHub 앱은 GitHub 설정에서 직접 지운다(링크). 연결했던 컴퓨터에 남은 설정은 그 컴퓨터에서 지운다.
- 토큰 폐기가 실패했으면 "GitHub 설정에서 Stagekeeper의 접근을 지우라"는 문장을 더한다. 결과는 한 번 쓰는 쿼리 값으로 넘긴다.

### 6. 운영자 스크립트

- `scripts/delete-account.ts`: GitHub 아이디나 숫자 ID를 받아 대상 계정(아이디, 프로젝트 수, 가입 시각)을 보여 주고, `--confirm <아이디>`가 있을 때만 같은 삭제 함수를 부른다.
- DB 주소는 `grant-plan.ts`처럼 환경에서 받는다. 운영 DB에 돌릴 때는 저장소 밖의 env 파일을 `--env-file`로 넘긴다.
- 삭제 기록의 해시가 화면 삭제와 같으려면 스크립트도 같은 `AUTH_SECRET`을 받아야 한다. 없으면 실행을 거부한다.

### 7. 처리방침

- "Deleting your account": Settings → Account에서 직접 지운다. 바로 지워지고 되돌릴 수 없다. 로그인할 수 없으면 GitHub 아이디를 적어 이메일로 요청하고 30일 안에 지운다. Stagekeeper GitHub 앱은 GitHub 설정에서 직접 지운다.
- "How long it is kept": 삭제하면 삭제 시각과 GitHub ID의 단방향 해시를 1년 보관한다는 문장을 더한다.
- 시행일을 바꾼다.

### 8. 문구와 디자인 규칙

- `product-copy.md`: "Account — `/settings/account`" 절을 추가하고 화면과 완료 화면의 문구를 copy-lock으로 잠근다. §4의 머리 줄(아이디가 링크가 된다)과 §22의 삭제 줄을 고친다.
- `design.md`: "입력 확인은 되돌릴 수 없고 계정 전체에 미치는 동작에만 쓴다"를 추가한다.

### 9. 스키마 검사

- `scripts/checks/`에 테스트를 더한다. `prisma/schema.prisma`를 읽어 `User`에서 닿는 모든 관계가 `Cascade`인지, 예외가 위의 `NoAction` 넷뿐인지 본다. DB 없이 돈다.
- 나중에 누가 `Restrict`나 `SetNull` 관계를 더하면 이 검사가 실패한다.

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `prisma/schema.prisma`, `prisma/migrations/` | update/add | `AccountDeletion` 표 | low: 표 추가만 |
| `src/server/account/` | add | 삭제 함수, 해시, 기록 정리 | high: 되돌릴 수 없는 삭제 |
| `src/server/auth/guard.ts`, `index.ts` | update | 계정 존재 확인, `signOut` 내보내기 | medium: 모든 로그인 화면이 거친다 |
| `src/app/api/auth/session-ended/route.ts` | add | 쿠키를 지우는 경로 | low |
| `src/server/auth/config.base.ts` | update | `/account-deleted`를 공개 경로에 | medium: 인증 경계. 정확한 경로만 |
| `src/app/(app)/settings/account/page.tsx`, `src/app/account-deleted/page.tsx` | add | 경로 진입점 | low |
| `src/fsd/pages/account-settings/`, `src/fsd/pages/account-deleted/`, `src/fsd/features/delete-account/` | add | 화면과 서버 동작 | medium |
| `src/fsd/widgets/app-header/` | update | 아이디를 링크로 | low |
| `src/fsd/shared/routes/` | add | 새 경로 값 | none |
| `src/app/api/cron/github-maintenance/route.ts`, `src/server/github/api.server.ts` 또는 `src/server/account/` | update | 1년 지난 기록 정리 | low |
| `scripts/delete-account.ts` | add | 운영자 삭제 | high: 운영 DB에 쓴다 |
| `scripts/checks/` | add | 스키마 관계 검사 | none |
| `src/fsd/pages/legal/model/privacy-sections.ts`와 테스트 | update | 삭제 절, 보유 기간, 시행일 | low |
| `docs/conventions/product-copy.md`, `docs/conventions/design.md` | update | 새 절과 규칙 | low |
| `docs/architecture/` | update | 새 서버 영역 `account`와 경로가 문서에 필요하면 | low |
| 서버 통합 테스트 | add | 실제 DB에서 연쇄 삭제 | none: CI에서만 돈다 |

## Safety Analysis

- 삭제는 한 문장(`User` 행 삭제)이고 나머지는 DB의 외래 키가 지운다. 앱 코드가 표를 하나씩 지우지 않으므로 빠뜨릴 표가 없고, 새 표가 생기면 스키마 검사가 관계를 본다.
- 삭제 기록과 `User` 삭제는 한 트랜잭션이다. 기록만 남거나 삭제만 되는 경우가 없다.
- GitHub 토큰 폐기는 트랜잭션 밖에서 먼저 한다. 폐기 뒤에 삭제가 실패하면 계정은 남고 저장소 연결만 끊긴다. 사용자는 다시 연결하거나 다시 삭제할 수 있다.
- 다른 사람의 자료는 지워지지 않는다. 프로젝트는 소유자 한 명의 것이다.
- 서버 동작은 세션의 사용자 ID로만 대상을 정한다. 요청 본문의 ID를 받지 않는다.
- `requireUser`의 조회가 요청마다 하나 늘어난다. 머리가 이미 같은 사용자 행을 읽으므로 한 요청 안에서 묶는다.
- 쿠키를 지우는 경로는 GET이다. 다른 사이트가 이 주소를 불러 사용자를 로그아웃시킬 수 있다. 잃는 것은 로그인 상태뿐이다.
- 확인하지 못한 것: `NoAction` 관계 넷이 실제 DB의 연쇄 삭제를 막지 않는지. 구현의 첫 단계에서 로컬 테스트 DB로 확인하고, 막으면 그 관계를 `Cascade`로 바꾸는 마이그레이션을 이 제안에 더해 다시 알린다.

확인한 항목:

- [x] 앱 진입점과 라우팅 경계: 새 경로 셋(`/settings/account`, `/account-deleted`, `/api/auth/session-ended`). `proxy.ts`의 matcher는 그대로
- [x] 인증 경계: `requireUser`를 쓰는 12개 파일, `auth()`를 직접 읽는 3곳
- [x] 데이터 모델: `User`에서 닿는 관계 전부, 닿지 않는 표의 내용
- [x] 외부 서비스: GitHub 토큰 폐기와 웹훅(삭제 뒤 `github_app_authorization`은 대상이 없어 아무 일도 하지 않는다)
- [x] 출시된 plugin: 바꾸지 않는다. 401 안내가 이미 있다
- [x] DB 밖의 사용자별 저장소: 없다

## Approval

승인 메모:

- 추가 조건 없음.
- 병합과 운영 반영은 따로 승인받는다.

## Execution Plan

1. 로컬 테스트 DB에서 자료가 든 계정의 `User` 행을 지워 `NoAction` 관계 넷이 막지 않는지 확인한다.
2. `AccountDeletion` 표와 마이그레이션, 스키마 검사.
3. 삭제 함수, 해시, 기록 정리와 그 테스트. 정리 작업에 연결.
4. `signOut` 내보내기, 쿠키를 지우는 경로, `requireUser`의 존재 확인.
5. `/settings/account` 화면(로그아웃, 삭제)과 머리 링크.
6. 완료 화면과 공개 경로.
7. 운영자 스크립트.
8. 처리방침, `product-copy.md`, `design.md`, 문구 잠금 테스트.
9. 화면 확인과 검증 명령.
10. dev로 PR.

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

- 모든 명령이 통과한다. 서버 통합 테스트는 PR의 CI에서 통과한다.
- `app:verify`의 브라우저에서 자료가 든 계정으로:
  - 아이디를 입력하기 전에는 삭제 버튼이 꺼져 있고, 틀린 값으로는 서버가 거부한다.
  - 삭제하면 완료 화면이 열리고, 테스트 DB에서 그 사용자와 이어진 모든 표의 행이 0개다. `AccountDeletion`에 행이 하나 있고 아이디가 들어 있지 않다.
  - 삭제 전에 복사해 둔 쿠키로 `/projects`를 열면 쿠키가 지워지고 `/`에 닿는다. 반복되지 않는다.
  - 같은 GitHub 계정으로 다시 로그인하면 빈 Free 계정이 열린다.
  - 삭제 전에 발급한 기기 토큰으로 에이전트 요청을 보내면 401이다.
  - **Sign out**을 누르면 `/`에 닿고 `/projects`가 로그인으로 보낸다.
- 운영자 스크립트: `--confirm` 없이 실행하면 대상만 보여 주고 지우지 않는다. 테스트 DB에서 `--confirm`으로 실행하면 화면 삭제와 같은 결과다.
- 1년 지난 `AccountDeletion` 행은 정리 작업이 지우고, 그보다 새 행은 남긴다.
- 스키마 검사는 `Restrict` 관계를 더한 스키마에서 실패한다.
- 1280px, 375px, 다크 모드에서 새 화면 둘에 가로 넘침이 없다.

## Verification Results

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| `npm run check` | pass | 스키마 관계 검사 포함 |
| `npm run test:fsd` | pass | 466개 |
| `npm run test:server` | pass | 695개. 삭제 서버 동작(틀린 아이디 거부, 삭제 뒤 로그아웃, 실패 시 세션 유지)과 지워진 계정의 세션 처리 포함 |
| `npm run verify:fsd` · `verify:server` · `verify:shared` · `verify:design` | pass | |
| `npm run test:architecture` | pass | |
| `npm run build` | pass | |
| 연쇄 삭제 사전 확인(`app:verify`의 테스트 DB) | pass | `continuedFromRun`을 채운 뒤 `User` 행을 지워 사용자 관련 표가 모두 0행 |
| 브라우저 확인(`app:verify`의 production build) | pass | 아래 |
| `tests/server/integration/account-deletion.test.ts` | pass | `app:verify`의 테스트 DB에 직접 돌렸다. 통합 테스트 전체는 PR의 CI에서 돈다 |

브라우저에서 본 것(데모 계정 `demo-owner`):

- 머리의 아이디가 `/settings/account`로 간다. 진행 중 2개 문장이 보인다.
- 삭제 버튼은 처음과 `demo-owne`에서 꺼져 있고 `demo-owner`에서 켜진다.
- **Sign out** 뒤 `/`에 닿고 세션 쿠키가 없으며 `/projects`는 로그인으로 간다.
- 삭제 뒤 `/account-deleted`가 열리고 세션 쿠키가 없다. DB에는 `TemplateChannel` 1행과 `AccountDeletion` 1행(id, 해시, 시각)만 남는다.
- 삭제 전의 쿠키를 다시 넣고 `/projects`를 열면 `/projects` → `/api/auth/session-ended` → `/`로 한 번에 끝나고 쿠키가 지워진다.
- 삭제 전에 200이던 기기 토큰이 삭제 뒤 401이다(`GET /api/device`).
- `/account-deleted?github=check`에 폐기 미확인 문장이 보인다.
- 운영자 명령: 인자 없이 사용법, `--confirm` 없이와 틀린 `--confirm`에서 삭제 없음(사용자·프로젝트 수 그대로), 맞는 `--confirm`에서 사용자·프로젝트 0과 기록 1행 추가.
- 1280px·375px에서 두 화면에 가로 넘침이 없다. 다크는 계정 화면을 캡처했다.

실행하지 못한 것:

- 재가입: 로컬에는 GitHub 로그인이 없다. 계정 행이 로그인 때만 만들어지는 것은 코드로 확인했다.
- GitHub 토큰 폐기의 실제 호출: 데모 계정에 저장소 연결이 없다. 연결이 없을 때의 경로만 실행됐다.
- 1년 지난 기록의 정리는 통합 테스트와 route 시험으로 확인했고, 배포된 예약 작업에서는 보지 않았다.

구현에서 정한 것:

- 진행 중인 항목은 연결된 프로젝트의 보드 항목 가운데 `planning`·`in_review`·`implementing`이다.
- 서버 영역 `account`를 새로 두고 `github`만 참조하게 했다(`verify-server-boundaries.mjs`, `server.md`).
- 쿠키를 지우는 경로의 주소는 `guard.ts` 안에 둔다. auth의 내부 간선 규칙이 `guard.ts → config.base.ts`를 허용하지 않는다.
- 시행일은 같은 날(2026-12-11)이라 값이 바뀌지 않았다.

## Risks and Rollback

잔여 리스크:

- 삭제는 되돌릴 수 없다. 실수로 지운 계정을 복구할 방법은 DB 제공자의 백업 복원뿐이고, 그것은 다른 사용자의 자료도 되돌린다.
- 삭제 후 재가입하면 사용량이 0부터 시작한다. 사용량 한도를 이 방법으로 피할 수 있다.
- GitHub 앱 설치는 사용자가 직접 지워야 한다. 지우지 않으면 설치가 GitHub에 남는다. 서버는 그 설치로 아무것도 하지 않는다.
- 유료 결제가 열린 뒤 구독 중인 계정을 지우면 결제가 계속될 수 있다. Polar 제안서가 이를 막는 것을 필수 조건으로 가진다. 이 PR은 결제가 열리기 전에 병합되어야 한다. Polar 제안의 D5가 삭제 전에 Polar 고객을 지우게 했고 샌드박스에서 확인했다. 이 기능은 결제를 열기 전(2026-12-12)에 운영에 반영됐다.
- 백업에 든 사본은 백업이 만료될 때 지워진다. 처리방침에 이미 적혀 있다.

롤백 방법:

- PR을 revert한다. `AccountDeletion` 표는 남겨도 해가 없다. 이미 지워진 계정은 revert로 돌아오지 않는다.

## Completion or Closure Notes

완료 기록(`status: "completed"`일 때 작성):

- completed-at: 2026-12-12
- verification-summary: front matter와 Verification Results 참고
- implementation PR/commit: #663(`6236832e`), 2026-12-12 운영 반영(마이그레이션 포함). 이 문서를 옮긴 PR(브랜치 `harness/paid-launch-proposals-complete`)
- changed files summary: Affected Files와 같다
- remaining follow-up: 재가입, GitHub 토큰 폐기의 실제 호출, 예약 작업에서의 1년 지난 기록 정리는 운영에서 처음 일어날 때 로그로 확인한다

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
