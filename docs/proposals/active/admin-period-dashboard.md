---
status: "pending"
stage: "approved"
proposal-size: "standard"
created-at: "2026-12-13"
approved-by: "repository owner"
approved-at: "2026-12-13"
approval-scope: "마지막 어드민 업무 화면의 요약 API와 시험. 자율 개발 지시에 따른 로컬 구현·합성 검증으로 한정한다. 운영 데이터, 회원별 조회나 권한 확대, 실제 배포와 외부 게시 제외"
completed-at: null
verification-summary: null
owners: ["Sangeok"]
related: ["./admin-usage-analytics.md", "./admin-pipeline-read.md", "./admin-billing-evidence.md", "./admin-service-operations.md"]
---

# 대시보드의 기간·권한별 요약

## Summary

승인된 분석 집합의 첫 실행률과 현재 보유 현황, 추가로 허용된 기간 집계만 같은 시점에서 제공한다.

## Goal

종합 화면에서 기간의 변화와 조회 시점의 현황을 구분하고 같은 조건의 상세 화면으로 진입할 수 있게 한다. 요약과 상세에 다른 분모가 사용되는 문제를 예방한다.

## Proposal Size

standard. 기존 관리자 경로에 신규 서명 경로와 권한 조합, 기간 비교를 추가한다.

## Current State

[사용·프로젝트 분석](admin-usage-analytics.md), [실행 결과](admin-pipeline-read.md), [결제 집계](admin-billing-evidence.md), [운영](admin-service-operations.md)은 각자의 시각·기간·제외 규칙을 적용한다. 이를 요약하는 전용 호출이 없으며 관리자 권한이 서로 다르다.

## Scope

`src/server/admin` 내부와 고정 버전 경로, 통합 시험 및 필수 경계 등록에 한정한다. 실제 웹 수집·외부 결제 연동·사용자 검색·승인 업무·원문 반환, 새 DB 구조나 보존 정책 변경은 제외한다.

## Proposal

[ADR 0028](../../ADR/0028-period-dashboard.md)의 조회 권한과 같은 시점 계산을 적용한다. 회원과 개별 작업을 열기 위한 참조, 서명 키나 운영자 정보는 수치 응답에 포함하지 않는다.

### 종합 대시보드 조회 계약

경로는 본체 `POST /api/admin/v1/metrics/dashboard`와 어드민 `POST /api/metrics/dashboard`다. 기존 서비스 서명, 관리 세션과 감사, 요청 8,192바이트, 호출 제한·취소와 캐시 금지를 유지한다. 대시보드에서 호출하는 업무 API는 하나다. 회원 검색이나 여러 영역의 상세 API를 브라우저에서 동시에 호출하지 않는다.

**입력**　필수 세 값 `from`, `until`, `compare`만 받는다. 날짜는 실제 1~9999년의 네 자리 연도 ISO 날짜다. 한국 날짜의 시작 포함·끝 제외로 1~90일, 마지막 포함 날짜는 오늘 이하다. 유효하지 않은 달력·기간·형식·알 수 없는 키·직접 지정한 회원, 탭·역할·시각·임의 비교 날짜는 400이다. `compare`는 `previous`, `month`, `none` 중 하나다.

**접근과 격리**　인증이 없으면 401, 분석 권한이 없으면 본체는 403이다. 분석 권한 `analytics.read`가 필수다. 같은 운영자에게 `pipelines.metrics`, `billing.metrics`, `operations.read`가 있을 때에만 해당 집계를 계산하고 필드를 보낸다. 누락한 권한에는 null, 0, 활성 표시나 메타데이터도 주지 않는다. 공지·설정 및 회원별 결제 등의 권한을 대신 쓸 수 없다. 관리 화면 서버는 세션으로 읽은 최신 접근과 역할별 응답의 필드 일치를 검증한다. 권한 회수·세션 교체와 불일치 시 본문을 전달하지 않고 화면에서 이전 자료를 폐기한다. 본체는 기존 `allowFixedSyntheticMetricsIn`으로 확인된 합성 환경에서만 자료를 열며 그 밖의 인증된 분석 요청은 전체 보류다. 기존 관리자·제외 계정 처리, 유효하지 않은 제외 설정의 거부를 적용한다.

