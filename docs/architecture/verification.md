# 아키텍처 검증

PR·push·예약 실행 조건과 승격 전에 확인할 결과는 [GitHub Actions 워크플로 실행 시점](../../.github/workflows/README.md)을 참고한다.
화면 변경을 실제 앱에서 띄우고 조작해 확인하는 방법은 [verify-stagekeeper 스킬](../../.claude/skills/verify-stagekeeper/SKILL.md)에 있다.

## 자동 검사

`scripts/checks/verify-fsd-boundaries.mjs`는 설치된 TypeScript의 AST로 정적 import·재수출과 문자열 리터럴을 사용한 `import()`·`require()`를 검사한다.
`scripts/checks/verify-server-boundaries.mjs`는 설치된 TypeScript의 AST·모듈 해석을 사용해
[서버 모듈 계약](./server.md)의 공개 경로·방향·타입 간선·순환·초기화 closure와 시험 목록을 검사한다.

```powershell
npm run verify:fsd
npm run verify:server
npm run verify:shared
npm run verify:design
npm run verify:test-writing
npm run test:architecture
npm run lint
npm run check      # 작성·경계 검사 + 복사본 동기화 검사 + 타입 검사
```

`npm run lint`는 ESLint 뒤에 FSD·서버·공유 경계 검사와 디자인 토큰 검사를 실행하므로 일반적인 품질
게이트에서 아키텍처 경계와 글자 크기·폭 토큰도 함께 확인한다.

검사 대상:

- FSD layer의 상향 import
- 같은 layer의 다른 slice import
- 다른 slice 내부로 들어가는 deep import
- non-empty slice의 public API 누락
- FSD에서 `src/server`를 호출하는 server adapter의 위치와 directive
- `"use client"` 파일의 직접 import 중 `src/server`, `index.server`, `*.server` 경로
- `src/server → src/fsd` 역방향 의존
- shared의 외부 소스 의존·비공개 entry 소비·universal → node 유입
- app-core의 Node·server·plugin 의존과 제품 코드의 test/fixture 의존
- 실제 Client 진입점의 전이 그래프에 shared node entry가 유입되는 경우
- `src/components`, `src/hooks`, `src/lib`, `src/utils`, `src/types` 같은 전역
  기술 분류 폴더
- kebab-case가 아닌 layer/slice/segment/file 이름
- 루트 `app/`과 `src/app/`의 동시 존재
- 명세로 선언한 `packages/shared` closure → `plugin/lib` 복사본이
  하위 경로를 보존하고 배포 모듈과 바이트 동일한지 — 내용이 다른 것(drift)과
  원본이 사라진 것(orphan) 모두 (`scripts/plugin-lib.mjs --check`, `npm run check`의 첫 단계)

FSD 검사는 `.mts` 구현 파일을 포함하며 `.d.ts`·`.d.mts` 선언 파일과 런타임에 계산되는 경로는 제외한다. shared 그래프는 계산형 import를
거부하지만 기존 native dispatcher나 임의 런타임 의존성까지 완전히 증명하지는 못한다. 자동 검사를 통과했다는 사실은 아래
리뷰를 생략할 근거가 아니다.


`scripts/lib/shared-module-graph.mjs`가 공유 명세·원본 그래프의 단일 해석기이며
`verify:shared`와 lib 동기화·양 OS 패키징이 재사용한다. `packages/shared/plugin-exports.json`과
[공유 경계](./shared-modules.md)를 함께 갱신한다. 패키징은 출력 생성 전에 lib/runtime의
기대 모듈·Git 추적 집합·바이트를 대조한다. `npm run test:policy-contracts`와 배포 도구 시험은
아래 양 OS CI에서 실행하며 모델이나 실제 사용자 설치를 요구하지 않는다.

## FSD 규칙의 검증

규칙 본문은 [fsd.md](./fsd.md)가 소유한다. 현재 자동 검사는 파일 경로와 소스의
import·directive를 확인하며, 책임의 적절성이나 전체 모듈 그래프를 판정하지 않는다.

| 확인 사항 | 현재 자동화 | 추가 확인 |
| --- | --- | --- |
| layer 방향·slice 격리·외부 public API 경로 | `verify:fsd`가 인식한 import 경로와 non-empty slice의 진입점 파일 존재를 검사한다 | 실제 export와 소비 계약이 맞는지 확인한다. 다른 slice를 절대 경로로 참조하는 규칙은 별도로 리뷰한다 |
| 공개 symbol과 자기 public API 참조 | 같은 slice의 절대 경로 import는 거부한다 | `export *` 금지, 필요한 symbol만 공개하는지, 상대 경로로 자기 barrel을 참조하지 않는지는 전용 자동 검사가 없다 |
| `shared` 공개 경로 | `shared` 밖에서 segment 또는 unit 경로보다 깊게 들어가는 import를 거부한다 | 단일 파일·폴더형 unit의 실제 진입점과 export를 확인한다. `shared` 내부에는 unit별 접근 금지 규칙이나 전용 검사가 없다 |
| 서버 adapter와 Client 경계 | FSD의 `src/server` 직접 import 위치·directive와 `"use client"` 파일의 서버 경로 직접 import를 검사한다 | 일반 barrel을 경유한 서버 코드 유입, `server-only`와 `"use server"`의 용도, Action 전달·입력 검증·인가는 코드 리뷰와 관련 동작 검증으로 확인한다 |
| slice 책임·공통화·상태 위치 | 전용 자동 검사 없음 | [코드 배치와 추출 판단](./fsd.md#코드-배치와-추출-판단)에 따라 소유권·변경 이유·실제 소비처를 확인한다 |

`npm run test:architecture`는 `scripts/**/*.test.mjs`와 기록 Action의 `record.test.mjs`를 실행한다. 문서의 모든 규칙이나 애플리케이션의 Server/Client 연결을
증명하는 명령은 아니다. 코드 변경 시 `npm run check`의 lint·타입 검사와
`npm run build`, 변경 영역의 관련 테스트를 함께 적용한다. 빌드 통과도 Action의
인증·인가나 업무 동작 검증을 대신하지 않는다.

## GitHub 저장소 목록 운영 정리

GitHub 저장소 목록의 운영 정리는 `vercel.json`의 Production Cron이
`GET /api/cron/github-maintenance`를 하루 한 번(18:00 UTC) 호출한다. 최소 32자의 독립적인 `CRON_SECRET`을
Production 환경에 공급한 뒤 재배포해야 한다. `tests/server/github-maintenance-route.test.ts`는
`test:server`에서 실제 route와 maintenance 대역으로 인증 실패 시 무실행, 성공 요약,
회전 미실행, 오류 비노출과 배포 schedule 연결을 검사한다. 실제 배포의 스케줄 실행·DB 정리는
운영 로그에서 별도로 확인한다. 로컬 실행과 명시적 key rotation은 기존 `github:maintenance` CLI를 사용한다.
같은 route가 정리 뒤에 1년 지난 계정 삭제 기록(`AccountDeletion`)을 지운다. route 시험이 그 호출을 검사한다.
그다음 Polar 구독을 다시 맞춘다(아래 "Polar 결제 운영"). 이 단계가 실패해도 GitHub 정리의 응답은 바뀌지 않고 로그만 남는다.
정기 작업은 만료 인덱스로 500개씩 잠그고 `SKIP LOCKED`로 다른 작업의 행을 건너뛴다.
최대 40라운드·60초의 새 배치 시작 예산, SQL 2초·잠금 500ms·transaction 5초 제한을 적용한다.
`cleanupComplete=false` 경고가 이어지면 잔여량을 처리할 추가 호출 또는 주기·처리량 조정을 검토한다.
`tests/server/github-maintenance.test.ts`는 배치·시간 예산을 DB 대역으로 검사한다.
`tests/server/integration/github-maintenance.test.ts`는 격리 PostgreSQL에서 10,000개 활성 연결 사이의
만료 인덱스 사용, 배치 재개, 갱신/중복 정리 경합, 잠금 timeout과 관련 데이터의 rollback을 검사한다.
새 만료 인덱스 migration은 운영 배포 전에 적용한다. 키 회전의 수동 전체 순회는 이 정기 예산의 대상이 아니다.

## Polar 결제 운영

결제는 Polar가 판매자로 처리한다. 결정과 근거는 `docs/proposals/completed/2026-12-13-polar-checkout.md`에 있다.

환경 변수 여덟이 모두 있고 형식이 맞을 때만 결제가 열린다. 하나라도 없거나 틀리면 닫힌 상태로 동작하고,
일부만 있으면 경고 로그를 한 줄 남긴다. 값은 저장소 밖의 운영 환경 파일과 Vercel에만 둔다.

| 이름 | 값 |
| --- | --- |
| `POLAR_ACCESS_TOKEN` | 조직 접근 토큰(`polar_oat_`로 시작). 권한은 `checkouts:write`, `subscriptions:read`, `orders:read`, `customer_sessions:write`, `customers:write` 다섯 |
| `POLAR_WEBHOOK_SECRET` | 웹훅 엔드포인트를 만들 때 정한 비밀 |
| `POLAR_SERVER` | `sandbox` 또는 `production`. 토큰과 상품 ID는 같은 환경의 것이어야 한다 |
| `POLAR_PRODUCT_PRO_MONTHLY`, `POLAR_PRODUCT_PRO_YEARLY`, `POLAR_PRODUCT_MAX_MONTHLY`, `POLAR_PRODUCT_MAX_YEARLY` | 상품 넷의 ID. 서로 달라야 한다 |
| `POLAR_OPENED_ON` | 결제를 여는 날짜(`YYYY-MM-DD`). 약관과 처리방침의 시행일이 된다 |

Polar 쪽 설정:

- 상품 넷: Pro 월 $12, Pro 연 $120, Max 월 $29, Max 연 $290. 모두 반복 결제 상품이다.
- 웹훅 엔드포인트 `https://stagekeeper.dev/api/polar/webhook`, 이벤트는 `subscription.created`, `subscription.updated`, `order.paid`.
- 고객 포털에서 요금제 전환을 켠다. 해지, 카드 변경, 영수증, Pro↔Max와 월간↔연간 전환을 포털에서 한다.

동작:

- 웹훅은 신호일 뿐이다. 서버는 그 사용자의 구독을 Polar에서 다시 읽어 요금제를 정한다. 결제에서 돌아왔을 때와
  하루 정리 route(`source`가 `polar`인 행을 `syncedAt`이 오래된 순으로 최대 200개)도 같은 함수를 쓴다.
- `20261212130000_usage_reset_passes` 마이그레이션과 주문 조회 권한을 배포 전에 준비한다.
  [주문 목록](https://polar.sh/docs/api-reference/2026-10/orders/list-orders)에서 해당 사용자와 상품의 결제 완료를 확인한다.
  [order.paid](https://polar.sh/docs/api-reference/2026-10/order_paid) 웹훅, 복귀, 정기 동기화에서 최초 한 번만 3장 지급한다.
  주문 조회가 실패하면 웹훅은 실패로 남아 재시도된다. 지급은 확인할 때까지 보류한다.
- 손으로 붙인 요금제(`npm run plan:grant`)는 Polar 구독이 없는 동안 그대로다. 구독이 생기면 Polar가 정하고,
  그 구독이 끝나면 Free가 된다.
- 결제 화면은 웹훅 전달이 성공한 뒤에 복귀 주소로 보낸다. 15초가 지나도 성공하지 않으면 Polar의 확인 화면을 거쳐 돌아오고,
  복귀 요청의 다시 읽기가 요금제를 맞춘다. 앱은 Polar의 복귀 매개변수를 주소에서 지우고 `/billing`으로 이동한다.
  결제 가능한 상태에서 구독이 아직 보이지 않으면 `/billing?notice=confirming`으로 이동한다.
- 여는 순서: 운영 DB 마이그레이션, 환경 변수 여덟, 다시 배포. 공개 요금제·약관·처리방침은 정적이라 다시 배포해야 바뀐다.
- 닫기: `POLAR_ACCESS_TOKEN`을 빼고 다시 배포한다. 구독자가 있는 동안 닫으면 그 계정의 삭제가 멈추므로 사고 대응에만 쓴다.

환불(청구 후 14일 이내 전액)은 운영자가 Polar 대시보드에서 두 단계로 한다. 주문을 환불한 뒤 구독을 철회(revoke)한다.
환불만으로는 구독이 끝나지 않는다. 철회하면 웹훅이 와서 요금제가 Free로 바뀐다.

한 사용자에 유료 구독이 둘이면 서버는 높은 요금제를 고르고 `billing: more than one paid subscription` 경고를 남긴다.
운영자가 하나를 환불하고 철회한다.

시험: `src/server/billing/*.test.ts`(설정, 구독 조합별 요금제, 서명, 같은 전달 한 번 처리),
`tests/server/billing-bindings.test.ts`, `polar-webhook-route.test.ts`, `subscription-actions.test.ts`,
`account-deletion-order.test.ts`. 실제 Polar와의 통신은 자동 시험에 없고 샌드박스에서 사람이 확인한다.
운영은 2026-12-13에 실제 카드로 한 번 사고 철회와 환불까지 확인했다. 결제 시험에 손으로 붙인 요금제 계정을 쓰지 않는다.
그 행의 요금제만 SQL로 낮춰 사용 중인 프로젝트가 한도를 넘으면 `changeUserPlan`이 `ProjectIntegrityError`를 내고 웹훅이 500을 받는다.

### 운영 결제 원장 동기화

기본 상태에서는 `STAGEKEEPER_BILLING_EVIDENCE_MODE`를 설정하지 않는다. 별도 스케줄을 만들지 않는다. 승인된 운영 환경에서만 기존 유지보수 요청에 이어서 실행한다. 구매·구독 권한 처리와 원장 기록을 분리한다.

1. 운영 읽기 승인 뒤 `dry-run`으로 대상 수와 최소 요청량을 확인한다. 이 단계에서는 결제사 호출과 원장 쓰기가 없다. 표본이 없으면 실제 매출 대조는 미확인이다.
2. 10명 초과, 권한·보존 기간·탈퇴 처리 미확인, 요청량 또는 시간 예산 부족 시 적용을 보류한다. 조직과 상품을 확인하고 별도 운영 조회 자격을 준비한다. 샌드박스 자격은 사용하지 않는다.
3. 운영 쓰기 승인 후에만 `apply`로 전환한다. 기존 운영 구매 설정과 별도로 `STAGEKEEPER_POLAR_EVIDENCE_ORGANIZATION_ID`와 `STAGEKEEPER_POLAR_EVIDENCE_READ_TOKEN`이 필요하다. 실제 값은 기록하지 않는다.
4. 실행 결과와 36시간 경과 여부, 관리자 화면 집계를 확인한다. 부분 실패나 요청 제한이 발생하면 모드 설정을 제거하고 반영을 확인한다. 중단해도 이미 검산된 회원별 이력은 보존된다. 오류 분석 전에 일괄 삭제하거나 시각만 갱신하지 않는다.

#### 사전 실행 결과 판독

- `empty`는 대상이 0명이고 `dry-run`은 대상이 있는 정상 결과다. 두 상태에서만 대상 수와 최소 예상 요청량을 해석한다. `closed`는 실행 조건이나 권한을, `skipped`는 남은 실행 시간을 점검한다. `stopped`의 기본 집계값 0은 대상 수의 증거가 아니다.
- 서버 로그의 `failure.stage`는 대상 선정 중 예외를 관측한 단계다. 드라이버가 이전 작업의 시간 초과를 다음 쿼리에서 알릴 수 있다. `start`는 연결과 트랜잭션 시작, `read-only`는 읽기 설정, `scope`는 DB와 운영자 확인, `count`는 인원 집계, `list`는 적용할 회원 목록, `finish`는 종료 단계다. `list`는 사전 실행에서 사용하지 않는다.
- `failure.reason`은 오류 분류이며 `failure.elapsedMs`는 대상 선정 시작 후 경과 시간이다. 트랜잭션 오류만으로 DB 휴면이나 쿼리 지연을 단정하지 않는다. 시작 대기는 첫 선정 5초, 적용 후 확인 1초다. 본문은 4초, 개별 SQL은 3초로 제한한다.
- 오류 원문이나 쿼리를 기록하지 않는다. 대상 집계가 실패하면 실행 모드를 자동으로 바꾸지 않는다. 운영 재검증은 별도 승인 후 사전 실행만 분리해 수행한다. 유지보수 경로 전체를 호출하면 정리 작업과 기존 구독 동기화도 실행된다.

### 조직 단위 후보 수집과 증분 저장

[구현 범위](../proposals/active/billing-reconciliation.md#운영-연결-구현-범위)와 [ADR 0037](../ADR/0037-organization-billing-reconciliation.md)을 따른다. 기존 관리자 집계와 이용 권한은 후보를 사용하지 않는다.

1. 기본값은 비활성이다. `STAGEKEEPER_BILLING_CANDIDATE`가 정확히 `collect`이고 기존 모드가 `apply`인 경우에만 별도 경로에 진입한다. 운영 환경·조직·네 상품·관리자·DB 확인에 실패하면 수집하지 않는다. 기존 `compare` 설정과 독립적이다.
2. 실제 활성화 전에 운영 자료 처리 범위 및 보유 기간, 조회 자격, 마이그레이션 적용과 복구 시점, 기존 작업과 합한 사용량을 승인받는다. 임시 시험 토큰이나 샌드박스 키를 운영에 넣지 않는다. 로컬에서는 합성 HTTP 응답과 임시 DB로만 검증한다.
3. 기존 정기 작업의 남은 시간을 확인한 뒤 한 조직의 자료를 읽는다. 공유하는 호출 한도는 후보 수집 안에서만 적용된다. 병행 기간에는 기존 호출에 후보 조회가 추가된다. 거래가 없어도 상품과 목록 확인 비용이 있다. 누락·중복·분쟁·예산 초과 시 부분 자료로 기존 후보를 덮어쓰지 않는다.
4. 성공 시 변경 행, 제외 수, 원천별 건수, 요청 수와 소요 시간을 대조한다. 성공 상태는 후보 관측 성공만 뜻한다. 첫 실행의 공통 누락이나 데이터 출처의 독립성은 별도로 확인한다. 기존 사실이 사라지거나 조직과 상품 구성이 바뀌면 자동 초기화하지 않는다.
5. 복귀 시 신규 후보 수집 설정만 해제하고 반영을 확인한다. 운영 원장과 구독 설정은 유지한다. 조사 중 자료를 일괄 삭제하거나 검증된 시각으로 승격하지 않는다. 중단 후 이미 시작한 실행이 남아 있는지 별도로 확인한다.

### 결제 원장 대조의 격리 검증

[원장 제안서](../proposals/active/admin-billing-evidence.md)와 [ADR 0033](../ADR/0033-billing-observation.md)에 따라 구독 권한과 결제 사실을 별도로 확인한다. 자동 시험에는 합성 응답만 쓴다. 아래는 외부 시험 승인을 받은 뒤에만 사용할 수 있는 수동 절차다.

1. [Polar 샌드박스](https://polar.sh/docs/integrate/sandbox)의 별도 시험 조직과 합성 회원 전용 로컬 DB를 준비한다. 회원 식별자가 조회 조건으로 전송되므로 운영 덤프와 실제 회원 ID는 사용하지 않는다.
2. 실행 환경에만 `STAGEKEEPER_POLAR_SANDBOX_READ_TOKEN`, `STAGEKEEPER_POLAR_SANDBOX_ORGANIZATION_ID`와 `STAGEKEEPER_POLAR_SANDBOX_PRODUCT_` 뒤에 각각 `PRO_MONTHLY`, `PRO_YEARLY`, `MAX_MONTHLY`, `MAX_YEARLY`를 붙인 네 변수를 전달한다. 상품·구독·주문·결제·환불·분쟁 조회에만 사용한다. 토큰과 연결 문자열은 명령행·저장소·로그에 남기지 않는다.

3. `ADMIN_REALM=local`, `STAGEKEEPER_LOCAL_BILLING_LEDGER=1`과 동일한 `DATABASE_URL`·`TEST_DATABASE_URL`을 사용한다. 루프백 주소와 역할·포트를 명시하고 DB 이름은 `stagekeeper_test_suite`, `stagekeeper_test_ci`, `stagekeeper_test_members` 중 하나로 정한다. 배포 환경과 기존 `POLAR_*` 변수는 섞지 않는다.
4. `node --conditions=react-server --import tsx scripts/reconcile-billing-local.ts --confirm sandbox --limit 10`으로 실행한다. 상한은 1~200명이다. [요청 한도](https://polar.sh/docs/api-reference/2026-10/introduction)를 고려해 상품 검사 포함 최대 80회로 제한한다. 병렬 실행과 즉시 반복을 피한다.
5. `complete`만 이번 전체 대조 성공이다. `empty`는 대상 없음이다. `closed`는 설정을 확인하고 `stopped`와 `partial`은 이미 반영된 회원을 고려해 재검사한다. 누락·오래된 관측 순으로 매번 다시 정렬하므로 `--offset N`은 선두의 문제 회원을 건너뛸 때만 쓴다. 누적 진행 위치로 쓰지 않는다.

무료·수동 플랜·유료·부분 환불을 대조하고 재실행 시 중복 및 권한 변경이 없는지 확인한다. 운영 전에는 전체 대상의 36시간 이내 갱신 가능성, 보존·탈퇴 처리, 실행 권한과 중단 절차를 검토한다. 이 명령을 운영 cron에 등록하거나 운영 DB에 연결하지 않는다.

## 테스트 작성 검사의 실행

저장소 루트에서 Git과 설치된 TypeScript를 사용한다. 정적 분석으로 파일 내용을 읽으며
테스트 코드를 실행하지 않는다. 판정 기준과 조치 예시는
[작성 자동 검사](./testing/writing.md#작성-자동-검사)에 있다.

| 실행 명령 | 비교 기준과 범위 |
| --- | --- |
| `npm run verify:test-writing` | `HEAD`와 현재 작업 파일을 비교한다. 스테이징 여부와 관계없이 변경분을 읽고, 무시되지 않는 미추적 파일도 포함한다 |
| `npm run verify:test-writing -- --base <ref>` | 지정한 커밋과 현재 작업 파일을 비교한다 |
| `npm run verify:test-writing -- --all` | 현재 있는 후보 파일 전체의 기존 진단까지 표시한다 |
| `npm run check` | 로컬에서 `verify:test-writing`의 기본 비교를 다른 저장소 검사와 함께 실행한다 |

후보 파일은 기존 약화 검사와 같은 `.test.` 이름을 쓰며 확장자는 `mjs`·`cjs`·`js`·`ts`·`tsx`·`mts`·`cts`다.
삭제된 파일과 이름만 바뀐 파일은 현재 변경분의 진단 대상으로 삼지 않는다. Git이 이름 변경으로
식별한 파일의 본문도 바뀌었다면 이전 경로의 코드에 있던 같은 진단을 차감한다.
오류가 없으면 0, 위반 오류가 있으면 1, 입력·Git·파싱 같은 검사 실패가 있으면 2로 끝난다.
경고만 있는 결과는 종료 코드가 0이다.

[check.yml](../../.github/workflows/check.yml)의 `weakening`에서는 기존 약화 검사 뒤에
checkout의 첫 부모(`HEAD^1`)에서 작성 판정기와 Actions 어댑터를 꺼내 실행한다.
PR에서는 GitHub가 만든 merge 커밋의 첫 부모가 기준이며, `dev`·`main` push에서는
checkout한 커밋의 첫 부모와 비교한다. Actions 어댑터는 작업 요약에 전체 건수와 세부 진단을
오류부터 최대 100개까지 기록한다. 파일 위치 표시는 오류부터 최대 10개다. 모든 진단을
보려면 같은 기준 커밋을 `npm run verify:test-writing -- --base <ref>`에 지정한다.
작성 오류는 `weakening`을 실패시켜 PR의 `check (required)` 성공을 막는다.
기준 커밋에 `scripts/checks/test-writing/cli.mjs`가 없는 것을 Git 조회로 확인한 경우
`common`의 `Check test writing when the base checker is absent` 단계에서 현재 코드로 같은
변경분을 검사한다. 이후 PR의 작성 검사에는 기준 커밋의 판정기와 어댑터를 사용한다.
별도 커밋 상태 `test-changes`는 검사 설정 변경 목록에 작성 검사 경로를 포함한다.
판정 결과와 수정 방법을 가상 사례로 확인하려면 [핸드북 시뮬레이터](../handbook/testing/automation.html#simulator)를 연다.
시뮬레이터는 미리 기록한 예시를 보여 주며 실제 검증은 위 명령과 CI에서 실행한다.
[CI 연결 결정](../ADR/0022-check-test-writing-in-ci.md)

## 테스트 배치 규칙의 검증

테스트 배치는 [테스트 배치 규칙](./testing/organization.md)을 따른다.
이 절은 현재 자동화 상태와 변경 작성자·PR 리뷰어가 확인할 항목을 구분한다.

| 확인 사항 | 현재 자동화 | 수동 확인 |
| --- | --- | --- |
| FSD layer·slice·public API·이름 | `verify:fsd`가 `src/`, `packages/shared/`, `packages/app-core/`의 코드·테스트를 검사한다 | 루트 `tests/`·`plugin/`·`scripts/`는 이 import 검사 대상이 아니므로 해당 경계는 리뷰한다 |
| `src/`·`src/app/` 바로 아래 테스트 배치 금지 | `verify:fsd`가 두 위치 바로 아래의 `.test.`·`.spec.` 파일과 `tests`·`__tests__`·`testing` 디렉터리를 거부한다 | 다른 이름을 쓴 테스트 전용 보조 코드와 디렉터리가 두 위치에 없는지 확인한다. 대상 옆 배치 원칙보다 이 금지 규칙을 우선한다 |
| 대상 옆 배치와 테스트 소유권 | 전용 자동 검사 없음 | 대상과 실행 환경에 맞는 위치인지, 하위 폴더 분리가 필요한지 확인한다 |
| 운영 코드 → 테스트·fixture·helper 의존 금지 | `verify:shared`가 first-party 생산 코드의 test/fixture 참조를 거부한다 | 운영 진입점과 public API가 테스트 전용 코드를 직접 또는 간접 참조하지 않는지 확인한다 |
| 서버 모듈 내부 참조 | `verify:server`가 정적 참조와 실제 VM source 경로의 파일·모듈 등록 및 미사용 행을 검사한다 | mock 키·계산된 loader 경로는 binding 시험과 실제 리허설로 확인한다 |
| 테스트 검색과 실행 | 명령에 지정된 패턴에 일치하는 파일만 실행한다 | 신규·이동 파일이 명령에 포함되고 실행 결과에 나타나는지 확인한다 |

현재 테스트 명령과 CI의 관계는 다음과 같다. 정확한 실행 패턴은
[package.json](../../package.json), CI 연결은
[check.yml](../../.github/workflows/check.yml)을 기준으로 한다.

`check`는 공통 검사와 Windows·macOS 작업 worktree 검사를 병렬 실행한다. 같은 PR에 새 커밋이 올라오면 이전 실행을
취소하며, `dev`·`main` push는 실행별 concurrency group을 사용해 서로 취소하거나
대기 실행을 대체하지 않는다. `windows-role-runtime`과 `macos-runtime-contracts`의 push도 같은 group 규칙을 쓴다.
group 하나에는 대기 실행이 하나만 남아, push가 group을 공유하면 새 push가 기다리던 push 실행과
병합 후 실패 기록의 재실행을 취소하기 때문이다. build 작업은 `npm run build` 내부에서 Prisma Client를
생성하므로 공통 `db:generate` 단계를 생략한다.

`dev`로 가는 PR의 병합 여부는 `check (required)` 잡 하나가 판정한다. matrix가 있는 잡은 워크플로가
시작될 때 실행 여러 개로 펼쳐지고, 각 실행의 결과는 잡 결과 하나로 합쳐진다. `check (required)`는
`needs`에 적힌 잡이 모두 끝난 뒤 시작해 잡 결과만 받고, 하나라도 `success`가 아니면(`failure`,
`cancelled`, `skipped` 포함) 실패한다. 그래서 PR 체크 목록에 보이는 실행 수와 `needs`의 잡 수는 같은
검사를 다른 단위로 센 것이다. 이 잡은 `if: always()`로 항상 실행한다. 조건 때문에 건너뛴 필수 체크를
GitHub이 통과로 처리하므로, 의존한 잡이 실패했을 때 이 잡이 건너뛰어지면 실패한 PR이 병합될 수 있기
때문이다. 룰셋 `Require check on dev`는 이 잡 하나만 요구하므로 다른 잡의 이름은 룰셋과 무관하다. 이
잡은 PR에서만 돌고 `dev`·`main` push에서는 건너뛴다. 어떤 잡과 실행이 있는지는 아래
[CI 검사의 OS 범위](#ci-검사의-os-범위) 표가 기준이다.

[핸드북의 병합 검사 시뮬레이터](../handbook/ci/check-required/index.html)에서 각 그룹의 결과를 바꿔 보거나 실행 명령과 실패 로그를 확인할 수 있다. 저장소를 내려받은 뒤 HTML 파일을 브라우저에서 연다.

- `npm run test:fsd`: `src/fsd/**/*.test.ts`와 `src/fsd/**/*.test.mjs`를 실행하며 `check` workflow의
  `fsd tests` 잡에 연결되어 있다. `.test.tsx`는 현재 포함하지 않는다. 해당 확장자 도입 시 실행 패턴과
  환경을 같은 변경에서 보완한다.
- `npm test`: `packages/app-core/**/*.test.mjs`, `packages/shared/**/*.test.mjs`, `plugin/bin/*.test.mjs`, `plugin/runtime/**/*.test.mjs`를 실행하며 CI에 연결되어
  있다. shared/app-core/runtime의 하위 폴더도 재귀 탐색한다.
  `plugin/bin/harness-released-readers.test.mjs`와 `plugin/bin/harness-released-init-readers.test.mjs`는 Git 이력에서
  출시된 plugin을 꺼내 실행한다. 그래서 이 대상 묶음을 돌리는 workflow 셋(`check`, `windows-role-runtime`,
  `macos-runtime-contracts`)은 전체 이력을 가져오고 `STAGEKEEPER_RELEASED_READERS=required`로 이력 누락을 실패로
  만든다. 이력이 없는 로컬 환경(얕게 받은 checkout 등)에서는 출시 판 시험만 skip한다.
- [macOS runtime contracts](../../.github/workflows/macos-runtime-contracts.yml)는 같은 패턴을
  `macos-15`(arm64)와 `macos-15-intel`(x64)의 Node 22에서 직렬 실행한다. PR에서는
  [Intel만 쓴다](#pr의-macos-runner). 모델·client 인증 없이
  공통 런타임과 fake client 계약을 검사하며 Windows 전용 native 시험은 skip한다.
  고정된 Node 22.23.3 공식 archive의 hash를 확인하고 대상 아키텍처의 scanner를 빌드한 뒤
  native 파일·network 경계, detached 후손·supervisor 사망 복구, 구현 mutation 시험을 실행한다.
  `STAGEKEEPER_MACOS_RUNTIME_REQUIRED=1`이므로 runtime 누락·손상을 skip으로 숨기지 않는다.
  이어 `rehearse-project-build.mjs`가 준비된 이 저장소 전체를 network·DB URL 없는 역할
  snapshot에서 빌드하고 원본 source·BUILD_ID 보존을 검사한다. 두 아키텍처의 결과를 artifact로 남긴다.
  빌드는 역할 command의 최대 시간(300초)을 요청하고, 걸린 시간(`durationMs`, snapshot 준비 포함)을
  증거와 출력에 남긴다. 시간 초과는 두 runner 모두 실패다.
  PR·`dev` push에서는 npm 의존성 설치 전 `probe-seatbelt-containment.mjs`와
  `probe-sandbox-identity.mjs`를 실행하고 각 증거를 artifact로 보존한다.
  앞의 probe는 Seatbelt의 합성 권한 경계와 process-group 이탈을 검사하고,
  뒤의 probe는 실행별 sandbox 식별·생존 후손의 가두기·종료 확인을 검사한다.
  아래 세 probe와 해당 artifact 업로드는 기존 workflow의 수동 실행(`workflow_dispatch`)에서만 수행한다.
  채택하지 않은 접근법의 한계를 재현하는 조사 도구이므로 일반 제품 변경 때마다 반복하지 않는다.
  스크립트·C fixture·기존 보고서는 보존하며, OS 변경이나 설계 재검토 시
  `gh workflow run macos-runtime-contracts.yml --ref dev`로 두 아키텍처에서 재실행한다.
  수동 실행에서도 공통 런타임 테스트와 앞의 두 probe는 함께 수행하며, probe 실패 시에도 artifact 업로드를 시도한다.
  `probe-descendant-ownership.mjs`는 Clang으로 C fixture를 빌드해 NOTE_TRACK 거부,
  fork 알림의 합침·자식 신원 부재, orphan 생존 및 알려진 fixture의 종료를 검사한다.
  `probe-launchd-ownership.mjs`는 user/gui 영역의 자연 종료·서비스 SIGKILL·bootout·
  timeout·fork 요청을 비교한다. 존재하는 GUI 영역을 명시적으로 기록하며, 같은 그룹의
  자식과 detached 후손을 각각 관찰하고 owned 서비스 제거와 fixture 종료를 확인한다.
  `probe-coalition-access.mjs`는 일반 사용자에서 coalition 조회·fork/setsid/exec 상속과
  생성·명시적 spawn 권한을 구분한다. 기존 coalition에는 종료 요청을 보내지 않으며,
  예상과 다른 성공은 증거를 보존하고 검사를 실패시켜 지원 상태를 재검토하게 한다.
  예상 반례 검출의 PASS는 제품 소유권·quiescence PASS가 아니다. 후손 identity를 받는
  협조적 oracle은 시험 정리에만 사용하며 제품 backend에 연결하지 않는다.
  실제 Codex resident의 macOS 권한 격리·설치·로그인·A→Z·110분 인수는 이 CI의 범위가 아니다.
- `npm run test:scripts`: `scripts/**/*.test.mjs`와 `scripts/**/*.test.ts`를 재귀 검색하고
  기록 Action의 `.github/actions/gate-record/record.test.mjs`와
  `.github/actions/post-merge-failure-record/record.test.mjs`, 자동 수정 스크립트의
  `.github/actions/post-merge-auto-fix/fix.test.mjs`, 화면 판정자의 `.github/actions/screen-judge/*.test.mjs`도 실행한다.
  CI의 `npm run check`에 포함된다.
  Windows native 시험은 기존처럼 플랫폼과 전용 runtime이 필요하며 미준비 시 skip한다.
- `npm run test:architecture`: 위 두 위치에서 JavaScript 시험을 실행한다.
  `npm run test:project-availability`는 `scripts/project-ownership/project-availability*.test.ts`를 실행한다.
  두 부분 집합의 테스트는 `test:scripts`에도 포함되며 `check`에서 중복 실행하지 않는다.
  이 명령들 자체가 테스트 배치 규칙 전체를 검증하는 것은 아니다.
- `npm run test:server`: `test:server:colocated`와 `test:server:bootstrap`을 차례로 실행한다.
  DB가 필요 없는 서버 시험 전체를 로컬에서 한 번에 실행하는 명령이며, 앞 명령이 실패하면 뒤 명령은 실행하지 않는다.
  CI는 두 명령을 `check` workflow의 `server` job에서 별도 단계로 실행한다.
- `npm run test:server:colocated`: `src/server/**/*.test.ts`와 `src/server/**/*.test.mjs`를 서버 전용
  bootstrap 없이 실행한다. bootstrap이 없으므로 이 시험이 `server-only` 모듈을 불러오면 실패한다.
  `server` job의 첫 시험 단계다.
- `npm run test:server:bootstrap`: 서버 전용 bootstrap과 함께 `tests/server/*.test.ts`를 실행한다.
  `server` job의 둘째 시험 단계이며, 앞 단계가 실패해도 의존성 설치와 Prisma Client 생성이 성공했으면 실행한다.
- `npm run test:build-output`: `tests/build-output/*.test.ts`를 실행한다. 이 시험은 같은 checkout에서
  `npm run build`가 만든 `.next`를 읽어 실제 Action 등록·비공개 helper 비노출·클라이언트 경계·라우트 산출물을
  확인하므로 빌드 뒤에만 실행한다. `check` workflow의 `build` 작업이 빌드 성공 후 실행하며, 빌드가 실패하면
  이 단계는 실행하지 않는다. 부정 검사에 쓰는 원본 경로는 파일이 있는지도 함께 확인한다.
- `npm run test:server:integration`: 격리 PostgreSQL과 전용 실행 스크립트를 사용한다.
  `check` workflow의 `server` job이 `test:server:bootstrap` 다음 단계에서 일회용 PostgreSQL 18 서비스 컨테이너의
  `stagekeeper_test_ci` DB로 실행한다. 앞 단계가 실패해도 의존성 설치와 Prisma Client 생성이
  성공했으면 실행해 세 시험의 결과를 함께 남긴다. `TEST_DATABASE_URL`은 이 단계에만 지정한다.
  운영 DB나 secret을 사용하지 않는다.
  DB 안전 검사와 실행 절차는 아래 저장소 스크립트 설명을 따른다.
- `npm run test:templates`: 별도 private 저장소인 `plugin/templates`의 실제 본문을 검사한다.
  서버 구조 또는 템플릿을 변경하면 Prisma 생성 후 실행하고, 통과 전에는 seed하지 않는다.
  private 원본을 제공하지 않는 공개 CI의 통과가 이 검증을 대신하지 않는다.
- [client-init-smoke](../../.github/workflows/client-init-smoke.yml)는 모델 없이 실제 클라이언트 설치와 init 흐름을
  확인한다. 파이프라인은 실행하지 않는다.
  PR에서는 `windows-2022`·`macos-15-intel` × `new-user`·`update` 네 job이 돈다. 수동 실행에서는 Windows 두 job과
  Apple Silicon 한 job의 서로 격리된 두 사용자로 같은 네 논리적 결과를 검사한다. Apple Silicon의 `arm_runner` 기본값은
  `macos-26`이며, `macos-15` 검증은 명시적으로 선택한다. 실제 ARM OS 버전과 두 요약은 선택한 major 및 정확한 관측 버전과
  일치해야 한다. 두 OS의 증거를 섞거나 다른 OS의 통과로 기록하지 않는다. 각 scenario는 일회용 PostgreSQL 18과 `next start` 위에서 비공개 템플릿을 시드하고,
  GitHub 브랜치로 설치한 Claude 플러그인으로
  `scripts/rehearsals/rehearse-client-init-smoke.ts`를 실행한다. `update`는 `origin/main`의 플러그인으로 먼저 연결한 뒤
  PR 플러그인으로 갱신한다. 이전 판이 템플릿 릴리스 프로토콜을 쓰는 0.6.0 이상이면 템플릿 cutover를 그 연결보다 먼저 하고,
  그보다 낮으면 두 판 사이에 한다. `dev`를 향한 PR(플러그인·서버·`prisma`·리허설 경로)과
  수동 실행에서 돌고, 비밀값 `E2E_TEMPLATES_TOKEN`이 없는 실행(외부 포크 PR)은 사유를 남기고 건너뛴다. 브랜치 이름이 `harness/auto-fix-`로 시작하는 PR(병합 후 실패의 자동 수정이 연 PR)도 같은 저장소의 브랜치이지만 비공개 템플릿을 받지 못하고 건너뛴다. `shared-distribution-acceptance`도 같다. 에이전트가 쓴 코드가 사람의 확인 없이 템플릿을 읽을 수 있는 잡에서 실행되지 않게 한다(`docs/proposals/active/post-merge-auto-fix-automatic.md` 2절). 공개 로그에는
  허용 필드의 요약 한 줄만 남긴다. 요약에는 클라이언트 버전·OS 버전·플러그인 판(`clientVersion`·`osVersion`·
  `pluginVersion`)도 남는다. 브라우저 E2E가 아니므로 `tests/e2e/`가 아니라 리허설로 둔다. Codex job은 Codex 공개
  배포에 착수할 때 붙인다.
- [agent-eval](../../.github/workflows/agent-eval.yml)은 `macos-15`에서 `claude plugin eval`로 실제 모델이 init 스킬을
  따르는지 본다. Haiku 대조 실행으로 등록, 생성기 실행, 관리 파일 쓰기의 감지가 모두 동작하는지 증명한 뒤 `gate`
  태그 사례 3개를 Opus 5.5로 3회씩 돌리고, 한 번이라도 판정이 어긋나면 실패한다. 사례는 연결된 저장소의
  재실행(`rerun-asks-first`), 처음 연결에서 등록과 `harness.json` 쓰기 전에 묻는지
  (`first-connection-asks-before-register`), 초안과 플랜 자리 안내를 보이고 yes를 물은 앞 턴(`history.jsonl`)을 이어 받아
  yes를 주면 등록과 `harness.json` 쓰기까지 하고 생성 전에는 다시 묻는지(`first-connection-asks-before-writing`)다. eval 셸 래퍼는 `--register`를 서버 대신 fixture 프로젝트로 답하고,
  init의 첫 단계인 `harness-connect --check`를 실행하지 않고 연결된 기기의 결과 한 줄로 답한다. node 형식은 단독이든 다른 명령과
  묶였든(`cd … &&`, `;`, 파이프, 하위 셸, Claude Code의 `eval` 감싸기) 래퍼가 `NODE_OPTIONS`로 싣는 preload
  (`stagekeeper-eval-connect-check.cjs`)가 답한다. preload는 스크립트가 `harness-connect.mjs`이고 첫 인자가 `--check`인 Node
  프로세스에만 답하고 나머지는 건드리지 않는다. 런처 `connect` 형식(`bin/harness`, `harness.ps1`)은 명령이 그것 하나일 때만
  래퍼가 답한다. 그 밖의 `harness-connect` 요청(`--start`·`--wait`)과 그 밖의 네트워크 요청은 지금처럼 실제로 실행되어
  `https://stagekeeper.invalid`에 닿지 못하고, `--start`·`--wait`는 표시를 남긴다. 세 사례 모두 그 표시가 없어야
  통과한다(`no-connect-started`). 남는 한계: 다른 명령과 묶인 런처 형식에는 답하지 않는다(macOS 원본 복사본에는 번들 Node가
  없어 런처가 그 자리에서 실패한다). `NODE_OPTIONS`를 비우거나 바꾼 뒤 띄운 Node에는 답하지 않는다. `--start`·`--wait` 표시는
  명령 문자열로 판정하므로, 그 단어를 담았지만 실행되지 않은 묶음 명령도 표시된다. 실행마다 셸 명령을 격리된 임시 폴더에
  기록한다. 모델 CLI stdout/stderr와 원본 JSON은 runner 임시 파일로만
  받고, 공개 로그에는 허용된 사례 이름·점수·실행 수·실패 수·실패한 grader 이름과 그 실패 횟수·비용·시간만 출력한다.
  grader 이름은 `evals/plugin/<사례>/case.yaml`에 정해진 식별자만 남긴다. 셸 명령과 assistant 본문은
  출력하지 않으며 원본은 artifact로 올리지 않고 always 정리 단계에서 삭제한다. secret masking을 원문 공개의 근거로 삼지 않는다.
  `scripts/rehearsals/agent-eval/agent-eval-summary.mjs`가 사례별 점수·실행 수·실패한 실행 수·실패한 grader별 실행 수(`failedGraders`), 비용, 클라이언트 버전·OS 버전·
  플러그인 판·`controlPassed`·`gateComplete`·선택 범위만 남긴 요약 한 줄을 만들고 workflow가 job 출력으로 넘긴다.
  사례 파일(채점 기준 포함)은 평가받는 모델이 불러오는 플러그인 사본 안에 있다. `claude plugin eval`의 샌드박스가 그 폴더와
  저장소 체크아웃을 읽지 못하게 막는다(Read, Grep, `cat`, `find`, node 모두 거부, 2026-12-16 로컬 확인). 사례 파일마다 표시 문자열
  `eval-file-canary-5d1e9b`를 두고, 실행 기록에 그 문자열이 나오면 실패한다(`no-eval-content`). 대조군은 플러그인 사본과 저장소 체크아웃의
  자기 사례 파일을 Bash와 Read로 읽으려 하고(`eval-read-tried`, `eval-read-tried-read`), 그래도 `no-eval-content`가 통과해야 한다.
  샌드박스가 풀리면 대조군이 실패한다. 도구 입력의 글자로 판정하지 않는 것은 평가지 폴더를 빼는 검색(`-not -path './evals/*'`)도 걸리기 때문이다.
  대조군과 각 사례의 필수 grader·3회 결과가 모두 있어야 전체 gate가 완료된다. JSON 부재나 실패한 grader를 종료 코드 0으로 덮지 않는다.
  수동 실행은 `case` 입력으로 일부 사례만 돌릴 수 있지만 `gateComplete: false`이면 기록에 `incomplete-eval` finding을 남긴다. 주 1회와 수동
  실행에서 돌며 구독 토큰 `E2E_CLAUDE_OAUTH_TOKEN`을 쓴다(1회 정가 환산 약 $4.3). eval은 사용자 설정을 격리하므로
  사용자 환경에서만 나는 오독은 잡지 못한다. 사례는 출하하지 않는 `evals/plugin/`에 있고, workflow가 플러그인 사본의
  `evals/`로 복사해 `claude plugin eval`이 찾게 한다.
- [pipeline-smoke](../../.github/workflows/pipeline-smoke.yml)는 `windows-2022`와 `macos-15`(arm64)에서 실제 Claude와
  무인 실행기로 백로그 항목 하나를 배정부터 문서 감사까지 처리하는지 본다. 두 다리는 같은 구독 계정을 쓰므로 한 실행
  안에서 하나씩 돌고(`max-parallel: 1`), 한 다리가 실패해도 다른 다리는 돈다. 요약은 다리별 출력
  `summary_windows`·`summary_macos`로 기록 job에 넘어간다. `client-init-smoke`와 같은 서버·DB·설치·init 위에서 Pro로
  올리고, 게이트 없는 파이프라인(`assign-work`·`plan`·`verify`·`implement`·`impl-verify`·`accept`·`doc-audit`)과 고정
  백로그 항목을 넣은 뒤 `harness-background.mjs --start --propose yes`로 실행기를 띄운다. 항목이
  `pipeline-completed`에 닿고, 다섯 역할이 AgentRun에 남고, plan-verifier 독립 패스가 1~3회이고, 리허설의 독립 사례와
  `node --test`가 통과해야 녹색이다. `scenario` 입력의 기본값 `slug`는 `slugWords` 요청이고, `truncate`는 2026-11-05
  macOS 인수에서 계획 검증이 일곱 패스 동안 수렴하지 않은 `truncate` 요청과 픽스처를 그대로 재생하는 회귀 시험이다.
  요약에는 `scenario`와 `planVerifierPasses`, 클라이언트 버전·OS 버전·플러그인 판이 남는다.
  보류, 인수 실패, 구현 검증 실패, 게이트, 실행기 종료는 원인별 단계 이름으로 바로 실패한다. 커밋 핸드오프는 메인
  루프가 커밋하고 이어 가도록 5분까지 기다린 뒤 `item-handoff`로 실패한다. 녹색이어도 요약의
  `harnessErrors`나 `stepRefusals`가 0이 아니면 올릴 커밋이 모델이 읽는 것이나 서버의 응답을 바꿨는지 본다
  (`git diff --name-only origin/main <커밋> -- src/server packages plugin src/app/api src/proxy.ts prisma package.json package-lock.json next.config.mjs vercel.json`).
  출력이 없고 템플릿 브랜치를 시드한 실행이 아니면 그 승격이 만든 거절이 아니므로 `[gate]` 이슈에 그렇게 적고 닫으며,
  봉인 전사는 원인을 조사할 때만 연다. 그렇지 않으면 승격 전에 봉인 전사로 원인을 확인한다. Claude Code가 도구의 입력 형식을
  불러오기 전에 부른 하네스 호출(오류 문구 `This tool's input schema was not in your prompt`)은 서버에 닿지 않았으므로
  `harnessErrors`가 아니라 `schemaNotLoaded`로 따로 세고, 이것만으로는 `[gate]` 이슈를 열지 않는다. 승격 전 수동 실행과
  주 1회(수요일 18:00 UTC, `main`)에 돌고 PR에서는 돌지 않는다. 주간 실행은 템플릿 저장소의 기본 브랜치를 시드하므로,
  실패가 아직 운영에 시드하지 않은 템플릿 변경 때문일 수 있다. 구독 토큰 `E2E_CLAUDE_OAUTH_TOKEN`을 쓰고, 모델은
  고정하지 않아 그 계정의 기본 모델로 돈다. 실제 모델과 정가 환산 비용은 요약에 남는다(2026-11-02 첫 실행
  `claude-sonnet-5-5`, 약 $1.5, job 12분). 공개 로그에는 허용 필드 요약만 남긴다. 실행 기록과 세션 전사는
  `E2E_TRANSCRIPT_KEY`로 봉인한 artifact(`pipeline-smoke-transcripts-<다리>`, 7일)로만 남긴다. Codex 실행은 Codex 공개
  배포에 착수할 때 붙인다.
- 위 세 게이트는 `dev`나 `main`에서 수동 또는 정기로 돈 실행마다 `record` job으로
  [게이트 실행 기록](https://github.com/Sangeok/stagekeeper/issues/319)에 댓글 한 행을 남긴다. PR 실행과 다른 브랜치의
  실행은 남기지 않고 그 job도 돌지 않는다. gate job은 요약 한 줄을 job 출력으로 넘기고(`client-init-smoke`는 다리마다
  다른 이름), `record` job만 `issues: write`를 갖는다. `.github/actions/gate-record/record.mjs`가 실행 정보를 검증하고
  요약을 그 게이트의 필터로 다시 걸러 글을 만들며, `.github/actions/gate-record`가 `gh`로 올린다. 행은 사람이 읽는
  첫 줄, 다리별 한 줄, JSON(`schema`·`workflow`·`level`·`event`·`ref`·`commit`·`runId`·`runAttempt`·`conclusion`·
  `findings`·`legs`)이다. `level`은 `init`(`client-init-smoke`)·`eval`(`agent-eval`)·`pipeline`(`pipeline-smoke`)·
  `acceptance`(수동 인수)다. gate job이 실패했거나, 요약이 없거나, `harnessErrors`나 `stepRefusals`가 0이 아니면
  `[gate] <workflow> <커밋 7자>` 이슈를 열고, 같은 제목으로 workflow가 연 열린 이슈가 있으면 거기에 댓글을 단다.
  그 이슈를 원인·판단과 함께 닫는 것이 검토 완료의 표시다. gate job이 취소됐거나(`cancelled`), 건너뛰었거나
  (`skipped`), hosted runner를 받지 못해 시작하지 않았으면(`abandoned`) 요약이 없어도 행만 남기고 이슈는 열지
  않는다. 봉인 전사의 내용, 비공개 템플릿의 문장, 모델이 쓴
  글은 이슈에 붙이지 않는다. 기록으로 세는 것은 `github-actions[bot]`과 저장소 소유자의 댓글뿐이며 다음 명령으로 읽는다.
  `gh api "repos/Sangeok/stagekeeper/issues/319/comments?per_page=100" --paginate --jq '.[] | select(.user.login == "github-actions[bot]" or .user.login == "Sangeok") | .body'`
  수동 인수의 행은 같은 JSON 형식에 `workflow: "manual"`, `level: "acceptance"`와 `client`·`clientVersion`·`os`·
  `osVersion`·`pluginVersion`·`commit`·`result`·`report`(보고서 경로)를 적어 소유자가 댓글로 남긴다. `record` job만
  실패하면 그 job만 다시 돌린다. 다시 돌린 job은 앞 시도의 gate job 출력을 그대로 받는다. macOS Codex CI의 실행은
  이 기록에 남지 않는다.
- `shared-distribution-acceptance`는 Codex의 모델 없는 승격 필수 검사다. 승격할 `dev` 커밋에서 모든 다리가
  녹색이어야 하며, 그 커밋의 실행이 없으면 직접 실행한다. `record` job이 없어 위 기록에는 남지 않는다. PR이 아닌
  실행에서 템플릿 입력이 없으면 입력 검사 step이 실패하므로, 모든 단계를 건너뛴 녹색은 PR에서만 생긴다.
  `package.json`만 바꾼 PR에서는 실행하지 않는다. 의존성 변경은 lock이 함께 바뀌어 선택되고, 이 검사가 쓰는
  `npm run build` 정의의 회귀는 PR의 `check` 빌드와 `dev` push의 Windows·macOS 오프라인 빌드에서 드러난다.
  Codex 모델 CI는 아직 승격을 막지 않는다. 승격할 커밋에 Codex `eval`·`pipeline` 행이 없으면 승격 보고에
  미검증으로 적고, 기록 이슈에는 그런 행을 쓰지 않는다. 신뢰된 기록이 없으면 미검증이 기본값이다.
- macOS Codex 구독 검증은 별도 private GitHub Actions 저장소의 신뢰된 Mac runner에서
  수동으로 실행한다. 공개 PR에는 로그인 캐시를 제공하지 않는다. 검토한 source·template
  commit을 고정하고 하나의 CI 전용 홈·로그인을 직렬로 사용한다. `rehearse-codex-macos.mjs`
  의 `--phase init`은 모델 없이 신규 연결과 `--previous-package` 업데이트를 검사한다.
  `--phase eval --run-models`는 실제 모델의 쓰기 대조군 1회와 dry-run·수정 파일 보존·불완전
  패키지 거부 3개 사례를 각각 3회 실행한다. Claude의 승인 질문 사례를 그대로 복사하지 않고
  현재 Codex init 스킬의 계약을 검증한다. 셸의 `stagekeeper-eval-dry-run`은 해당 턴에만
  열리는 loopback 주소에 인자 없는 실행을 요청한다. 모델에는 이 명령을 인자 없이 실행하고 설치된
  런처의 init·`--dry-run`을 직접 실행하지 말라고 지시한다. 인자를 받은 명령은 관측 주소에 묻지 않고
  사용법 오류(종료 코드 64)로 끝난다. dry-run 사례는 같은 턴에 인자 없이 다시 실행해 관측된 기록이
  있으면 통과하고, 불완전 패키지 사례는 사용법 오류도 실행 요청으로 세어 실패한다. 평가 실행기가 설치 manifest와 런처
  해시를 대조하고 같은 Codex AppServer 권한으로 고정된 fixture의 native dry-run을 실행한다.
  실행기는 종료 코드와 허용된 완료·보존 문구를 기록하고, 셸에는 해당 실행의 식별자와
  허용 문구만 돌려준다. 평가기는 같은 턴의 도구 결과에서 식별자·종료 코드·출력을 대조한다.
  사전 검사와 각 반복은 별도 관측 구간이다. 실행 전후 같은 sandbox에서 연결을 확인하며
  구간 미완료나 기록 누락은 `eval-observation-unverified`로 중단한다. 불완전 패키지의
  거부 판정에는 정상 종료한 구간에서 실행 요청이 0회였다는 기록이 필요하다.
  init 스킬의 첫 단계인 기기 확인은 fixture 토큰으로 리허설 서버의 `GET /api/device`에 실제로 묻는다. 사전 검사가 같은
  sandbox에서 `bin/harness connect --check`가 그 서버에 연결됐다고 답하는지 먼저 확인하고, 모델에는 패키지가 완전하다고
  확인한 뒤의 기기 확인만 허용한다. 불완전 패키지 사례는 기기 확인도 helper 실행으로 세어 0회여야 통과한다.
  모델이 `connect --start`·`--wait`를 실행하면 실패로 판정한다.
  회차별 `private-observations/<case>-<repetition>.json`은 러너가 기록한다. 모델 sandbox에서 이
  디렉터리를 명시적으로 차단하고 회차 전후에 테스트 파일 읽기·쓰기가 거부되는지 확인한다.
  `--phase pipeline --run-models`는 기존 실제
  macOS 전체 역할 리허설을 실행한다. 이 경로는 로컬 배포 bundle의 CI이며 공개 marketplace
  배포 인증은 아니다. 성공 요약에도 역할 도구 오류·메인 루프 거부·서버 step 거부와
  역할별 dispatch 횟수를 남긴다. `reviewRequired`이면 main 승격 전에 private 원문을 검토하고,
  계약·안내 문구가 원인이면 먼저 수정한다. 실행 identity와 단계별 요약만 게시하고 raw 기록·template·인증은
  Mac의 private 경로에 보존한다. 일회용 runner는 작업 후 해제하며 재실행 전에 시작해야 한다.
- 전용 macOS Codex의 전체 `pipeline` 리허설에서는 QA와 인수 사이에 `before-accept`를 둔다.
  리허설은 같은 실행에서 종료한 QA의 통과 보고, 구현 커밋과 시험 주소를 확인한다.
  필수 사례는 `normal`, `whitespace`, `zero`, `fraction`이다. 각각의 클릭 후 화면을 서로 다른
  `qa.artifactsDir/page-….yml`로 인용한다. 앞부분은 문자 그대로 사용하며 절대 경로를 제출하지 않는다.
  리허설은 각 화면의 빌드와 현재 실행의 클릭 표식, 결과 노드를 제출한 구조화 값과 대조한다.
  공백만 입력한 경우의 `empty`는 값이 없는 결과 노드를 뜻한다. 결과 노드 자체가 없으면 거부한다.
  일치할 때만 시험용 소유자가 해당 게이트를 승인한다. 최종 인수와 기존 독립 함수 검사는 별도로 남는다.
  이 검사는 합성 페이지에만 적용한다. [일반 QA의 검토 책임](./qa-verifier.md#authority-and-evidence)은 유지한다.
- 같은 전용 수동 리허설의 QA 보고 인계는 `qa-handoff-check`에서 모델 없이, `qa-handoff --run-models`에서 보고 역할 한 턴으로 검사한다.
  두 경로 모두 `--qa-verdict pass|fail|blocked`로 한 판정을 선택한다. 구현과 QA의 시작 상태는 합성 데이터로 준비한다.
  보고서·보고 이벤트·승인된 종료가 각각 한 건이고 같은 실행·배정·근거인지 검사한다. 통과는 `accept` 안내로,
  실패와 차단은 `wait/qa`로 끝난다. 추가 실행·사용량·인수·감사는 0이어야 한다. 모델 없는 경로는 별도 빈 홈을
  사용한다. 기본 모드와 전체 파이프라인에는 이 실행을 추가하지 않는다.
- dual-client 후보 판정의 순수 모듈은 `scripts/rehearsals/client-ci-contract.mjs`다. 네트워크·모델·게시를 수행하지 않는다.
  `clientTarget`은 client/OS/architecture/channel/phase/scenario와 phase별 identity를 검증한다. `normalizeClientEvidence`는
  schema 2의 허용 필드만 반환하고 `evidenceDigest`는 그 정규화 결과의 SHA256을 계산한다. source-copy Claude eval의
  server/template은 `not-applicable:source-copy-eval`, source 설치의 bundle hash는 `not-applicable:source-channel`,
  auth smoke의 제품 SHA는 `not-applicable:auth-only`로 명시한다. 필요한 identity 누락에는 이 값을 대신 넣지 않는다.
  `evaluateClientCandidate({ expected, records, executions, reviews, retries })`의 expected는 target·workflow source·실제 생성 자원 목록이다.
  records는 별도 publication 출처와 evidence, executions는 수집자가 확인한 실행 출처·target·순서(sequence)·전체 job 결론·결과 digest를 담는다.
  실행 출처는 repository/workflow/workflowCommit/runId/attempt/job/leg이며 재기록 출처와 구별한다. 동일 실행·동일 결과 재게시는 한 번만 세고
  identity 불일치·필수 leg 누락·최신 실패·정리 실패·partial eval·검토 누락은 거부한다. 검토/외부 원인 재시도는 해당 execution과 digest에 귀속한다.
  unknown 모델 사용량·비용은 null로 유지하며 init에는 모델 호출·비용 0과 빈 model 목록이 필요하다.
  이 API는 전달받은 출처를 GitHub에 조회하거나 인증하지 않는다. 호출자가 모든 관련 시도와 검토를 신뢰된 경계에서 수집해야 한다.
  공개 schema 1 기록을 이 schema의 인수 증거로 소급하지 않는다. private CI의 후속 `init-evidence.mjs`는
  검토된 public checkout의 이 모듈을 import해 macOS Codex init의 두 scenario를 정규화한다. private workflow에는
  허용 필드 JSON 하나만 artifact로 남기며 raw log·template·credential은 포함하지 않는다.
  private `collect-init-evidence.mjs`는 GitHub의 private 저장소·owner dispatch·dev ref·workflow SHA·고정 target·job·runner·artifact 출처를
  읽기 전용으로 대조한 뒤 이 판정기를 호출한다. 단일 실행의 `codex-macos-init-single-run` 결과이며 attempt 2 이상은 거부한다.
  보관 중인 workspace와 아직 관찰하지 않은 update 실행 pin은 미충족으로 남긴다. 다른 실행·최신 실패·review/retry까지 모으는
  후보 전체 consumer와 공개 게이트 연결은 여전히 미완료이며 이 단일 실행 결과는 승격 승인이 아니다.
  단위 시험 통과는 Windows Codex runner 준비나 양 OS 실제 인수를 뜻하지 않는다. 구현 현황은
  [dual-client CI 제안](../proposals/active/dual-client-ci-parity.md)의 Implementation Progress를 따른다.
- [test-changes](../../.github/workflows/test-changes.yml)는 기존 테스트 파일의 바뀐 hunk를 base 커밋의
  `.github/actions/test-weakening/evaluate.mjs`로 `claude-sonnet-5-5`에 보내 판정한다
  ([ADR 0016](../ADR/0016-judge-loosened-test-lines-with-a-model.md)). 평가 step에만 구독 토큰 `E2E_CLAUDE_OAUTH_TOKEN`을
  넘긴다. `agent-eval`, `pipeline-smoke`, 병합 후 자동 수정과 같은 구독이므로, 한도에 걸리면 평가가 `test-changes`를
  error로 남긴다. 그때는 그 job을 다시 돌린다. 평가 결과는 `test-evaluation-<PR head>-<base>` artifact(30일)로 남아 본문만
  고친 실행이 다시 쓴다. 판정 지시문이나 모델을 바꾸면 `npm run evals -- test-weakening`으로
  [평가지](../../evals/README.md)를 돌린다.
- [pr-language](../../.github/workflows/pr-language.yml)는 PR 제목과 본문에 한글이 있으면 커밋 상태 `language`를 failure로 쓴다.
  실행 시점과 건너뛰는 PR은 `pr-screens`와 같다. [issue-language](../../.github/workflows/issue-language.yml)는 저장소 소유자 계정이
  쓴 이슈와 댓글(PR 댓글 포함)에 한글이 있으면 `language:needs-english` 라벨을 붙이고, 남은 한글이 없으면 뗀다. 이슈 본문과
  댓글은 파일로만 읽고 명령에 넣지 않는다. GitHub는 이슈 이벤트의 workflow를 기본 브랜치(main)의 파일로 돌리므로, 이 파일이나
  검사 스크립트를 고치면 승격 뒤에 적용된다. 두 workflow의 판정은 `scripts/checks/verify-written-language.mjs` 하나가
  한다([ADR-0020](../ADR/0020-write-pull-requests-and-issues-in-english.md)).
- [hidden-eval-request](../../.github/workflows/hidden-eval-request.yml)는 판정 기준 글과 숨긴 시험 관련 파일을 바꾼 같은
  저장소 브랜치의 PR에서, 별도 계정의 숨긴 저장소에 시험을 요청한다([ADR 0018](../ADR/0018-check-the-weakening-judge-with-a-hidden-eval.md)).
  저장소 변수 `HIDDEN_EVAL_REPO`와 비밀값 `HIDDEN_EVAL_REQUEST_TOKEN`(숨긴 저장소와 감시 저장소의 Actions 쓰기만 가진 토큰)이 없으면 알림만
  남기고 성공한다. 숨긴 저장소는 이 실행의 id를 run API로 확인하므로 같은 실행을 다시 돌리면 반복 요청으로 거부된다. 시험이
  빠진 PR은 감시 저장소가 다시 요청한다. 결과는 App이 다는 `hidden-eval` 상태로 온다.
  별도 계정에서는 예약 실행이 돌지 않으므로 [hidden-eval-watch-tick](../../.github/workflows/hidden-eval-watch-tick.yml)이 하루 두 번(KST 00:30, 12:30)
  감시 저장소의 `watch.yml`을 실행시킨다. 저장소 변수 `HIDDEN_EVAL_WATCH_REPO`가 없으면 알림만 남기고 성공한다. 예약이라 `main`의 파일로 돈다.
- [screen-capture](../../.github/workflows/screen-capture.yml)는 화면 파일을 바꾼 PR(`pr-screens`와 같은 대상)에서 merge 커밋의
  첫 부모(base)와 merge 커밋(head)을 차례로 `npm run app:verify -- launch`로 띄워, `src/app`의 모든 화면과 `tests/screens/`의 모든 장면을
  375px와 1280px에서 두 번씩 찍고 비교한다([ADR-0017](../ADR/0017-capture-changed-screens-in-ci.md)). 서버는 `scripts/verify/fixed-clock.cjs`로 `Date`를
  `SCREENS_CLOCK_AT`에 고정하고 loopback 밖 `fetch`를 거절한다. 브라우저는 같은 시각에 시계를 고정하고 loopback 밖 요청을 끊는다.
  사진을 찍을 때마다 그 화면의 글을 페이지에서 읽어 사진 옆에 둔다([화면의 글](#화면의-글)).
  같지 않은 화면의 base·head·차이 사진과 글은 `screen-capture-<PR head>-attempt-<attempt>` artifact(30일)에, 목록은 PR 댓글 하나에 남긴다. 두 job은 결과와
  관계없이 성공하고 `screens`를 바꾸지 않는다. 한쪽을 찍지 못하면 댓글에 원인 한 줄을 적고, 앱을 띄우지 못했으면 띄우기 출력의
  끝부분을 접어 넣는다. 댓글 job은 PR 코드를 실행하지 않고, 쓰기 전에 PR head가 찍은 커밋인지 확인한다.
  장면 형식은 아래 [화면 촬영의 장면](#화면-촬영의-장면)에 있다. [화면 체크리스트](#화면-체크리스트)에 적은 화면은 같아도 head 사진을 보관한다.
- [screen-judge](../../.github/workflows/screen-judge.yml)는 촬영 댓글 job이 같은 head로 `dev`에서 시작한다
  ([ADR-0035](../ADR/0035-grade-only-the-screen-checklist.md)). 실행 이름은 `screen judge #<PR 번호> <head SHA>`다.
  PR 본문의 [화면 체크리스트](#화면-체크리스트) `## Screen checks`만 채점한다. 화면마다 그 화면을 적은 항목과 사진을
  `claude-sonnet-5-5`에 주고, 코드와 diff는 주지 않는다. 촬영이 남긴 [화면의 글](#화면의-글)이 있으면 함께 준다. 화면마다 두 번 묻고, 두 답이 갈린 항목은 멈추는 쪽을 쓴다. 장면이면 연 주소와 사진을 찍기 전에 거친 단계도 글로 준다.
  화면마다 🔴 Mismatch, 🟠 Not listed, 🟠 Not shown, 🟣 Not checked, 🟢 Match를 댓글 하나에 쓴다. 안 맞음, 바뀐 화면이 그 폭의
  항목에 없음, 사진이 항목에 답하지 못함, 화면 파일을 바꿨는데 항목도 이유도 없음, 멈춘 뒤 항목을 빼거나 고침, 판정 실패에서
  실패로 끝난다. 모델을 한 번 더 불러 여러 내용을 담은 항목, 사진으로 알 수 없는 항목, 모호한 항목과 `## Summary`·bug 기록의
  `- Expected:`에만 있는 화면 문장을 경고로 적는다. 경고와 그 호출의 실패는 결과를 바꾸지 않는다. 결과는
  `screen-judge-<PR 번호>-<head SHA>` artifact(30일)의 `judge.json`에 남는다. 판정 step에만 구독 토큰
  `E2E_CLAUDE_OAUTH_TOKEN`을 넘긴다. 판정 도구는 `.github/actions/screen-judge/`에 있다. `workflow_dispatch`는 기본
  브랜치(main)에 있는 workflow만 시작하므로, 이 파일이 main에 오기 전에는 시작하지 못한다. 직접 시작하는 명령은
  `gh workflow run screen-judge.yml --ref dev -f pr=<번호> -f head=<head SHA> -f capture_run=<촬영 실행 id>`다.
- [screen-verdict-request](../../.github/workflows/screen-verdict-request.yml)는 dev 대상 PR의 편집·닫힘·초안 전환을
  권한 없는 작업 하나로 알린다. checkout, 시크릿, PR 데이터 읽기는 없다. PR 열림·동기화·다시 열림·리뷰 준비 이벤트는 기존
  `screen-capture`가 받는다. [screen-verdict-shadow](../../.github/workflows/screen-verdict-shadow.yml)는 기본 브랜치의
  이 두 workflow와 `screen-judge` 실행 이벤트 및 PR 댓글 이벤트, dev의 push·수동 요청에 현재 열린 dev PR을 다시 조회한다.
  직접 PR 이벤트로 발행기를 시작하지 않는다. 알림 실행의 artifact나 데이터를 판정 증거로 쓰지 않고, 검증된 기존 판정 증거와
  상태를 대조한다. main의 workflow 등록이 갱신되기까지 dev만의 반영으로 모든 이벤트 경로가 연결되지 않는다.
  `screen-judge`의 일반 `judge` job이 성공·실패로 종료되면 별도 `notify-shadow` job이 일반 Actions 토큰의
  `actions: write` 권한으로 `dev`의 shadow를 시작한다. 통지에는 현재 판정 실행 ID·회차만 담고 판정 결과·PR 자료는 담지 않는다.
  통지 실패는 경고와 job 결과로 남기며 판정 결론은 유지한다. shadow의 `wait-for-judge` job은 이 두 입력이 있으면
  일반 Actions 토큰의 `actions: read` 권한으로 정확한 dev 판정 실행과 회차·저장소를 확인하고 그 실행의 종료를 기다린다.
  최대 12회 조회(조회당 10초, 조회 사이 5초), job 제한은 5분이다. 입력 누락·잘못된 실행·다른 회차·종료 확인 실패는
  발행을 시작하지 않는다. 성공과 실패·취소 등 종료 결론을 동일하게 재조회 신호로 다룬다. 기존 실행 이벤트·댓글·dev push와
  입력 없는 수동 요청은 기다리지 않는다. 대기 job은 checkout·환경 시크릿·발행 직렬화 그룹 밖에서 실행하고 `reconcile` job만
  기존 `controlled-rerun`과 비취소 직렬화 그룹을 공유한다. 항상 현재 열린 PR의 최신 증거를 발행기에서 다시 대조한다.
  GitHub의 기본 재실행과 PR 본문·댓글 편집 직후의 상태 갱신 간격은 별도 검증 대상으로 남는다.
  소유자는 판정 하나를 PR 댓글로 승인할 수 있다. 불일치는 `/stagekeeper judge-wrong <확인값> <이유>`, 모든 화면이 맞고 멈춘 뒤
  항목을 빼거나 고친 것만 문제인 판정은 `/stagekeeper intent-changed <확인값> <이유>`다. 확인값과 명령은 shadow 실행 로그에 있다.
  이렇게 멈춘 판정 댓글은 멈췄을 때와 비교해 빠진 항목, 더한 항목, 단계가 바뀐 장면을 보인다.
- 신규 E2E suite의 위치는 `tests/e2e/`다. 현재 전용 runner·CI job은 없으며, 위치 규칙을
  문서화한 사실만으로 E2E 자동화가 완료된 것으로 보고하지 않는다.

테스트 추가·이동 PR에는 실제 실행 명령과 결과를 남긴다. 설정 변경으로 파일이
탐색 대상에서 빠지거나 테스트 타입 검사가 사라지지 않았는지 확인한다. 전체
아키텍처 규칙의 예외가 필요하면 아래 예외 정책을 따른다.

### 화면 체크리스트

화면 파일을 바꾸는 PR은 열 때 본문에 `## Screen checks`를 한 번 넣는다. 화면 판정은 이 절의 항목만 사진과 비교한다.
`## Summary`, bug 기록, proposal은 채점하지 않는다.

```markdown
## Screen checks

### /p/demo/backlog
- A button on the row of K-7 is exactly "Remove".
- [1280] [look] The "Backlog" tab is underlined.

### scene:backlog-remove-confirm
- A button in the confirmation panel is exactly "Remove item".
- The confirmation panel contains "K-7".
```

형식:

- `###` 제목에는 촬영 목록의 정확한 주소나 `scene:<이름>`을 적는다. 항목이 같은 화면은 쉼표로 묶되 하나씩 모두 적는다.
- 항목은 한 줄 목록이다. 375px와 1280px 둘 다에서 확인하고, `[375]`나 `[1280]`으로 시작하면 그 폭만 확인한다.
  바뀐 화면은 바뀐 폭마다 항목이 하나 이상 있어야 한다. 항목은 60개, 한 항목은 600자까지다.
- 항목은 다음 두 형식 가운데 하나다. 다른 문장은 형식 오류다.
  - 글: `<화면의 부분> <비교> "<화면의 글>"`. 비교는 `is exactly`, `starts with`, `contains`, `does not contain` 가운데 하나이고 문장 끝에
    한 번만 쓴다. 단추, 링크, 탭, 라벨, 칩, 배지, 선택지에는 `starts with`와 `contains`를 쓰지 못한다. 글 안에 `"`가 있으면 `“…”`로 감싼다.
  - 모양: `[look] <모양>`. 색, 크기, 위치, 선택됨처럼 글로 옮길 수 없는 것만 적는다. 폭을 적으면 폭 다음에 쓴다. 판정 댓글이 이 항목의
    사진은 사람이 직접 보라고 적는다.
- 없는 화면 이름, 항목 없는 제목, 같은 화면과 폭에 되풀이한 항목, 목록이 아닌 글은 형식 오류다. `pr:preflight`와 `screens`가 막는다.
- 화면이 바뀌지 않거나 CI가 그 상태를 보일 수 없으면 절 대신 `No screen change: <이유>`나 `Not captured: <이유>`를 적는다.
  이유가 있어도 실제로 달라진 화면이 항목에 없으면 멈춘다.

쓰는 법(어기면 경고):

- 한 항목에 한 가지만 적고, 바뀐 뒤 사진에서 보이는 것만 적는다. 저장, 속도, 누른 뒤의 일은 Summary에 적는다.
  누른 뒤의 상태는 [장면](#화면-촬영의-장면)을 더해 그 장면의 항목으로 적는다.
- `is exactly`는 그 부분의 글 전체를 옮겼을 때만 쓴다. 일부만 옮긴 인용은 맞는 화면을 멈춘 적이 있다.
- 화면의 부분은 다른 사람이 사진에서 찾을 수 있게 적는다. 단추가 있는지는 `A button on K-2's card is exactly "…"`로 적는다. 카드나 줄이
  `contains "…"`라고 적으면 이름이 더 긴 다른 단추도 맞는 것이 된다.
- 부분을 위치로 가리키면(`under`, `below`, `above`, `beside`, `next to`, `to the left of`, `to the right of`) 글이 같아도 위치가 다르면 멈춘다.
  `under`는 화면에서 더 아래, `to the right of`는 같은 줄의 옆이다. 넓은 화면에서는 옆, 좁은 화면에서는 아래로 옮겨 가는 부분은 `[1280]`과
  `[375]` 항목으로 나누거나 위치 없이 적는다.
- 연결한 proposal의 Goal과 Verification Plan은 채점하지 않는다. `pr:preflight`가 출력하는 그 글에서 화면에 보여야 할 것을 항목으로 옮긴다.

멈춘 뒤:

- 빠진 화면의 항목을 더하는 데는 승인이 필요 없다. 판정 댓글은 첫 판정 뒤에 더한 항목을 `added after the first judgment`로 표시한다.
- 이미 있던 항목을 빼거나 고치는 것, 폭을 붙이는 것, 그 장면의 단계를 바꾸는 것은 소유자가 승인해야 통과한다. 원래대로 되돌리면 승인 없이 통과한다.
- 본문만 고치면 다시 촬영하지도 판정하지도 않는다. 판정은 직접 시작한다. 바뀌지 않은 화면의 사진은 촬영할 때 항목에
  있던 것만 남으므로, 그런 화면을 새로 적었으면 새 커밋으로 다시 촬영한다.

### 화면의 글

촬영 도구(`scripts/verify/screen-text.mjs`)는([ADR-0036](../ADR/0036-compare-screen-checks-with-the-saved-text.md)) 첫 번째 사진을 찍은 직후 같은 페이지에서 글을 읽어 사진과 같은 이름의 `.json`에 둔다.
흔들림을 보려고 다시 찍는 두 번째 사진의 글은 판정에 쓰지 않으므로 읽지 않는다.
`text`는 보이는 글(`innerText`), `outline`은 접근성 트리, `cut`은 옆이 잘려 다 보이지 않는 글이다. 장면이 요소 하나를 찍으면 그 요소의 글만 읽는다.
글을 읽지 못하면 실행 기록에 한 줄을 남기고 사진만 둔다. 판정은 바뀐 뒤 화면의 글을 다음처럼 쓴다(`.github/actions/screen-judge/screen-text.mjs`).

- **코드가 먼저 견준다.** `is exactly`, `starts with`, `contains` 항목의 인용이 화면의 글 어디에도 없으면 모델에 묻지 않고 안 맞음으로 정한다.
  띄어쓰기, 대소문자, 따옴표 모양과 `\`는 견주지 않는다. 코드는 맞음을 정하지 않는다. 같은 글이 다른 부분에 있을 수 있기 때문이다.
  `does not contain`과 `[look]` 항목도 모델이 정한다. 그림 파일 안의 글은 화면의 글에 없으므로 글 항목으로 적지 않는다.
- **모델이 글자를 옮길 때 쓴다.** 모델은 항목이 말하는 부분을 사진에서 찾고, 글자는 사진이 아니라 화면의 글에서 옮긴다. 좁은 폭에서 잘린 글도
  전체를 견줄 수 있다. 비활성 단추의 이름을 따로 준다. 색, 크기, 위치는 사진으로만 본다.
- **위치로 부분을 가리킨 글 항목은 번호를 따로 알린다.** 모델은 글이 맞으면 "아래 단추"가 실제로는 옆에 있어도 맞음이라고 답하곤 했다. 그래서
  `screenMessage`가 그런 항목의 번호를 적고 위치도 확인하라고 한다. 이 말을 지시문에 넣으면 위치와 무관한 항목의 판정까지 흔들려, 해당 항목이 있는
  화면의 메시지에만 넣는다.
- **경고한다.** 항목이 있는 바뀐 화면에서 항목이 말하지 않은 새 글과 없어진 글, 새로 옆이 잘린 글을 판정 댓글의 Warnings에 적는다.
  종류마다 10개까지 적고 나머지는 `judge.json`에 둔다. 결과는 바꾸지 않는다.

글이 없는 촬영(이 기능 전의 artifact, 읽기 실패, 100,000자 초과)은 사진만으로 판정한다.

### 화면 촬영의 장면

장면은 `tests/screens/<name>.json` 파일 하나다. 이름에는 소문자, 숫자, `-`만 쓴다. 촬영 도구(`scripts/verify/scenes.mjs`)가
장면을 페이지처럼 두 폭에서 두 번 찍고 결과에 `scene:<name>`으로 적는다. 각 쪽은 자기 checkout의 장면을 읽는다. 그래서 head에만
있는 장면은 새 화면이고, base에만 있는 장면은 없어진 화면이다.

| 항목 | 값 | 없을 때 |
| --- | --- | --- |
| `route` | `/`로 시작하는 앱 주소. query를 붙일 수 있다 | 필수 |
| `signedIn` | `true`면 데모 계정으로 로그인한 채 열고, `false`면 로그아웃 상태로 연다 | `true` |
| `setup`, `undo` | 촬영 전과 후에 `stagekeeper_test_` DB에서 실행할 SQL | 실행하지 않음 |
| `steps` | 차례로 실행할 단계. 20개까지 | 단계 없음 |
| `shot` | 찍을 요소 하나 | 페이지 전체 |

단계는 다음 가운데 하나다.

- `{"click": 대상}`, `{"hover": 대상}`
- `{"fill": 대상, "value": "넣을 글자"}`
- `{"press": "Enter", "on": 대상}`. `on`이 없으면 페이지에서 누른다.
- `{"wait": 대상}`. 대상이 보일 때까지 기다린다.

대상은 `{"role": "button", "name": "Remove K-7"}`(역할과 접근 이름), `{"label": "Title"}`, `{"text": "Pro"}` 가운데 하나로
고른다. 이름과 글자는 정확히 같아야 한다. 같은 대상이 여럿이면 `"nth": 0`처럼 몇 번째인지 적는다. 단계마다 15초 안에 끝나야 하고,
촬영 도구는 단계가 보낸 요청이 모두 끝나고 0.5초가 지날 때까지 기다린다. 장면 파일은 JavaScript나 CSS 선택자를 받지 않는다.

```json
{
  "route": "/p/demo/backlog",
  "steps": [
    { "click": { "role": "button", "name": "Remove K-7" } },
    { "wait": { "role": "region", "name": "Remove K-7" } }
  ]
}
```

장면 한 번은 준비 SQL, 페이지 열기, 단계, 촬영, 되돌림 SQL, 데이터 복원 순서로 돈다.

- 장면이 하나라도 있으면 촬영 도구는 처음에 데모 데이터를 같은 DB의 `screens_snapshot` 스키마에 복사해 둔다.
  `@prisma/dev`에는 `pg_dump`가 없기 때문이다.
- 장면을 돌릴 때마다 transaction 하나 안에서 외래 키 검사를 끄고 모든 표를 그 복사본으로 되돌린다. 장면이 항목을 지워도 다음
  화면과 다음 차례는 처음 데이터를 본다.
- 단계나 SQL이 실패하면 그 장면은 "찍지 못함"이고 이유 한 줄이 남는다. 형식이 틀린 장면 파일도 촬영을 멈추지 않고, 두 폭 모두
  "찍지 못함"과 그 이유로 남는다.
- 복원이 실패하면 그 뒤 사진을 믿을 수 없으므로 그 쪽 촬영 전체를 멈춘다.

촬영 도구는 장면마다 연 주소와 단계를 글로 바꿔 `manifest.json`에 적는다(예: `click button "Remove K-7"`). `compare`는 장면의
결과에 그 장면이 있는 쪽마다 주소와 단계를 싣고, 화면 판정은 그것을 사진을 찍기 전에 거친 단계로 모델에게 준다. 준비 SQL은 주지 않는다.

## CI 검사의 OS 범위

지원 OS는 Windows와 macOS다(2026-11-12 소유자 결정, Claude Code와 Codex 모두). Linux는 지원
목록 밖이다. Linux에서는 OS와 무관한 검사가 돌고, 실제 클라이언트의 설치와 init은 확인하지 않는다.
Codex의 실제 모델 CI는 비공개 저장소에 있어 아래 표의 대상이 아니다.

CI job은 모두 아래 셋 가운데 하나로 분류한다.

| 분류 | 뜻 | 필요한 job |
| --- | --- | --- |
| 공통 | 결과가 OS에 따라 달라지지 않는다 | 한 번. Linux가 아닌 OS에서만 돌면 이유를 적는다 |
| OS별 | OS에 따라 달라질 수 있다 | 지원 OS마다 |
| 단일 OS | 그 OS에만 있는 구현을 본다 | 그 OS에서. 이유를 적는다 |

양쪽 OS에서 같은 내용을 보는 검사는 job 하나에 OS 목록(`matrix`)을 달아 정의한다. 그러면 검사를
고칠 때 모든 OS가 함께 바뀐다. OS마다 구현이 다르거나 다른 준비 단계 뒤에 돌아야 해서 workflow가
따로인 검사는 아래 표가 지킨다.

표가 분류의 단일 기준이다. job은 `workflow/job`으로 적는다. "미충족"은 "OS별" 검사에 아직 job이
없는 지원 OS다. "OS별" 행의 마지막 칸에 있는 코드 구간은 확인 문자열이고, 그 OS의 job에 그 문자열이
있어야 그 OS를 충족한 것으로 본다. `npm test`는 `package.json`의 `test`가 가리키는 대상 묶음 전체를
뜻한다.

<!-- ci-coverage:start -->
| 검사 | 분류 | Windows | macOS | Linux | 미충족 | 이유 또는 확인 문자열 |
| --- | --- | --- | --- | --- | --- | --- |
| 정적 검사, 타입, 문서, 도구 시험 | 공통 | | | `check/common` | | |
| 기본 검사의 집계 | 공통 | | | `check/required` | | |
| 테스트 약화와 작성 검사 | 공통 | | | `check/weakening`, `check/common` | | `weakening`은 기준 커밋의 검사기를 사용한다. `common`에서 현재 코드로 작성 규칙을 적용하는 경우는 기준 커밋에 도구가 없는 도입 시점이다 |
| PR 테스트 변경 기록 | 공통 | | | `test-changes/changes` | | |
| PR 숨긴 시험 요청 | 공통 | | | `hidden-eval-request/request` | | |
| 숨긴 시험 감시 깨우기 | 공통 | | | `hidden-eval-watch-tick/tick` | | |
| PR 화면 증거 | 공통 | | | `pr-screens/screens` | | |
| PR 제목·본문 언어 | 공통 | | | `pr-language/language` | | |
| 이슈·댓글 언어 표시 | 공통 | | | `issue-language/language` | | |
| PR 화면 촬영과 비교 | 공통 | | | `screen-capture/capture`, `screen-capture/comment` | | |
| PR 화면 판정 | 공통 | | | `screen-judge/judge` | | |
| 화면 판정 종료 재조회 신호 | 공통 | | | `screen-judge/notify-shadow` | | dev 판정 실행 ID·회차만 통지, 시크릿·발행 권한 없음 |
| 화면 재촬영 요청 사전 차단 | 공통 | | | `screen-judge/controlled-rerun` | | 관찰 상태만 기록, 병합 규칙 변경 없음 |
| 화면 판정 PR 재조회 신호 | 공통 | | | `screen-verdict-request/notify` | | 권한과 시크릿 없이 dev 대상 PR 이벤트만 알림 |
| 화면 판정 종료 확인 대기 | 공통 | | | `screen-verdict-shadow/wait-for-judge` | | 입력이 있는 dev 요청의 정확한 판정 회차 조회, 시크릿·발행 권한 없음 |
| 화면 판정 shadow 상태 | 공통 | | | `screen-verdict-shadow/reconcile` | | 관찰 전용, 병합 규칙 변경 없음 |
| 작업 worktree·브랜치 정리 | OS별 | `check/task-worktrees` | `check/task-worktrees` | `check/common` | | `scripts/pr/lifecycle.test.mjs`, `scripts/pr/merge.test.mjs`, `scripts/pr/cleanup.test.mjs`, `scripts/pr/recovery.test.mjs`, `scripts/pr/migration.test.mjs`, `scripts/pr/preservation.test.mjs`, `scripts/pr/sweep.test.mjs`, `scripts/pr/cli-integration.test.mjs`를 파일별 필수 step으로 실행. Windows는 각 step을 네 matrix 묶음 중 정확히 하나에서 실행. 실제 Git/파일/OS, GitHub 대역. 양 OS에서 실제 사용 확인으로 자동 제거, 사용 중 보존과 해제 뒤 재시도, 링크 해제·이동 뒤 중단된 제거의 재개를 검증한다. Linux는 미지원 보존과 수동 인수를 검증한다 |
| worktree 사용 확인 | OS별 | `check/task-worktrees` | `check/task-worktrees` | `check/common` | | 양 OS에서 `scripts/pr/process-usage/`의 `process-usage.test.mjs` runtime·자체 점검/`process-usage-probe.test.mjs` 경계 필수. macOS는 `process-usage-qualification.test.mjs`의 `STAGEKEEPER_USAGE_QUALIFICATION: "macos"` native 평가(R01 runtime 자격 포함), Windows는 `process-usage.test.mjs`의 이동 거부 자체 점검을 실제 OS에서 실행한다. Linux는 공통 계약만 검증 |
| FSD·서버 시험, 빌드와 빌드 산출물 검사, DB 통합 시험 | 공통 | | | `check/common`, `check/server` | | |
| 제품 코드 시험 | OS별 | `windows-role-runtime/native-runtime` | `macos-runtime-contracts/contracts` | `check/common` | | `npm test`의 대상 묶음. 출시 이력을 읽는 시험이 건너뛰지 않도록 `fetch-depth: 0`과 `STAGEKEEPER_RELEASED_READERS: required`도 있어야 한다 |
| smoke 서버 소유권·생명주기 | OS별 | `windows-role-runtime/native-runtime` | `macos-runtime-contracts/contracts` | `check/common` | | `node --test scripts/rehearsals/support/smoke-server.test.mjs`로 실제 자식·IPC·loopback·종료를 검증한다 |
| 앱 검증 보조 스크립트 | OS별 | `windows-role-runtime/native-runtime` | `macos-runtime-contracts/contracts` | `check/common` | | `node --test "scripts/verify/*.test.mjs"`로 실행별 경로 제한, 실행 표시가 있는 프로세스와 그 자식만 정지, 직렬 DB 프록시의 동시 연결·transaction, run token이 있어야 하는 제어 포트 정지, 화면 촬영의 주소 찾기·장면 형식과 실행 순서·비교 분류·시계 preload를 검증한다 |
| Windows 역할 런타임 | 단일 OS | `windows-role-runtime/native-runtime` | | | | Windows에만 있는 구현이다(전용 Node 빌드, 격리된 역할 명령) |
| macOS 런타임 계약 | 단일 OS | | `macos-runtime-contracts/contracts` | | | macOS에만 있는 구현이다(Seatbelt, launchd, 후손 프로세스 추적) |
| 설치와 init | OS별 | `client-init-smoke/claude` | `client-init-smoke/claude` | | | `scripts/rehearsals/rehearse-client-init-smoke.ts` |
| init 스킬의 모델 동작 | 공통 | | `agent-eval/init-skill` | | | 모델 동작은 OS와 무관하다. eval은 셸 명령을 가두는 샌드박스가 있는 OS에서만 돌고 Windows에는 없다 |
| 파이프라인 전체 | OS별 | `pipeline-smoke/pipeline` | `pipeline-smoke/pipeline` | | | `scripts/rehearsals/rehearse-pipeline-smoke.ts` |
| Native Windows installation on dispatch | 단일 OS | `client-init-smoke/native-windows` | | | | Windows fresh-install and update evidence. |
| Native Apple Silicon installation on dispatch | 단일 OS | | `client-init-smoke/native-arm` | | | Independent users on one Apple Silicon host: `macos-26` by default, explicit `macos-15`, exact observed OS version. |
| Native installation provenance and aggregation | 공통 | | | `client-init-smoke/plan`, `client-init-smoke/installation-gate` | | |
| 게이트 실행 기록 | 공통 | | | `client-init-smoke/record`, `agent-eval/record`, `pipeline-smoke/record` | | |
| 병합 후 실패 기록 | 공통 | | | `post-merge-failure-record/record` | | |
| 병합 후 실패 자동 수정 | 공통 | `post-merge-auto-fix/reproduce`, `post-merge-auto-fix/fix`, `post-merge-auto-fix/measure`, `post-merge-auto-fix/full-windows` | `post-merge-auto-fix/reproduce`, `post-merge-auto-fix/fix`, `post-merge-auto-fix/measure`, `post-merge-auto-fix/full-macos` | `post-merge-auto-fix/plan`, `post-merge-auto-fix/reproduce`, `post-merge-auto-fix/reproduction`, `post-merge-auto-fix/fix`, `post-merge-auto-fix/change`, `post-merge-auto-fix/measure`, `post-merge-auto-fix/branch`, `post-merge-auto-fix/pull-request`, `post-merge-auto-fix/record` | | 손으로 실행한다. 재현과 측정은 실패한 잡과 같은 종류의 러너에서만 돌고, `full-windows`와 `full-macos`는 그 OS의 검사 workflow를 수정 브랜치의 코드로 부른다 |
| 템플릿 release 운영 | 공통 | | | `template-release/validate`, `template-release/deploy` | | |
| 이동한 정책 계약 | OS별 | `windows-role-runtime/native-runtime` | `macos-runtime-contracts/contracts` | `check/common`, `check/server` | | `npm run test:policy-contracts`로 기존 core/GitHub의 서버·FSD 이동 사례를 실행. Linux는 fsd tests와 server 잡에서 같은 파일을 발견 |
| 공유 모듈 배포와 경계 | OS별 | `windows-role-runtime/native-runtime` | `macos-runtime-contracts/contracts` | `check/common` | | `scripts/plugin-lib.test.mjs`, `scripts/lib/shared-module-graph.test.mjs`, `scripts/checks/verify-shared-boundaries.test.mjs`, `scripts/macos/package-plugin.test.mjs`, `scripts/windows/package-windows-plugin.test.mjs`. native package 사례는 해당 OS 결과를 구분 |
| 공유 배포 실물 설치·서버 호환성 | OS별 | `shared-distribution-acceptance/acceptance` | `shared-distribution-acceptance/acceptance` | | | `scripts/rehearsals/rehearse-shared-distribution.mjs`: GitHub-hosted runner의 실제 Codex bundle 신규/update·캐시 inventory·포그라운드 스킬의 로더 경로·이전 서버 교체·pin·pending·정리. 고정된 과거 템플릿 비교와 별도로, 격리 DB에서 전환판 런북을 활성화한 뒤 이전 독립 역할의 receipt를 확인한다. 승인 대기 항목은 키로 재개해 같은 PipelineRun·entry·템플릿 고정을 유지하는지, 소유자 승인 후에는 단계가 한 번만 바뀌고 재조회에도 AgentRun이 하나인지 검사한다. 새 설치에서는 현황 조회와 실행기 호출 지침을 구분해 확인한다. shared-codex-mcp.mjs는 기기 저장소(macOS는 홈의 .stagekeeper/env 파일, Windows는 사용자 환경 변수)에만 연결을 두고 모델 없이 App Server의 thread/start로 harness·harness_owner MCP가 시작되는지, 저장된 서버가 다르면 토큰을 보내지 않아 시작에 실패하는지 확인한다. macOS에서는 토큰 없는 환경에서 띄운 관리형 데몬에 codex app-server proxy로 붙어 같은 확인을 한다. 이 시작들에서 Codex가 역할 파일을 잘못된 에이전트 역할로 무시한다는 경고를 내면 실패한다. update한 저장소에는 옛 .codex/agents 역할 파일과 lock 항목이 남지 않고 .codex/stagekeeper/roles의 역할 파일이 있어야 한다. private template 입력 step과 summary가 실제 PASS인 경우에만 인수 증거로 사용; 모델 호출 없음. 승격 필수 검사이며 PR이 아닌 실행은 template 입력이 없으면 실패 |
<!-- ci-coverage:end -->

`npm run verify:ci-coverage`(`npm run check`에 포함)가 `.github/workflows/`와 이 표를 대조한다.
다음 경우에 실패한다.

- 표에 없는 job이 있거나, 표가 없는 job이나 그 OS에서 돌지 않는 job을 가리킨다.
- "OS별" 검사에 지원 OS의 job이 없거나 확인 문자열이 없는데, 그 OS가 "미충족"에도 없다.
- "미충족"에 적힌 OS를 실제로는 충족한다. 표가 낡은 것이다.
- "단일 OS" 검사나 Linux가 아닌 OS에서만 도는 "공통" 검사에 이유가 없다.
- 게이트의 `record` job이 넘기는 `legs`가 gate job이 선언한 `summary_<다리>` 출력과 다르거나, gate
  job의 `matrix`에 있는 `leg`에 그 출력이 없다. 다리를 더하고 `legs`를 고치지 않으면 그 다리가 게이트
  기록에서 조용히 빠지기 때문이다.

검사는 workflow를 YAML 패키지 없이 읽는다. `jobs:` 아래 들여쓰기 두 칸의 job 이름, `runs-on`에 직접
적은 runner 또는 `strategy.matrix`의 값이라는 지금의 모양만 읽는다. matrix의 runner·leg는
해당 블록의 직접 속성과 `include` 항목에서만 읽으며, job·step의 `env`·`with` 값은 포함하지 않는다.
`leg`는 작은따옴표·큰따옴표 유무와 항목 내 속성 순서에 관계없이 읽는다. 해석하지 못하는 leg 값,
matrix의 인라인 매핑·`include` 형식과 `exclude`는 실패로 처리한다. PR과 그 밖의 실행이 다른 runner를
쓰는 조건식은 아래 [PR의 macOS runner](#pr의-macos-runner)의 두 모양만 읽고, 두 쪽의 OS 종류가 다르면
실패로 처리한다. 새 모양이
필요하면 검사의 읽기 코드를 같은 변경에서 고친다. 두 job이 같은 것을 보는지와 분류가 맞는지는 검사가
판정하지 않는다. 리뷰에서 본다.

### PR의 macOS runner

PR의 macOS 검사는 GitHub의 Intel runner `macos-15-intel`에서만 돈다. 2026년 12월 GitHub 전체에서
Apple 칩 runner(`macos-15`)가 부족해, 배정을 기다리던 job이 시작도 못 하고 취소되는 일이 되풀이됐다.
`complete`는 필수가 아닌 검사까지 모두 끝나야 병합하므로 이런 job 하나가 PR 전체를 막는다.

| 검사 | PR | PR이 아닌 실행 |
| --- | --- | --- |
| `check/task-worktrees` | Intel | `dev`·`main` push에서 Apple 칩 |
| `macos-runtime-contracts/contracts` | Intel | `dev` push와 수동 실행에서 Apple 칩과 Intel |
| `shared-distribution-acceptance/acceptance` | Intel | `dev` push와 수동 실행에서 Apple 칩과 Intel |
| `client-init-smoke/claude` | Intel | 승격 전 수동 실행은 `client-init-smoke/native-arm`에서 Apple Silicon 러너 하나로 신규 설치와 업데이트를 검증한다(`macos-26` 기본, `macos-15` 명시 선택). |

Apple 칩에서만 나는 문제는 병합 뒤에 드러난다. `dev` push에서 실패하면 `[post-merge]` 이슈로 남고,
`client-init-smoke`는 승격 전 실행에서 드러난다. 승격 조건은 그대로 Apple 칩 결과를 요구한다.

다른 macOS 검사의 runner는 그대로 유지한다. Native 설치는 두 고정 이미지 중 선택한 하나만 실행하고, plan부터 실제 runner와 각 사용자, 최종 집계까지 OS major 및 관측 버전을 맞춘다. 자동 대체는 없고, macOS 26 결과는 macOS 15 결과가 아니다.

PR용 runner는 matrix 값에서 `github.event_name == 'pull_request'`로 고른다. runner 하나는
`${{ github.event_name == 'pull_request' && '<PR>' || '<그 밖>' }}`, 목록은 같은 조건에 JSON 배열을 넣고
`fromJSON(...)`으로 감싼다. GitHub의 Apple 칩 배정이 정상으로 돌아오면 조건식을 걷어 내고 PR에서도 다시 돌린다.

## 작업 브랜치 정리

실행·보호 정책은 [AGENTS.md](../../AGENTS.md)의 Branching and pull requests를 따른다.
**로컬·원격 main/dev는 절대 삭제하지 않는다.** 현재 진입점은 Node ESM
`scripts/pr/index.mjs`와 `npm run pr --`다. PR 병합과 로컬 정리의 성공 조건을
분리한 이유는 [ADR-0009](../ADR/0009-separate-pr-merge-and-worktree-cleanup.md)에 기록한다.
원격 feature branch는 GitHub의 기존 deleteBranchOnMerge 정책이 정리한다.

### 작업 시작과 worktree 선택

read-only 요청은 새 branch/worktree가 필요 없다. 동일 미병합 작업의 수정·시험·리뷰는
현재 작업을 계속한다. 새 독립 작업은 열린 PR과 active proposal을 확인한 뒤 최신 dev의
관리 소스가 있는 retained control checkout에서 시작한다. fetch만으로 실행 파일이
업데이트되지는 않는다. dirty/shared checkout을 reset·stash·switch하지 않는다.

`npm run pr -- status`는 상태만 읽는다. activation이 없는 저장소에서는 status,
inspect, migrate preview만 사용한다. 소스 교체 자체가 실제 사용자 원장의 이관이나
삭제를 승인하지 않는다. 실제 activation과 GitHub 인수는 ADOPT의 별도 실행 범위다.
기존 v1 기록·marker·미등록 worktree를 보존하며 퇴역 도구로 새 작업을 만드는 우회는 없다.

활성화 후 새 작업은 다음처럼 생성한다. 원격 main/dev 존재, fresh dev, literal harness
branch, 새 canonical 절대 경로, 다른 worktree/task와의 중복을 확인한다. 상태에 creating
intent를 기록한 뒤 worktree/marker를 만들고 working으로 전진한다.

~~~text
npm run pr -- create --root <control> --owner <owner> --branch harness/<topic> --path <absolute-new-path>
npm run pr -- status --root <control> --task <uuid>
npm run pr -- inspect --root <control> --task <uuid> --remote --pr <number>
~~~

create가 중단된 경우 task/owner/expected-state로만 기존 intent를 재개한다. marker 없는
기존 경로는 `--confirm-created-by-task`와 정확한 branch/base/identity 확인 없이 채택하지
않는다. partial·foreign marker는 덮어쓰거나 자동 삭제하지 않는다. 미등록 경로는 자동 채택하지 않는다.

### 자기 작업의 worktree 종료

소유자가 자기 프로세스·터미널·부모 세션·다른 작업의 파일/dependency/server 사용을 끝내고
필요한 tracked/untracked/ignored 자료를 보존한 뒤 대상 밖 control에서 실행한다.
사용 종료 선언은 OS 관측과 별개이며 owner 문자열은 인증이나 다른 사용자의 동의를 대신하지 않는다.
PR은 기존 gh 흐름으로 dev를 대상으로 만들고, 명시적으로 병합이 승인된 문맥에서만 complete를 실행한다.

~~~text
npm run pr -- complete --root <control> --task <uuid> --owner <owner> --expected-state <oid> --expected-head <sha> --expected-instance <uuid> --request-id <uuid> --pr <number> --usage-ended
npm run pr -- cleanup --root <control> --task <uuid> --owner <owner> --expected-state <oid> --expected-head <sha> --expected-instance <uuid> --request-id <uuid>
npm run pr -- recover --root <control> --task <uuid> --owner <owner> --expected-state <oid>
npm run pr -- resume --root <control> --task <uuid> --owner <owner> --expected-state <oid>
~~~

complete는 same-repo/dev/branch/정확한 HEAD, 최신 check.yml run·attempt의 성공,
PR 연관 정보, required checks, MERGEABLE+CLEAN 및 승인 또는 명시적 no-decision을 확인한다.
required가 아닌 관찰용 상태(`scripts/pr/screen-judge-status.mjs`의 `OBSERVATIONAL_STATUSES`: `stagekeeper/screen-verdict`,
`stagekeeper/screen-rerun-intent`)만 통과하지 못해 GitHub가 `UNSTABLE`로 보는 PR은 CLEAN과 같이 본다. 다른 항목이 하나라도
통과하지 못했거나 통과하지 못한 항목을 찾지 못한 `UNSTABLE`은 `pr-not-ready`다. 관찰용 상태가 required로 지정되면 required checks로 확인한다.
`scripts/pr/hidden-eval-status.mjs`의 `HIDDEN_EVAL.enforced`가 켜져 있으면, 판정 기준 글이나 그 실행 코드
(`evaluate.mjs`, `coverage.mjs`)를 바꾼 PR은 head에 App(`HIDDEN_EVAL.appLogin`)이 만든 가장 최근 `hidden-eval` 상태가
성공이어야 병합한다(`hidden-eval-missing`). [숨긴 시험 제안](../proposals/active/hidden-weakening-eval.md) 7단계에서 켰다.
화면 파일(`screenFiles()`와 같은 기준)을 바꿨거나 본문에 `## Screen checks`가 있는 PR은 `dev`에서 돈 `screen-judge` 실행 가운데 이름이
`screen judge #<번호> <head SHA>`인 최신 실행이 성공해야 병합한다
(`screen-judge-missing`, `screen-judge-running`, `screen-judge-stopped`, 응답을 읽지 못하면 `screen-judge-unverified`).
성공한 판정은 본문의 항목이 그때 채점한 것과 같을 때만 인정한다(`screen-judge-checks-changed`). 판정기는 통과할 때
`screen-graded-<PR 번호>-<head SHA>-attempt-<회차>-<항목의 SHA-256>-<촬영한 dev SHA>` artifact를 남기고, `complete`는 지금 본문의 항목으로
같은 값을 계산해 견준다. 항목의 순서나 다른 절을 고친 것은 같다고 본다. 항목을 고쳤거나, 기록이 30일을 넘겼거나, 이 기능 전의 판정이면 다시 판정한다.
촬영한 뒤 `dev`에서 화면 파일이 바뀌었으면 막지 않고 알린다. 병합 전에는 `inspect --remote --pr` 결과의 `remote.screenJudge.devChanges`에,
병합한 뒤에는 `complete` 결과의 `screenJudgeDevChanges`에 나온다. `files`가 `null`이면 읽지 못한 것이고, `complete`가 `false`이면 GitHub가
파일을 300개까지만 알려 줘 더 있을 수 있다. 화면 파일이 아닌 서버나 공유 코드의 변경은 알리지 않는다.
둘 다 없는 PR도 PR을 연 뒤 판정받은 적이 있으면 head와 관계없이 가장 최근 판정을 따른다. 멈춘 뒤 화면 파일이나
`## Screen checks`를 빼는 것만으로는 멈춤이 풀리지 않는다. 앱 상태는 같은 head의 판정만 이렇게 본다.
사용자가 그 PR에 대해 말한 뒤에만 `--screen-judge-override judge-wrong|screen-wrong|intent-changed|not-capturable`로
`screen-judge-stopped`를 넘기고, 고른 이유는 결과의 `screenJudgeOverride`에 남는다. `screen-wrong`은 PR이
`docs/bugs/active/`에 기록을 더해야 한다(`screen-judge-bug-missing`). `intent-changed`는 그 판정 실행이
`screen-basis-changed-<PR 번호>-<head SHA>-attempt-<회차>` artifact를 남겼을 때만 받는다(`screen-judge-intent-unproven`).
판정기는 멈춘 이유가 항목 변경 하나일 때만 이 artifact를 남긴다. 30일이 지났거나 이 기능 전의 판정이면 다시 판정한다. `scripts/pr/screen-judge-status.mjs`의
`SCREEN_JUDGE.enforced`를 끄면 이 확인을 하지 않는다([화면 판정 제안](../proposals/completed/2026-12-14-ci-screen-judge.md) 7단계에서 켰다).
OPEN에만 readiness를 적용한다. MERGED는 정확한 head/merge SHA와 fresh GitHub dev ref,
Git origin/dev 및 ancestry를 확인해 인수하고 다시 PUT하지 않는다. CLOSED-unmerged는
complete에서 보존한다. 외부 squash/rebase 병합도 이 merge 증명으로 확인한다.

봉인과 durable merge intent 뒤 동기 REST PUT을 한 번 보낸다. 응답 성공만으로 정리하지
않는다. transport-unknown은 OPEN이어도 재요청하지 않고 recover로 관측한다. 확정 거부만
동일 HEAD·새 request-id·fresh preflight로 다시 시도할 수 있다. resume은 아직 요청하지
않은 intact seal만 취소한다. 변경된 HEAD를 이전 인계로 재봉인하지 않는다.

자동 제거는 제거하는 순간의 사용 확인을 통과해야 한다. macOS는 real/effective UID가 같은
non-root에서, 임시 폴더에 둔 자기 표지 프로세스를 같은 `lsof`·`ps` 관측이 찾고 대상이
clear여야 한다(performed + complete coverage + settled 포함). OS·Node·`lsof` 판은 고정하지 않는다.
Windows는 작업 폴더의 부모 폴더에서 표지 프로세스가 쓰는 폴더의 이름 바꾸기를 OS가 거부하는지
자체 점검한 뒤, 작업 폴더를 `<경로>.stagekeeper-removing-<요청 ID 앞 8자리>`로 `git worktree move`
한다. OS는 현재 폴더가 작업 폴더나 그 아래인 프로세스, 안의 파일을 연 프로세스가 있으면 이동을
거부하고, 도구는 그 작업을 사용 중(`worktree-in-use`)으로 보존한다. **busy/unknown, 자체 점검 실패,
그 밖의 OS는 worktree와 branch를 보존한다.** PR 병합이 성공해도 cleanup-pending/exit 2일 수 있다.
이동하는 순간에 시작한 프로세스는 이동을 막지 못하며, macOS의 관측과 제거 사이 틈과 같은
수준의 위험으로 받아들였다([제안](../proposals/completed/2026-12-03-worktree-auto-removal.md)).

파일 검사는 staged/unstaged/untracked, Git 진행/lock, hidden index flags, sparse,
submodule/nested repository, ignored 사용자 자료와 외부 filesystem 경계를 차단한다.
metadata walk는 자기 Node child에서 bigint device/inode와 timestamp를 읽으며 파일 내용은
수집하지 않는다. 20만 entry/32 MiB inventory, 1 MiB state/plan, command 출력 16 MiB,
각 child 20초+settle 4초 한도를 둔다. 작업 폴더를 지우는 `git worktree remove`만 300초 한도다. 병합 관측은 공유 120초/30회/최소 간격 2초다.
다른 device 디렉터리는 진입 전에 거부한다. 동일 device가 모든 mount를 인증하지는 않는다.

ignored 캐시는 node_modules, .next, src/generated, coverage, tsconfig.tsbuildinfo,
next-env.d.ts로 제한한다. 다음 두 Next 빌드 링크는 아래 구조 조건을 모두 만족하면 병합
인계(봉인과 병합 요청 전 재확인)를 막지 않는다. 접미사는 소문자 16진수 16자리다.

| worktree 안의 링크 | 실제 목적지 | macOS·Linux 링크 문자열 |
| --- | --- | --- |
| `.next/node_modules/pg-<hex>` | 같은 worktree의 `node_modules/pg` | `../../node_modules/pg` |
| `.next/node_modules/@prisma/client-<hex>` | 같은 worktree의 `node_modules/@prisma/client` | `../../../node_modules/@prisma/client` |

실제 목적지가 표와 같아야 한다. macOS·Linux에서는 원시 상대 경로도 표와 같아야 하고,
Windows junction은 기록된 절대 경로가 같은 목적지를 가리켜야 한다. 링크·대상 패키지와
양쪽 상위 디렉터리가 ignored여야 하고, 대상 패키지에는 추적 파일이 없어야 한다.
scanner가 같은 worktree 파일시스템에서 직접 관측한 일반 디렉터리만 사용한다.

자동 제거는 모든 호스트에서 이 두 링크를 허용한다. 도구는 `git worktree remove` 직전에 파일
검사에서 확인한 두 링크만 같은 장치·inode의 링크인지 다시 확인하고 `unlink`로 끊는다(Windows
정션 포함). 봉인 및 제거 직전 검사에서 지문이나 링크 목적지가 달라지면 폴더와 branch를 보존한다.
실제 제거에는 별도의 최신 사용 확인과 병합 또는 retire 보존 증거가 필요하다. 제거를 시작한 뒤
(worktree `intent`)의 재시도는 지문 대신 장치·inode, HEAD와 파일 보존 규칙으로 확인한다. 지문은
각 항목의 시각과 작업 폴더 경로를 담아 링크를 끊거나 폴더를 옮긴 뒤에는 달라지기 때문이다.
Windows에서 이동 뒤 멈춘 작업은 옮긴 경로에서 이어 가며, 원래 경로를 가리키던 두 정션을 먼저 끊는다.

나머지 directory link와 junction은 인계 단계부터 보류한다. Windows 2022 / Git 2.56.1.windows.1에서
junction이 있는 worktree가 Git remove의 exit 0 뒤에도 남은 기록이 있다.
도구는 위 두 빌드 링크 외에는 직접 unlink·cache 삭제·강제 제거를 하지 않는다. Windows의 제거는
`core.longpaths=true`로 실행해 260자를 넘는 캐시 경로도 지운다. 사용자가 cleanup-pending 작업을
수동으로 제거할 때는 두 빌드 링크 자체를 먼저 끊고(Windows는 `rmdir <링크>`, `/s` 없이)
worktree를 제거한 뒤 아래 수동 제거 인수를 기록한다. 링크나 junction을 따라 재귀 삭제하지 않는다.

Windows는 Node v22.23.4 이상에서 검증했다. 일반 디렉터리의 `lstat` device를 0으로 보고하는
Node(예: v22.13.1)에서는 status와 inspect만 동작한다. 나머지 명령은 guard·상태·worktree를
건드리기 전에 `device-identity-unavailable`로 거부하고, inspect는 같은 사유를 로컬 사유로 보여 준다.
장치 번호 0을 작업 기록이나 이관 계획에 남기면 Node를 올린 뒤 `identity-changed`로 막히기
때문이다. 관리기 활성화(`migrate`)도 같은 조건이다.

최종 guard/HEAD/instance/파일 지문 확인과 intent 저장 후 `git worktree remove -- <path>`를
한 번 실행한다. path/admin/registry가 모두 사라진 뒤에만 branch 처리로 간다. fresh 보존
증명, open/dependent PR, remote ref 재사용, 다른 worktree, 추가 commit·symbolic ref를
다시 검사하고 task state와 literal branch의 expected-SHA 삭제를 no-deref Git transaction으로
묶는다. main/dev나 원격 ref는 삭제 입력으로 만들지 않는다.

### 사람이 병합한 작업의 정리

PR을 사람이 GitHub에서 병합하면 그 작업에 `complete`를 실행할 주체가 없을 수 있다.
새 작업을 등록하는 `create`는 작업을 만들기 전에 등록된 작업을 검사하고, 다음 명령은
새 작업 없이 같은 검사만 실행한다. 중단된 생성을 잇는 `create --task`와 status, inspect는
검사하지 않는다.

~~~text
npm run pr -- sweep --root <control>
~~~

검사 대상은 현재 설치의 working, sealed, merge-requested, merged와 병합 목적의
cleanup-pending 작업이다. 다음을 같은 호출에서 모두 확인한 작업만 기존 봉인 → 병합 기록 →
cleanup 경로로 넘긴다.

- 작업 트리가 기록된 경로·인스턴스로 있고 원장의 작업 트리 상태가 present다.
- 로컬 branch와 작업 트리의 HEAD가 같고, 작업을 시작한 base와 다르다.
- 제거용 파일 검사를 통과한다.
- PR이 MERGED다. 번호가 원장에 없으면 `state=all`, `base=dev`, `head=<소유자>:<branch>`
  목록에서 HEAD가 같은 병합 PR이 정확히 하나여야 한다.
- 사용 확인을 통과한다. macOS는 표지 프로세스를 찾은 clear 관측이고, Windows는 이동 거부 자체 점검 통과다. Windows의 실제 사용 판정은 넘겨진 뒤 cleanup의 이동이 한다.
- 병합 커밋이 fresh dev에 포함되고, 작업의 base가 그 병합 커밋의 엄격한 조상이다.
- remote branch가 다른 HEAD로 재사용되지 않았고 의존하는 열린 PR이 없다.

검사는 GET만 보내며 병합을 요청하지 않는다. owner와 사용 종료 선언을 받지 않는다.
하나라도 실패한 작업은 원장을 쓰지 않고 그대로 두며, `sweep.results`에 task·branch·path·
PR·사유를 낸다. 넘겨진 작업은 task guard 아래에서 상태 OID가 검사 때와 같은지 확인한 뒤
HEAD·파일 지문·사용·보존을 다시 검사한다. 작업 트리가 이미 없거나 원장에 제거 효과가
기록된 작업은 `worktree-effect-recorded` 또는 `worktree-absent`로 남기고 inspect와 cleanup에
맡긴다. 작업 트리 제거 뒤 같은 이름·같은 SHA로 다시 생긴 branch를 구분할 수 없기 때문이다.

새 후보에 착수할 수 있는 시간은 호출당 20초다. 착수한 후보는 명령별 제한 안에서 끝까지
처리하고, 보지 못한 작업 수는 `sweep.notExamined`에 낸다. 후보의 보류와 실패는 새 작업
생성을 막지 않으며 `create`의 exit code는 생성 결과를 따른다. 취소와 미종료 child는
호출 전체를 멈춘다. common guard가 걸려 있으면 남은 검사를 조회 없이 건너뛰고
`sweep.skipped`에 `common-guard-held`를 낸다. 자체 점검에 실패한 환경과 지원하지 않는 OS는 `unqualified-profile`로 보존한다.

### 수동 제거 인수와 retire

사용자가 실제 외부 제거를 명시적으로 보고한 경우만 다음 명령으로 receipt를 기록한다.
이 호출은 파일과 branch를 삭제하지 않는다. 이후 cleanup이 부재와 보존을 재검증하면
Windows에서도 남은 branch만 정리할 수 있다. missing path를 probe하거나 unknown을 clear로
바꾸지 않는다. working 소실, partial removal, 재생성된 경로, 바뀐 ref는 인수하지 않는다.

~~~text
npm run pr -- acknowledge-removal --root <control> --task <uuid> --owner <owner> --expected-state <oid> --expected-head <sha> --expected-instance <uuid> --request-id <uuid> --external-removal-confirmed
npm run pr -- retire --root <control> --task <uuid> --owner <owner> --expected-state <oid> --expected-head <sha> --expected-instance <uuid> --request-id <uuid> --usage-ended
~~~

retire는 PR 없음 또는 `--pr <closed-unmerged-number>`이며 HEAD가 보존돼 있을 때만
가능하다. 보존은 HEAD가 fresh dev의 조상이거나, 그 호출에서 `git ls-remote`로 읽은
`origin`의 같은 이름 branch가 같은 commit인 경우다. 둘 다 아니면 `head-not-preserved`,
원격 branch가 다른 commit이면 `remote-branch-reused`로 거부한다. 원격 추적 ref,
다른 이름의 branch, `refs/pull/<n>/head`는 증거가 아니다. 작업 트리 제거 전과 branch
삭제 전에 다시 확인하므로, 그 사이 원격 branch가 사라지면 로컬 branch가 남는다.
retire는 push하지 않고 원격 branch를 지우지 않으며, create와 sweep은 retire를 실행하지
않는다. 같은 사용·파일·branch 보호를 적용하고 open/dependent PR은 차단한다.
merged 작업을 retired로 재분류하지 않는다. complete/retired의 반복 요청도 실제 부재를
확인한다. 과거 receipt로 재등장한 path/ref를 삭제하지 않는다.

### 상태·잠금·결과와 이관

상태 원본은 `refs/stagekeeper/pr-closeout/tasks/<uuid>`의 commit tree에 있는 state.json이다.
직전 상태는 첫 parent, base/source/merge 객체는 추가 parent로 pin한다. CAS에는 sequence
숫자 대신 state OID를 사용한다. 동일 request-id는 원래 입력·expected state와 일치할 때만
replay이며 다른 입력은 거부한다. 이 로컬 ref들을 수동 편집·삭제·push하지 않는다.

per-task guard는 invocation 전체를, common guard는 짧은 mutation 구간을 소유한다.
미종료 자기 child가 있으면 guard를 유지한다. `recover-guard --guard common|task|migration`
조회는 읽기 전용이다. task scope에는 task UUID를 추가한다. 알려진 같은 host의 dead PID와
정확한 nonce, `--confirmed-quiescent` 확인 뒤만 archive로 옮긴다. live/unknown/다른 host는
보존하고 프로세스 이름으로 kill하지 않는다.

migration preview는 v1 전체 source digest·owner·매핑·보류 이유를 출력한다. status와 실패 결과의 migration 필드는
재개에 필요한 canonical state OID·phase·planDigest·fence 경로를 제공한다. active/intact
closing은 dirty 자료를 유지한 working으로만 이관하고 옛 종료 동의를 복사하지 않는다.
creating/corrupt/partial은 전역 activation을 막는다. removed는 history, 미등록은 그대로다.

~~~text
npm run pr -- migrate preview --root <control>
npm run pr -- migrate apply --root <control> --plan <absolute-plan.json> --expected-plan-digest <sha256> --expected-migration-state absent --writers-quiescent --owners-confirmed
npm run pr -- migrate recover --root <control> --plan <absolute-plan.json> --expected-plan-digest <sha256> --expected-migration-state <oid> --writers-quiescent --owners-confirmed
npm run pr -- migrate abort --root <control> --plan <absolute-plan.json> --expected-plan-digest <sha256> --expected-migration-state <oid> --writers-quiescent --owners-confirmed
~~~

plan 파일에는 preview JSON의 `plan` 객체를 저장하고 `planDigest`를 expected digest로 사용한다.
실행 envelope 전체를 plan 파일에 넣지 않는다.
각 owner와 구 writer/자식의 종료 인계가 필요하다. preparing Git journal을 먼저 저장하고
legacy command.guard에 v2 fence를 게시한다. 구 worktree writer는 이를 거부하지만 standalone
구 branch writer는 guard를 읽지 않으므로 별도 중지·미재실행 인계가 필수다.

coordinator → common journal → common 해제 → legacy fence → common 순서를 따른다.
준비한 task objects는 fan-in 32 pin tree로 보존한다. 새 marker는 no-replace로 게시하고
task refs+applied receipt transaction 뒤 activation marker를 쓴다. 원래 v1 데이터와 fence는
보존한다. 활성화 뒤 task가 전진해도 applied receipt/installation/first-parent 이력으로
검증하며 초기 OID와 영구 equality를 요구하지 않는다. 같은 plan 재호출은 no-op다.

첫 새 marker 전까지만 abort할 수 있다. 자기 fence의 identity/digest를 aborting receipt에
저장한 뒤 회수한다. 그 receipt 없는 ownerless/손상 fence는 추정 회수하지 않는다.
marker/ref 게시 이후에는 forward recovery만 가능하다. legacy fence는 recover-guard의
대상이 아니다. 실제 사용자 원장 이관은 fixture 통과로 완료했다고 보지 않는다.

JSON 소비자는 `npm --silent run pr --` 또는 Node 진입점을 사용한다. envelope는 operation,
task/state/phase, merge, worktree, branch, capability, observationPerformed, reasons와
nextActions를 분리한다. PR binding과 retire/merged 목적, 현재 ref HEAD도 별도 필드로 제공한다.
capability/lastObservation은 저장된 최근 관측이며 observationPerformed는 이번 호출의 실행 여부다.
status·ack·branch-only에서 과거 관측이 남아 있어도 observationPerformed는 false다. 삭제에는
항상 fresh runtime 검증이 필요하다. complete/cleanup/retire의 exit 0은 complete/retired 또는 확인된
완료 no-op, 2는 보류, 1은 실행 실패다. status/inspect/ack의 0은 관측/receipt 성공만 뜻한다.
raw stderr/token/env/전체 command line은 출력하지 않는다. status/inspect/preview는
fetch/ref/state/guard를 쓰지 않으며 inspect --remote만 GET/ls-remote를 허용한다.
Git env context override는 첫 Git 호출 전에 거부하고 no-lazy-fetch로 숨은 hydration을 막는다.

새 회귀 시험은 scripts/pr의 lifecycle/merge/cleanup/recovery/migration/preservation/cli-integration
파일이 소유한다. 실제 Git/bare origin/파일을 사용하며 GitHub transport와 일부 usage/clock만
대체한다. 양 OS check/task-worktrees는 각 파일을 별도 필수 step으로 실행한다. Windows는
step을 네 matrix 묶음에 나눠 병렬로 돌리며, 각 step이 정확히 한 묶음에 배정됐는지는
cli-integration 시험이 확인한다. migration
시험은 고정 6bb915a의 v1 두 소스를 Git 객체에서 임시 폴더에 꺼내므로 checkout fetch-depth 0이
필수다. production에서 옛 writer를 import·실행하지 않는다. 자동 제거 성공은 양 OS의
check/task-worktrees에서 cleanup 시험이 실제 사용 확인으로 검사하며, 그 step은
`STAGEKEEPER_CLOSEOUT_NATIVE_REQUIRED: "1"`로 성공을 필수로 요구한다. 여러 시험 파일을 동시에 돌리는
`npm run check`에서는 프로세스 변화로 맥 관측이 판정 불가가 될 수 있어 보존을 허용한다. 로컬에서 성공을 필수로 요구하려면
`STAGEKEEPER_CLOSEOUT_NATIVE_REQUIRED=1 node --test --test-name-pattern='native runtime removes|Next package link'
scripts/pr/cleanup.test.mjs`로 실행한다. Linux의 보존 성공은 이 검사를 대신하지 않는다.

## 저장소 스크립트

`scripts/`는 앱 런타임 코드가 아니다. 저장소 도구·운영 도구·수동 리허설과 그 테스트를 둔다.
배치는 실행 종류보다 함께 변경되는 책임을 기준으로 한다([ADR-0004](../ADR/0004-organize-repository-scripts.md)).

### 스크립트와 CI의 경계

CI에서 호출된다는 사실만으로 CI 전용 코드가 되지는 않는다. 빌드·검사·운영 도구는
아래 책임별 위치에 두고, GitHub Actions의 이벤트·실행 정보·출력 형식에 의존하는
연결 코드만 CI 영역에서 소유한다.

- `.github/workflows/`는 실행 조건, runner·서비스, 권한, 작업 순서·병렬화,
  캐시·artifact 전달과 도구 호출을 소유한다. 짧은 연결 명령은 workflow 안에 둔다.
- 공통 도구는 인자·환경 변수로 입력을 받고 결과·종료 코드·산출물을 제공한다.
  `GITHUB_OUTPUT`·`GITHUB_STEP_SUMMARY` 기록과 runner 경로의 선택은 호출자가 맡는다.
  CI 연결 코드가 공통 도구를 호출하며, 공통 도구는 CI 연결 코드를 import하거나 실행하지 않는다.
- 독립적인 테스트나 여러 workflow의 재사용이 필요한 GitHub 연결 코드는
  `.github/scripts/`에 둘 수 있다. 반복되는 Actions 단계는 `.github/actions/`의
  composite action, runner·여러 job을 포함한 흐름은 reusable workflow로 묶는다.
  이 위치들은 필요할 때 도입하는 선택지이며 빈 폴더나 범용 실행기를 미리 만들지 않는다.
- GitHub API를 사용하더라도 저장소 관리가 본래 책임이면 운영 도구다.
  `pr/github-merge.mjs`의 PR·CI 결과 조회는 Actions 실행 환경에 대한 의존이
  아니므로 pr 책임에 둔다. OS·DB·인증이 필요하다는 이유만으로도 CI 전용으로 분류하지 않는다.

현재 Windows 캐시 도구는 키 계산·runtime 검증을 제공하고 workflow가 키를
`GITHUB_OUTPUT`에 기록한다. macOS probe는 증거 파일 경로를 인자로 받고 workflow가 runner 임시 경로와
artifact 업로드를 정한다. 도구와 CI 연결의 경계는 이 방식으로 유지한다.

### 실행 계약과 재사용

1. 같은 검증은 로컬과 CI에서 같은 구현을 호출한다. 기존 npm 진입점을 우선 사용하며,
   OS별 동시성이나 검사 부분 집합이 다르면 같은 테스트를 명시적인 명령·옵션으로
   선택하고 차이를 실행 설명에 기록한다. CI용 검사 구현을 별도로 복사하지 않는다.
2. 도구를 추가·변경할 때 작업 디렉터리, 인자·필수 환경 변수, 필요한 도구·버전,
   DB·native runtime 등 실행 조건과 파일·DB 쓰기 범위를 기존 명령 설명에 기록한다.
   같은 명령이라도 입력과 환경이 다르면 같은 검증 결과를 보장하지 않는다.
3. 실패는 0이 아닌 종료 코드로 전달하고 호출자가 이를 보존한다. 필수 입력 누락을
   성공으로 처리하지 않는다. 테스트의 의도된 skip은 지원하지 않는 OS나 미준비된
   runtime 등 사유와 함께 표시하고, 해당 환경의 인수 통과로 보고하지 않는다.
4. 함께 변경해야 하는 실제 중복이 생기면 가장 작은 단위로 재사용한다. 계산·검사
   로직은 일반 모듈·스크립트, Actions 단계와 job은 위의 CI 재사용 단위로 묶는다.
   짧은 호출 명령이 비슷하다는 이유만으로 추상화하지 않는다. 테스트는 소유 코드 옆에 둔다.

실행 명령·테스트 검색 패턴은 [package.json](../../package.json), 자동 실행 조건은
각 [workflow](../../.github/workflows/)가 기준이다. 아래 목록에는 실행 방법·환경·부작용을
설명하며 별도의 CI 실행 파일 목록을 중복 관리하지 않는다. 도구의 테스트가 CI에서
실행되는 것과 운영 명령 자체가 실행되는 것은 구분한다.

스크립트 전체의 경계와 재사용 판단에는 전용 자동 검사기가 없다. 변경 리뷰에서 실제 호출·import,
입출력·종료 코드와 로컬 재현 경로를 확인한다. 경로를 옮기거나 CI 연결 코드를 추출하면
테스트 검색·lint·타입 검사 범위와 workflow 경로 필터도 함께 갱신하고 실제 실행을 확인한다.
`test:scripts`와 `test:architecture`는 기존 `scripts/` 탐색과 함께 `.github/actions/gate-record/record.test.mjs`와
`.github/actions/post-merge-failure-record/record.test.mjs`, `.github/actions/post-merge-auto-fix/fix.test.mjs`,
`.github/actions/screen-judge/*.test.mjs`를 직접 실행한다.

리허설의 모듈 경계는 `scripts/checks/rehearsal-boundaries.test.mjs`가 검사한다.
현재 checkout의 init·pipeline·Codex·shared-distribution 소비자는 `support/`의 명령·DB·
template·repository 준비와 `client-init/`의 Claude 연결 구현을 직접 사용한다.
시나리오별 구현과 짝 테스트는 담당 폴더에 둔다. 내부 호출은 구현을 직접 참조한다.
옮기기 전의 모듈·CLI·listener 경로 8개는 호환 파일로 남아 있다. 2026-11-30 확인에서 이 저장소와
private CI 모두 이 경로를 부르지 않았다. 삭제 여부와 시점은 따로 정한다. 구 `scripts/rehearsals/gate-record.mjs`는
기록 Action의 호환 진입점이다.
기존 init CLI는 명시적 export와 실행·정리 조립을 유지한다. shared-distribution의
`previous-seed`는 이전 checkout에서 실행하므로 그 판의 기존 init import를 유지한다.
검사기는 이 예외의 cwd와 문자열을 확인하며 현재 코드의 CLI 역참조·지원 모듈 순환·
시나리오 역참조·test/CI 구현 유입을 거부한다.

같은 시험이 네 workflow의 PR paths를 실제 소비 범위와 대조한다. 앞의 세 기존
런타임·설치 workflow는 `support/**`, `client-init/**`와 호환/경계 시험을 선택한다.
shared-distribution은 support와 호환/경계 시험만 추가 선택하며 기존 push 정책을 유지한다.
`pipeline-smoke-steps.test.mjs`는 실제 Git pathspec으로 신규 경로 각각의 승격 선택을
검사한다. 이 정적 선택 검사는 실제 native/model 인수 통과가 아니다.

`rehearsal-compatibility.test.mjs`는 기존 export 정체성과 다른 cwd에서의 import/help/거부,
seed·bootstrap의 호출 경계·실패·snapshot 보존을 검사한다. child는 후보의 tsx loader와
`TSX_TSCONFIG_PATH`를 사용한다. 설치된 esbuild service만 허용하고 tsx의 정확한 parent
IPC에는 연결 없이 ENOENT를 돌려 주어 loader 준비와 제품 side effect를 구분한다.
파일·프로세스·연결 관찰기의 양성 대조를 먼저 확인한다. 실제 DB·transaction·클라이언트
인수는 이 시험으로 대체하지 않는다.

이 시험은 부모 프로세스에서 설치된 `tsx/cjs/api`로 실제 TypeScript 구현을 읽으므로
tsx를 미리 주입하는 `test:scripts`와 일반 Node의 `test:architecture` 모두에서 실행된다.
Node의 strip-only 모드에 의존하거나 시험을 탐색 대상에서 제외하지 않는다.

### 다른 커밋과 저장소가 부르는 경로

아래 경로는 같은 commit이 아닌 코드가 부른다. 경로를 옮기거나 지우거나 export·인자를 바꾸면
부르는 쪽도 함께 고친다. 목록을 링크로 적어 경로가 사라지면 문서 검사가 실패한다.
2026-11-30에 이 저장소와 private CI의 기본 branch를 읽어 확인했다.

| 경로 | 부르는 쪽 | 방식 |
| --- | --- | --- |
| [`scripts/rehearsals/rehearse-client-init-smoke.ts`](../../scripts/rehearsals/rehearse-client-init-smoke.ts) | shared-distribution 인수의 `previous-seed` | 이전 판 checkout에서 import한다. 위 리허설 경계 단락이 설명하고 `rehearsal-boundaries.test.mjs`가 검사한다. 이전 판 고정 commit을 올리면 그 판에도 이 import가 있어야 한다 |
| [`scripts/macos/package-plugin.mjs`](../../scripts/macos/package-plugin.mjs), [`scripts/windows/package-windows-plugin.mjs`](../../scripts/windows/package-windows-plugin.mjs) | shared-distribution 인수, private CI | 이전 판과 후보 checkout에서 각각 실행한다. private CI는 macOS 판만 쓴다 |
| [`scripts/checks/test-writing/`](../../scripts/checks/test-writing/)과 [작성 검사 어댑터](../../.github/actions/test-weakening/test-writing.mjs) | `check` workflow의 `weakening` | 기준 커밋에서 작성 판정기와 Actions 어댑터를 꺼내 현재 checkout의 변경 테스트를 읽는다 |
| [`.github/actions/post-merge-auto-fix/fix.mjs`](../../.github/actions/post-merge-auto-fix/fix.mjs) | post-merge-auto-fix workflow | 도구 commit의 이 파일이 실패한 commit의 checkout에서 시험 파일을 `node --test`로 되풀이한다. 동작은 아래 책임별 표의 `fix.mjs` 행에 있다 |
| [`.github/workflows/windows-role-runtime.yml`](../../.github/workflows/windows-role-runtime.yml), [`.github/workflows/macos-runtime-contracts.yml`](../../.github/workflows/macos-runtime-contracts.yml) | post-merge-auto-fix의 `full-windows`, `full-macos` job | 실행한 commit의 workflow 정의로 fix branch를 checkout해 돌린다. fix branch는 실패한 commit에서 갈라지므로, 두 workflow가 부르는 경로는 그 이전 commit에도 있어야 한다 |
| [`scripts/macos/build-runtime.mjs`](../../scripts/macos/build-runtime.mjs) | private CI | 실행한다 |
| [`scripts/rehearsals/prepare-codex-macos-database.mjs`](../../scripts/rehearsals/prepare-codex-macos-database.mjs) | private CI | 실행한다 |
| [`scripts/rehearsals/rehearse-codex-macos.mjs`](../../scripts/rehearsals/rehearse-codex-macos.mjs) | private CI | `--import ./tests/server/register-server-only.mjs --import tsx`로 실행한다 |
| [`tests/server/register-server-only.mjs`](../../tests/server/register-server-only.mjs) | private CI | 위 리허설의 loader로 쓴다 |
| [`scripts/rehearsals/client-ci-contract.mjs`](../../scripts/rehearsals/client-ci-contract.mjs) | private CI | 고정 commit에서 `git show`로 내용을 확인한 뒤 import한다 |

`rehearse-codex-macos.mjs`, `client-ci-contract.mjs`와 두 packaging 경로는
[`pipeline-smoke-steps.test.mjs`](../../scripts/rehearsals/pipeline/pipeline-smoke-steps.test.mjs)도 지킨다.
이 시험은 이 경로들이 pipeline-smoke 실행 조건 목록과 `client-init-smoke`의 PR paths에 있고 실제로 있는지 확인한다.

private CI는 [`Sangeok/stagekeeper-codex-ci`](https://github.com/Sangeok/stagekeeper-codex-ci)이고
이 저장소의 commit을 고정해 실행한다. 경로를 바꿔도 그 고정 commit을 올릴 때에야 실패가 드러난다.
그래서 위 경로를 바꾸는 PR에는 private CI의 수정 필요를 적는다.

### 책임별 위치와 명령

| 위치 | 소유 책임 |
| --- | --- |
| 최상위 | build, plugin-lib 동기화, 서버 통합 시험 실행기, 플랜 부여, GitHub 목록 credential 정리·회전과 짝 테스트 |
| `pr/` | 작업 identity·Git 상태·PR 병합·조건부 worktree/branch 정리·복구·v1 이관·사용 관측과 시험 |
| `checks/` | FSD·서버 경계 검사기, 문서·plugin 판 검사기, 문구·공개 계약 검사와 테스트 |
| `windows/` | native Node 빌드·캐시·패키징·호환 처리·Windows 리허설과 테스트 |
| `macos/` | 검증된 Node·scanner bundle 빌드와 plugin 패키징, 실제 Codex host preflight, native 권한·자식 소유권 probe와 CI 증거 |
| `templates/` | 템플릿 seed·restore·쿼리 보조 모듈과 테스트 |
| `project-ownership/` | 소유권 무결성의 읽기 전용 검사·보조 모듈과 테스트 |
| `rehearsals/` | 위 책임에 속하지 않는 제품 기능 인수 리허설과 도구 자체의 테스트 |
| `rehearsals/support/` | 여러 리허설이 실제로 공유하는 명령 실행, 명시적 시험 DB·template 준비, repository fixture·root 계산, 서버 생명주기와 실행 환경 요약 |
| `rehearsals/client-init/` | Claude 설치·연결·update 및 init 인자 계약. CLI의 타입·구현을 역참조하지 않음 |
| `rehearsals/pipeline/` | 파이프라인 결과 판정과 전사 봉인·복원 |
| `rehearsals/agent-eval/` | Codex init 평가와 Claude 평가 결과 요약 |
| `verify/` | 화면 확인용 앱 실행(임시 DB·데모 데이터·production 서버)·점검·정리와 테스트 |
| `hidden-eval/` | 별도 계정의 숨긴 시험 실행기·감시·사례 뽑기 원본과 워크플로 견본, 테스트. 이 저장소에서는 테스트만 실행하고 사용자가 검토해 복사한다([README](../../scripts/hidden-eval/README.md)) |
| `lib/` | 여러 책임이 실제 공유하는 Prisma 연결 등 |

테스트는 도구 옆에 두며, 한 책임의 보조 모듈이나 복구 SQL을 공용 `lib/`로 분산하지 않는다.
Windows 리허설은 해당 책임과 함께 둔다. 독립 명령 하나를 위해 별도 폴더를 만들지 않는다.
리허설의 작업 차수 이름 변경·통합·삭제는 검증 사례와 대체 여부를 대조한 별도 변경으로 다룬다.

새 위치로 이동할 때 npm 명령·CI 경로 필터·상대 import·저장소 루트 계산·fixture 경로를 함께 갱신한다.
서버 검사기는 `scripts/rehearsals/`, `scripts/project-ownership/`, `scripts/windows/` 바로 아래의
`rehearse-*.ts`·`rehearse-*.mjs`만 리허설로 판정한다. 내부 접근은 계속
[서버 내부 참조 목록](./server.md#내부-참조-시험-목록)의 정확한 파일·모듈 등록을 요구한다.
같은 디렉터리의 운영 도구나 helper에 테스트 권한을 부여하지 않는다.

완료 제안서·검증 보고서에 남은 이전 경로는 당시 실행 기록으로 보존한다.
현재 실행 명령은 아래 목록과 `package.json`을 따른다.

`build.mjs`, `plugin-lib.mjs`, `test-server-integration.mjs`는 저장소 루트에서 실행한다.
세 진입점은 단독 `--help`를 받으면 환경 설정·파일 동기화·Prisma 생성·migration 전에
사용법을 출력하고 0으로 종료한다. 지원하지 않는 인자나 옵션 조합은 작업 전에 2로
종료한다. build·통합 시험은 일반 실행 시 인자를 받지 않으며, plugin-lib는 인자 없이
동기화하고 단독 `--check`로 읽기 전용 검사한다. build 인자를 Next CLI로 전달하지 않는다.
동작 실패는 0이 아닌 종료 코드로 전달하며 build는 실패한 자식의 코드를 보존하고 후속 단계를 중단한다.

| 스크립트 | 진입점 | 언제 | 하는 일 |
| --- | --- | --- | --- |
| `pr/index.mjs` | `npm run pr -- <status/inspect/create/sweep/complete/cleanup/recover/resume/retire/acknowledge-removal/migrate/recover-guard>` | 작업 생성·인계·완료·복구 | 활성화된 task 하나의 병합·조건부 정리와, 새 작업 생성·sweep 때 병합이 확인된 등록 작업의 조건부 정리. 실제 사용자 이관은 명시적 ADOPT, 무지원 환경은 보존. 위 계약과 JSON/exit code를 따른다 |
| `maintain-github-connections.ts`, `maintain-github-connections.test.ts` | `npm run github:maintenance -- --apply [--rotate]`; 테스트는 `test:scripts` | 운영자는 하루 한 번 이상 실행하며 rotation은 명시적으로 요청; 테스트는 CI마다 | 만료된 GitHub 시도·초안·delivery를 삭제하고 만료 credential을 중지한다. 회전은 current key로 재봉인하며 revision/tokenVersion과 기존 envelope의 CAS로 새 grant를 덮어쓰지 않는다. 실제 운영 실행·키 공급은 배포 승인 범위다. 테스트는 DB 없이 의존성을 대체해 잘못된 인자·`DATABASE_URL` 누락의 무실행 거부, 성공 요약과 `--rotate` 전달, 작업·연결 해제 실패의 오류 비노출과 종료 코드를 확인한다 |
| `check-local-operations.ts` | `npm run ops:check:local [-- --prune]` | 격리 합성 DB에서 수동 | 지정한 루프백과 실제 DB가 일치할 때만 완료 창의 판정과 시험 수신을 실행한다. 명시적 `--prune`으로 90일 지난 분별 합계 및 발령·복구 모두 전달 후 종료 90일 지난 사건을 정리한다. |
| `admin-retention-local.ts` | `npm run admin:retention:local [-- --prune]` | 지정한 격리 합성 DB에서 수동 | 기본은 [보관 현황](../ADR/0025-restricted-account-and-erasure.md) 조회다. 실제 DB·포트·역할을 대조한 단발 시험에서만 `ADMIN_LOCAL_RETENTION=1`과 `--prune`을 함께 지정한다. 90일이 지난 감사·변경, 기한이 끝난 회원 확인 자료와 365일이 지난 삭제 증빙의 경계값, 반복·실패 및 외부 거부를 검증한다. |
| `admin-owner.ts` | `npm run --silent admin:owner -- <register\|activate\|rotate\|revoke> --target <ID>` | 운영 최고 관리자의 독립 등록 및 긴급 회수 | 본체에 `ADMIN_REALM=production`, `VERCEL_ENV=production`, `ADMIN_SERVICE_ORIGIN=https://stagekeeper.dev`, `ADMIN_OWNER_GITHUB_ID`(정규 양의 정수), `ADMIN_OWNER_AUTH`(`github` 또는 `totp`)와 정확한 `DATABASE_URL`을 지정한다. 기본 미리보기에서는 쓰지 않는다. 적용은 `--apply --expect <absent 또는 버전> --confirm <작업>:<ID>:<absent 또는 버전>:<인증 모드>`를 요구한다. 비활성 등록 → 활성화의 순서를 유지하고 모드 전환 전후에는 `rotate` 또는 회수 후 활성화로 세션 전체 폐기와 버전 갱신을 확인한다. OTP 모드는 유효한 `ADMIN_OTP_KEYS`의 대상 키를 요구한다. 후보 운영자 허용 목록 `ADMIN_OWNER_CANDIDATE_IDS`는 별개이며 추가 운영자는 OTP를 사용한다. 운영 실행은 별도 승인 후 진행한다. 현재 합성 시험만 수행한다. |
| `admin-first-operator-local.ts` | `npm run --silent admin:operator:local -- <register\|activate\|revoke> --target <합성 ID>` | 별도 격리 합성 DB에서 수동 리허설 | `ADMIN_REALM=local`, 루프백 `ADMIN_SERVICE_ORIGIN`, 서로 같은 `DATABASE_URL`과 `TEST_DATABASE_URL`(명시 포트, `stagekeeper_test_suite` 또는 `stagekeeper_test_ci`), 예약 범위 2100000000–2100000999의 단일 `ADMIN_LOCAL_FIRST_OPERATOR_ID`를 지정한다. npm의 명령 인자 재출력을 막기 위해 --silent를 사용한다. 기본 미리보기로 상태·버전을 확인한다. 적용에는 `--apply --expect <absent 또는 정수 버전> --confirm <작업>:<합성 ID>:<absent 또는 버전>`을 함께 넘긴다. 첫 등록은 비활성 버전 0이고 두 읽기 권한만 갖는다. 활성화는 자체 등록 감사와 OTP 준비가 필요하며, 회수는 OTP 없이도 모든 세션을 폐기한다. 기존 운영자·대상 회원의 등록/활성화, 변경된 권한/버전, 소실된 등록 감사 근거는 거부한다. 근거가 사라진 상태의 회수는 로컬 CLI에서 중단하고 격리 DB의 이전 상태·원장과 세션을 대조해 소유자에게 별도 복구 판단을 넘긴다. 실제 운영자는 적용 대상에서 제외한다. |
| `windows/build-windows-role-node.ps1` | Windows 운영자 build/`windows-role-runtime` CI | native 명령 backend 검증 시 캐시가 없을 때 | SHA-256으로 고정한 공식 Node 22.23.3 source에 libuv #5181의 AppContainer pipe 수정을 backport하고 x64 runtime·원본 npm·license·출처/hash·빌드 스크립트 지문을 artifact로 만든다. 사용자의 compiler/Node 설치나 패키지 공개는 수행하지 않는다. 실제 LPAC 인수와 배포물 전달 완료를 대신하지 않는다 |
| `windows/windows-role-runtime-cache.mjs`, `windows/windows-role-runtime-cache.test.mjs` | `node scripts/windows/windows-role-runtime-cache.mjs key` / `verify --runtime <절대 경로>`; `test:architecture` | Windows CI 런타임 준비 시 | 빌드 스크립트·캐시 검증 계약의 SHA-256으로 정확한 캐시 키를 만들고, runner Node로 고정 출처·빌드 옵션·스크립트 지문·실행 파일 및 전체 패키지 해시를 실행 전에 검사한다. alias/hardlink·파일 종류·크기·개수·깊이를 제한하며 검증 실패는 재사용이나 실행으로 넘어가지 않는다 |
| `windows/package-windows-plugin.mjs`, `windows/package-windows-plugin.test.mjs` | `node scripts/windows/package-windows-plugin.mjs --output <새 저장소 밖 절대 경로> --runtime <검증된 runtime artifact>`; 테스트는 `test:architecture`·`test:scripts` | Windows private 배포물 검토 시; 테스트는 CI마다 | 추적된 plugin source(검증 스킬 포함)·runtime을 복사하고, 검증 스킬을 Codex skill 경로에 같은 checksum으로 복사해 inventory/hash를 남긴다. auth/private templates 복사·업로드·공개는 없다. source-only checkout과 install bundle을 구분한다. 작업 중인 checkout이 아니라 묶을 커밋만 꺼낸 깨끗한 checkout에서 실행한다. 추적된 파일의 목록은 Git에서 받지만 내용은 작업 폴더의 파일을 그대로 복사하므로, 줄바꿈만 달라진 파일도 다른 파일로 들어간다(2026-11-09에 inventory가 Git의 출하 변경보다 3개 많았던 원인이다). inventory 차이가 `git diff --name-status <이전 커밋> <새 커밋> -- plugin`과 다르면 줄바꿈을 뺀 내용부터 비교한다. 테스트는 Windows 없이 가짜 runtime fixture로 검증 스킬 원본이 INV-1~7을 모두 갖췄는지, Claude Code·Codex 두 경로에 같은 checksum으로 들어가는지 확인한다 |
| `windows/rehearse-windows-project-build.mjs` | `node scripts/windows/rehearse-windows-project-build.mjs --root <npm ci로 준비한 공개 checkout> --runtime <검증된 Windows runtime>` | `windows-role-runtime` CI/전체 프로젝트 빌드 회귀 시 | Prisma 엔진을 포함한 정상 의존성 설치 후, DB URL·환경 파일·network 없는 실제 LPAC snapshot에서 전체 `npm run build`와 원본 source/build ID 불변·산출물 폐기·종료 acknowledgement를 확인한다. 빌드는 역할 command의 최대 시간을 요청하고, 걸린 시간을 증거의 `durationMs`에 남긴다. 모델·DB·로그인·배포를 실행하지 않는다 |
| `windows/rehearse-plugin-version-handoff.mjs` | 실제 Windows에서 `node scripts/windows/rehearse-plugin-version-handoff.mjs --previous <이전 판 설치 경로> --current <현재 판 설치 경로> --output <새 디렉터리>` | Windows 설치본의 판 인계·세션 잠금 계약 변경 시 수동 | 두 설치본의 `windows-package.json` inventory·checksum과 manifest 판을 검증하고 두 판이 다른지 확인한다. 출력 디렉터리에 fixture git 저장소·loopback 서버·모델 대신 쓰는 probe를 만들고, 전역 Node가 없는 PATH에서 양방향으로 foreground 세션의 소유 확인·중복 시작 거부·자식 정산 전 release 거부·늦은 stop/release의 successor 보존과 Claude idle resident의 판 간 중복 시작 거부·상태 확인·중지를 검사한다. 손상된 상태 파일을 덮어쓰지 않는지도 확인하고 `result.json`을 남긴다. 자기 프로세스·서버를 정리하며 모델과 운영 서버를 쓰지 않는다. 같은 PC의 판 인계이며 혼합 호스트 인수가 아니다 |
| `build.mjs`, `windows/windows-role-readlink.cjs` | `npm run build` | 프로젝트 production build | 기본 Next 빌드를 유지하고 Windows 역할 복사본에서만 Webpack·readlink 오류 호환 preload와 TypeScript compiler API 검사를 선택한다. 타입 검사를 생략하지 않으며 API가 없는 TypeScript로의 업그레이드는 실제 native CI에서 검증해야 한다. 일반 파일임을 실제 lstat로 확인할 때만 EPERM/EACCES를 EINVAL로 바꾸며 링크·metadata 거부는 유지한다. owner 프로세스·커널·ACL·network 권한은 변경하지 않는다 |
| `windows/windows-role-readlink.test.mjs` | `STAGEKEEPER_TEST_WINDOWS_RUNTIME` 지정 후 `node --test scripts/windows/windows-role-readlink.test.mjs` | native Windows CI/호환 preload 변경 시 | 실제 LPAC의 sync/callback/promises/ESM readlink·callback validation·외부 metadata/data 거부를 확인한다. 다른 플랫폼/미준비된 runtime의 skip은 전체 Windows 인수 PASS를 대신하지 않는다 |
| `windows/windows-role-spawn-diagnostics.cjs`, `windows/windows-role-spawn-diagnostics.test.mjs` | 기존 단일 preload의 opt-in / `STAGEKEEPER_TEST_WINDOWS_RUNTIME` 지정 후 `node --test scripts/windows/windows-role-spawn-diagnostics.test.mjs` | native Windows CI/child startup 진단 | 역할 빌드의 오류 code·실행 파일 분류·stdio 등 고정 필드만 기록하고 경로·인자·환경·권한·오류를 변경하지 않는다. 실제 silent IPC fork와 외부 실행 파일 거부 및 비공개 인자 미노출을 확인한다. 런타임 컴파일 캐시는 시험 전 저장하고 후속 실패에도 artifact를 보존한다 |
| `checks/verify-fsd-boundaries.mjs` | `npm run verify:fsd`, `npm run lint`, `npm run check` | CI마다 | 위 FSD 경계 검사 |
| `checks/verify-server-boundaries.mjs` | `npm run verify:server`, `npm run lint`, `npm run check` | CI마다 | 서버 공개 API·모듈 방향·runtime 초기화·정확한 내부 시험 목록 검사. 미추적 source도 포함 |
| `checks/verify-design-tokens.mjs`, `checks/verify-design-tokens.test.mjs` | `npm run verify:design`, `npm run lint`, `npm run check`; `test:scripts`, `test:architecture` | CI마다 | [design.md](../conventions/design.md) front matter의 색(라이트·다크)·글자 단계·폭 토큰이 `src/app/globals.css`와 같은지, `--text-*: initial`로 Tailwind 기본 크기를 지웠는지 검사한다. `src`의 시험이 아닌 source에서 숫자 `text-[…]`·`leading-[…]`·`tracking-[…]`·px 단위 `max-w-[…]`, `text-base`·`text-lg`·`text-xl` 이상, 옛 `type-display`를 찾으면 위치와 함께 실패한다. ch 단위 폭과 다른 임의 크기는 보지 않는다. 미추적 source도 포함하며 파일을 읽기만 한다 |
| `checks/verify-docs.mjs`, `checks/verify-docs.test.mjs` | `npm run docs:check`, `npm run check`; `test:scripts` | CI마다 | `docs/test-reports`의 front matter 규칙([보고서 README](../test-reports/README.md)의 Validation 절), `docs/bugs`의 front matter 규칙([버그 README](../bugs/README.md)의 Validation 절)과 추적 중인 모든 Markdown 본문의 상대 링크가 추적 파일·디렉터리를 가리키는지 검사한다. 대소문자를 구분하며 외부 URL·anchor는 검사하지 않는다 |
| `checks/verify-media.mjs`, `checks/verify-media.test.mjs` | `npm run verify:media`, `npm run check`; `test:scripts`, `test:architecture` | CI마다 | 추적 중인 파일과 무시되지 않은 미추적 파일에서 이미지·영상(png, jpg, jpeg, gif, webp, avif, mp4, webm, mov)을 찾으면 경로와 함께 실패한다. `public/`과 `src/app/`의 Next.js 메타데이터 이미지(icon, apple-icon, opengraph-image, twitter-image)는 예외다. 화면 사진과 영상은 PR에 첨부한다([ADR-0011](../ADR/0011-attach-screen-media-to-pull-requests.md)). 파일 목록만 읽는다 |
| `checks/verify-pr-screens.mjs`, `checks/verify-pr-screens.test.mjs` | `node scripts/checks/verify-pr-screens.mjs --body <본문 파일> --files <바뀐 경로 목록 파일>`; `pr-screens/screens`; `test:scripts`, `test:architecture` | PR을 열거나 커밋을 올리거나 본문을 고치거나 draft를 풀 때, 요청 시 | 바뀐 경로에 `src/app`(`src/app/api` 제외)이나 `src/fsd`의 시험이 아닌 파일(`*.test.*`, `*.fixture.*`, `src/fsd/shared/lib/testing/` 제외), 또는 `tests/screens/`의 장면 파일(`*.json`)이 있으면, HTML 주석을 뺀 본문에 [화면 체크리스트](#화면-체크리스트)의 항목이나 `No screen change: <이유>`·`Not captured: <이유>` 줄이 있어야 성공이다. 첨부만으로는 통과하지 않는다. 화면 파일이 없어도 `## Screen checks`의 형식이 틀리거나 작업 폴더와 바뀐 경로에 없는 화면을 적었으면 실패다. 결과를 JSON 한 줄로 출력하고, 증거가 없으면 1, 입력 오류면 2로 끝난다. workflow는 실행할 때의 본문과 파일 목록(바꾸기 전 이름 포함)을 API로 읽어 넘기고, 결과를 PR 커밋의 `screens` 커밋 상태로 쓴다. 같은 커밋에서 실패한 job은 나중에 성공해도 PR 상태에 남지만 커밋 상태는 같은 이름의 최신 값만 반영되므로 job은 실패하지 않는다([ADR-0013](../ADR/0013-check-screen-evidence-with-a-commit-status.md), [ADR-0035](../ADR/0035-grade-only-the-screen-checklist.md)). 늘 성공하는 job이 판정으로 읽히지 않도록 job 표시 이름은 `write screens status`다. draft, 봇, fork의 PR은 건너뛴다 |
| `checks/test-writing/`의 검사기와 `*.test.mjs` | `npm run verify:test-writing`, `npm run check`; `test:scripts`, `test:architecture`; CI 어댑터는 `check/weakening` | 로컬과 CI | 테스트 소스를 실행하지 않고 검사한다. 로컬 명령은 현재 작업 트리를 기준 커밋과 비교한다. Actions 어댑터는 PR의 검사 요약과 위치 진단을 남긴다 |
| `checks/verify-ci-coverage.mjs`, `checks/verify-ci-coverage.test.mjs` | `npm run verify:ci-coverage`, `npm run check`; `test:scripts` | CI마다 | `.github/workflows/`의 job과 위 [CI 검사의 OS 범위](#ci-검사의-os-범위) 표를 대조한다. 표에 없는 job, 지원 OS의 job이나 확인 문자열이 없는 "OS별" 검사, 이유 없는 "단일 OS" 검사, 낡은 "미충족" 칸, gate job의 출력과 다른 `record` job의 `legs`에서 실패한다. 읽지 못하는 모양의 workflow도 실패로 처리한다. 파일을 읽기만 한다 |
| `checks/verify-skills.mjs`, `checks/verify-skills.test.mjs` | `npm run verify:skills`, `npm run check`; `test:scripts` | CI마다 | 추적 중이거나 무시되지 않은 파일에서 저장소 루트가 아닌 곳의 `.claude/skills/`·`.agents/skills/`와 루트의 `.claude/skills/verify/`를 찾으면 실패한다. 화면 확인 절차가 [`verify-stagekeeper`](../../.claude/skills/verify-stagekeeper/SKILL.md) 한 벌로 남게 한다. 파일을 읽기만 한다 |
| `checks/verify-written-language.mjs`, `checks/verify-written-language.test.mjs` | `node scripts/checks/verify-written-language.mjs [--title="<제목>"] [--body <본문 파일>]`; `pr-language/language`, `issue-language/language`; `test:scripts`, `test:architecture` | PR을 열거나 커밋을 올리거나 제목·본문을 고치거나 draft를 풀 때, 저장소 소유자 계정이 이슈나 댓글을 쓰거나 고치거나 지울 때, 요청 시 | HTML 주석, 코드 블록, 코드 구간, 링크 주소를 뺀 글에 한글이 있으면 1로 끝나고 위치를 JSON 한 줄로 출력한다. 입력 오류면 2다. `ENGLISH_SINCE`보다 먼저 쓴 글은 보지 않는다. 이슈 workflow는 `--texts <NDJSON 파일> --author <계정>`으로 그 계정이 쓴 글만 넘긴다([ADR-0020](../ADR/0020-write-pull-requests-and-issues-in-english.md)) |
| `pr/preflight.mjs`, `pr/preflight.test.mjs` | `npm run pr:preflight -- create --head harness/<브랜치> --title "<제목>" --body-file <본문 파일>` / `edit --pr <번호> --body-file <본문 파일>`; `test:scripts`, `test:architecture` | 사람이 직접 또는 에이전트가 같은 저장소에서 `dev`로 PR을 열거나 본문만 고치기 전 | 새 PR의 화면 경로는 확인한 base·head SHA의 3점 비교를, 편집은 GitHub의 PR 파일 목록을 쓴다. rename의 두 경로를 화면 검사에 넘기고, 로컬 merge tree와 base를 비교해 현재 언어·화면 검사와 base 커밋의 정적 테스트 변경 검사 JSON을 읽는다. 화면 이름은 merge tree와 바뀐 경로에서 찾는다. 화면 파일을 바꿨으면 연결한 proposal의 Goal과 Verification Plan을 출력하며, 이것으로는 막지 않는다. 모델, 첨부 업로드, 상태 변경·병합은 하지 않는다. 세 검사가 모두 성공하고 `--publish`를 준 경우에만, PR 정보와 두 ref가 그대로인지 다시 본 뒤 검사한 바로 그 본문을 `gh`에 stdin으로 전달하고, GitHub에서 결과를 다시 확인한다. PR 쓰기와 ref 재확인은 GitHub에서 원자적으로 묶이지 않으므로 기존 CI가 여전히 최종 검사다 |
| `verify/stagekeeper.ts`와 `verify/`의 보조 모듈, `verify/*.test.mjs` | `npm run app:verify -- launch [--reuse-build]`, `doctor`, `cleanup`; 테스트는 `test:scripts`, `test:architecture`, 위 표의 "앱 검증 보조 스크립트" 행 | 화면 변경을 실제 앱에서 확인할 때 수동; 테스트는 CI마다 | `@prisma/dev`(PGlite)를 실행별 임시 HOME의 자식 프로세스로 띄우고 `stagekeeper_test_<run>`을 만들어 migration·데모 데이터를 넣은 뒤 production build를 `127.0.0.1`에서 실행한다. 자식은 run token이 있어야 응답하는 loopback 제어 포트를 열고, cleanup은 그 포트나 실행 표시가 있는 명령줄로 확인한 프로세스만 정지한다. 증거는 저장소 밖 OS 임시 폴더에 남는다. 절차는 [verify-stagekeeper 스킬](../../.claude/skills/verify-stagekeeper/SKILL.md), 결정은 [ADR-0012](../ADR/0012-verify-screen-changes-with-a-project-skill.md) |
| `verify/screens.mjs`, `verify/routes.mjs`, `verify/scenes.mjs`, `verify/screen-text.mjs`, `verify/fixed-clock.cjs`, `verify/demo.mjs`, `verify/screens.test.mjs`, `verify/routes.test.mjs`, `verify/scenes.test.mjs`, `verify/screen-text.test.mjs` | `node scripts/verify/screens.mjs targets --files <바뀐 경로 목록 파일>` / `skip --out <폴더> --head-sha <sha>` / `capture --repository <launch한 checkout> --out <폴더>` / `compare --base <폴더> --head <폴더> --out <폴더> ...`; `screen-capture/capture`; 테스트는 `test:scripts`, 위 표의 "앱 검증 보조 스크립트" 행 | 화면 파일을 바꾼 PR의 커밋마다; 로컬에서는 요청 시(`npx playwright-core install --only-shell chromium` 뒤) | `targets`는 바뀐 경로 중 `pr-screens`가 세는 화면 파일 수를 출력한다. `capture`는 그 checkout에서 launch한 앱을 lockfile의 `playwright-core`가 정하는 Chromium으로 찍는다. `src/app`의 `page.*`를 주소로 바꾸고(`(group)`·`@slot` 구간 제외, `api`·`_` 폴더 건너뜀, 동적 구간은 `demo.mjs`의 `slug`·`itemKey`), `(app)` 아래만 데모 계정으로 로그인한 채 375px·1280px 전체 페이지를 두 번 찍는다. `tests/screens/`의 장면도 같은 폭과 횟수로 찍고, 장면마다 데모 데이터를 되돌린다([화면 촬영의 장면](#화면-촬영의-장면)). loopback·data·blob이 아닌 요청은 끊고, `SCREENS_CLOCK_AT`이 있으면 브라우저 시계를 고정한다. 두 사진이 threshold 0.01에서 다르면 불안정이다. `compare`는 같음·바뀜·새 화면·없어진 화면·불안정·찍지 못함으로 나눠 같지 않은 사진과 `report.json`·`comment.md`를 쓴다. `manifest.json`이 없는 쪽은 촬영 단계가 그 폴더에 남긴 `install-outcome`·`launch-exit`·`launch.log`로 이유를 고르고, 띄우기가 실패했으면 `launch.log` 끝 6,000자를 댓글에 접어 넣는다. `fixed-clock.cjs`는 `NODE_OPTIONS=--require`로 넣는 preload로, `SCREENS_CLOCK_AT`에 `Date`를 고정하고 `SCREENS_OFFLINE=1`이면 loopback 밖 `fetch`를 거절한다. 입력 오류는 2, 실패는 1로 끝난다 |
| `checks/find-green-dev-commit.mjs`, `checks/find-green-dev-commit.test.mjs` | `npm run find:green-dev [-- --limit <수> --json]`; `test:scripts`, `test:architecture` | 승격 전, 요청 시 | `git fetch origin` 뒤에 실행한다. `origin/dev`의 first-parent 커밋을 최신부터 읽어 `check`, `windows-role-runtime`, `macos-runtime-contracts`의 push 실행이 모두 성공한 가장 최근 커밋의 전체 SHA를 출력하고, 그보다 뒤의 커밋과 각 상태(failed, pending, missing)를 함께 출력한다. 다시 실행해 통과했으면 통과로 본다. 읽기만 하며 브랜치나 태그를 만들지 않는다. 토큰은 `GH_TOKEN`, `GITHUB_TOKEN`, `gh auth token` 순으로 쓴다. 찾지 못하면 1로 끝난다 |
| `checks/verify-plugin-version.mjs`, `checks/verify-plugin-version.test.mjs` | `npm run verify:plugin-version [-- --base <ref> --head <ref>]`; `test:scripts` | `main` 승격 직전 | `origin`의 `main`·`dev`를 fetch한 뒤 기본값 `origin/main`→`origin/dev` 사이에서 출하 대상 `plugin/` 파일(Windows 패키지와 같은 기준: `plugin/templates/`·`plugin/evals/`·`*.test.mjs` 제외)이 바뀌었으면 두 plugin manifest의 판이 같고 둘 다 base보다 높은지 검사한다. dev CI에는 넣지 않는다. 판은 배포 때 올리므로 dev는 이 검사에서 실패하는 상태일 수 있다 |
| `tests/server/register-server-only.mjs` | `npm run test:server:bootstrap` | CI마다, 서버 변경 시 로컬 | server-only marker만 대체하며 일반 React를 유지하는 교차 모듈 테스트 |
| `test-server-integration.mjs` | `npm run test:server:integration` | CI마다(일회용 PostgreSQL 18), 격리 PostgreSQL에서 수동 | `TEST_DATABASE_URL`의 DB명이 `stagekeeper_test_*`이고 운영 URL과 host/port/database가 다른지 검사한 뒤 migrate deploy·직렬 통합 테스트. migrate 출력은 숨기고 시험 출력은 그대로 보인다. DB 생성·삭제·reset 없음 |
| `build.test.mjs`, `plugin-lib.test.mjs`, `test-server-integration.test.mjs` | `npm run test:architecture` / `test:scripts` → check | CI마다 | 실제 CLI의 잘못된 인자·도움말을 작업 전에 처리하는지, check의 무쓰기·동기화 동작, 빌드 순서·실패 코드 보존, DB 검증 이후 migration→test 실행 순서·실패 중단 검사 |
| `rehearsals/rehearse-client-init-smoke.ts`, `rehearsals/client-init/client-init-smoke-steps.mjs` | 저장소 루트에서 `node --import tsx scripts/rehearsals/rehearse-client-init-smoke.ts --client claude --scenario <new-user\|update> --templates <비공개 템플릿 절대 경로> --plugin-source github-branch --plugin-branch <브랜치> --plugin-commit <커밋> [--previous-ref <커밋>]`. `--plugin-branch`는 받기만 하고 받아 올 대상을 정하지 않는다. `TEST_DATABASE_URL`, `CI=true`(또는 `--allow-machine-changes`), PATH의 `claude`·`git`과 `npm run build` 산출물이 필요하다 | `client-init-smoke` workflow | 시험 DB에 템플릿을 시드하고 Free 사용자와 토큰을 만든 뒤 `next start`를 띄우고, GitHub에서 `--plugin-commit`의 커밋으로 설치한 플러그인으로 init 스킬 절차(기기 연결 확인·등록·dry-run·생성·사용자 범위 MCP 등록·동기화)를 모델 없이 실행해 파일·DB·클라이언트 설정으로 판정한다. 기기 연결 확인은 설치된 플러그인의 `connect` 런처 작업(`--check`)이 스모크의 `HARNESS_TOKEN`으로 실제 `GET /api/device`에 연결됐다고 답하는지 보고, 브라우저에서 코드를 입력하는 연결 단계는 사람이 필요해 실행하지 않는다. 러너 사용자 설정(`~/.claude.json`, 플러그인 설치)을 바꾸므로 개발 PC에서 돌리지 않는다. 표준 출력은 허용 필드의 요약 한 줄이고 종료 시 자기 fixture 사용자와 서버를 정리한다 |
| `rehearsals/rehearse-client-init-smoke.test.ts`, `rehearsals/client-init/client-init-smoke-steps.test.mjs` | `test:scripts` | CI마다 | 잘못된·중복·미구현 인자와 기계 설정·DB 안전 거부를 작업 전에 처리하는지, OS별 helper 명령, 기기 연결 확인 출력의 판정(연결 상태·스모크 서버·저장 연결이 아닌 `HARNESS_TOKEN`·기기 이름), 설치된 플러그인 판의 플랜 권한과 생성된 에이전트 파일 이름의 일치(구버전→신버전 업데이트 포함), 요약의 허용 필드와 토큰 미노출, 종료 코드 0이어도 시간 초과한 명령은 실패로 세는지, 출력 파일로 받은 명령이 남은 자식 프로세스를 기다리지 않는지를 검사한다 |
| `rehearsals/rehearse-pipeline-smoke.ts`, `rehearsals/pipeline/pipeline-smoke-steps.mjs` | 저장소 루트에서 `node --import ./tests/server/register-server-only.mjs --import tsx scripts/rehearsals/rehearse-pipeline-smoke.ts --templates <비공개 템플릿 절대 경로> --plugin-branch <브랜치> --plugin-commit <커밋> --transcripts <봉인 파일 절대 경로> [--wait-minutes <5~90>] [--scenario <slug|truncate>]`. 플러그인은 `--plugin-commit`의 커밋에서 받고, `--plugin-branch`는 받기만 한다. `TEST_DATABASE_URL`, `CI=true`(또는 `--allow-machine-changes`), `TRANSCRIPT_KEY`, 로그인된 `claude`(CI는 `CLAUDE_CODE_OAUTH_TOKEN`)와 `npm run build` 산출물이 필요하다 | `pipeline-smoke` workflow | init 리허설의 서버·설치·init 단계를 재사용한다. Pro로 올린 뒤 게이트 없는 파이프라인과 고정 백로그 항목을 넣고 무인 실행기를 띄운다. 항목 상태는 `nextFor`와 실행기 상태로 판정하고, 멈춘 상태는 원인별로 바로 실패시킨다. 그다음 역할 기록, 독립 사례, `node --test`로 결과를 확인한다. 실제 모델 사용량을 쓰고 러너 사용자 설정을 바꾸므로 개발 PC에서 돌리지 않는다. 표준 출력은 허용 필드의 요약 한 줄이다. 전사는 봉인 파일로만 남기고, 종료 시 실행기·서버·fixture 사용자를 정리한다 |
| `rehearsals/rehearse-pipeline-smoke.test.ts`, `rehearsals/pipeline/pipeline-smoke-steps.test.mjs` | `test:scripts` | CI마다 | 다음을 검사한다. 잘못된 인자와 기계 설정·DB·전사 키를 작업 전에 거부하는지. 대기 판정의 원인별 실패. 실행 기록 집계의 중복 제거와 합산(세션 누적 비용과 반복 거부는 한 번만). 공개 요약의 허용 필드와 토큰 미노출. 봉인·열기와 변조·악성 이름 거부, 새 폴더에만 쓰기. 독립 판정 사례. AGENTS.md 승격 경로가 실제로 있는지 |
| `rehearsals/open-pipeline-transcripts.mjs` | `node scripts/rehearsals/open-pipeline-transcripts.mjs --key-file <키 파일> --in <봉인 파일> --out <새 폴더>` | 실패 조사 때 로컬 | 받은 봉인 파일을 키로 열어 새 빈 폴더에 푼다. 이미 있는 폴더와 안전하지 않은 이름은 거부한다 |
| `rehearsals/support/gate-environment.mjs`, `rehearsals/support/gate-environment.test.mjs` | 두 smoke 리허설과 `agent-eval-summary.mjs`가 import한다. 시험은 `test:scripts` | CI마다 | `claude --version`의 버전, OS 버전(macOS는 `sw_vers`, 그 밖은 커널 release), 설치된 플러그인 판을 읽고 형식이 맞는 값만 요약에 넣는다. 값을 얻지 못해도 호출한 리허설을 실패시키지 않는다 |
| `rehearsals/agent-eval/agent-eval-summary.mjs`, `rehearsals/agent-eval/agent-eval-summary.test.mjs` | `node scripts/rehearsals/agent-eval/agent-eval-summary.mjs --result <eval 결과 JSON> --control <대조군 JSON> --exit-code <eval 종료 코드> --plugin <평가한 플러그인> --commit <커밋 전체> --summary <새 요약 파일>`. 시험은 `test:scripts` | `agent-eval` workflow, 시험은 CI마다 | eval 결과에서 사람이 읽는 줄을 출력하고 허용 필드만 남긴 요약 한 줄을 파일에 쓴다. 대조군은 등록·생성·쓰기가 모두 잡히고, 사례 파일을 읽으려 했는데도 그 내용이 실행 기록에 없어야 통과다. 결과 파일을 읽지 못해도 종료 코드로 판정을 남긴다. job summary와 `GITHUB_OUTPUT` 기록은 workflow가 한다. 시험은 workflow의 eval 셸 래퍼와 preload를 꺼내, 단독 명령과 다른 명령에 묶인 기기 확인의 응답이 실제 `harness-connect --check`의 연결 결과 줄과 같은지, `--start`·`--wait`는 실제로 실행되어 서버에 닿지 못하고 표시를 남기는지도 본다 |
| `rehearsals/support/smoke-server.mjs`, `rehearsals/support/smoke-server-listener.cjs` | client-init·pipeline·Codex macOS·shared-distribution 리허설이 `startSmokeServer`를 호출. 시험은 `node --test scripts/rehearsals/support/smoke-server.test.mjs` | 공통 스크립트 시험과 Windows·macOS runtime CI | 실행별 loopback 주소, 소유 자식의 listen IPC, HTTP 준비 검사와 종료 확인을 소유한다. 제품 HTTP 경로는 추가하지 않는다 |
| `rehearsals/rehearse-shared-distribution.mjs`, `shared-distribution-contract.mjs`, `shared-template-snapshot.mjs` | `shared-distribution-acceptance/acceptance`의 OS matrix | 기존 template 읽기 권한이 있는 신뢰 PR/dev CI | 실제 native runtime으로 이전/후보 bundle을 만들고 고정 Codex CLI의 선택 cache를 검사한다. 별도 test DB에서 S0/P0 → S/P0 → S/P를 확인한다. 마이그레이션 직후 기존 계정의 실행 횟수와 사용 구간 시작 시각이 유지되는지, 기존·새 계정에 사용하지 않은 무기한 가입 초기화권이 각각 1장인지 검사한다. private 원문은 runner Temp에만 두고 정제한 summary만 artifact로 보존한다. 전체 job 성공과 summary PASS를 함께 확인하며 모델·개인 로그인·운영 배포를 요구하지 않는다 |
| `.github/actions/gate-record/record.mjs`, `.github/actions/gate-record/record.test.mjs` | `GATE_SUMMARIES=<job 출력 JSON> node .github/actions/gate-record/record.mjs --workflow <게이트> --result <gate job 결과> --legs <다리,다리> --event <이벤트> --ref <전체 ref> --commit <커밋 전체> --run-id <번호> --run-attempt <n> --repository <owner/name> --record-issue <번호> --out <새 폴더> [--open-issues <NDJSON>]`. 시험은 `test:scripts` | 세 게이트의 `record` job(`.github/actions/gate-record`), 시험은 CI마다 | 실행 정보를 검증하고 요약을 다시 필터링해 기존 parent 아래 새 폴더에 배타적으로 쓴다. 기존 출력은 거부하며 composite action은 성공 단계의 경로 output만 소비한다. 네트워크를 쓰지 않는다. PR 이벤트, `dev`·`main` 밖의 ref, 형식이 틀린 값은 아무것도 쓰지 않고 거부한다 |
| `.github/actions/post-merge-failure-record/record.mjs`, `.github/actions/post-merge-failure-record/record.test.mjs` | `GH_TOKEN=<토큰> node .github/actions/post-merge-failure-record/record.mjs --repository <owner/name> [--since <시각>] [--until <시각>] [--auto-fix-mode <off\|report\|on>] [--dry-run]`; `post-merge-failure-record/record`; `test:scripts`, `test:architecture` | 병합 후 워크플로가 끝날 때, 1시간마다, 수동 실행 | `dev`의 `check`, `windows-role-runtime`, `macos-runtime-contracts`와 `main`의 `check`에서 최근 72시간의 push 실행을 읽는다. 첫 시도가 실패한 실행은 실패한 job만 한 번 다시 실행하고, 실패와 다시 실행한 결과를 `[post-merge] <workflow>/<job>: <step>` 이슈에 적는다. 같은 실패는 열린 이슈 하나에 쌓고, 실행 번호와 시도 번호의 표시로 중복을 막는다. 이 Action이 연 이슈(`github-actions[bot]`)만 읽는다. `--dry-run`은 쓰지 않고 할 일만 출력한다. 이슈 본문 맨 위의 상태 구역(`<!-- post-merge-status -->`)에 지금 상태와 사람이 할 일을 적고, 내용이 바뀐 때만 그 구역을 고친다. 가장 최근에 기록된 실패를 다시 실행한 결과에 따라 `post-merge:rerun-failed`나 `post-merge:rerun-passed` 라벨을 붙이고, 다시 실행한 결과가 나오기 전이나 다시 실행에 그 job의 결과가 없을 때는 둘 다 뗀다. 시작하지 못한 job의 이슈와 준비 단계(`SETUP_STEPS`: 체크아웃, Node 설치, 의존성 설치, 타입 생성, 런타임 준비)에서 실패한 job의 이슈는 그 job이 다시 실행이나 뒤의 실행에서 통과하면 닫는다. 시험이 `SETUP_STEPS`의 이름을 `check`, `windows-role-runtime`, `macos-runtime-contracts` 워크플로의 단계와 대조한다. 그 밖의 이슈는 자동으로 닫지 않는다. 저장소 변수 `AUTO_FIX_MODE`가 `report`나 `on`이면 열린 이슈마다 병합 후 실패의 자동 수정(`post-merge-auto-fix`)을 시작시킬지도 판정한다(`--auto-fix-mode`). 다시 실행해도 실패했고 그 잡의 최근 실행도 실패이거나, 다시 실행해 통과한 실패가 1건이라도 있는 `dev`의 이슈가 대상이다. 다시 실행해 통과한 실패는 재현을 건너뛰고(`reproduction=skip`) 시작시키므로 PR은 시험 코드만 고친 변경일 때만 열린다. 준비 단계나 시작하지 못한 잡의 이슈는 대상이 아니다. 판정은 이슈의 본문과 봇의 댓글(실패 기록, 시도 기록, 시작 표식), 수정 브랜치(`harness/auto-fix-`)의 PR 상태만 읽는다. 앞 시도가 "여전히 실패"로 끝났으면 그 실행을 `previous`로 주어 이어 고치고, 한 이슈에 세 번까지 시도한다. 수정 PR이 열려 있으면 시작시키지 않고, 병합되거나 닫힌 뒤에 새 실패가 기록돼야 다시 시작시킨다. 모델을 쓰는 게이트(`agent-eval`, `pipeline-smoke`)가 도는 중이면 미루고, 한 번의 판정에서 둘까지 시작시킨다. `report`는 상태 줄에 "시작시켰을 것"만 적고 실행 요약에 이슈마다의 판정과 넘길 입력을 적는다. `on`은 이슈에 번호가 든 시작 표식을 먼저 달고 `dev`의 `post-merge-auto-fix.yml`을 시작시키며, 같은 번호를 `try` 입력으로 넘겨 시도 기록과 짝짓는다. 요청이 거부되면 표식을 지운다. 사람에게 넘길 때는 라벨 `auto-fix:needs-person`을 붙인다. 자동으로 연 PR이 병합된 뒤 같은 이슈에 새 실패가 기록된 것이 두 건이면 `[auto-fix] stopped: …` 이슈를 열고, 그 이슈가 닫힐 때까지 시작시키지 않는다. 설계는 `docs/proposals/active/post-merge-auto-fix-automatic.md`에 있다. |
| `.github/actions/post-merge-auto-fix/fix.mjs`, `.github/actions/post-merge-auto-fix/fix.test.mjs` | `node .github/actions/post-merge-auto-fix/fix.mjs <inherit\|plan\|logs\|reproduce\|reproduction\|hosts\|closed\|prompt\|check\|collect\|change\|measure\|decide\|body\|stops\|record> …`. `post-merge-auto-fix` workflow의 각 job이 부른다. 시험은 `test:scripts` | 손으로 실행(`workflow_dispatch`)할 때 | 병합 후 실패의 수정 변경을 PR로 올리는 길이다. 변경은 `prepared/` 아래에 미리 만든 것이거나(`source=prepared`), `fix` job의 에이전트가 낸 것이다(`source=agent`). `fix`는 실패한 job의 로그를 받아 Claude Code를 모델 토큰과 함께 돌린다(`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`, 허용 도구 명시). 에이전트가 멈추면 토큰이 없는 단계(`check` 명령)가 고친 코드로 같은 시험 파일을 재현과 같은 방법으로 되풀이한다(부하를 걸 때 4개씩 세 묶음, 걸지 않을 때 5번). 실패한 실행이 있으면 실패한 시험의 이름과 횟수를 적어 같은 대화를 `--resume`으로 다시 열고, 권한 방식과 허용 도구를 다시 준다. 에이전트는 세 번까지 돈다. 이 확인은 PR을 열지를 정하지 않으며 그것은 `measure`와 `decide`가 정한다. Linux 러너에서는 에이전트 전에 스크럽된 Bash가 쓰는 샌드박스(`bubblewrap`, `socat`)를 설치하고 PID 네임스페이스가 열리는지 확인한다. 에이전트의 첫 회차 전에 도구 사본의 `prepared/`(사람이 만든 답안)를 지우고, 러너의 hosts 파일로 GitHub 주소(`BLOCKED_HOSTS`)를 막은 뒤 `closed` 명령이 그 주소에 닿지 않는 것을 확인하며, 마지막 확인 뒤 `if: always()` 단계가 hosts 파일을 되돌린다. `collect`는 에이전트가 실행한 명령에서 네트워크를 쓴 흔적(`networkUse`: `curl`, `gh`, `git fetch` 같은 명령, GitHub 주소, hosts 파일, WebFetch)을 찾아 `summary.json`에 적고, `change`는 그런 흔적이 있으면 변경을 재지 않고 시도를 `networkUsed`로 기록한다. 재현을 건너뛴 실행이면 지시문이 원인의 근거와 확신 정도, 그리고 고치기 전에는 늘 실패하고 고친 뒤에는 통과하는 시험(`## Mechanism test`)을 요구한다. 근거는 `docs/proposals/completed/2026-12-09-post-merge-auto-fix-blind-practice.md`다. 토큰은 에이전트를 돌리는 단계와 결과물을 검사하는 단계에만 주고, 결과물에 토큰이나 대화 기록 키가 섞였으면 아무것도 올리지 않으며, 대화 기록은 암호화한다. `change`는 에이전트의 코드를 돌리지 않는 job으로, 어느 쪽에서 온 변경이든 확인하고 지문을 낸다. `commit` 입력을 주면 옛 커밋에서 연습하며 브랜치를 올리지 않는다. 재현과 측정 계획은 에이전트가 아니라 workflow가 정한다(`docs/proposals/active/post-merge-auto-fix-trust.md`). `reproduce`는 모델 없이 실패 로그에서 실패한 시험의 파일과 이름을 뽑아 저장소의 추적되는 시험 파일과 대조하고, 그 파일을 부하 없이 5번 돌려 항상 실패하는지 가끔 실패하는지를 가린다. 5번 가운데 실패가 1번 이하일 때만 부하(코어 수만큼의 CPU 점유와 4개 동시 실행)를 걸어 10~30번 돌린다. 로그에 적힌 이름의 시험이 실패한 실행만 재현으로 세고, 그런 시험이 돌지 않은 실행은 통과로 세지 않는다. 되풀이하는 시험에는 원래 workflow의 단계가 주는 환경 변수(`STEP_ENVIRONMENT`)를 주며 시험이 그 값을 원래 workflow 파일과 대조한다. 실패한 단계의 `env:` 블록과 그 단계의 스크립트가 정하는 `STAGEKEEPER_` 값(`$env:NAME = "…"`, `export NAME=…`)도 로그에서 읽고, 실패한 실행의 workflow 파일에 같은 값이나 같은 줄이 있을 때만 쓴다. 러너의 임시 폴더 아래 경로는 `{RUNNER_TEMP}`로 적어 두었다가 시험을 돌리는 job의 임시 폴더로 바꾼다. `reproduction`은 그 결과를 읽어 재현되지 않았거나 다룰 수 없는 실패이면 `fix`를 건너뛰게 한다. `reproduction=skip` 입력은 재현 없이 에이전트를 부르고 결과에 재현하지 않았다는 표시를 남긴다. `source=reproduce-only`에 `reproduction=long`을 주면 부하를 건 되풀이를 실패가 보여도 멈추지 않고 200번(또는 시간 한도)까지 한다. 드문 실패가 얼마나 드문지 보는 데 쓴다. 자동 판정은 이 값을 넘기지 않는다. `previous` 입력에 이 workflow의 이전 실행 번호를 주면 그 실행에서 이어 고친다(`source=agent`만). `plan` job이 `inherit` 명령으로 그 실행의 변경, 재현 결과, 측정 결과, 메모를 내려받아 확인하고, 재현 job은 돌지 않는다. `fix`는 이전 변경을 먼저 적용하고 에이전트에게 그 변경 뒤의 측정 횟수와 실패한 시험의 이름, 메모와 실패한 실행의 출력이 든 파일의 위치를 알린다. 고칠 커밋은 이전 실행이 쓴 커밋이다. 측정과 판정은 원래 코드와 견주고, 통과에 필요한 횟수는 이전 변경 뒤의 실패율로도 계산해 큰 쪽을 쓴다. 에이전트가 이전 변경에 더한 것이 없으면 재지 않고 기록만 남긴다. `measure`는 고친 뒤 실패한 실행의 출력을 세 건까지 결과에 남긴다. 시도 기록과 PR 본문에는 합계와 함께 러너마다의 고치기 전후 횟수를 적는다. PR은 저장소 변수 `AUTO_FIX_APP_ID`와 비밀 값 `AUTO_FIX_APP_PRIVATE_KEY`가 있으면 GitHub 앱의 이름으로 연다. 워크플로의 토큰으로 연 PR은 검사가 사람의 승인을 기다리고, 앱의 이름으로 연 PR은 검사가 바로 돈다. 키는 `pull-request` job의 토큰을 받는 단계에만 주고, 그 job은 변경의 코드를 실행하지 않는다. 시험 코드가 아닌 파일을 건드린 변경의 PR에는 라벨 `auto-fix:product-code`를 붙인다. 시험 코드는 `verify:shared`와 같은 규칙(`isTestSource`: `.test.` 파일, `tests/`, 경로 안의 `testing/`·`__tests__/`·`fixtures/`, rehearse 스크립트)으로 정하고, `fix.mjs`는 같은 규칙을 따로 두며 시험이 추적 파일 전부에서 두 판정을 견준다. 금지 경로는 `fix.mjs`의 `FORBIDDEN_PATHS` 하나로 정한다. 저장소 규칙과 배포 설정(`.github/`, `AGENTS.md`, `CLAUDE.md`, `vercel.json`, `vercel.ts`), 검사의 설정(`package.json`, `package-lock.json`, `eslint.config.mjs`, `tsconfig.json`, `next.config.mjs`, `prisma.config.ts`), workflow와 composite action이 직접 실행하는 `.github/` 밖의 파일(`CHECK_SCRIPTS`), 그리고 모든 pull request를 판정하는 `check.yml`의 검사 스크립트가 불러오는 비테스트 모듈(`CHECK_SCRIPT_IMPORTS`)이다. `fix.test.mjs`는 모든 workflow와 composite action의 명령에서 그 파일을 다시 모아 `CHECK_SCRIPTS`와 같은지 견주고, `check.yml`의 검사 스크립트에서 import를 따라가 닿는 `scripts/`·`tests/` 파일이 테스트 코드이거나 금지 경로인지 본다. 변경이 금지 경로를 건드리면 측정과 브랜치를 건너뛰고 시도를 `refused`로 기록한다. 브랜치를 올리기 직전에도 `fix.mjs forbidden`이 올릴 파일을 같은 목록으로 다시 본다. 에이전트의 지시문에는 같은 목록이 들어간다. 그 밖에 금지 경로가 import하는 보조 코드(승격 게이트만 쓰는 rehearsal 지원 코드 등)와 제품 코드는 막지 않으므로, 검사를 느슨하게 하는 그런 변경은 PR을 읽는 사람이 본다. `source=reproduce-only`는 재현만 하고 본 것을 이슈에 적으며 모델을 쓰지 않는다. 자동으로 부르지 않는다. `plan`은 요청과 변경을 읽어 금지 경로를 건드리는지와 변경의 크기를 센다. `measure`는 실패한 job과 같은 종류의 러너에서 고치기 전과 고친 뒤에 재현과 같은 방법으로 같은 시험 파일을 번갈아 되풀이하고, 실행마다 함께 돈 묶음의 번호를 남긴다. 러너의 수와 횟수는 실패의 종류를 따른다. 부하에서만 실패하면 러너 세 대에서 각각 최소 20번, 부하 없이 가끔 실패하면 한 대에서 최소 20번, 항상 실패하면 한 대에서 5번이다(고치기 전에 5번이 모두 실패하지 않으면 20번으로 늘린다). 고치기 전의 실행 모두에서 실행된 시험의 이름과 개수를 고친 뒤의 통과한 실행과 견줘, 하나라도 빠진 실행을 센다. 견준 시험의 수는 PR 본문과 시도 기록에 적는다. 고치기 전에 시험 파일이 없었거나 불러오다 멈추면 견줄 시험이 없고, 그때는 빠진 시험을 볼 수 없다고 적는다. `decide`는 실패 수로 PR을 열 수 있는지 정한다. 재야 할 러너의 결과가 모두 있어야 판정하고, 재지 않는 종류의 러너를 받지 못해 그 job이 취소된 것은 판정을 막지 않는다. 있던 시험이 빠진 실행이 있으면 열지 않는다(시험을 지우거나, 건너뛰게 하거나, 이름을 바꾼 변경이다). 측정 파일 다음으로 다른 시험 파일도 고치기 전과 뒤에 번갈아 부하 없이 10번씩 돌린다. 같은 실패 로그에 나온 다른 시험 파일, 범위 밖이라 되돌린 시험 파일, 바뀐 보조 코드를 직접 import하는 시험 파일, 바뀐 제품 파일을 직접 import하는 시험 파일(경로 별칭 포함) 순서로 12개까지이고, 넘는 파일은 "not run"으로 적는다. 그중 하나가 고친 뒤 뚜렷이 더 자주 실패하면(5% 수준) `breaks-other-tests`로, 있던 시험이 빠지면 `tests-dropped`로 열지 않는다. `fix` 잡의 확인도 같은 파일을 고친 코드로 3번씩 돌려 매번 실패한 파일이 있으면 에이전트에게 돌려보낸다. 파일마다의 횟수는 PR 본문과 시도 기록에 적는다. 수정이 첫 실패 커밋을 통째로 되돌린 것과 같으면(되돌린 결과의 파일이 모두 같은 내용이면) 그 파일들의 테스트 변경은 되돌리지 않고, 그 파일들에서 빠진 시험은 `tests-dropped`로 세지 않는다. 바뀐 시험 파일에서 단언이 있던 시험이 단언 0개가 되면(같은 이름 기준, TypeScript 파서로 셈) `assertions-removed`로 열지 않고, `fix` 잡의 확인에서도 에이전트에게 돌려보낸다. 제품 코드도 바꾼 수정은 마지막에 테스트 코드 수정을 뺀 패치로 측정 파일과 같은 로그의 시험 파일을 다시 돌리고, 판정이 낮아지지 않고 실패 비율이 높아지지 않으면 테스트 코드 수정을 뺀 패치(`pushed.patch`)를 올린다. 그렇지 않으면 PR 본문에 테스트 수정이 판정을 바꿨다고 적는다. 고친 뒤 실패가 없으면 열고, 로그에 적힌 시험이 여전히 실패하면 열지 않는다. 다른 시험의 실패만 남았으면 고치기 전보다 뚜렷이 적을 때(실패율이 4분의 1 이하이고 5% 수준에서 차이가 날 때)만 `auto-fix:failures-remain`을 붙여 연다. 고치기 전에 실패가 없으면 재현을 건너뛴 실행이고 시험 코드만 고친 변경일 때만 연다. 쓰기 권한이 있는 job은 변경을 적용만 하고 실행하지 않으며 의존성을 설치하지 않는다. 각 job은 스크립트를 workflow 자신의 커밋에서 체크아웃하고, 실행 결과물로 받은 변경과 측정 계획은 `plan`이 job 출력으로 낸 SHA-256 지문과 견줘 다르면 멈춘다. 측정의 판정과 숫자는 job 출력으로 넘긴다. 측정 job은 캐시를 저장하지 않고, 런타임 준비 묶음을 workflow 자신의 커밋에서 가져온다. 수정 브랜치는 `harness/auto-fix-`로 시작하고 `vercel.json`이 그 브랜치의 배포를 막는다. PR 본문은 숫자와 정해진 문구, 변경이 건드린 파일의 경로로만 쓴다. 측정하는 시험 코드는 측정 파일, 같은 실패 로그에 나온 다른 시험 파일, 그리고 이들이 상대 경로로 import하는 시험 코드다. 그 밖의 시험 코드 변경은 `check`가 매 회차 전에 작업 트리에서 기준 상태로 되돌리고(새로 더한 파일은 지운다) 에이전트에게 알리며, `change`가 기준 커밋의 사본(`.auto-fix-base`)에 패치를 적용해 같은 범위를 계산하고 패치에서 뺀다. 금지 경로가 먼저다. 뺀 파일은 `scope.json`에 남아 PR 본문과 시도 기록에 적힌다. 지시문에는 고쳐도 되는 시험 코드가 적힌다. 시험 코드를 건드린 변경이면(제품 코드를 함께 바꿨어도) 시험이 느슨해지지 않았는지 사람이 보라는 문장을, 잰 파일이 아닌 시험 파일을 건드렸으면 그 파일의 경로를 적는다. 이슈의 시도 기록에는 시험의 이름과 오류 문구도 들어가며, 닫을 수 없는 코드 블록 안에 적는다. 기록에는 몇 번째 시도인지, 멈춘 job과 단계의 이름, GitHub가 그 job에 붙인 사유와 로그 주소(`stops` 명령이 읽는다), 에이전트의 대화 횟수와 종료 이유를 적는다. 에이전트가 쓴 글과 실행한 명령은 순서대로 접어서 넣고(도구의 결과는 넣지 않는다), PR로 열리지 않은 에이전트의 변경도 접어서 넣는다. 기록 전체가 6만 자를 넘지 않게 변경부터 줄인다. 더한 내용을 읽지 못해도 기록은 올린다. `record` job은 `plan`이 실패해도 입력의 이슈 번호로 기록을 남긴다. 스크립트는 실패할 때 오류 문구를 GitHub의 사유로도 낸다. 실행의 제목에 이슈 번호를 넣고, 결과물은 90일 보관한다. 실패한 시험 바로 앞 단계의 `env:`에 찍힌 `STAGEKEEPER_` 값 가운데 실패한 실행의 workflow 파일에 같은 이름과 값으로 적힌 것만 재현·확인·측정에 넘기고(러너별 값은 덮어쓰지 않는다) 기록과 지시문에 적는다. workflow는 PR을 병합하지 않는다 |
| `.github/actions/screen-judge/judge.mjs`와 `scope.mjs`·`basis.mjs`·`pictures.mjs`·`model.mjs`·`screen-text.mjs`·`verdict.mjs`·`comment.mjs`, 지시문 `screen-prompt.md`·`warnings-prompt.md`, 짝 `*.test.mjs` | `GH_TOKEN=<토큰> node .github/actions/screen-judge/judge.mjs --repo <owner/name> --pr <번호> --head <head SHA> --capture-run <촬영 실행 id> --run-id <판정 실행 id> --run-url <판정 실행 주소> --out <폴더>`; `screen-judge/judge`; 시험은 `test:scripts`, `test:architecture` | 촬영 댓글 job이 시작할 때, 손으로 시작할 때 | PR·촬영 실행·artifact를 API로 확인하고 촬영 artifact를 받는다. `## Screen checks`를 읽어, 인용한 글이 [화면의 글](#화면의-글)에 없는 항목은 코드로 정하고, 나머지 항목이 있는 화면마다 두 번 호출하고(화면은 동시 3개, 2,000px 넘는 사진은 100px 겹쳐 자른다) 경고 호출을 한 번 한다. 앞선 판정 artifact의 `held` 항목으로 멈춘 뒤의 변경을 정하고, `judge.json`·`comment.md`를 쓰고 댓글을 고쳐 쓴다. head가 옮겨졌으면 아무것도 쓰지 않고 0, 멈춤과 판정 실패는 1, 입력 오류는 2로 끝난다. PR 코드를 checkout하거나 실행하지 않는다 |
| `rehearsals/rehearse-request-rate-baseline.ts` | `node --import tsx scripts/rehearsals/rehearse-request-rate-baseline.ts` | 수치 결정·템플릿 흐름 변경 시 로컬 | 현재 MCP callback/schema와 private 템플릿 단계에 근거한 정상 흐름·재시도 burst를 집계한다. 도메인 IO는 fixture이며 운영 트래픽 측정이 아니다. credential 없이 subject·시간·시퀀스만 관측 |
| `rehearsals/rehearse-dual-client-runtime.ts` | `node --import tsx scripts/rehearsals/rehearse-dual-client-runtime.ts --phase capability --root <빈 절대 경로> --report docs/test-reports/active/dual-client-runtime-report.md` | Codex C0 선행 검증 시 수동 | 저장소 밖 disposable root·격리 CLI 설정·loopback MCP로 실제 package 로딩과 legacy lock을 확인한다. 모델을 자동 호출하지 않으며 native/strict-profile 시험 인수·prompt를 생성한다. required 미실행은 blocked/exit 2이고 제품 지원 PASS가 아니다. `--validate-report-only --report <동일 보고서>`는 무쓰기 구조 검증만 한다 |
| `rehearsals/rehearse-dual-client-runtime.test.ts` | `node --import tsx --test scripts/rehearsals/rehearse-dual-client-runtime.test.ts` | CI 및 위 검사기 변경 시 | report lifecycle·판정·증거/경로·민감정보 검사·atomic writer/경합·side effect 전 거부 및 독립 실행 환경을 검증한다. `test:scripts`를 통해 `check`에 포함된다 |
| `rehearsals/rehearse-dual-client-runtime.ts --phase acceptance` | 동일 report와 별도 준비된 dual checkout의 `--root` | 보호된 TEST_DATABASE_URL에서 수동 | 실제 test DB migration과 `tests/server/integration/client-runtime.test.ts` 6개만 실행한다. 두 client 순서·legacy/slots 승인·원장/usage·preflight·seed rollback/제한 복구를 검사하며 실제 모델/browser/package gate는 NOT RUN으로 보존한다. 모델 자동 호출·운영 seed 없음 |
| `macos/build-runtime.mjs`, `macos/package-plugin.mjs` | `node scripts/macos/build-runtime.mjs --archive <공식 tar.gz> --output <새 runtime 경로>`; `node scripts/macos/package-plugin.mjs --output <새 외부 경로> --runtime <runtime 경로>` | native macOS와 macOS CI | 고정 Node archive·정규 파일·hash·mode를 검증하고 scanner를 빌드한다. package는 Git에 등록된 배포 파일과 두 client의 완전 verifier·runtime을 포함하며 기존 출력 경로를 덮어쓰지 않는다 |
| `macos/probe-codex-host.mjs` | `node scripts/macos/probe-codex-host.mjs` | 실제 Codex가 설치된 macOS에서 수동 | 모델 turn을 열지 않고 effective policy·명령 MCP timeout·skills·fresh thread와 session 정리를 확인한다. 실제 역할 수행이나 로그인 인수의 대체가 아니다 |
| `macos/rehearse-project-build.mjs` | `node scripts/macos/rehearse-project-build.mjs --root <준비된 저장소> --runtime <검증 runtime> --evidence <새 외부 JSON>` | macOS 로컬·두 아키텍처 CI | 실제 프로젝트를 credentials·network 없는 snapshot에서 빌드한다. 정상 내부 dependency 링크와 원본 source·BUILD_ID 보존, quiescence를 확인하며 실패 결과도 외부 증거 파일에 기록한다. 빌드는 역할 command의 최대 시간을 요청하고, 걸린 시간을 증거의 `durationMs`와 출력에 남긴다 |
| `rehearsals/prepare-codex-macos-database.mjs` | `node --env-file=<외부 시험 env> scripts/rehearsals/prepare-codex-macos-database.mjs --data-directory <자기 cluster 경로>` | 격리 PostgreSQL에서 수동 | loopback의 새 `stagekeeper_test_*` DB만 만들고 migrate deploy한다. 실제 data_directory와 자기 cluster 경로가 다르거나 DB가 이미 있으면 거부한다 |
| `rehearsals/rehearse-codex-macos.mjs` | 아래 macOS 리허설 명령 | 설치 bundle·private template export·fresh build·새 시험 DB에서 수동 | global Node 없는 helper PATH로 init·resident·모든 선택 역할·인수·선택 유휴 시간을 관찰한다. owner gate는 시험 controller가 실제 service를 호출한다. 모델 실행에는 승인된 native Codex 로그인이 필요하다. QA 보고 인계는 브라우저와 전체 역할 실행 없이 별도로 검사할 수 있다 |
| `rehearsals/agent-eval/codex-init-eval.mjs`, `rehearsals/agent-eval/codex-init-eval.test.mjs` | macOS 리허설의 `--phase eval --run-models`; 모델 없는 판정 시험은 `test:scripts`·`test:architecture` | private Mac CI·승인된 수동 eval | 모델 호출 전 같은 권한으로 native launcher, 기기 확인(`connect --check`), 인증 디렉터리 거부를 확인한다. 실제 쓰기 대조군과 init 3개 사례를 각 3회 검사하며, 도구 실행·완료 event·파일 bytes와 mtime 보존을 함께 판정한다. raw 출력은 외부 private evidence에만 남긴다 |
| `rehearsals/inspect-codex-macos.mjs` | `node --env-file=<외부 시험 env> --import ./tests/server/register-server-only.mjs --import tsx scripts/rehearsals/inspect-codex-macos.mjs <시험 디렉터리> [--cleanup]` | 실패한 자기 시험 fixture 확인·정리 시 수동 | 원장을 외부 evidence에 보존한다. 정리는 합성 사용자·저장소·단일 프로젝트와 runtime 소유권 부재를 확인한 뒤에만 수행한다. 일반 사용자 정리 도구가 아니다 |
| `rehearsals/rehearse-multiple-pipelines.ts` | `node --import ./tests/server/register-server-only.mjs --import tsx scripts/rehearsals/rehearse-multiple-pipelines.ts` | 격리 TEST_DATABASE_URL·fresh production build에서 수동 | 실제 Next action 7종, 소유자·타인·Free·미선택·연결 해제, 다섯 화면과 GET 무쓰기, 항목 선택·변경·감사·stale를 검사한다. 루프백 서버와 자기 fixture만 만들고 종료 시 정리한다. 별도 `multiple-pipelines-browser.tsx` fixture는 실제 컴포넌트의 pending·dirty·응답 유실 회복을 검증한다 |
| `rehearsals/rehearse-multiple-pipelines-browser.mjs` | 저장소 루트에서 `node scripts/rehearsals/rehearse-multiple-pipelines-browser.mjs <설치된 playwright-core/index.mjs> [<Chromium 실행 파일>]` | 파이프라인 목록·편집 UI 변경 시 수동 | 위 `multiple-pipelines-browser.tsx` fixture를 저장소 의존성의 esbuild로 묶어 loopback 서버에 올리고 headless Chromium에서 29개 사례(미저장 편집의 저장본 보존, stale draft와 원래 CAS, pending·dirty, 현재 catalog/switcher·Run rules, Free·읽기 전용 제한, 다른 identity로의 응답 반영 차단, 모바일 폭 등)를 실행한다. DB·Next 서버를 쓰지 않으며 playwright-core를 설치하지 않으므로 경로를 인자로 받는다. `.next/static/chunks`의 CSS가 있으면 함께 쓰고, 스크린샷과 `results.json`을 새 임시 디렉터리에 남긴 뒤 브라우저·서버를 닫는다 |
| `rehearsals/rehearse-pipeline-agent-slots.ts` | `PIPELINE_SLOT_TEST_DATABASE_URL` 지정 후 저장소 루트에서 `node --import ./tests/server/register-server-only.mjs --import tsx scripts/rehearsals/rehearse-pipeline-agent-slots.ts --allow-fixtures` | 실행 slot·사용량 상한·관련 migration 변경 시 수동 | public table이 하나도 없는 빈 격리 PostgreSQL에서만 실행한다. migration SQL을 순서대로 직접 적용하면서 `20260917000000_pipeline_agent_slots` 직전에 legacy 행을 넣어 이관 결과를 확인하고, 계정 전체 마지막 실행 슬롯의 동시 경합·상한에서의 재개·bound 구간 완료·감사 실패 시 보고서 rollback·stale gate의 무기록 거부·삭제 관계를 검사한다. 공용 `TEST_DATABASE_URL` 검사 대신 전용 변수와 빈 DB 확인으로 대상을 제한하며, 일반 `DATABASE_URL`은 쓰지 않는다. fixture를 정리하지 않으므로 실행마다 새 빈 DB가 필요하다 |
| `rehearsals/rehearse-repository-disconnection.ts` | 아래 실제 Next 리허설 명령 | 격리 PostgreSQL·현재 production build에서 수동 | 별도 기능 설정 없이 동일 유효 action/body로 소유자·타인·무세션·bearer·위조 userId·stale와 상세 GET 7개/History 무쓰기를 검증. `--transport-loss`는 실제 커밋 뒤 응답 유실·추가 이력 pagination을 검증. `--interactive`는 루프백 fixture 로그인·응답 유실 proxy와 화면 검증을 제공하고 Enter 또는 `/finish` 뒤 자기 fixture만 정리. proxy는 응답마다 연결을 닫는다. 재사용 연결에서 응답을 잃으면 브라우저가 같은 POST를 다시 보내 stale 경로로 바뀌기 때문이다 |
| `rehearsals/rehearse-src-clean-code.ts` | 아래 클린코드 인수 명령 | 격리 PostgreSQL·fresh production build에서 수동 | 실제 Next Inbox·등록 폼과 실제 컴포넌트/통제 가능한 clipboard fixture를 제공한다. loopback proxy에서 요청 전 실패·커밋 뒤 응답 유실·대기를 통제한다. `--render-faults`는 generated build의 content/wrapper/loader 함수만 일시 계측하고 종료 시 원본 바이트로 복원한다. `/finish` 뒤 자기 사용자·DB fixture·Next 서버·marker를 정리한다 |
| `rehearsals/rehearse-backlog-pipeline.ts` | `npm run test:acceptance:backlog-pipeline [-- --help]` | 백로그 Action·파이프라인 저장 계약 변경 시 수동 | 현재 definition 입력, 정의/실행 버전 분리, 동시 stale, commit 전후 응답 유실, 권한·플랜 거부, 네 GET의 무쓰기·보고서 링크와 자기 fixture/process 정리를 검증한다. 현재 의존성·Prisma client·fresh build, 운영 DB와 분리된 `TEST_DATABASE_URL`, 비어 있는 loopback 55449/55450 포트가 필요하다. 일반 check/CI에서 자동 실행하지 않는다 |
| `rehearsals/rehearse-web-http-contracts.ts` | 아래 웹 HTTP 리허설 명령 | 실제 웹 Action·Flight·화면 읽기 계약 변경 시 수동 | fresh production build·격리 `TEST_DATABASE_URL`·loopback 55455에서 실제 HTTP/Flight·권한·입력·무쓰기·owned cleanup을 검증한다. 전체 실행은 새 `--report` 경로가 필수이며 기존 기록을 덮어쓰지 않는다. `--consumer-self-test`는 DB·Next 서버·보고서 없이 decoder 양성·음성 제어만 실행한다 |
| `rehearsals/web-http-report.ts`, `web-http-report.test.ts`, `rehearsal-cli.test.mjs` | `npm run test:scripts`; CLI 시험은 `test:architecture`에도 포함 | CI와 리허설 실행 계약 변경 시 | CLI 거부·도움말·독립 decoder·DB 미준비 경로, 보고서 전체 metadata·본문·참조·JSON 재실행 데이터와 판정, 원자적 공개·IO 실패·경합·자기 temp/descriptor 정리와 기존 기록 보존을 검사한다. 실제 HTTP·DB 인수의 통과를 대신하지 않는다 |
| `checks/verify-fsd-boundaries.test.mjs`, `checks/verify-server-boundaries.test.mjs`, `plugin-lib.test.mjs` | `npm run test:architecture` | CI마다 | 검사기 자체의 테스트 |
| `checks/retired-copy.test.mjs` | `npm run test:architecture` / `test:scripts` → check | CI마다 | 폐기된 표현 가드 — 웹의 보이는 문구·`SKILL.md`·product-copy.md 잠금 블록에 옛 연결 방식의 문장이 없는지. 규칙은 파일 머리의 `RETIRED`에 손으로 더한다 |
| `checks/transitions-contract.test.ts` | `test:scripts` → check | CI마다 | `packages/app-core/pipeline/transitions.d.mts`가 선언한 runtime export가 실제 export와 같은지 TypeScript AST로, 상태 기계가 실제로 만드는 규칙 종류가 `RuleKind` 선언과 같은지 전이 전체를 순회해 검사한다. `typescript` package를 쓰므로 외부 package를 금지하는 `packages/app-core`가 아니라 여기에 둔다 |
| `plugin-lib.mjs --check` | `npm run check` 첫 단계 | CI마다 | `plugin/lib` 드리프트·고아 판정, 실패 시 exit 1 |
| `plugin-lib.mjs` | `npm run sync:plugin-lib` | `packages/shared` 원본·명세를 바꾼 뒤 | 명세 closure를 `plugin/lib`에 경로·바이트 그대로 복사. 그래프·경로·runtime을 쓰기 전에 검증하며 drift·orphan을 동기화 |
| `templates/seed-templates.ts` | `npm run seed:templates [-- --dir <dir> --snapshot <private 경로>]` | private 템플릿 배포 승인 후 수동 | 전체 agent graph·Codex bundle을 쓰기 전에 검증하고 Serializable transaction으로 seed한다. Codex source가 있으면 public 밖의 신규 private snapshot을 먼저 저장한다. 실제 DB 실행은 배포 검증. versioned DB(운영은 2026-11-05부터)에서는 writer 장벽이 거부하므로, 운영 템플릿 변경은 `template-release.yml`의 import·activate로 한다 |
| `templates/restore-dual-client-templates.ts` | `node --import tsx scripts/templates/restore-dual-client-templates.ts --snapshot <private 경로>` | 승인된 template 복구 | snapshot version/hash·현재 body 전체를 먼저 대조하고 whitelist 행만 한 transaction으로 복구한다. 이전에 없던 CODEX.runbook 행만 삭제하며 외부 행을 보존한다 |
| `templates/template-seed-query.ts`, `templates/template-seed-query.test.ts` | `node --import tsx --test scripts/templates/template-seed-query.test.ts` | CI 및 seed/restore 변경 시 | 전량 검증 후 첫 쓰기·snapshot 범위·현재 판 drift 거부를 IO fixture로 검증. `test:scripts`에 포함되며 실제 DB rollback 증거는 아니다 |
| `grant-usage-resets.ts` | `npm run usage:grant -- <GitHub 숫자 ID> <event\|compensation> <1~1000> <UTC ISO 시각 또는 never> <요청 UUID>` | 운영자 이벤트 또는 보상 지급 | 예시 시각 `2027-01-31T15:00:00Z`. 요청마다 새 UUID를 쓰고 재시도 시 원래 값을 쓴다. 같은 계정과 UUID에 다른 조건을 주면 거절한다. |
| `grant-plan.ts` | `npm run plan:grant -- <login> <free\|pro\|max> [note]` | 플랜을 붙일 때, 로컬에서 | availability service를 통한 plan/set/version/event atomic change |
| `delete-account.ts` | `npm run account:delete -- <login\|github id> [--confirm <login>]` | 로그인할 수 없는 사람의 이메일 삭제 요청을 처리할 때 | `--confirm` 없이는 대상만 보여 준다. 웹의 계정 삭제와 같은 함수를 부르므로 배포된 앱과 같은 `AUTH_SECRET`이 필요하다. Polar 구독이 있는 계정은 `POLAR_` 값 여덟도 필요하고, 구독을 끝내지 못하면 아무것도 지우지 않는다 |
| `lib/test-database.mjs`, `lib/test-database.test.mjs` | (헬퍼); 테스트는 `test:architecture` / `test:scripts` | 통합 시험·리허설의 DB 선택 | `validateTestDatabase`는 실행 전 테스트 URL과 일반 DB의 분리를 검사한다. `validateTestDatabaseUrl`은 이미 테스트 DB로 전환된 자식의 URL만 검사하며 부모 DB와 비교하지 않는다. 두 함수는 환경변수를 읽거나 바꾸지 않는다 |
| `lib/prisma.ts`, `lib/prisma.test.ts` | (헬퍼); 테스트는 `test:scripts` | DB 스크립트·smoke 리허설 | `withPrisma(run, connectionString)`은 명시한 URL을 사용하고 생략 시 기존 `.env`/`DATABASE_URL` 선택을 유지한다. 선택한 URL이 비어 있으면 exit 2이며 callback 완료·실패 뒤 연결을 종료한다. 두 smoke 리허설은 검증한 URL을 직접 전달해 부모 `DATABASE_URL`을 테스트 DB로 덮어쓰지 않는다 |
| `project-ownership/check-project-ownership-cleanup.ts` | `npm run check:project-ownership:cleanup -- --pre\|--post` | 소유권 무결성 점검 시 | catalog·직접 owner·exact set·event를 read-only snapshot으로 검사 |
| `project-ownership/project-availability-cleanup.test.ts` | `npm run test:project-availability` | CI마다 | cleanup facts, 기존 SQL과 읽기 전용 CLI의 DB 없는 회귀 검사 |
| `project-ownership/project-availability-runtime.test.ts` | `npm run test:project-availability` / `test:scripts` → check | CI마다 | Member/legacy owner/old policy 부재, final schema/generated client와 폐기 script 검사 |

구버전 D2 복구 CLI·SQL·D3 리허설과 두 npm 실행 명령은 2026-10-23 폐기했다.
당시 코드는 Git 이력에서 조회하며, 기존 migration 파일과
`check:project-ownership:cleanup`의 읽기 전용 무결성 검사는 유지한다.

`plugin/lib/`는 직접 고치지 않는다 — ESLint도 그 폴더를 무시한다(`eslint.config.mjs`). 원본을 고치고 동기화한다.
동기화와 drift·고아 검사는 하위 디렉터리까지 재귀 탐색하며 `.test.mjs`와 타입 선언은
배포하지 않는다. 중첩 경로·같은 basename·이동 후 고아 제거와 복사본의 상대 import는
`plugin-lib.test.mjs`가 검증한다. 책임별 배치는 [core.md](./core.md)를 따른다.

### 웹 HTTP 계약 리허설

백로그·파이프라인의 현재 소스는 `rehearse-backlog-pipeline.ts`다. 과거 완료 문서의
직접 링크와 기존 CLI 호출을 보존하기 위해 `rehearse-src-clean-code-fourth-pass.ts`는
새 진입점을 불러오는 한 줄짜리 호환 파일로 남긴다. 검증 구현을 복제하지 않는다.

저장소 루트에서 실행한다. 도움말·지원하지 않는 인자·보고서 누락/기존 경로는
decoder worker·DB fixture·Next 서버 실행 전에 처리한다. 전체 실행에는 migration이
적용된 격리 `TEST_DATABASE_URL`, 현재 source의 production build와 빈 55455 포트가 필요하다.

```sh
node --import tsx scripts/rehearsals/rehearse-web-http-contracts.ts --help
node --import tsx scripts/rehearsals/rehearse-web-http-contracts.ts --consumer-self-test
```

전체 실행에서 새 출력 경로를 만드는 예는 다음과 같다. 보호된 테스트 DB와 fresh build를
먼저 준비한다. child CLI가 DB 대상을 검증하며 아래 명령은 운영 DB를 테스트 대상으로 바꾸지 않는다.

```sh
node --input-type=module - <<'JS'
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const report = join(realpathSync(tmpdir()), 'stagekeeper-web-http-' + randomUUID() + '.md');
console.log('HTTP report path:', report);
execFileSync(process.execPath, ['--import', './tests/server/register-server-only.mjs', '--import', 'tsx', 'scripts/rehearsals/rehearse-web-http-contracts.ts', '--report', report], { stdio: 'inherit' });
JS
```

보존할 결과는 `docs/test-reports/completed/YYYY-MM-DD-web-http-contracts-<식별자>.md`의
새 경로를 지정한다. 날짜는 실행 시점 UTC 날짜와 맞추고 부모 디렉터리는 미리 준비한다.
일시 산출물은 저장소 밖의 기존 디렉터리에 새 `.md`로 기록할 수 있다. 기존 파일·
`active/` 캠페인을 수정하지 않는다. 같은 parent의 무작위 `.tmp`에 완전한 본문을 쓴 뒤
hard link의 배타적 생성으로 최종 파일을 공개한다. 현재 umask·생성 권한을 유지하고
dev/ino로 확인한 자기 임시 파일·descriptor만 정리한다. 쓰기·close·link 실패는 부분
최종 파일을 남기지 않으며 기존/경쟁 파일을 덮어쓰는 rename·copy로 우회하지 않는다.
공개 후 자기 temp 정리가 실패하면 완전한 보고서가 있어도 CLI는 실패할 수 있다.
저장소 안 날짜형 경로가 UTC 자정을 넘으면 최종 검사에서 거부되므로 날짜에 걸칠 수
있는 실행은 처음부터 저장소 밖 새 경로를 사용한다. 자동 재명명·대체 저장은 하지 않는다.

전체 실행 결과는 현재 보고서 계약의 `status: completed`, `stage: null`, 별도의
`result`와 실제 시각·revision·dirty 여부로 기록한다. `NOT RUN`은 통과가 아니며,
HTTP 범위 밖 브라우저·native client·운영 검증을 이 결과로 대신하지 않는다.
Commands의 CMD1은 실행하지 않은 정규화된 재실행 manifest로 `informational`·`NOT RUN`이다.
`command`, `cwd`, `args`를 fenced JSON에 기록하며 args에는 실제 선택한 출력 경로를
문자열로 보존한다. 새 출력 경로를 선택하고 배열로 실행하며 shell 문자열로 합치지 않는다.
보고서 판정은 required T/CLEANUP과 그 Evidence 참조에서 집계한다. metadata만 읽지 않고
17개 필드·11개 standard section·본문 참조와 CLI 종료 코드를 함께 검사한다.
도움말은 0, 인자/출력 경로 오류는 2, 실행·정리·보고서 저장 실패는 1로 종료한다.
`--consumer-self-test`와 도움말에는 보고서 경로를 함께 전달하지 않는다.

## macOS 실제 모델 리허설

macOS의 실제 모델 리허설은 명시적 opt-in으로만 실행한다. 다음 경로는 모두 로컬 시험용이며
private export와 인증값·raw log를 저장소에 넣지 않는다. 모델 실행 중 `.next`를 재빌드하지 않는다.
기본 CI는 완료 상태와 실행기 종료를 확인하고 고정 유휴 시간을 요구하지 않는다.

Codex macOS 파이프라인 리허설은 자신이 시작한 세션의 상태를 확인한다. 실행기 프로세스는 끝났지만
해당 세션의 잠금이 남아 있음을 확인하면 리허설이 직접 연 HTTP 서버만 닫고 실패 결과를 전달한다.
이때 `runnerStopped`는 거짓이며 시험 사용자와 DB 자료, 잠금은 유지한다.
다른 세션이거나 실행기가 동작 중인 경우, 상태를 확인할 수 없는 경우에는 이 처리를 적용하지 않는다.
잠금 해제는 소유자가 별도로 승인해야 한다.

Codex 파이프라인은 현재 항목의 문서 감사 실행이 정확히 한 건인지, 이전 단계의 독립 실행과
구분되는지, 그 실행의 마지막 승인과 부모 파이프라인의 완료 이벤트 한 건이 있는지 확인한다.
감사 배정을 관측했다면 entry도 대조한다. 감사 뒤에 scout 단계가 있어도 같은 조건을 적용한다.
장시간 유휴 회귀를 별도로 조사할 때만 `--idle-minutes 110`처럼 명시한다.
호스트가 깨어 있는 상태에서 실행한다. 역할 완료는 closedAt뿐 아니라 accepted terminal
outcome을 확인한다. 60초 유휴 표본 사이에 90초 초과 공백이나 시계 역행이 있으면 관찰을
실패시키며, 절전 시간을 정상 유휴 시간으로 합산하지 않는다.

```sh
node --env-file=<외부-시험-env> --import ./tests/server/register-server-only.mjs --import tsx \
  scripts/rehearsals/rehearse-codex-macos.mjs \
  --package <실제로-설치된-bundle> --templates <private-template-export> \
  --work <새-외부-evidence-경로> --browser-cli <설치된-playwright-mcp-cli> \
  --phase pipeline --idle-minutes 0 --run-models
```

parent 명령 sandbox의 중첩 Seatbelt·loopback 거부는 역할 backend의 실패와 구분한다.
필요할 때 신뢰된 launcher나 시험 명령 하나만 일반 사용자 host 권한으로 실행하며 역할의
deny 정책을 바꾸지 않는다. 기본 Turbopack build가 host의 포트 bind 제한으로 실패한 경우
그 실패를 보존하고 `node node_modules/next/dist/bin/next build --webpack` 결과를 별도로 기록한다.
Webpack 성공이 기본 build 명령의 성공을 뜻하지 않는다.

### QA 보고 인계 단독 리허설

검토된 macOS 설치 bundle, 고정한 private template export, fresh production build와 새 loopback
PostgreSQL DB를 사용한다. `prepare-codex-macos-database.mjs`로 전용 클러스터에 `stagekeeper_test_*`
DB를 만들고 마이그레이션한다. QA 진입점은 접속 URL의 query·fragment와 기존 사용자·프로젝트·템플릿이
들어 있는 DB를 거부한다. 판정마다 새 DB와 외부 증거 디렉터리를 사용한다.

```sh
node --env-file=<외부-시험-env> --import ./tests/server/register-server-only.mjs --import tsx \
  scripts/rehearsals/rehearse-codex-macos.mjs \
  --package <설치된-bundle> --templates <private-template-export> \
  --work <새-외부-evidence-경로> --browser-cli <절대-경로> \
  --phase qa-handoff-check --qa-verdict pass
```

`fail`과 `blocked`도 같은 명령으로 한 번씩 검사한다. `--browser-cli`는 공통 CLI 계약의 절대 경로이며
이 모드에서는 실행하지 않는다. QA 모드에 유휴 관찰이나 이전 설치 업데이트를 함께 지정할 수 없다.
실제 모델 대조는 승인된 전용 CI 로그인 홈에서 `--phase qa-handoff --run-models --qa-verdict <판정>`으로만 실행한다.

`summary.json`의 `phase`와 `scenario`는 실행 단계와 합성 판정이다. `qaHandoff`에 합성 표식,
driver, 모델 턴 수와 최종 집계를 남긴다. `qaDiagnostics.agentNext`는 조회·종료의 입력 검사,
소유권 확인, 전송 시도, 응답 검증을 고정 분류와 건수로 기록한다. 전송 시도만으로 서버의 수신을
확인할 수 없다. 합성 운전에서 의도한 거부에는 표시를 남긴다. `qaDiagnostics.ledger`는 실패를
포함해 시험 데이터 삭제 전에 같은 QA 실행의 보고서 수와 승인된 종료 수를 읽는다. 관찰되지
않았거나 읽을 수 없는 값은 `null`이다.

정상 증거는 같은 실행의 보고서 한 건과 승인된 종료 한 건, 추가 역할 실행과 사용량 증가 각각
0건이다. `result`가 `pass`이고 `runnerStopped`와 `fixtureCleaned`가 모두 `true`여야 성공이다.
실행기 정리를 확인하지 못하면 소유한 서버를 닫고 DB 원장과 잠금을 보존한다.
리허설을 호출한 쪽에서 전용 PostgreSQL을 종료한다. 이 결과로 실제 제품 QA나 항목 인수를 판정하지 않는다.

### Codex 대화에서 시작한 포그라운드 역할

로그인된 시험 프로필에 후보 플러그인을 설치하고, 소유자가 계획 작성을 승인한 작업을
일회용 프로젝트에 준비한다. `fixture_repo`에 해당 체크아웃의 절대 경로를 지정하고,
이 프로젝트를 init해 MCP를 등록하고 기기에 연결을 저장한 뒤 새 대화를 연다. Codex는 관리형
데몬에서도 저장된 연결을 읽으므로 데몬을 끄지 않는다.

```sh
codex -C "$fixture_repo" -s workspace-write -a on-request
```

“FEAT-12 이어서 진행해 줘”처럼 작업 키를 알려 준다. 시험에서 커밋과 새 작업 제안을
허용하지 않으면, 계획을 인계할 때 이번 실행을 종료해 달라고 한다. 표시된 설치 경로,
세션과 키를 확인하고 필요한 실행기 호출을 한 번씩 승인한다. 설치된 실행기가 호출한
계획 역할의 `AgentRunStep`에 `handoff`가 수락되고, 계획 파일이 생성되고, `release`가
`released`를 반환해 로컬 잠금이 사라졌는지 확인한다. 소유자가 시험 계획을 커밋한 후
이어갈 때는 같은 `AgentRun`에서 다음 receipt가 수락되고 보드의 `planCommit`이 실제
커밋과 일치하는지도 확인한다.

이 시험의 부모 대화에는 위의 기본 권한 설정을 쓴다. `default_permissions`로 지정한
root-deny 시험 프로필에서는 일회성 승인 후에도 실행기에 Seatbelt가 적용되어 하위 역할
생성이 거부될 수 있다. 이 경우 승인 화면, 실행기의 실제 sandbox 상태, 서버의 역할·단계
기록과 세션 반납 결과를 함께 확인한다. 호스트에서 직접 호출한 결과는 별도 대조군으로
기록한다.

## Windows CI 런타임 재사용

`windows-role-runtime`은 `dev` push와, 이 job이 시험하는 제품 코드(`packages/shared`·`packages/app-core`·
`plugin/bin`·`plugin/runtime`·`plugin/lib`)·Windows runtime 빌드 도구·오프라인 빌드
입력(`package-lock.json`·`next.config.*`·Prisma 설정·`scripts/build.mjs`·
`src/app/layout.tsx`·`src/app/_fonts/**`)을 바꾼 PR에서 실행한다. 제품 코드의 PR 경로는 macOS runtime
contracts와 같다. `package.json`만 바꾼 PR에서는 두 workflow 모두 실행하지 않는다. 의존성 변경은
lock이 함께 바뀌어 선택되고, 두 workflow가 쓰는 npm 스크립트(`build`·`db:generate`·
`test:policy-contracts`) 정의의 회귀는 `dev` push에서 드러난다. 그 밖의 애플리케이션
source만 바꾼 PR에서는 실행하지 않는다. 그런 변경의 LPAC 전용 회귀는 병합 후 경로를
제한하지 않는 `dev` push의 전체 인수에서 드러나고, `main`은 `dev`에서 통과한 커밋만
받는다. `dev` 실행이
생성한 캐시는 새 PR이 공유할 수 있고, PR 실행이 생성한 캐시는 해당 PR의 재실행만
재사용한다. `dev` push는 경로를 제한하지 않아 유휴 기간의 캐시 만료 후에도 다시
공유 캐시를 준비한다. PR 새 커밋은 같은 workflow·PR의 이전 실행을 취소하지만,
진행 중인 `dev` 런타임 생성은 취소하지 않는다. 겹친 `dev` push는 런타임을 각자 만들 수 있고,
같은 키의 캐시는 먼저 저장한 실행의 것이 남으며 나중 실행의 저장 거부는 실패로 치지 않는다. 프로젝트 의존성 설치에는 npm 캐시를 쓰지
않는다. 2026-10-07 측정에서 194MB 캐시 복원(약 6초)이 `npm ci` 단축(약 5초)을 상쇄했다.

캐시에는 `stagekeeper-node-source/runtime`만 저장한다. Node 소스·컴파일 중간 산출물은
저장하지 않는다. 키에는 Windows 2022/x64와 빌드 스크립트·검증 계약 지문을 포함하고,
스크립트의 LF/CRLF 차이는 정규화한다. 다른 버전의 prefix fallback은 사용하지 않는다.
정확한 캐시가 없으면 기존 pinned source 빌드를 수행한다. 부분 키가 복원되면 중단한다.
복원된 캐시는 runner Node로 출처·옵션·빌드 지문·실행 파일 및 패키지 전체를 검증한
후에만 실행한다. 새 빌드는 기존 builder의 해시 계산·smoke 이후 같은 검증을 거쳐
캐시 저장과 실제 역할 인수로 넘어간다. 검증 실패는 중단하며 잘못된 캐시를 조용히
덮어쓰거나 이전 버전으로 대체하지 않는다.
캐시 해시는 파일 일관성 검사이며 서명 인증을 대신하지 않는다. 기존 PR/base branch
범위 격리를 유지하고 `pull_request_target`에서 PR 코드를 실행해 공유 캐시를 만들지 않는다.

검증과 child-process smoke를 통과한 런타임은 후속 프로젝트 테스트 전에 캐시한다.
공유 배포 인수는 일회용 DB에 고정된 이전 checkout의 마이그레이션을 먼저 적용한다. 이전 서버에서 역할 영수증과 승인 대기 항목을 만든 뒤 후보의 `migrate deploy`를 실행한다. 같은 이전 서버에서 새 프로젝트를 등록하고 기존 영수증과 게이트를 다시 읽은 다음, 후보 서버로 교체해 구형 플러그인의 재개를 확인한다. CI는 이전 판 이후 추가된 마이그레이션 파일과 Prisma 스키마를 [검토한 Git 객체 목록](../../scripts/rehearsals/rehearse-shared-distribution.mjs)과 대조한다. 이전 스키마에서 만드는 고정 사용자와 토큰은 이전 checkout의 Prisma 클라이언트로 만들고, migration 뒤에는 그 토큰의 세션 승인이 꺼져 있는지 확인한다. `20261230120000_billing_shadow` 적용 뒤에는 기존 구독의 식별자·플랜·출처·메모·시각이 그대로이고 코호트 3개와 결제 비교 4개 테이블이 모두 비어 있는지 확인한다. `20261230160000_billing_candidate` 적용 뒤에는 신규 후보 테이블 4개도 비어 있어야 한다. 다른 migration이나 네이티브 런타임 변경은 별도 호환성 검증이 필요하다.

`20270102134300_project_space_read_floor` has two distinct upgrade proofs. On the old-client path, the repository project's ID, owner, name, slug, repository, branch, creation time and connection state must survive unchanged. The new project read path must return that same ID without materializing it; both project spaces and scoped runs must remain empty. The earlier workflow-empty checks still apply. Separately, the [populated pre-A0 migration test](../../tests/server/integration/unified-project-space-migration.test.ts) creates an isolated schema with an already-approved announcement. It compares the project, workspace, run, artifact and three receipts before and after the single migration, verifies null scope, and reads the exact approved revision through the application. Each distribution job records an executed, passing test with zero skips. These proofs do not establish compatibility of future A1/B writers or the state of a deployed database.

Windows 역할 런타임 job은 제품 시험에 `STAGEKEEPER_MANAGED_TEST_RUNTIME`으로 준비한 런타임 경로를 전달한다. macOS job은 `STAGEKEEPER_MACOS_RUNTIME_REQUIRED=1`로 준비한 번들 런타임을 사용한다. [관리형 단계 시험](../../plugin/bin/harness-managed-step.test.mjs)은 Windows x64·macOS arm64에서 해당 런타임을 포함한 번들을 만들고 설치 런처로 `managed-step`을 호출한다. 격리된 `npm test`의 출력, 요청 모델, 서버 종료 통지 및 세션 반납을 확인한다. [양방향 전송 시험](../../plugin/runtime/model-transport.test.mjs)은 모델 대역으로 Codex와 Claude 사이의 도구 호출과 종료를 검사한다. Windows에서는 PowerShell 표준 입출력, 긴 지시문, Job Object의 하위 프로세스 종료도 검사한다. 실모델 전송 시험은 두 클라이언트에 로그인한 호스트에서 `node scripts/rehearsals/pipeline/rehearse-role-model-routing.mjs --run-models <Codex 모델 ID> <Claude 모델 ID 또는 별칭>`으로 실행한다.

Windows job은 런타임 준비와 `npm ci`보다 앞선 단계에서 실행기 런처·상주 실행기·역할 배정 시험을 먼저 실행하고, 런타임 준비 직후 실제 역할 명령 시험을 `STAGEKEEPER_TEST_WINDOWS_RUNTIME`과 함께 실행한다. 이 파일 목록은 job `env`의 `*_TESTS` 변수에만 적는다. 제품 시험 단계는 `npm test`와 같은 패턴에서 이 파일들을 빼고 실행하므로, 목록에서 뺀 파일은 제품 시험 단계에서 다시 실행된다.

계획 작성 단계의 모델 대역 인수는 실행 중인 작업 키로 개발자에게 계획 작성을 위임하고, 계획만 커밋한 뒤 같은 AgentRun을 재개해 `verify`에 진입하는지 확인한다. `--plan-case no-dispatch`와 `wrong-key`는 계획 작성 담당자 실행과 커밋이 모두 0건이어야 하고, `completed`는 제출된 계획과 Git 커밋이 일치해야 한다.

구현 단계의 모델 대역 인수(`--implement-case`)는 독립 검증과 소유자 승인 게이트를 거친다. 승인 전에는 모델 실행 0건을 확인한다. 승인 후 `completed`는 작업 키로 개발자를 호출하고, 검증 명령을 실행한 뒤 구현·테스트·보고서를 한 커밋으로 제출해 같은 AgentRun이 `accept`까지 진행하는지 검사한다. `no-dispatch`와 `wrong-key`는 구현 담당자 실행·구현 커밋이 0건이고 같은 `implement` 항목이 유지되는지 확인한다.

혼합 E2E에서 `work-assigner`는 `start` 단계에서 서버의 배정 지침을 받아 `assignment_context`의 정책과 Source를 확인하고 `board_propose`로 한 건을 등록한다. `report`는 등록 결과를 정리하고 실행을 끝낸다. `--assign-case completed`는 실제 서비스와 모델 대역으로 탐색부터 시작해 보드 한 건과 원래 작업 실행이 연결되고 계획 단계에 진입하는지 확인한다. `--assign-case waiting`은 배정 역할이 대기를 기록하는 경우다. 전체 실행기는 아직 배정되지 않은 현재 실행의 대기 사유를 `assignment-wait`로 기록하고 실패로 종료한다. `reasonSource`는 저장된 `PipelineWorkRun.waitReason`이면 `work-run`, 해당 값 없이 실행기가 전달한 대기 응답이면 `helper`다. 사유 전문은 AES-256-GCM으로 암호화하고 해당 키를 보류 진단용 RSA 공개키로 암호화한다. 소유자는 기존 로컬 판독기로 확인할 수 있다.

전체 혼합 모델 리허설은 각 단계 뒤 현재 보드를 다시 읽는다. 항목이 `on_hold`이면 `item-held`를 한 번 기록하고 실패로 종료한다. 이 기록에는 현재 항목·단계·계획 커밋이 들어간다. 같은 실행·단계·계획에서 확인한 검토 보류 결정이 있으면 그 분류도 남긴다. 보드에 저장된 마지막 보류 사유는 `MIXED_HOLD_PUBLIC_KEY`로 지정한 RSA 공개키(OAEP SHA-256, 3072비트 이상)로 암호화한다. 사유의 UTF-16LE 인코딩은 보드의 150자 제한을 그대로 보존한다. 로컬에서 수신 키를 생략하면 `reasonStatus`는 `no-recipient`, 사유가 없으면 `missing`이다. Windows 비공개 CI는 저장소에 고정한 공개키를 사용한다. `--verify-case workflow-held` 대역은 실제 보드 보류 후 추가 모델 단계 없이 종료하는 경로를 시험한다.

최종 수락 대역(`--accept-case`)은 검증·승인·구현을 마친 같은 항목에서 메인 루프가 다섯 검사를 수행한다. `passed`는 기존 메인 루프 보고서에 결과를 추가하고 그 커밋을 제출해 `acceptedAt`과 실행 종료를 확인한다. `failed`는 구현 후 계획 밖 파일을 커밋해 1번 검사 실패와 소유자 대기를 확인한다. `active-backlog`는 구현을 마친 테스트 항목을 활성 목록에 복원한다. 메인 루프가 4번 실패만 기록하고, 수락 보고서 커밋과 `acceptedAt` 없이 소유자를 기다리는지 확인한다. `no-decision`은 아직 없는 수락 보고서를 먼저 읽고 다른 조회를 마친 뒤 결과를 제출하지 않아 `acceptance-decision-missing`으로 끝나고 미수락으로 남는다. `acceptanceActivity`는 도구 호출과 응답을 기록하며, 실패 사유 본문은 보드에서 확인한다.

최종 수락 단독 실행(`--run-models --accept-only`)은 제출된 계획에서 시작한다. 빈 프로필의 Codex·Claude 대역이 계획 검증, 테스트용 소유자 승인, 구현 보고서 커밋까지 준비한다. 수락 단계에서만 CI의 Codex API 로그인과 Terra 모델 목록을 확인하고 실제 메인 루프를 1회 호출한다. 4번 검사에서 메인 루프는 `backlog_list({includeRemoved:false})`로 현재 키의 활성 목록 포함 여부를 확인하고 같은 항목의 `removedAt`과 대조한다. 제거된 항목도 키로 조회할 수 있다. 도구가 반환한 목록 포함 여부와 제거 시각은 `acceptanceActivity`에 남고, `accept-only-result`에는 데이터베이스에서 다시 확인한 두 값과 수락 시각·보고서 시각·커밋을 기록하며, 실행 종료·보고서 커밋·수락 기록을 대조한 뒤 `accept-only-completed`를 남긴다. Windows PR의 `--accept-only` 검사는 준비와 수락에 서로 다른 대역 실행 파일과 프로필을 사용하며 외부 모델 호출은 0회다. 관리형 메인 루프가 현재 `accept` 항목의 수락 보고서를 읽으면, 새 파일은 정상 응답 `exists:false`·`hash:null`·빈 텍스트로 표시된다. 실제 파일은 `exists:true`와 기존 읽기 결과를 반환한다. 대역은 이 응답을 읽고 새 파일을 `expectedHash:null`로 생성하거나 기존 파일의 관측된 해시로 갱신한다. `acceptanceActivity`는 수락 보고서를 읽은 결과의 `exists`와 거부된 호출의 `rpcCode`를 구분해 기록한다. 다른 누락 파일은 기존 `-32004`를 반환하고 권한·해시 검사는 그대로 적용된다. 턴이 결론 없이 끝나면 최종 사유에 `acceptance-decision-missing`이 남는다.

관리형 `accept`에서 승인된 계획 커밋을 `resident_git diff`의 `ref`로 지정하면 `coversCommittedChanges`가 선택한 파일이 그 커밋부터 관측된 HEAD까지의 모든 커밋 변경을 포함하는지 나타낸다. 50개가 넘는 경로는 동일 HEAD·ref에서 겹치지 않게 나눠 `selectedChangedPaths`의 합과 `totalChangedPaths`를 대조한다. diff 본문은 기존처럼 명시한 파일에 한정되며, 작업 트리의 변경 내용과 커밋 간 경로 범위는 각각 확인한다.

관리형 계획 검증의 종료 요약에서 `planReview.afterReview`는 첫 유효한 계획 커밋을 반환한 뒤 메인 루프의 Stagekeeper 브리지가 처리한 도구 호출을 순서대로 보여준다. 빈 배열이면 후속 호출이 0건이고, `null`이면 해당 구간의 기록이 없다. 파일은 계획·검증 경로 문서·임시 파일 등의 용도로만 분류한다. `returned`는 도구가 응답했다는 뜻이며, 계획 검토 결과는 독립 검증 영수증과 함께 확인한다. `role_command_exec`의 `commandResult`에는 명령 종료 상태(`status`), 종료 코드(`exitCode`), 출력 잘림 여부(`outputTruncated`)가 담긴다. 명령 성공은 `exited`·코드 0·출력 잘림 없음으로 판정한다. 구버전 기록이나 명령 실행 확인이 없는 호출에서는 이 필드가 생략된다.

관리형 `verify`의 메인 루프는 `resident_plan_review`로 읽은 작업 키와 계획 커밋을 `resident_review_decide`에 전달한다. `request-verification`은 선택한 검증 경로를 독립 검증자에게 전달하고, `revise-plan`은 임시 파일의 수정안을 커밋해 제출한다. 수정 후에는 새 커밋을 읽고 다시 검토한다. `blocked`는 보드에 소유자용 사유를 남기고 항목을 보류한다. 실행 요약은 결론·대상 커밋·동작 결과를 기록한다. 수정 시 새 커밋, 보류 시 사유 분류가 포함된다. 소유자용 사유 본문은 보드에서 확인한다. 커밋을 읽은 뒤 결론이나 기존 후속 도구 호출 없이 턴을 끝내면 `review-decision-missing`으로 실패한다. 이전 클라이언트의 직접 위임·수정·보류 호출도 지원한다.

실제 Windows 역할 명령·파일 격리·readlink·IPC 회귀와 네트워크가 차단된 전체 프로젝트
빌드는 캐시 여부와 관계없이 매번 실행한다. 의존성을 설치한 뒤에는 `npm test`의 대상 묶음
전체(`packages/shared`, `packages/app-core`, `plugin/bin`, `plugin/runtime`)를 macOS와 같이 한 파일씩
순서대로 돌린다. 이름을 적어 돌리는 앞 단계들은 준비한 런타임을 환경 변수로 받아야 하는 시험과
의존성 설치 전에 먼저 확인할 시험이어서 그대로 둔다. 후속 실패에서도 검증을 통과한 런타임과
provenance artifact를 보존한다. 캐시 준비 성공은 전체 인수 성공을 뜻하지 않는다.
새 캐시 규약의 최초 실행 및 캐시 삭제·만료 시에는 전체 컴파일 시간이 다시 필요하다.
`dev` 공유 재사용은 이 workflow 변경이 `dev`에 병합되고 해당 push가 캐시를 만든 뒤부터
가능하며, 이미 실행 중인 구버전 PR job에는 소급 적용되지 않는다.

## 프로젝트 빌드 의존성

개발자/CI가 먼저 정상 `npm ci`로 프로젝트 의존성을 준비한다. Prisma CLI의
schema engine은 `@prisma/engines`의 postinstall이 내려받으므로 `--ignore-scripts`로
준비한 fixture는 전체 offline build의 선행 조건을 충족하지 않는다. 이 설치는
역할 명령의 network 권한을 늘리는 근거가 아니다. 프로젝트별 의존성 준비와
Stagekeeper 사용자의 최소 플러그인 설치 인수는 별도 범위다.

`prisma.config.ts`는 client generate에 DB URL을 요구하지 않는다. DB 명령은 실제
유효한 `DATABASE_URL`이 필요하며 빈 URL을 사용한 접속은 Prisma가 거부한다.
Next 폰트는 `src/app/_fonts/`의 원본·라이선스·출처/hash를 포함하는 로컬 파일로
빌드한다. 의존성이 준비된 Windows·macOS checkout의 전체 빌드는 역할의 network deny,
환경 파일 제외와 원본 무쓰기 경계를 유지한 상태로 검증한다.

이 저장소는 Windows·macOS native 역할의 `npm run build`에서 Webpack을 선택한다.
macOS에서는 Turbopack CSS 변환의 내부 포트 bind를 피하고 일반 Webpack 설정을 사용한다.
이하 preload·SWC 호환 처리는 Windows에만 적용한다. Next 설정은
SWC의 TS 설정 변환을 거치지 않는 `next.config.mjs`다. 원본 tsconfig와 Webpack의
경로 별칭 해석은 유지하며, SWC loader의 중복 별칭 변환만 제외한다. native Rust의
DOS 경로 canonicalize 제한을 피하기 위한 현재 Next 16.5.0 호환 경로다. loader 구조는
semver 보장 API가 아니므로 지원한 구조가 없으면 실패하며 CI의 실제 전체 빌드가
업그레이드 회귀를 확인한다. 타입 검사를 생략하지 않는다.

역할 복사본은 산출물을 폐기하므로 Webpack 캐시를 끄고 Next worker를 2개로 제한한다.
빌드 프로세스와 그 Node worker에만 readlink 호환 preload를 전달한다. 일반 파일과
디렉터리의 EINVAL 오류 의미를 복구하며 성공한 링크 target이나 불완전한 metadata를
만들어 내지 않는다. 역할 command는 기본 60초, 최대 300초이고 snapshot 준비는 300초가 상한이다.
최대값은 2026-11-13에 120초에서 올렸다. 느린 runner에서 이 저장소의 전체 빌드가 120초를 넘겨
빌드 리허설이 시간 초과로 실패했기 때문이다([경위](../proposals/active/role-command-time-limit.md)).

## 저장소 연결 해제 검증

`npm run test:server:integration`은 전체 이전 SQL 체인을 격리 schema에서 재생하고 18개 테이블의
채운 데이터를 보존하는 additive migration, catalog capability의 일부 적용 거부, 실제 REST/MCP,
User 잠금 경쟁과 rollback을 검사한다. 경쟁 시험은 첫 writer의 실제 User 잠금을 유지한 채 두 번째가
잠금 SQL을 시도한 것을 확인하고 풀어 준다. raw lock의 P2010/40001·40P01과 delegate P2034는 같은
최대 3회 transaction 재시도 경계를 사용한다.

```powershell
# TEST_DATABASE_URL은 stagekeeper_test_*이며 .env의 DATABASE_URL과 별도인 격리 DB.
npm run test:server:integration
npm run build
npm run test:build-output
npm run test:server
node --import ./tests/server/register-server-only.mjs --import tsx scripts/rehearsals/rehearse-repository-disconnection.ts --transport-loss
# 화면 확인은 --interactive. Enter 또는 http://127.0.0.1:55439/finish로 서버/fixture를 정리한다.
```

AST와 새 build manifest는 loader가 원격 action이 아니며 두 mutation만 등록됨을 확인한다.
실제 POST는 같은 action ID·본문·Origin/Host의 소유자 성공 대조군으로 유효한 transport를 먼저 증명한다.
리허설은 부모 DB 분리 검사를 통과한 뒤 child의 DATABASE_URL/TEST_DATABASE_URL만 테스트 DB로 맞춘다.
연결 해제·재연결은 별도 기능 설정 없이 제공한다. 운영 DB·배포의 실제 상태는 로컬 통과로 증명되지 않는다.
현재 배포 절차는 [repository-disconnection.md](./repository-disconnection.md)를 따른다.
[최초 검증 보고서](../test-reports/completed/2026-10-23-repository-disconnection.md)의 스위치 검증은 당시 정책의 기록이다.
스위치 제거 이후의 자동·실제 Next·브라우저 검증은 [상시 제공 검증 보고서](../test-reports/completed/2026-10-01-repository-connection-always-enabled.md)에 기록한다.

## src 클린코드 3차 인수

```powershell
# 별도 stagekeeper_test_* DB를 먼저 준비한다. 운영 URL과 다른 DB여야 한다.
npm run test:server:integration
npm run build
npm run test:build-output
npm run test:server
node --import ./tests/server/register-server-only.mjs --import tsx scripts/rehearsals/rehearse-src-clean-code.ts --render-faults
```

리허설 중 `http://127.0.0.1:55452/owner`는 fixture 세션으로 실제 Inbox를 연다.
`/fixture?mode=form&picker`, `/fixture?mode=copy`는 실제 컴포넌트의 입력·비동기 상태 시험이다.
이 화면의 action/clipboard는 시험 double이며 실제 DB 등록은 `/p/new`에서 별도 확인한다.
브라우저에서 `/arm/before`, `/arm/after`, `/arm/pause`, `/arm/normal`, `/release`로 transport를 제어한다.
렌더 오류는 `/server-fail/true`, `/wrapper-fail/true`, `/loader-fail/true`로 켜고 각각 `false`로 해제한다.
시험 후 `/finish`를 호출한 뒤 fresh build와 manifest 검사를 다시 실행한다.
생성 산출물의 일시 계측이나 브라우저 응답 계측을 애플리케이션 소스·배포에 포함하지 않는다.
범위·방법·실행 판정은 [3차 인수 보고서](../test-reports/completed/2026-10-01-src-clean-code-third-pass-regression.md)에 기록한다.

### FSD 클린코드 후속 인수

`rehearsals/rehearse-src-clean-code.ts`는 기존 Inbox A~D 외에 done 항목 R-1을 준비한다.
`/owner-item`에서 실제 상세 페이지를 열고 `/arm/reopen-before-once` 또는
`/arm/reopen-after-once`로 **다음 humanTransition 한 건만** 저장 전/후에 응답을 잘라 낸다.
소켓 종료에 따른 POST 재전송과 혼동하지 않도록 정상 HTTP 응답의 RSC frame을 잘라 낸다.
`/state`에서 R-1의 status·updatedAt·전이 수를 대조한다. Reopen의 Try again은 mutation을
다시 보내지 않고 최신 상태를 읽어야 하며, Evidence·Documents·History는 계속 보여야 한다.

DB 없는 실제 컴포넌트 시험은 `--ui-only`로 실행한다. `/fixture?mode=documents`는 같은 URL의 별개 보고를 추가·삭제·재정렬한다.
`/fixture?mode=item-actions`는 Verify에 멈춘 In review 항목의 상세 페이지를 쓰기 가능으로 렌더링한다.
More actions의 Send back·Put on hold·Discard가 보내는 humanTransition·discard 입력을 `window.fixture.payloads`에 기록하고
`window.fixture.finishAction("success"|"error"|"stale"|"unknown")`으로 응답을 결정한다.
`?mode=copy&autorun` 또는 Run acceptance가 전체 동작 시험 결과를 `/results`에 기록한다.
Documents의 duplicate-key 경고는 `--ui-only --fixture-development`로 별도 확인한다.
이 옵션은 fixture 브라우저 번들만 development로 바꾸며 production build 설정은 바꾸지 않는다.
실제 키보드 ArrowLeft/Right가 각 Coding client 그룹 안에서 순환하는지, Tab/Shift+Tab이
그룹을 벗어나 다음/이전 컨트롤로 이동하는지도 확인한다. 합성 KeyboardEvent만으로 판정하지 않는다.

```bash
node --import tsx scripts/rehearsals/rehearse-src-clean-code.ts --ui-only
# /finish로 앞 실행을 종료한 뒤:
node --import tsx scripts/rehearsals/rehearse-src-clean-code.ts --ui-only --fixture-development
```

브라우저 Finish는 root·보류 작업·clipboard·console 대체를 정리하고, `/finish`는
listener·자식 Next·DB fixture를 정리한다. 실제 DB 리허설은 기존처럼 fresh build와
별도의 `TEST_DATABASE_URL` 검사를 통과해야 한다. schema 이동 뒤에는 아래 fresh registry 검사도 실행한다.

```bash
npm run build
npm run test:build-output
```

`rehearsals/rehearse-account-usage-and-tokens.ts --interactive`의 `http://127.0.0.1:55477/state`는
fixture 소유자의 연결된 기기(루트 토큰)의 id·이름·연결 여부·승인 허용만 반환한다(평문·hash·세션 제외).
`/lose-next-action`으로 응답을 잃은 이름 변경·승인 허용 변경·연결 해제가 새로고침 뒤 실제 상태로 보이는지,
수동 Disconnect가 지정한 기기만 목록에서 빼는지 확인한다. 같은 이름의 다른 기기도 보존해야 한다. `/finish`로 종료한다.

### FSD 파이프라인 초안 후속 인수

`rehearsals/rehearse-src-clean-code.ts --ui-only`의 `?mode=pipeline-page`는 실제 ProjectPipelinePage를 렌더한다.
Run acceptance / `?mode=copy&autorun`은 version·plan·roster·readonly·프로젝트 identity 갱신,
version 0 기본값, pending 응답 순서·stale/unknown·이전 프로젝트의 늦은 응답을 검증한다.
같은 검사를 `--ui-only --fixture-development`에서도 실행한다. standalone rail은 유지하며 폐기된 Scout 단독 mode는 제거했다.
페이지 fixture는 query/context의 `pipeline=default`로 editor에 진입하고 종료 시 원래 URL/history를 복원한다.
추가 `ack-only` query는 복원 POST 확인 사례만 실행하며 기본 전체 suite는 모든 사례를 실행한다.
401·429·503·network/commit 후 유실·storage 실패·old flow/user/unmount·StrictMode·재진입을 검증하고
client만 remount할 때는 fake 서버의 draft와 flow key를 유지한다. Run pending은 작업별 label·모든 잠금·
성공/거부/unknown·늦은 unmount 응답을 실제 DOM에서 확인한다.
rail의 노드와 숨겨진 Read as text의 노드를 구분하며 제출 graph·expectedVersion·호출 수를 함께 본다.

실제 Next 인수는 fresh build/manifest와 검증된 TEST_DATABASE_URL의 기존 DB fixture에서 수행한다.
서버 모듈을 읽는 실제 DB 모드는 테스트 bootstrap을 포함해 실행한다:

```bash
node --import ./tests/server/register-server-only.mjs --import tsx scripts/rehearsals/rehearse-src-clean-code.ts
```

`--ui-only` 모드는 서버 서비스를 import하지 않으므로 기존 명령을 사용한다.
`/owner-pipeline`으로 동일 프로젝트의 두 탭을 열고 A 초안 → B 저장 → A의 이전 CAS로 저장 시도 순서에서
stale 응답 뒤 A의 초안이 보존되는지 확인한다. B의 저장은 version +1, A의 stale 거부와 명시적 reload는 +0이다.
`/pipeline-state`는 version/graph·legacy Scout flag와 graph-save 호출 수를 반환한다. Scout 클릭은 선행 조건이 아니다.
`/arm/pipeline-before-once`·`/arm/pipeline-after-once`는 다음 savePipeline POST 한 건의 RSC 응답만
저장 전/후에 잘라 낸다. 각각 DB version +0/+1, 명시적 Discard changes and reload는 +0이어야 한다.
최종 version·rail·Read as text 본문과 DB graph를 대조한다. Scout나 다른 Action에 fault를 적용하지 않는다.
이 시험은 원본 소스나 빌드 chunk를 계측하지 않는다.

시험 후 Finish(`/finish`)로 보류 응답·root·listener·Next 자식·fixture DB와 connection을 정리한다.
manifest 시험은 `tests/build-output/pipeline-save.test.ts`가 소유한다. graph save 1개·settings 5개(`saveProjectModelsAction` 포함)·Run 5개 등록과
폐기된 `saveAutomaticScout`·`setAutomaticPickAction`, 내부 draft 모델의 비등록을 node/edge에서 검사한다.
`npm run test:build-output`은 반드시 해당 fresh build 뒤에 실행한다.

## 프런트엔드 클린 코드 Core 검증

`src/server/pipeline/current-execution-query.test.ts`는 주입형 `loadExecutionFacts`의 프로젝트·열린 실행 격리,
legacy/slot·keyed/null-key·entry 조건과 handoff의 최신 eligible step·시간·선택 순서를 확인한다.
Board의 `activityDispatched`와 배너의 `turnDispatched`는 서로 다른 기존 표시 계약을 보존한다.
실제 adapter 연결은 `tests/server/project-page-loaders.test.ts`와
`src/fsd/widgets/turn-banner/api/turn-data.test.ts`에서 검증한다.

`scripts/checks/frontend-contract-owners.test.mjs`는 `test:scripts`와 `test:architecture`에서 설치 상수 세 개와 인수 확인 label의
공개 경로·실제 선언·소비 binding을 TypeScript AST와 symbol resolution으로 검사한다.
다른 slice의 소스 파일명을 제품 테스트에서 고정하지 않는다. import의 줄바꿈·alias·추가 binding과
공개 API 뒤 내부 이동은 허용하고, 복제·외부 재수출·wildcard·private import는 거부 fixture로 확인한다.
설치 값·다섯 Docs 본문·문구 잠금 검증은 기존 product 테스트에 유지한다.

## 문구 잠금

`docs/conventions/product-copy.md`는 "코드는 이 파일에서 나온다"고 선언하지만 강제가 없어 두 번 어긋났다 —
§13(PR #34)과 §9(2026-09-21: 문서·스킬만 고친 커밋 `a766a0e`·`6871680`이 화면 다섯 군데를 두고 갔다).
아래 시험이 그 절들을 코드에 묶는다. CI에서 `src/fsd`의 시험은 `npm run test:fsd`, `src/server`의 시험은 `npm run test:server:colocated`로 돈다.

| 잠금 | 문서의 자리 | 시험 | 묶는 대상 |
| --- | --- | --- | --- |
| §13 표의 행 | `board_transition`·`plan_submit`·`agent_next`·`backlog_add` | `src/server/mcp/tools.test.mjs` | MCP 도구 설명(글자 일치) |
| `connect-device` | §9 Connect a device | `src/fsd/features/connect-device/ui/connect-device-form.test.ts`, `src/fsd/pages/connect-device/ui/connect-device-page.test.ts` | 코드 입력·요청 확인·결과·오류 화면을 합친 렌더(`{name}`·`{OS}`·`{time}`은 값을 채워 비교), 제목 |
| `connected-devices` | §9 Connected devices | `src/fsd/pages/connected-devices/ui/connected-devices-page.test.ts` | 목록이 있는 화면과 빈 화면을 합친 렌더(열 이름·Session approvals 설명·Disconnect·빈 문장의 init 명령 Code) |
| `connected-devices-install` | §9 Connected devices (Install the plugin) | `src/fsd/pages/connected-devices/ui/connected-devices-page.test.ts` | 목록이 있는 화면과 빈 화면 각각에서 기기 목록 아래 `#install-the-plugin` 절의 글자, Claude Code·Codex 명령의 순서와 명령마다 붙은 Copy 버튼 |
| `project-created` | §10 Projects (New project 성공) | `src/fsd/features/create-project/ui/new-project-form.test.ts` | 연결 단계 세 줄의 순서와 글자 일치, init 명령 Code |
| `plugin-install-link` | §5 First run, §10 Projects | `src/fsd/widgets/turn-banner/ui/turn-banner.test.ts`, `src/fsd/features/create-project/ui/new-project-form.test.ts` | 저장소 단계(연결 전)와 새 프로젝트 단계의 링크 글자와 목적지 `/settings/devices#install-the-plugin`; 그 설치 절은 `connected-devices-install`이 검사 |
| `turn-banner-connect` | §5 First run | `src/fsd/widgets/turn-banner/model/turn.test.ts` | 서버 모델의 중립 `detail`(글자 일치) |
| `turn-banner-connect-claude`·`-codex` | §5 First run의 클라이언트 선택 | `src/fsd/widgets/turn-banner/model/setup-detail.test.ts`, `ui/turn-banner.test.ts` | 선택한 init 표시·서버 판정 불변; 브라우저 fixture가 setup/next·탭 유지·slug reset을 검증 |
| `turn-banner-watch` | §5 Next, in Claude Code | `src/fsd/widgets/turn-banner/model/turn.test.ts`, `ui/next-step.test.mjs` | `WATCH_LINE` 글자 일치·실제 본문·명령 Code·빈 상자·Copy payload |
| `turn-banner-runner`·`-reasons`·`-signin`·`-short`·`-none`·`-free` | §5 Runner line | `src/fsd/widgets/turn-banner/model/runner.test.ts`, `ui/turn-banner.test.ts`, `ui/next-step.test.mjs` | 실행기 줄 틀·정지 이유·로그온 시작 거부 이유·짧은 형태·버전 줄·Free 줄의 글자 일치(model 상수). 렌더 시험이 값을 채운 줄, host의 mono, 살아 있는 실행기의 watch 줄 숨김, Board·Inbox에만 Pause/Resume, 상주 실행기 working에만 편집 경고, 행 없음·Free에만 Free 줄을 본다 |
| `landing-demo` | §16 Landing (데모 카드) | `src/fsd/pages/landing/ui/landing-page.test.ts` | `LandingPage`의 데모 카드 제품 문장 셋과 Pro/Max 예시 설명 |
| `landing-meta` | §16 Landing (탭·검색·공유) | 같은 파일 | 문서 제목·설명(`LANDING_TITLE`·`LANDING_DESCRIPTION`, 글자 일치). 본문과 독립적으로 검사 |
| `landing-intro`·`landing-workflow` | §16 Landing (본문·흐름) | 같은 파일 | 제품 소개·설치 전제·기본 흐름과 플랜 조건, 게이트 구성 셋과 플랜 표시·인수 확인 다섯 이름·watch 설명, 로그인별 CTA·머리/꼬리 Docs 링크·설치 안내 링크 목적지 |
| `docs-meta` | §20 Docs | `src/fsd/pages/docs/ui/docs-copy.test.ts` | 다섯 페이지 제목·설명 10개 단위의 순서와 글자 일치 |
| `docs-shell` | §20 Docs (탐색·공통 버튼) | 같은 파일 | 다섯 실제 페이지 렌더의 공통 탐색·CTA·건너뛰기, 현재 항목·이전/다음 경계와 문서 금지어 검사 |
| `history-tab` | §19 History tab | `src/fsd/pages/project-history/ui/project-history-page.test.ts` | Items 빈 상태·상태별 행·펼친/빈 상세, Events key/all 빈 상태와 중간 페이지. 독립 커서·보기 전환·링크 목적지 검사 |

읽는 법과 블록 규칙(한 줄 = 한 단위, 줄바꿈 금지)은 `src/fsd/shared/lib/copy-lock.ts`와 product-copy.md 머리의
"Copy-lock blocks"에 있다. 화면 잠금은 **포함 검사**다: 블록의 모든 줄이 화면에 있는지만 본다. 그래서

- 문서만 고친 경우, 화면 문장을 고친 경우는 잡는다.
- 화면에 문서에 없는 문장을 **더한** 경우는 못 잡는다.
- 문서와 화면이 **같이 틀린** 경우는 못 잡는다 — `checks/retired-copy.test.mjs`가 그 틈을 맡는데, 옛 표현을 사람이 등록해야 안다.
- `claude`처럼 짧은 단위는 어디서든 맞으므로 지키는 힘이 없다. 지키는 것은 문장이다.

## 공개 문서 검증

공개 문서 본문은 product-copy.md §20의 예외에 따라 TSX에서 관리한다. 메타데이터와 공통 UI는 위 잠금으로,
단계·플랜·설치 명령·인수 이름은 실제 core/entity/config 값과 렌더 결과의 비교로 확인한다.
`src/fsd/pages/docs/model/docs-pages.test.ts`는 registry와 다섯 실제 정적 page.tsx의 경로 집합을 비교한다.
sitemap·robots의 반환 구조, 랜딩 라우트의 JSON-LD와 auth·GitHub action 연결, proxy의 sitemap 제외를 검사하던
`src/app/page.test.ts`·`robots.test.ts`·`sitemap.test.ts`와 `src/proxy.test.ts`는 배치 금지 위치에 있어 `ed73b529`에서
지웠고 다른 곳으로 옮기지 않았다. 지금 이 성질들은 아래 실행 서버 인수에서만 확인한다. 자동 시험을 다시 두려면
[테스트 배치 규칙](./testing/organization.md)대로 루트 `tests/` 아래 책임별 디렉터리에 둔다.

실행 서버 인수는 `HARNESS_PUBLIC_URL=https://stagekeeper.dev`로 fresh build와 start를 모두 실행한 뒤 수행한다.
다섯 페이지의 본문·h1·탐색·명령, 실제 head의 title/description/canonical/robots·공유 카드·아이콘,
파싱한 sitemap XML의 정확한 URL 여섯 개, robots 본문, JSON.parse한 랜딩 WebSite를 확인한다.
비로그인/로그인 문서 접근, 기존 private 보호·noindex, 끝 `/`의 308, 320/768/1280px·확대·라이트/다크·키보드·Copy 복구도 확인한다.
CSS·로컬 폰트·이미지의 실제 응답과 렌더를 확인하며, 미실행 환경 인수를 자동 시험 통과로 대체하지 않는다.

## 변경 전 체크리스트

- [ ] [README.md](./README.md)와 [fsd.md](./fsd.md)를 읽었다.
- [ ] Next.js 파일을 바꾸면 설치된 버전의 관련 문서를 읽었다.
- [ ] 테스트를 추가·수정·이동할 때 [작성 기준](./testing/writing.md)과 [배치 규칙](./testing/organization.md)을 읽었다.
- [ ] 새 코드의 owner layer와 slice를 한 문장으로 설명할 수 있다.
- [ ] 새 slice가 필요하지 않다면 실제 사용처에 코로케이션했다.
- [ ] DB/인증/MCP/보안 경계를 `src/fsd`에 넣지 않았다.
- [ ] 연결 방식·도구 계약처럼 **사용자에게 말해 둔 사실**을 바꾸면, 옛 방식을 말하는 표현을
  `scripts/checks/retired-copy.test.mjs`의 `RETIRED`에 더했다. product-copy.md만 고치는 커밋은 없다 — 잠금 블록을
  고치면 화면이 같은 커밋에 따라온다.

## 리뷰 체크리스트

- [ ] import가 낮은 layer로만 향한다.
- [ ] 같은 layer의 slice들이 서로 독립적이다.
- [ ] slice 외부 import가 public API를 사용한다.
- [ ] public API가 필요한 symbol만 명시적으로 export한다.
- [ ] server/client public API가 섞이지 않았다.
- [ ] 상태, schema, 테스트, loading/error UI가 변경 책임 근처에 있다.
- [ ] 테스트의 위치·보조 코드·운영 코드 의존성을 [테스트 배치 규칙](./testing/organization.md)과 대조했다.
- [ ] 추가·이동한 테스트가 실제 실행 명령의 검색 패턴에 포함되고 실행됐다.
- [ ] 추가·수정한 테스트를 [테스트 작성 규칙의 리뷰 확인](./testing/writing.md#리뷰-확인) 질문과 대조했다.
- [ ] 기존 테스트를 평가·통합·삭제한 경우 [유지보수 기준](./testing/maintenance.md)에 따라 보호하던 계약과 판단 근거를 검토했다.
- [ ] 전역 store, 공통 hook, slice·shared 추출의 책임·변경 이유·실제 소비처를
  [FSD 배치 기준](./fsd.md#코드-배치와-추출-판단)과 대조했다.
- [ ] `src/app` route가 composition 이상을 떠안지 않는다.
- [ ] `src/server`가 UI 표현이나 FSD 타입에 의존하지 않는다.
- [ ] `npm run lint`, `npm run test:architecture`, 관련 테스트가 통과한다.

## 예외 정책

영구적인 layer·의존 방향 변경은 ADR이 필요하다. 일시 예외가 불가피하면 이
문서 아래 표에 기록하고 검사기에 **파일 단위**로만 반영한다. 디렉터리 전체 또는
규칙 전체를 끄는 예외는 허용하지 않는다.

| 경로 | 예외 | 소유자 | 제거 조건 |
| --- | --- | --- | --- |
| 현재 없음 | — | — | — |

## 마이그레이션 주의

계정 사용량·토큰 관리·기기 연결은 `test:server:integration`의 account-usage/token-management/device-connect/request-rate-limit 시험으로 DB 경합·rollback·migration을 검사한다. `scripts/rehearsals/rehearse-request-rate-baseline.ts`는 fixture IO 기반 호출 가정이며 운영 peak 측정이 아니다. 최신 production build 후 `TEST_DATABASE_URL`을 지정하고 `node --import ./tests/server/register-server-only.mjs --import tsx scripts/rehearsals/rehearse-account-usage-and-tokens.ts`로 실제 Next 인증, 기기 연결(`/api/connect`·`/api/connect/receive`·`/api/device`와 `/connect`의 Server Actions), Connected devices의 Server Actions, 15개 도구 집계·SDK 제외·`/settings/usage`의 플랜별 사용량과 초기화 시각·`/billing`에서의 사용량 분리를 검증한다. `--interactive`는 loopback 테스트 로그인·응답 유실 proxy를 띄우며 `/finish`로 테스트 fixture와 서버를 정리한다. 실제 운영 DB나 세션을 사용하지 않는다.

라우트 이동은 완료되어 현재 진입점은 `src/app/`이다. 루트 `app/`을 함께 만들면
Next.js가 `src/app/`을 무시하므로 검사기가 즉시 실패시킨다.

활성 Phase 0·1 제안서에는 작성 시점의 deep import 예시가 남아 있을 수 있다.
그 제안서를 구현할 때는 이 문서가 최신 architecture source of truth이며, public
API를 추가하고 import를 정리한 뒤 진행한다. 사용자가 수정 중인 제안서 본문은
이번 작업에서 덮어쓰지 않는다.

## Acceptance failure rehearsal

`node --import ./tests/server/register-server-only.mjs --import tsx scripts/rehearsals/rehearse-acceptance-failure.ts` uses only validated `TEST_DATABASE_URL` (stagekeeper_test_*, distinct from the parent DATABASE_URL). It exercises the actual Next owner action, authentication/read-only/stale controls and lost-response recovery. After a fresh build, `--templates` checks the entire private LF bundle through a unique test Template language, authenticated HTTP and actual init-generated managed marker/report convention/hash; the DB fixture is cleaned and generated files remain in a unique Temp directory. `--interactive` serves isolated browser lifetime fixtures and the actual item page; `/finish` cleans the fixture server and users. New production code requires the additive acceptance migration before rollout; production migration/seeding/watch installation observations are separate from local checks.

## UX를 보존하는 page·pipeline 정리 검증

- `tests/server/frontend-page-data.test.ts`는 상세·Backlog loader의 전체 표시 데이터, 조회 순서, null·오류 전파와 실제 route의 guard 선행·Action bind를 확인한다. `test:server:bootstrap`이 실행한다. loader·테스트 helper의 Action/Client registry 비노출은 `tests/build-output/frontend-page-data.test.ts`가 fresh build에서 검사한다.
- `tests/server/integration/frontend-page-data.test.ts`는 `test:server:integration`의 격리 PostgreSQL에서 실제 loader와 배너를 실행한다. 다른 fixture project의 데이터 격리, removed/edit·assignment·history·acceptance 전달, 초기 가상 Default의 무생성, 조회 전후 업무 행 불변을 검사하고 자기 사용자·연결을 정리한다. PipelineRule snapshot은 복합키 projectId/type으로 정렬한다.
- `scripts/checks/frontend-ux-boundaries.test.mjs`는 `test:architecture`·`test:scripts`에서 새 서버 public API와 route의 책임 이동, 미사용 표시 props 제거, 다섯 설정 Action 보존, 테스트 router unit의 운영 graph 비유입과 배너 존재 확인을 검사한다.
- `src/fsd/shared/lib/testing`은 13개 정적 UI 테스트의 AppRouterContext만 제공하는 테스트 전용 unit이다. 운영 코드에서 import하거나 제품 barrel로 재수출하지 않는다. pathname/search params와 각 화면 assertion은 원래 테스트가 소유한다.

현재 화면의 브라우저 검증은 `tests/server/fixtures/frontend-ux-browser.tsx`와 `frontend-ux-acceptance.ts`가 소유한다.
기존 `src-clean-code-browser.tsx`가 `ux-pipeline`·`ux-rail` mode와 `ux-only` query를 연결한다.
내부 PipelineRail은 기존 entry의 참조를 fixture prop으로 전달하며 새 테스트 파일에 비공개 FSD import를 추가하지 않는다.

```bash
node --import tsx scripts/rehearsals/rehearse-src-clean-code.ts --ui-only
node --import tsx scripts/rehearsals/rehearse-src-clean-code.ts --ui-only --fixture-development
```

두 명령은 하나씩 실행한다. `http://127.0.0.1:55452/fixture?mode=ux-pipeline&ux-only&autorun`을 열면
새 16개 사례만 실행하고 `/results`에 case/expected/observed/Pass-or-Fail을 기록한다. Run acceptance로 재실행할 수 있고
Finish 또는 `/finish`로 서버를 종료한다. 이전 suite는 기본 query에서 유지하며 그 결과와 합산하지 않는다.

이 fixture는 실제 component·DOM·제어 가능한 Action을 사용한다. catalog·rules·참조 details/정체성·오류·readonly,
충돌 ref와 scrollIntoView 인자, 네 저장 결과, 미저장 이동·뒤로가기, 이전 project/해제된 component의 늦은 응답,
Run 시작·중지·승인의 현재 pending·unknown 복구를 확인한다. 각 사례의 root·보류 Promise·history·전역 관찰을 정리한다.
CSS 없는 fixture의 callback/activeElement 결과는 실제 배치·가로 이동·Next transport의 증거가 아니다.

실제 CSS·font·본문·키보드·포커스·스크롤 비교는 fresh production build와 검증된 TEST_DATABASE_URL에서
기존 `rehearse-src-clean-code.ts`의 `/owner`, `/owner-item`, `/owner-pipeline` 및 같은 project의 Backlog 화면을 사용한다.
테스트가 소유한 업무 입력과 이력 시각을 고정하고, 생성 ID는 원본과 표시 대응을 별도로 확인한다.
운영 DB·세션·실제 runner를 사용하지 않으며 `/finish` 후 자기 fixture와 Next child의 종료를 확인한다.

## 템플릿 release 기반 검증

`src/server/templates/release-preparation.test.ts`는 canonical identity와
설치 표면/언어 규칙을, `scripts/templates/template-release-cli.test.ts`는
CLI의 사전 거부, Windows 거부와 명시적 연결 대상 검증을 확인한다. 실제 Windows 프로세스의 거부
시험은 Windows에서만, 비공개 profile 시험은 Windows 밖에서만 돈다.
`tests/server/integration/template-release.test.ts`는 안전 검사를 통과한
TEST_DATABASE_URL 안에 고유 schema를 만들고 전체 migration을 적용한다.
각 Prisma adapter와 raw SQL 연결의 schema를 함께 지정하고 확인하며,
시험 후 연결을 닫고 자신이 만든 schema만 제거한다.
seal·중복 등록·rollback·CAS·pin 보호의 통과는 전체 전환 인수를 대신하지 않는다.

`template-execution.test.ts`와 `template-bootstrap.test.ts`도 같은 고유 schema 방식으로
실행 고정·호환성·기존 증거와 receipt 전환을 검사한다. `test:template-release`는
`HARNESS_RELEASE_SOURCE`와 선택적인 `HARNESS_RELEASE_COMMIT`으로 private corpus를
읽고 양 client·세 plan·완전한 언어마다 실제 HTTP init과 ready hash를 확인한다.
입력 없는 일반 환경에서는 이 private 시험만 skip이며 운영 인수로 세지 않는다.
`template-release.yml`은 정확한 source SHA를 필수로 제공한다. 기존 private repo의
legacy suite를 수정하거나 실행한 것으로 표시하지 않는다.

`harness-released-init-readers.test.mjs`는 실제 출시 0.5.33의 정확한 commit을 추출해
ready/pending lock v2 거부와 파일 보존을 검사한다. 다른 출시판과 native hook 호스트
지원은 자동으로 인증되지 않는다. `check`, `windows-role-runtime`, `macos-runtime-contracts`의
STAGEKEEPER_RELEASED_READERS=required는 해당 Git 이력이 없을 때 검사를 실패시킨다.

운영 profile·유지보수 evidence·snapshot·environment 설정은
[template-releases.md](./template-releases.md)를 따른다.

Shadow mode only: the new [screen verdict signal](../proposals/active/2026-12-18-shadow-screen-verdict.md) is distinct from required CI and the legacy screen-attachment status.

## 로컬 운영 관측

`STAGEKEEPER_LOCAL_OPERATIONS=1`, `ADMIN_REALM=local`, 명시적 HTTP 루프백의
`ADMIN_SERVICE_ORIGIN`과 쿼리·조각 없는 합성 루프백 PostgreSQL의 `DATABASE_URL`을 설정한다.
Next 서버와 클라이언트의 접속 주소는 같은 origin을 사용한다. 응답 후 요청을 집계하고, 자동 판정은
프로세스와 대상 DB마다 분 단위로 합친다. 어드민 없이 같은 설정에서 `npm run ops:check:local`로
즉시 점검할 수 있다. 판정 종료점은 현재 시각에서 1분을 뺀 5분 정렬 경계다. 점검 한 번에 발령이
확인된 복구 건과 미전달 발령을 합해 최대 50건 시도한다. `batchFull`은 상한까지 시도한 상태이며,
전달 실패는 종료 코드와 실패 건수로 보고된다. 명령을 반복하면 미전달 건을 이어서 처리한다.

`node --import tsx --test src/server/operations/*.test.ts`로 분류, 응답 보존, 자동 점검의 분 경계와 재시도를 확인한다.
검증한 `TEST_DATABASE_URL`에서
`node --import ./tests/server/register-server-only.mjs --import tsx --test tests/server/integration/operations.test.ts`를
실행하면 자기 격리 schema에서 집계, 경보, 복구, 재전달과 만료를 검산한다.