**계산**　DB가 확인한 단일 `asOf`와 읽기 스냅샷을 사용한다. 기본 응답은 `version: 1`, `timezone: "Asia/Seoul"`, ISO UTC `asOf`, `from`, `until`, `compare`, `comparison`, `state`, `data`다. 요청과 정확히 일치해야 한다. 같은 집합에서 현재와 과거를 다시 계산한다. 이전 자료를 개인 단위로 적재하지 않는다. 모든 수와 금액은 안전한 0 이상 정수이고 차이는 부호가 있을 수 있다.

| 비교 상태 | 판정 순서와 형태 |
| --- | --- |
| `{state:"off"}` | 비교 끄기를 선택했다. |
| `{state:"partial"}` | 그 밖에 마지막 포함일이 한국의 오늘이면 집계 중으로 표시하고 비교하지 않는다. |
| `{state:"unaligned"}` | 대상 날짜가 범위 밖이거나 전월에 같은 날짜가 없거나 두 구간의 일수가 다르거나 서로 겹친다. |
| `{state:"available",from,until}` | 직전은 바로 앞의 같은 일수다. 전월은 시작일과 마지막 포함일 각각을 한 달 앞선 같은 일자로 옮긴 뒤 마지막 날에 하루를 더한다. 두 날짜가 실제로 존재하고 원래와 길이가 같으며 이전 종료 제외일이 현재 시작일 이하여야 한다. |

완결한 12월 1~7일의 직전은 11월 24~30일, 전월은 11월 1~7일이다. 3월 31일의 전월은 유효하지 않으며 2월 말일로 보정하지 않는다. 1월은 전년 12월을 사용한다. `available`일 때에만 아래의 `previous`를 제공하고 다른 경우는 명시적 null이다. 유효하지 않은 날짜를 연산 중 잘라서 연도나 월을 바꾸지 않는다.

**본문**　권한 없는 필드는 응답에 없다. 전체 보류는 `state: withheld, data: null`이다. 허용한 경우 `data`는 아래의 고정된 부분만 포함한다. 조회한 기간에 활동이 없는 `empty`도 현재 수치·기준·일자별 0을 포함한다. 조회 오류와 감사 저장 실패는 정제된 본문 없는 실패로 처리하며 성공인 0건으로 바꾸지 않는다.

| 경로 | 필수 내용과 교차 검증 |
| --- | --- |
| `data.analytics` | 항상 `population: "retained_accounts"`, `period`, `previous`, `current`, `active`, `daily`다. 합성 독립 데모에서만 별도 전환 예시와 회원 기반 보유량을 표시 문구로 구분한다. |
| `analytics.period`와 유효한 `previous` | `signups, registered, connected, registeredAccounts, activation`. signups는 기간 가입 계정, registered는 기간에 등록한 프로젝트 수다. connected와 registeredAccounts는 가입 후 168시간 관찰이 완료된 계정 중 그 안에서 연결 수령 또는 프로젝트 등록이 확인된 수이며 각각 eligible 이하다. 선후 관계를 강제하지 않는다. |
| `activation` | `eligible, activated, observing, rate`. signups는 eligible과 observing의 합이다. activated는 eligible 이하다. rate는 eligible이 양수일 때 그 비율이며 아니면 null이다. 수치 검증의 허용 오차는 1e-9다. `readUsageActivationIn`의 가입·제외·귀속·경계 판정을 재사용한다. |
| `analytics.current` | `accounts, free, pro, max, deviceAccounts, projects`. 제외 후 조회 시각까지 현재 계정과 프로젝트를 센다. 현재 적용 플랜은 기존 normalizedPlanSql과 일치하며 세 플랜의 합은 accounts다. 조회 시각까지 생성돼 폐기되지 않고 만료 전인 상위 자격이 하나 이상인 회원 수가 deviceAccounts다. 회원당 최대 한 번, accounts 이하다. |
| `analytics.active` | `through, dau`. 분석과 동일하게 조회 종료 제외일과 오늘 중 빠른 날짜의 전날까지 완결된 직접 활동 수다. 현재 기간 전체의 합과 구별한다. |
| `analytics.daily` | 한국 날짜별 `day, signups, registered`를 빈 날 포함 오름차순으로 반환한다. 시작부터 마지막 포함 날짜까지 누락·중복이 없어야 하며 합은 위 기간 값과 각각 일치한다. |
| `data.pipelines` | 해당 역할에만 `period, previous, current, daily`다. period와 유효한 previous는 `started, ended, completed, eligible, confirmed`다. 배정 후 작업의 기간 시작 수와 종료 수, 정상 완료와 인수 대상 및 보고 확인은 기존 실행 품질 판정과 일치한다. `confirmed ≤ eligible ≤ completed ≤ ended`다. current는 `gate, held`이며 승인 대기는 배정 전과 작업을 포함한다. daily는 빈 날을 포함한 `day, started, ended, completed`이고 합계와 날짜를 확인한다. |
| `data.billing` | 해당 역할에만 `state, coverage, data`다. coverage는 기존 결제 집계의 `accounts, covered, stale, oldestAt, latestAt`이다. 확인되지 않은 자료나 36시간을 넘긴 동기화 등으로 기존 결제 집계가 보류하면 `state: withheld, data: null`이다. 확인된 기간 결제 활동에 따라 기존 `ready` 또는 `empty`를 유지한다. |
| `billing.data` | `currency: "USD"`, `period: {paidCents,refundedCents,payments,refunds}`, `current: {paidAccounts,arrCents}`다. 순결제는 기간 결제액에서 확정 환불액을 뺀다. 월 환산은 기존 결제 화면과 같이 전체 연 환산 센트 합계를 12로 나눈 값이다. 현재 계약과 확인 가능한 결제 원장의 범위가 선택 기간마다 달라질 수 있어 이전 금액은 비교하지 않는다. |
| `data.operations` | 해당 역할에만 `source: {enabled,firstAt,lastAt}, period: {requests,errors}, current: {openCount,evaluatedAt,lagMinutes}`다. API·MCP 요청 합과 서버 오류·예외 건수만 사용한다. errors는 requests 이하다. 현재 미해결 건수, 마지막 점검과 분 지연은 기존 집계와 같다. 점검 두 값은 기록이 없을 때 모두 null이다. 자료가 없으면 관측 날짜도 모두 null이다. 전체 기간의 수집 여부를 단정하지 않고 전기와 비교하지 않는다. |

전체 `ready`는 기간 가입·등록·파이프라인 시작 또는 종료·결제 ready·운영 요청 중 허용된 값이 하나라도 있을 때다. 이외에는 `empty`다. 현재 보유량, 과거 비교값과 시점 값은 이 조건에 넣지 않는다. 많은 항목이 다른 분모를 사용하므로 회원별 자료나 서로 다른 집합을 더하지 않는다. 기존 로컬 전환·결제·운영 기준과 합성 원장을 대조한다. 이전 서비스 버전에 기능이 없으면 404·계약 불일치를 구분해 화면에서 조회 불가와 재시도를 안내한다. 인증·캐시·감사 규칙을 건너뛰는 우회 경로는 두지 않는다.

## Affected Files

`src/server/admin/handler.ts`의 고정 경로, 해당 모듈의 집계·시각·비교 판정, 고정 경로에 필요한 기존 모듈과 직접 단위·통합 시험만 다룬다. 기존 분석·실행·결제·운영 계약은 유지한다. 공유할 질문을 위한 내부 조회 함수와 제외·기간 판정은 재사용한다.

## Safety Analysis

서명과 실제 관리 세션, 최신 역할과 격리 환경을 모두 확인한다. 한 번의 응답 안에서 권한 밖 집계를 실행하지 않는다. 회원과 작업 참조·원문, 임의 쿼리·주소와 필드, 사용자별 자료의 반환을 금지한다. 업무 조회와 감사는 같은 트랜잭션이다. 특정 승인 업무나 장기 캐시를 만들지 않는다.

## Approval

상단 승인 범위로 수행한다. 실운영 역할·계정·실제 사용자 및 원격 인프라는 별도로 결정한다.

## Execution Plan

1. 기간 검증과 비교 계산, 기존 접근 등록과 거부 규칙을 대조한다.
2. 격리 집계에서 분석 절차와 추가 권한별 수치, 과거 비교·현재값을 분리한다.
3. 단위와 PostgreSQL에서 기존 조회·분모, 원장과 감사, 오류·역할·시점 경계 및 읽기 비용을 확인한다.
4. 별도 어드민 화면에 연결해 의미와 수치를 다시 대조한다.

## Verification Plan

- 격리된 A~M 표본에서 4/8·관찰 중 2명, 0/4, 관찰 중·대상 가입 없음, 자동 실행·중복·미배정·내부 제외를 비교한다. 승인된 합성 시각은 테스트 내부에서만 다루고 외부 요청에서 시간이나 계정을 받지 않는다.
- 1일·7일·전월 같은 날짜·윤일·연말·넘친 날짜·진행 중·90일과 초과, 집계 오류와 보류·빈 결과, 실제 합계·기간별 분모와 데이터 갱신을 비교한다.
- 단독·복합 역할의 필드, 미권한 거부, 감사 저장 실패와 기존 원장 불변, 세션 폐기, 시험 원문과 식별값 비노출을 확인한다. 시간과 실행 성능, 회귀는 다음 인수로 연결한다.

## Verification Results

본체 `ec4d595e`에서 이어진 로컬 변경으로 승인 표본 4/8, 직전 1/4, 관찰 중 2명과 삭제 후 3/7을 검산했다. 여덟 가지 추가 권한 조합, 같은 시각의 기존 상세, 지연 반영·감사 실패·역할 회수·미측정과 중단을 대조했다. 새 통합 사례 5건을 포함한 선별 33건과 전체 PostgreSQL 314건, 서버 811건이 통과했다. 아키텍처 734건 통과, 환경에 따른 7건 제외다. 이력 53건과 테이블 60개의 행 수 및 지문이 유지됐다. 첫 사본의 전체 네트워크 금지로 빌드 워커가 로컬 포트를 사용하지 못했다. 내부 루프백을 허용한 일반 연동 사본의 기본 프로덕션 빌드와 라우트 확인이 통과했다. 실행 입력 1,510개가 전후 일치했다. 실제 외부 배포는 하지 않았다.

[같은 두 계정과 대량 조회](admin-local-acceptance.md#verification-results)에서 신규 보고의 인수 확인 1/1과 미연결 0/1, 기간 합계 1/2를 확인했다. 일반 합성 DB의 기존 자료를 비교하고 55번째 이력의 비소유 실행 역할에서 새 본체와 이전 본체의 서명 대시보드가 일치했다. 기존 API·진단·근거 조회는 200, 허용하지 않은 조합은 400, 분석 없는 요청은 403이었다. 부하용 전용 원장의 90일·직전 비교는 어드민 경유 20회 p95 253.52ms였다. 운영 배포와 외부 부하·자격 검증은 별도다.

## Risks and Rollback

여러 집계를 한 번에 수행하므로 중복 쿼리를 피하고 일반 제품의 지연·거부를 측정한다. 실패하면 신규 요약 요청과 연결만 중단해 이전의 각 집계로 돌아간다. 기존 API 응답과 DB 원장을 유지한다.

## Completion or Closure Notes

로컬 검증과 배포·운영 공개를 구분한다.

## Review Checklist

- [x] 역할·필드·기간과 기존 합계 확인
- [x] 입력 오류·거부·원문·감사·회귀 확인
- [x] 동결본과 어드민 연결, 미검증한 범위 기록
