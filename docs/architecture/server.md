# 서버 모듈 경계

## 현행 계약

`src/server`는 backend application service다. 프런트엔드 FSD layer를 적용하지 않으며,
웹·서버의 순수 공유 정책은 `packages/app-core`, 플러그인에도 제공하는 계약은 `packages/shared`,
HTTP·Action 조합은 기존 Next/FSD adapter가 소유한다. GitHub API·연결·credential 수명주기는
기존 `src/server/github`가 소유한다.
배경과 대안은 [ADR-0003](../ADR/0003-server-module-boundaries.md)에 기록한다.

## 소유권과 의존 방향

모듈은 DB 테이블의 독점 소유자가 아니다. 연결 해제와 가용성 원장, 실행 생성과
사용량 증가처럼 원자성이 필요한 쓰기는 기존 transaction 경계에 함께 둔다.

| 모듈 | 소유 책임 | 참조 가능한 다른 모듈 |
| --- | --- | --- |
| admin | 운영자 인증·세션·감사, 지정 운영 최고 관리자와 격리 운영자 설정·보호 변경, 회원 요약·주요 단계와 소유 프로젝트·실행 조회, 권한별 집계·운영 신호·지원 조치와 정리 | usage, projects, pipeline, runners, operations, account |
| github | 선택형 저장소 목록·승인·credential 수명주기 | 없음 |
| billing | Polar 결제 설정·구독 맞추기·웹훅·결제 화면과 포털 주소·첫 결제 초기화권 지급, 합성 결제 자료 대조 | projects |
| account | 계정 삭제·회원 및 프로젝트 감사 연결 정리, 삭제 기록과 그 보관 기한 | github, billing, projects |
| projects | 접근·등록·가용성·연결·워크스페이스 | 없음 |
| tokens | 조회·이름·승인 허용·실행기 위임 자격 발급·기기 연결 요청·최근 사용 기록 | projects |
| measurement | 합성 환경의 익명 웹 일별 합계와 회원의 백로그 수정 근거 | 없음 |
| operations | 합성 루프백 요청의 분별 합계와 장애 판정, DB의 시험 수신함, 고객용 안내와 표시 설정 읽기 | 없음 |
| usage | 실행 사용량·초기화권 보유량과 사용·운영자 지급·요청 예산 | projects |
| templates | 단계 파서·번들·런북 판정 | projects |
| pipeline | 보드·게이트·실행·정의·설정 | projects, usage, templates |
| agents | 단계 커서·결과·원장 | projects, usage, templates, pipeline |
| auth | 웹 세션·guard | projects |
| runners | 실행기 lease·상태·일시 정지 | projects |
| rest | REST scope·입력·HTTP 응답 | projects, tokens, usage, templates, runners |
| mcp | 도구·인증·서비스 조립·응답 | projects, tokens, usage, templates, agents, pipeline, operations |

타입 참조도 이 방향을 따른다. 루트 기반 파일은 `db.ts`, `database-clock.ts`,
`public-url.ts`, `result.ts`이며 기능 모듈을 참조하지 않는다. 서버는 FSD를 참조하지 않는다.

## 공개 진입점

- `api.ts`: DB 주입형 함수·factory·파서. DB singleton, 인증 초기화, runtime API,
  `server-only` 표식 파일을 직접 또는 간접으로 읽지 않는다.
- `api.server.ts`: `server-only`가 있는 실제 연결 바인딩. 새 Server Action을 만들지 않는다.
- `contracts.ts`: 모듈 밖에서 필요한 타입만 명시적으로 선언·재수출한다.
- `auth/index.ts`, `auth/guard.ts`, `auth/config.base.ts`는 기존 공개 경로다.
  `auth/config.ts`는 내부이며 ambient declaration은 기존 위치에 둔다.

제품 소비자가 쓰는 symbol만 공개한다. 테스트를 위해 API를 넓히지 않으며 `export *`와
`export type *`를 금지한다. 내부는 상대 경로로 구현을 읽고 자기 집계 API를 거치지 않는다.
직접 타입을 정의한 자기 contracts는 읽을 수 있다. auth의 구현 조립은 정확히
`guard.ts → index.ts`, `config.ts → config.base.ts` 두 내부 공개 간선만 허용한다.

다른 모듈의 runtime API는 아래 연결 조립부만 읽는다.

- rest: `api.server.ts`, `templates.ts`, `runbook.ts`, `project-identity.ts`, `project-registration.ts`, `runner.ts`
- mcp: `api.server.ts`, `deps.ts`, `owner-deps.ts`
- auth: `index.ts`, `guard.ts`, `config.ts`
- account: `api.server.ts`
- billing: `api.server.ts`
- Next 진입점과 기존 FSD 서버 adapter

시험·리허설은 공개 진입점과 아래 내부 참조 목록을 따른다. 운영·seed 스크립트는 제품 소비자다.

## 공개 symbol과 제품 소비자

파이프라인의 직접 실행과 현재 실행/과거 실행의 저장 계약은 [pipeline-execution.md](./pipeline-execution.md)를 따른다.
`pipeline/api.ts`의 `preparePipelineRun`은 `run-request`가 소유하고 edit-pipeline 서버 Action이 사용한다.
실행 생성은 기존 `createBoardService`의 `startPipeline`이며 동일한 소유권·프로젝트 쓰기 transaction 경계를 사용한다.
`pipeline/api.ts`의 `assignmentContext`, `startProjectWork`, `stopProjectWork`, `approveWorkGate`는
`work-run.ts`가 소유한다. MCP 조립부가 선택 문맥을 조회하고 edit-pipeline의 서버 Action이
프로젝트 실행을 시작·중지·승인한다. `headFor`는 프로젝트 실행을 생성·전진하므로 읽기 전용 조회가 아니다.

다음은 현재 공개 계약이다. 구현 소유자와 실제 제품 소비자를 함께 기록한다.

선택형 GitHub 목록의 운영 경계는 [ADR-0006](../ADR/0006-optional-github-repository-list.md)를 따른다.

| 공개 import 경로 | symbol | 구현 소유자와 제품 소비자 |
| --- | --- | --- |
| `admin/api.server.ts` | `handleAdmin` | [운영자 인증·회원 조회](../ADR/0031-operator-read-api.md)의 전용 경로. 본체에서 환경별 검증키, 현재 운영자와 권한, 사유, 감사 저장을 확인한다. 설정 누락 시 기본 거부한다. `settings/operators`는 `operators.manage`, `settings/audit`와 `settings/retention`은 `audit.read`를 요구한다. `operations/notices`와 `operations/settings`는 고정 격리에서 `operations.notices`와 `operations.settings` 각각을 검사한다. 명시적으로 선택한 운영 최고 관리자만 실제 서비스의 기존 전체 22개 권한을 열고, 기존 고정 격리 역할과 다른 운영자의 OTP 경계를 유지한다. 운영 최고 관리자 세션은 모드·대상·버전·서명 검증키 환경에 묶고 인증 시와 요청마다 등록 상태·권한·제한 및 실제 DB 이름을 확인한다. `operations.read`는 집계만 허용한다. `members/controls`, `members/history`는 회원 조회에 조치 또는 이력 권한을 더한 경우에만 제공한다. `changes/*`는 [담당 업무와 대상별 권한](../ADR/0024-member-access-and-plan.md)을 요구하며 [보호된 변경](../proposals/active/admin-protected-changes.md)의 고정 루프백 환경을 검증한다. 변경 적용은 로그인과 인증 단계·시도 한도를 공유한다. 지정 최고 관리자 GitHub 모드만 OTP 없는 명시 확인을 허용하며 대상·업무 결과·감사를 한 트랜잭션에서 확정한다. 개별 `members/project`의 실행기·파이프라인 자동화 일시정지 상태와 `project_*` 보호 변경은 최고 관리자 전용이다. 프로젝트의 소유자·연결·가용성·제한·버전을 확인하고 두 설정의 기존 쓰기 경계를 사용한다. 회원 프로젝트 요약 외 개별 조회에는 `projects.read`와 회원별 소유 확인이 필요하다. `POST /api/admin/v1/members/runs`는 기존 개별 프로젝트 권한에 `members.milestones`, `pipelines.read`와 허용된 조회 사유를 추가로 요구한다. 기간별 `metrics/pipelines`는 `pipelines.metrics`로, `metrics/analytics`와 `metrics/projects`는 `analytics.read`로 [격리 집계](../ADR/0032-isolated-usage-measurement.md)를 조회한다. `metrics/dashboard`는 `analytics.read`를 기본으로 [승인된 종합 집계](../ADR/0028-period-dashboard.md)를 제공하며 `pipelines.metrics`, `billing.metrics`, `operations.read`마다 허용된 영역만 같은 DB 읽기 스냅샷에서 읽는다. 개별 조회 권한으로 확대하지 않는다. `metrics/billing`은 `billing.metrics`를, `members/billing`은 `members.list`, `members.read`, `members.billing`과 구조화된 조회 사유를 요구한다. 두 결제 경로는 실제 DB 이름이 일치한 고정 합성 대상 또는 운영 최고 관리자에서 [결제 관측 근거](../ADR/0033-billing-observation.md)를 읽는다. |
| `admin/api.ts` | `runLocalRetention` | [격리 계정 처리](../ADR/0025-restricted-account-and-erasure.md)와 감사·승인 보관 상태를 조회한다. 별도 스위치와 옵션이 있는 시험용 단발 명령에서만 기한이 지난 대상을 정리한다. 90일을 넘긴 [안내](../ADR/0026-local-service-guidance.md)는 CLI에서만 별도 건수로 확인한다. |
| `admin/api.ts` | `firstOperatorTarget`, `parseFirstOperatorArgs`, `runLocalFirstOperator` | 최초 운영자 전용 로컬 CLI의 미리보기·비활성 등록·OTP 준비 후 활성화·세션 전체 회수. 지정 합성 ID와 시험 DB, 연결된 DB의 실제 이름·주소·포트·역할을 대조하며 기존 운영자 잠금에서 예상 버전과 도구 자체 감사 근거를 검증한다. 서버 주입형 실행 외에 웹 진입점은 없다. |
| `admin/api.ts` | `ownerRegistrationTarget`, `parseOwnerRegistrationArgs`, `runOwnerRegistration` | 지정 운영 최고 관리자 전용 CLI의 미리보기·비활성 등록·활성화·인증 모드 회전·회수. 대상·확인·예상 버전·설정의 DB 이름 및 접속 역할을 확인하고 운영자 잠금에서 권한·세션·감사를 원자적으로 처리한다. |
| `measurement/api.server.ts` | `handleUsageEvent`, `localUsageEnabled`, `recordBacklogEdit` | 익명 수집 route와 웹 계측, 성공한 소유자 백로그 수정의 하루 첫 근거 저장. 지정 루프백 합성 환경에서만 활성화되며 관측 실패가 본래 작업에 전파되지 않는다. |
| `operations/api.ts` | `markMcpOutcome`, `localOperationsEnabled` | MCP 도구 결과의 요청별 표식과 운영자 조회의 정적 활성 조건. DB와 서버 초기화를 불러오지 않는다. |
| `operations/api.ts` | `guidanceSwitch`, `isServiceDisplayValue`, `isServiceNoticeText`, `overlappingNoticeSurfaces`, `readServiceDisplaySettingIn`, `serviceNoticeStateAt`, `serviceNoticeWindow` | [공지와 표시 설정](../ADR/0026-local-service-guidance.md)의 환경·텍스트·실제 시각·수동 종료·충돌 대상·설정값 규칙을 승인과 표시에 공통 적용한다. |
| `operations/contracts.ts` | `GuidanceSurface`, `ServiceNoticeKind`, `ServiceNoticeSurface`, `ServiceNoticeClosure`, `ServiceNoticeState`, `MaintenanceLead`, `ProjectGuide`, `ServiceDisplaySettingKey`, `ServiceDisplaySettingValue`, `ServiceDisplaySettingValues`, `ServiceDisplaySettingView` | 서비스 안내와 표시 설정의 타입만 제공한다. |
| `operations/api.server.ts` | `serviceGuidanceEnabled`, `serviceGuidanceResponse` | Projects·Connected devices의 전용 표시와 `GET /api/service-guidance`. 스위치, 실제 DB·Host, 회원 버전과 제한 여부를 대조하고 시각과 현재 화면에서 노출 가능한 정보만 반환한다. |
| `operations/api.server.ts` | `observeOperation`, `checkLocalOperations`, `OperationArea` | 지정 API Route Handler는 응답 뒤 합계와 판정을 남긴다. 단발 CLI는 같은 판정과 시험 수신을 독립 실행한다. |
| `github/api.ts` | `browserCookie` | `browser-cookie`; 사이트 주소에 맞는 저장소 연결 cookie 이름과 secure 여부. GitHub Route Handler와 create-project adapter가 함께 쓴다 |
| `github/api.server.ts` | `listPublicRepos`, `loadRepositoryConnection`, `startRepositoryConnection`, `completeRepositoryAuthorization`, `completeRepositoryInstallation`, `loadConnectionDraft`, `acknowledgeConnectionDraft`, `cancelRepositoryConnection`, `disconnectRepositoryList`, `listAuthorizedRepositories`, `validateRepositorySelection`, `handleGitHubWebhook`, `maintainGitHubConnections`, `endRepositoryConnection` | github 내부의 주입형 서비스·provider·vault·DB 바인딩; Next 진입점·create-project adapter·운영 maintenance 명령. `endRepositoryConnection`은 계정 삭제(`account/api.server.ts`)가 저장소 연결을 멈추고 토큰을 폐기할 때 쓴다 |
| `account/api.server.ts` | `deleteUserAccount`, `purgeAccountDeletionRecords` | `deletion`; 계정 삭제 서버 Action(`features/delete-account`)·운영자 명령 `scripts/delete-account.ts`·하루 정리 route(`/api/cron/github-maintenance`). 먼저 `billing`의 `endPolarCustomer`로 Polar 구독을 끝내고, 실패하면 아무것도 지우지 않는다. 삭제 기록과 `User` 삭제, 회원·프로젝트를 참조하던 감사 연결 제거는 같은 트랜잭션이다. |
| `account/api.ts` | `deleteAccountIn`, `deletionSecret`, `purgeDeletionRecords`, `DELETION_RECORD_RETENTION_MS` | 외부 처리가 필요한 계정에 대한 지원 삭제는 차단한다. 독립 요청 확인을 거친 합성 회원의 최종 DB 처리와 단발 정리에만 주입한다. 회원행을 먼저 잠그고 쓰기·승인·처리 결과를 같이 확정한다. |
| `billing/api.server.ts` | `billingView`, `checkoutOpenedOn`, `syncUserSubscription`, `startCheckout`, `openPortal`, `handlePolarWebhook`, `endPolarCustomer`, `reconcilePolarSubscriptions` | `config`(환경 변수 여덟이 모두 맞을 때만 열림), `polar`(기존 구매·권한·통지 SDK 연결), `sync`, `webhook`, `view`; Plan 화면과 구독 서버 Action(`features/subscription`)·`/api/polar/webhook`·하루 정리 route·`account`·공개 요금제와 약관 route. 요금제는 Polar에서 다시 읽은 구독으로만 정하고 `projects`의 `changeUserPlan`으로 쓴다. 이용 제한 중 신규 구매를 거부하고 기존 계약에 한해서만 구독 관리를 허용한다. |
| `billing/api.server.ts` | `runProductionBillingEvidence` | 인증된 하루 정리 route(`/api/cron/github-maintenance`)에서 구독 권한 동기화 후 호출한다. 기본 차단, 대상 수만 확인하는 dry-run과 별도 승인이 필요한 apply를 분리한다. 운영자와 명시적 제외 회원을 빼고 기존 구독 권한을 변경하지 않는다. |
| `billing/api.server.ts` | `runBillingEvidenceBatch` | 명시적으로 실행한 로컬 샌드박스 대조 명령만 사용한다. 조직과 상품 확인 후 격리 DB에 대조 결과를 반영하고 결과는 비식별 요약으로 제한한다. 구매·웹훅·운영 정기 작업에서는 호출하지 않는다. |
| `billing/api.server.ts` | `reconcileBillingEvidence` | `evidence-source`, `evidence-facts`, `evidence-store`. 지정된 로컬 합성 데이터베이스에서 격리 호출자가 주입한 Polar SDK 응답을 회원별로 대조하고 검증 시각과 함께 원자적으로 저장한다. |
| `billing/contracts.ts` | `BillingView`, `BillingRedirect`, `PaidPlan` | 직접 정의·`config`; Plan 화면 route와 구독 서버 Action의 타입 참조 |
| `github/contracts.ts` | 저장소·상태·실패·서비스 의존성 타입 | 직접 정의한 타입; Next/FSD 서버 adapter에서 local DTO로 변환 |
| `projects/api.ts` | `AvailabilityConflict`, `normalizePlan`, `repositoryOwner`, `READ_OPTIONS`, `readProjectAccess`, `readProjectAccessIn`, `readProjectPlanIn`, `lockProjectOwnerIn`, `withAvailabilityTransaction`, `OWNERSHIP_UNAVAILABLE_REASON`, `NOT_YOURS`, `PROJECT_REQUIRED`, `REPO_SEGMENT`, `RESERVED_SLUGS`, `SLUG_RE` | `access-query`, `availability-service`, `access-messages`, `slug-rule`; tokens·usage·templates·pipeline·agents·REST·MCP의 기존 실제 참조만 유지 |
| `projects/api.ts` | `changeUserPlan`, `prepareUserPlanChangeIn`, `loadProjectRoster`, `loadProjectView`, `projectForUser`, `syncProject`, `registerRepositoryProject` | `availability-service`, `repository-query`, `project-view-query`, `owner-query`, `sync-workspaces`, `registration-service`; 격리된 수동 플랜 미리보기·동일 변경 적용, grant-plan·billing(Polar 구독으로 요금제 쓰기)·app/FSD roster 조회·agents·MCP·REST 등록 |
| `projects/api.server.ts` | `planForUser`, `planForProject`, `projectAccess`, `loadProjectAvailability`, `loadProjectConnection`, `selectProjectForUse`, `disconnectProject`, `reconnectProject`, `loadProjectRepository`, `projectForUser`, `registerWebProject` | 기존 facade·연결/선택 바인딩과 새 조회/등록 바인딩; 웹·auth·REST 조립부. 주입형 roster는 이곳이 아닌 `api.ts` 사용 |
| `projects/contracts.ts` | `Plan`, `ProjectAccess`, `TransactionHost`, `PlanBilling`, `WorkspaceInput` | 앞의 셋은 `access-query`의 타입(`entitlement` 재수출도 이곳으로 통합), `PlanBilling`은 `availability-service`의 타입으로 billing이 쓰고, 마지막은 이 파일에서 직접 정의. 기존 모듈 밖 타입 소비자와 MCP tools가 사용 |
| `tokens/api.ts` | `renameUserToken`, `setUserTokenSessionApprovals`, `tryRecordTokenUsage`, `findUserTokenByHash`, `activeUserCredential` | `rename-token`, `session-approvals`, `usage-recorder`, `user-query`, `user-credential`; Connected devices의 기기 관리 서버 Action(`features/manage-device`)·REST/MCP 주입형 인증 |
| `tokens/api.ts` | `issueRunnerCredential` | `runner-credential`; REST 조립부(`rest/runner.ts`)가 DB를 넘겨 백그라운드 실행기의 승인 불가 위임 자격을 발급 |
| `tokens/api.ts` | `newToken`, `hashToken` | `token-crypto`; MCP/REST 인증의 해시와 토큰 fixture를 만드는 리허설. 발급은 tokens 내부 `device-connect`가 쓴다. DB 초기화 없음 |
| `tokens/api.ts` | `createConnectRequest`, `findConnectRequest`, `decideConnectRequest`, `receiveConnectRequest`, `findConnectedDevice` | `device-connect`; 기기 연결 REST 조립부(요청 생성·결과 받기·`GET /api/device`의 기기 조회)와 연결 페이지 서버 Action(코드 확인·허용·거부). 코드 확인과 결정은 호출자가 넘긴 연결 코드 제한을 먼저 소비 |
| `tokens/api.server.ts` | `recordTokenUsage`, `findUserTokenByHash` | 사용 기록·사용자 토큰 조회의 기본 연결; REST/MCP 조립부 |
| `tokens/contracts.ts` | `TokenUsageRecorder`, `UserCredential`, `UserTokenRecord` | `usage-recorder`, `user-credential`; REST/MCP의 주입 계약 |
| `tokens/contracts.ts` | `ConnectDecision`, `ConnectedDevice`, `ConnectReceipt`, `ConnectRequestView`, `ConnectTicket`, `DeviceOs` | `device-connect`; 기기 연결 REST handler와 연결 페이지의 타입 참조 |
| `usage/api.ts` | `readAccountUsageIn`, `readProjectUsageCapIn`, `usageLimitFailure`, `consumeProjectRequestBudget`, `usageSnapshot`, `USAGE_WINDOW_MS` | `account-usage-query`, `request-rate-service`, `usage-window`; pipeline·agents·MCP·admin |
| `usage/api.ts` | `grantUsageResets`, `redeemUsageReset` | `reset-pass`에서 운영 명령 `scripts/grant-usage-resets.ts`와 `features/reset-usage`의 서버 Action에 제공. 사용 시 소유자 잠금 뒤 현재 회원 제한과 서버가 전달한 웹 세션 버전을 확인 |
| `usage/api.server.ts` | `accountUsage`, `limitAccountRequest`, `limitProjectRequest`, `limitConnectCode` | 계정 사용량은 `/settings/usage`에서 조회하고 요청 제한은 REST/MCP에서 적용한다. `limitConnectCode`(사용자당 10분 10회 연결 코드 확인)는 연결 페이지 서버 Action |
| `usage/contracts.ts` | `AccountUsage` | `account-usage-query`; `/settings/usage`의 계정 사용량 표시 계약 |
| `templates/api.ts` | `releaseDeliverable`, `installationFor`, `selectTemplateLanguage` | `release-preparation`; REST 응답·pipeline template-selection. templates → pipeline 역의존 없음 |
| `templates/api.ts` | `DONE`, `findStep`, `splitTemplate`, `TemplateFormatError`, `readCodexBundle`, `checkCodexRunbook`, `resolveCodexBundle`, `runbookStale` | `steps`, `client-bundle-query`, `bundle-query`, `runbook-query`; agents·REST·MCP·seed. `resolveCodexBundle`·`runbookStale`에는 DB를 명시적으로 전달 |
| `templates/contracts.ts` | `Step`, `ParsedTemplate` | `steps`; agents 타입 소비자. 제품 소비자가 없는 `templates/api.server.ts`는 만들지 않음 |
| `pipeline/api.ts` | `createBoardService`, `hasActiveLegacyScoutSlot`, `setAutomaticScout`, `savePipelineDefinition`, `archivePipeline`, `renamePipeline`, `setDefaultPipeline`, `setPipelineRule`, `setAutomaticPick` | `board-service`의 factory 별칭, `automatic-scout`, `save-definition`, `settings-service`; agents·MCP·FSD |
| `pipeline/api.ts` | `headFor`, `nextFor`, `loadPipelinesView`, `loadItemPipelineView`, `loadPipelineChanges`, `codexHandoffView`, `RUNBOOK_STALE_NOTE`, `scoutNodePending`, `PIPELINE_NOT_FOUND`, `PIPELINE_CANNOT_RUN_ITEMS`, `parseHistoryCursor`, `formatHistoryCursor`, `parseHistoryItemCursor`, `formatHistoryItemCursor` | `run-service`, `codex-handoff-query`, `run-rules`, `history-page`, `history-items`; app·FSD·MCP |
| `pipeline/api.ts` | `loadExecutionFacts` | `current-execution-query`의 DB 주입형 읽기; Board·Turn banner api adapter가 각 표시 기준을 소비 |
| `pipeline/api.ts` | `handoffIsLive`, `qaEntryHasIssue`, `implVerifyEntryHasIssue` | `run-rules`, `qa-query`, `impl-verify-query`의 판정 및 읽기. 운영자 진단은 확보한 현재 실행·진입의 대기 원인을 정규화한다. |
| `pipeline/api.ts` | `MODEL_ATTEMPT_REASON_MESSAGES` | 관리형 실행이 저장하는 고정 사유의 읽기 전용 목록. 운영자 집계는 정확히 일치하는 문구에서 원인 코드만 반환한다. |
| `pipeline/api.ts` | `qaSubmissionFor` | `qa-submission-query`의 DB 주입형 읽기; `mcp/deps.ts`가 `board_get`의 QA 제출 상태 조회에 연결 |
| `pipeline/api.server.ts` | `addBacklog`, `updateBacklog`, `removeBacklog`, `backlogWithStatus`, `latestBoard`, `latestBoardWithEvents`, `latestRowFor`, `getWithHistory`, `hasHistoryBefore`, `projectHistory`, `projectHistoryItems`, `hasProjectHistoryBefore`, `currentRoundIds`, `propose`, `changePipeline`, `transition`, `discard`, `gate`, `retryAcceptance` | `board.ts`의 singleton 바인딩; 기존 app/FSD·owner MCP 소비. agents의 `latestBoard` 사용은 주입형 factory 호출로 바뀜 |
| `pipeline/contracts.ts` | `Caller`, `PipelineEntry`, `PipelineNext`, `HistoryEventRecord`, `ExecutionItem`, `ExecutionFacts` | `board-service`, `run-service`, `run-rules`, `history-page` 및 이 파일에서 정의한 실행 조회 DTO; agents·MCP·FSD의 타입 참조 |
| `agents/api.ts`, `agents/contracts.ts` | 값: `agentNext`, `createNextDeps`, `NOTE_MAX`, `OUTCOMES`, `receiptSchema`; 타입: `NextInput`, `NextOutput` | 기존 next·runs 구현; MCP. 파서는 templates 소유이며 agents에서 재수출하지 않음 |
| `runners/api.ts` | `runRunnerOp`, `setRunnerPaused`, `readRunnerState` | `runner-service`; 일시 정지 Action(`features/pause-runner`)이 DB를 넘겨 `setRunnerPaused`를 부름 |
| `runners/api.ts` | `readLastAgentActivityIn` | `runner-service`의 프로젝트 활동 시각 조회. 운영자 진단이 같은 기준 시각에서 순수 실행기 신호 판정에 사용한다. |
| `runners/api.server.ts` | `runRunnerOp`, `readRunnerState`, `readRunnerSummaries` | prisma 바인딩; REST 조립부(`rest/runner.ts`)·배너와 프로젝트 목록의 FSD api adapter |
| `runners/contracts.ts` | `RunnerClient`, `RunnerMode`, `RunnerStateName`, `RunnerWaitReason`, `RunnerPermission`, `RunnerStopReason`, `RunnerRecord`, `RunnerView`, `RunnerHolder`, `RunnerOp`, `RunnerOpResult` | 이 파일에서 직접 정의. REST handler와 FSD api adapter의 타입 참조. client는 Runner metadata이며 파이프라인·token identity는 바꾸지 않음 |
| `rest/api.ts`, `rest/api.server.ts` | 주입형: `restFailureResponse`, `runnerResponse`; runtime: `projectIdentityFor`, `templatesFor`, `recordRunbook`, `registerProject`, `runnerRequest`, `publishModelCatalog`, `runnerCredentialRequest`, `connectStartRequest`, `connectReceiveRequest`, `deviceRequest` | `response`·`runner-handler`와 다섯 REST 바인딩; 동일한 `src/app/api/{project,templates,runbook,projects,runner}/route.ts`, 모델 목록 게시 경로 `/api/runner/models`와 실행기 위임 자격 경로 `/api/runner/credential`(`runner-credential-handler`), 기기 연결 경로 `POST /api/connect`·`POST /api/connect/receive`(인증 없음)와 `GET /api/device`(`device-connect-handler`, `device-connect.ts`가 조립) |
| `mcp/api.ts`, `mcp/api.server.ts` | 주입형: `registerTools`, `registerOwnerTools`; runtime: `prismaToolDeps`, `prismaOwnerToolDeps`, `verifyUserToken` | tools·owner-tools와 deps·owner-deps; 두 MCP route가 같은 `verifyUserToken`을 사용 |
| `auth/index.ts`, `auth/guard.ts`, `auth/config.base.ts` | `auth`, `authenticateRequest`, `handlers`, `signIn`, `signOut`; `requireAccount`, `requireUser`, `requireProjectOwner`, `requireProjectWrite`; `AFTER_SIGN_IN`, `ACCOUNT_SETTINGS_PATH`, `DEVICE_CONNECT_PATH`, `DEVICE_CONNECT_SIGN_IN_PATH`, `authConfigBase` | 정의·외부 소비자와 인증 모듈 내부 조립 경로. `config.ts`는 비공개다. 로그인 시 웹 버전을 발급하고 기존 JWT와 현재 회원을 대조한다. 일반 Proxy 검사는 쿠키로 제한하고 `/connect`에서만 재검증과 고정 복귀 처리를 사용한다. 보호 경로와 기기 승인에서 [세션 회수](../ADR/0024-member-access-and-plan.md)를 확인한다. 계정 설정·구독 관리와 직접 탈퇴에만 제한된 로그인 상태를 허용한다. |

## 템플릿 release 저장 기반

`templates/api.ts`의 `publishTemplateRelease`, `activateTemplateRelease`,
`readTemplateDeployment`, `readTemplateRelease`, `snapshotTemplateCutover`,
`bootstrapTemplateReleases`는 DB 주입형 운영 서비스다. 공개 다운로드에는
`readTemplateDelivery`, 설치 스키마에는 `templateInstallationSchema`를 사용한다.
`validateTemplateRelease`는 DB 없는 등록 사전 검증이다.
입력/결과 타입은 `templates/contracts.ts`에서 명시적으로 공개한다.
등록과 활성화는 분리하며 저장된 묶음은 DB trigger로 보호한다.
채널 초기 모드는 legacy이고, bootstrap 전 활성화는 거부한다.
`pipeline/api.ts`의 `selectTemplateReleaseForRunIn`, `assertTemplateInstallationIn`,
`templatePinFrom`과 두 rejection 타입은 agents가 같은 transaction에서 선택을 검증하는
공개 경계다. 관련 타입은 pipeline/contracts에 둔다. 세부 wire·bootstrap·설치 계약은
[template-releases.md](./template-releases.md)를 따른다.

## 내부 참조 시험 목록

자기 모듈 옆 시험은 내부를 상대 경로로 검사한다. 다른 모듈의 비공개 구현을 읽는 시험은
파일과 모듈 단위로 아래에 등록한다. VM mock 키·소스 파일 읽기도 소비 관계다.
목록은 경계 검사의 입력이며 실제로 쓰이지 않는 항목도 실패한다. 디렉터리 면제는 없다.
테스트의 배치와 실행 환경은 [테스트 배치 규칙](./testing/organization.md)을 따른다.

<!-- server-internal-tests:start -->
| 시험 파일 | 내부 모듈 | 이유 |
| --- | --- | --- |
| `scripts/checks/verify-ci-coverage.test.mjs` | templates | runbook 소유 파일 단독 변경이 양 OS workflow를 시작하는지 감지 |
| `scripts/rehearsals/pipeline/pipeline-smoke-steps.test.mjs` | pipeline | 이동한 생산·시험 파일의 단독 변경을 실제 promotion pathspec으로 감지 |
| `scripts/rehearsals/pipeline/pipeline-smoke-steps.test.mjs` | templates | 서버로 분리한 release·runbook 파일의 promotion 감지 누락 방지 |
| `tests/server/integration/admin-dashboard.test.ts` | admin | 한 시점의 권한별 요약과 기간 비교를 서명 요청·합성 원장·기존 v1 상세 집계와 대조 |
| `tests/server/integration/admin-billing.test.ts` | admin | 격리 합성 원장과 서명 요청으로 결제 집계·회원별 조회 및 기간·감사·회수 경계를 검증 |
| `tests/server/integration/admin-billing.test.ts` | billing | 합성 5원천 대조 실행 결과를 같은 기간의 기존 결제 집계와 서명된 비교 응답으로 검증 |
| `tests/server/integration/billing-candidate-store.test.ts` | billing | 격리 PostgreSQL에서 조직 후보의 회원 자격·귀속·세대·증분 저장·삭제 연쇄·실패 복구를 검증 |
| `tests/server/integration/billing-evidence.test.ts` | admin | 합성 일괄 대조의 관측 누락·회복과 36시간 경계에서 결제 집계 보류·합산을 확인 |
| `tests/server/integration/billing-evidence.test.ts` | billing | 기존 서명 검증·웹훅 중복·구독 동기화와 별도 결제 원장 대조의 합성 통합 검증 |
| `tests/server/github-configuration.test.ts` | github | 실제 App·webhook·vault 설정에 따른 목록 자동 제공과 callback origin 검증 |
| `tests/server/github-provider.test.ts` | github | 실제 HTTP adapter의 PKCE·권한·페이지·오류·개별 토큰 폐기 계약 |
| `tests/server/github-token-vault.test.ts` | github | 실제 암호화·AAD·keyring 회전과 위조 envelope 거부 |
| `tests/server/github-maintenance.test.ts` | github | 정리 작업의 배치·시간 상한과 잔여 작업 보고 |
| `tests/server/integration/github-maintenance.test.ts` | github | 실제 PostgreSQL의 만료 인덱스·배치 삭제·동시 정리와 갱신 보존 |
| `tests/server/integration/github-connection.test.ts` | github | 격리 PostgreSQL의 시도·갱신·해제 CAS·webhook 중복·수명주기 검증 |
| `scripts/rehearsals/rehearse-acceptance-failure.ts` | pipeline | 격리 인수 fixture의 실제 내부 실행 경로 조립 (board) |
| `scripts/rehearsals/rehearse-pipeline-agent-slots.ts` | agents | 격리 인수 fixture의 실제 내부 실행 경로 조립 (next, run-service) |
| `scripts/rehearsals/rehearse-repository-disconnection.ts` | pipeline | 격리 인수 fixture의 실제 내부 실행 경로 조립 (run-service) |
| `scripts/rehearsals/rehearse-repository-disconnection.ts` | projects | 격리 인수 fixture의 실제 내부 실행 경로 조립 (availability-service, registration-command) |
| `scripts/rehearsals/rehearse-request-rate-baseline.ts` | mcp | 격리 인수 fixture의 실제 내부 실행 경로 조립 (tools, owner-tools) |
| `scripts/rehearsals/rehearse-web-http-contracts.ts` | pipeline | 격리 인수 fixture의 실제 내부 실행 경로 조립 (board) |
| `scripts/rehearsals/rehearse-web-http-contracts.ts` | projects | 격리 인수 fixture의 실제 내부 실행 경로 조립 (access-query) |
| `scripts/rehearsals/rehearse-src-clean-code.ts` | pipeline | 격리 인수 fixture의 실제 내부 실행 경로 조립 (run-service) |
| `src/server/agents/next.test.ts` | projects | 공개하지 않는 정책·조회·원장 구현의 회귀 검증 (entitlement) |
| `src/server/mcp/tools.test.mjs` | agents | 공개하지 않는 정책·조회·원장 구현의 회귀 검증 (next) |
| `src/server/mcp/tools.test.mjs` | projects | 공개하지 않는 정책·조회·원장 구현의 회귀 검증 (access-query) |
| `src/server/rest/harness-init.test.ts` | projects | 공개하지 않는 정책·조회·원장 구현의 회귀 검증 (entitlement, access-query) |
| `src/server/rest/project-identity-handler.test.ts` | projects | 공개하지 않는 정책·조회·원장 구현의 회귀 검증 (access-query) |
| `tests/server/account-usage-bindings.test.ts` | usage | VM/IO 주입으로 실제 adapter·서비스 연결 검증 (account-usage-query) |
| `tests/server/integration/acceptance-failure.test.ts` | mcp | 격리 DB에서 실제 저장·경합·원자성 검증 (deps) |
| `tests/server/integration/account-usage.test.ts` | billing | 첫 결제 초기화권의 동시 지급과 재전송을 실제 PostgreSQL로 검증 (first-payment) |
| `tests/server/integration/account-usage.test.ts` | usage | 격리 DB에서 실제 저장·경합·원자성 검증 (account-usage-query) |
| `tests/server/integration/admin-pipeline-templates.test.ts` | admin | 별도 합성 릴리스 스키마의 클라이언트를 주입해 봉인된 실행판 집계와 서비스 응답의 비노출 확인 |
| `tests/server/integration/agent-runs.test.ts` | agents | 격리 DB에서 실제 저장·경합·원자성 검증 (next) |
| `tests/server/integration/backlog-add.test.ts` | agents | 격리 DB에서 실제 저장·경합·원자성 검증 (next, run-service) |
| `tests/server/integration/backlog-add.test.ts` | mcp | 격리 DB에서 실제 저장·경합·원자성 검증 (deps) |
| `tests/server/integration/backlog-add.test.ts` | pipeline | 격리 DB에서 실제 저장·경합·원자성 검증 (run-service) |
| `tests/server/integration/board.test.ts` | pipeline | 격리 DB에서 실제 저장·경합·원자성 검증 (run-service) |
| `tests/server/integration/client-runtime.test.ts` | mcp | 격리 DB에서 실제 저장·경합·원자성 검증 (deps) |
| `tests/server/integration/head.test.ts` | mcp | 격리 DB에서 실제 저장·경합·원자성 검증 (deps) |
| `tests/server/integration/history-items.test.ts` | pipeline | 격리 DB에서 실제 저장·경합·원자성 검증 (history-items, history-page) |
| `tests/server/integration/hold-propose.test.ts` | mcp | 격리 DB에서 실제 저장·경합·원자성 검증 (deps) |
| `tests/server/integration/pipeline-change.test.ts` | agents | 격리 DB에서 실제 저장·경합·원자성 검증 (next) |
| `tests/server/integration/pipeline-change.test.ts` | pipeline | 격리 DB에서 실제 저장·경합·원자성 검증 (board-service, run-service) |
| `tests/server/integration/pipeline-composition.test.ts` | pipeline | 격리 DB에서 실제 저장·경합·원자성 검증 (run-service) |
| `tests/server/integration/pipeline-materialization.test.ts` | pipeline | 격리 DB에서 실제 저장·경합·원자성 검증 (run-service) |
| `tests/server/integration/pipeline-routing.test.ts` | mcp | 격리 DB에서 실제 저장·경합·원자성 검증 (deps) |
| `tests/server/integration/pipeline-save.test.ts` | pipeline | 격리 DB에서 실제 저장·경합·원자성 검증 (run-service) |
| `tests/server/integration/pipeline-settings.test.ts` | pipeline | 격리 DB에서 실제 저장·경합·원자성 검증 (run-service) |
| `tests/server/integration/project-connection.test.ts` | mcp | 격리 DB에서 실제 저장·경합·원자성 검증 (tools) |
| `tests/server/integration/project-connection.test.ts` | pipeline | 격리 DB에서 실제 저장·경합·원자성 검증 (run-service) |
| `tests/server/integration/project-connection.test.ts` | projects | 격리 DB에서 실제 저장·경합·원자성 검증 (connection-service, availability-service, registration-command) |
| `tests/server/integration/project-connection.test.ts` | rest | 격리 DB에서 실제 저장·경합·원자성 검증 (runbook-handler) |
| `tests/server/integration/project-history.test.ts` | pipeline | 격리 DB에서 실제 저장·경합·원자성 검증 (history-page) |
| `tests/server/integration/project-sync.test.ts` | mcp | 격리 DB에서 실제 저장·경합·원자성 검증 (deps) |
| `tests/server/integration/request-rate-limit.test.ts` | usage | 격리 DB에서 실제 저장·경합·원자성 검증 (request-rate-service) |
| `tests/server/integration/templates.test.ts` | projects | 격리 DB에서 실제 저장·경합·원자성 검증 (access-query) |
| `tests/server/integration/token-management.test.ts` | tokens | 격리 DB에서 실제 저장·경합·원자성 검증 (usage-recorder) |
| `tests/server/integration/token-usage.test.ts` | mcp | 격리 DB에서 실제 저장·경합·원자성 검증 (auth) |
| `tests/server/integration/token-usage.test.ts` | tokens | 격리 DB에서 실제 저장·경합·원자성 검증 (usage-recorder) |
| `tests/server/integration/verify-stall.test.ts` | mcp | 격리 DB에서 Verify에 멈춘 항목의 에이전트 보류·소유자 출구와 준비 집합 이탈 검증 (deps) |
| `tests/server/owner-gate.test.ts` | mcp | 공개하지 않는 정책·조회·원장 구현의 회귀 검증 (owner-gate) |
| `tests/server/project-connection-bindings.test.ts` | mcp | VM/IO 주입으로 실제 adapter·서비스 연결 검증 (tools, owner-tools) |
| `tests/server/project-connection-bindings.test.ts` | projects | 제품 API에 공개하지 않는 접근 오류·메시지를 회귀 시험에서 검증한다. |
| `tests/server/project-history.test.ts` | pipeline | 공개하지 않는 정책·조회·원장 구현의 회귀 검증 (history-page, history-items) |
| `tests/server/project-registration.test.ts` | projects | VM/IO 주입으로 실제 adapter·서비스 연결 검증 (slug-rule, access-query, registration-service) |
| `tests/server/project-registration.test.ts` | rest | VM/IO 주입으로 실제 adapter·서비스 연결 검증 (project-registration) |
| `tests/server/token-issuance-bindings.test.ts` | projects | VM/IO 주입으로 실제 adapter·서비스 연결 검증 (registration-service) |
| `tests/server/token-issuance-bindings.test.ts` | tokens | VM/IO 주입으로 실제 adapter·서비스 연결 검증 (rename-token) |
| `tests/server/token-usage-bindings.test.ts` | mcp | VM/IO 주입으로 실제 adapter·서비스 연결 검증 (auth, deps, owner-deps) |
| `tests/server/token-usage-bindings.test.ts` | projects | VM/IO 주입으로 실제 adapter·서비스 연결 검증 (access-query) |
| `tests/server/token-usage-bindings.test.ts` | rest | VM/IO 주입으로 실제 adapter·서비스 연결 검증 (templates-handler, project-identity-handler, runbook-handler, scope, runbook, templates, project-identity, project-registration) |
| `tests/server/token-usage-bindings.test.ts` | tokens | VM/IO 주입으로 실제 adapter·서비스 연결 검증 (usage-recorder, usage) |
| `tests/server/integration/template-execution.test.ts` | pipeline | 실제 root 생성 transaction의 템플릿 선택·설치 admission·rollback 검증 (run-service) |
| `tests/server/integration/template-execution.test.ts` | mcp | 혼합 릴리스 overview에서 호환 항목 진행과 비호환 항목 대기·무변경을 검증 (deps) |
| `src/server/agents/next.test.ts` | usage | 이동한 실행 사용량 창의 실제 순수 정책으로 agent 사용량 제한을 검증 |
| `tests/server/integration/template-release-support.ts` | templates | release 저장 통합 시험의 격리 fixture에서 release 준비 정책을 사용 |
| `tests/server/integration/account-deletion.test.ts` | account | 실제 PostgreSQL에서 계정 삭제의 cascade·삭제 기록·보관 기한 정리 검증 |
| `tests/server/integration/admin-analytics.test.ts` | admin | 격리 합성 고객 A~M의 기준 시각을 고정해 서명 요청과 가입 후 168시간·한국 날짜 집계를 대조 |
| `tests/server/integration/admin-project-metrics.test.ts` | admin | 격리 합성 원장의 기준 시각을 고정해 프로젝트 등록·실행, 현재 분포와 서명·권한 경계를 대조 |
| `tests/server/integration/operations.test.ts` | operations | 격리 schema에서 실제 합계·경합·커서·발령·복구·시험 수신과 만료를 검증 |
| `tests/server/operations-mcp-route.test.ts` | operations | 실제 MCP 전송의 응답 전·후와 동시 요청별 도구 표식을 관측 경계에서 검증 |
| `tests/server/integration/admin-operations.test.ts` | admin | 서명·독립 권한·감사, 같은 DB의 기간·현재 집계, 릴리스와 장애·수신의 읽기 계약 검증 |
| `tests/server/integration/admin-settings.test.ts` | admin | 서명·격리·재인증과 운영자 변경의 충돌·멱등성·감사 롤백을 실제 합성 PostgreSQL에서 검증 |
| `tests/server/integration/admin-member-actions.test.ts` | admin | 서명된 회원 조치에서 DB 잠금·자격 집합·결제 대조와 가용성·회원별 감사 경계를 합성 PostgreSQL로 검증 |
| `tests/server/integration/admin-retention.test.ts` | admin | 별도 합성 스키마에서 서명된 보관 조회와 삭제 기준·원자성·CLI 거부를 검증 |
| `tests/server/integration/admin-guidance.test.ts` | admin | 서명된 운영 안내와 표시 설정의 권한, DB 일정 경합, 복원과 감사 롤백을 검증 |
| `tests/server/integration/admin-authorization.test.ts` | admin | 서명·운영자 인증 수명과 회원·집계·보호된 변경 간 교차 인가를 합성 PostgreSQL로 검증 |
| `tests/server/integration/admin-owner.test.ts` | admin | 운영 최고 관리자 명시 등록·활성화·서명 로그인·변경 확인 및 회수와 모드 전환, 타 대상·제한·축소·재전송 거부를 격리 PostgreSQL에서 검증 |
| `tests/server/integration/admin-owner-data.test.ts` | admin | 서명된 운영 최고 관리자 집계·프로젝트 실행 제어를 합성 DB에서 검증 |
| `tests/server/integration/admin-owner-data.test.ts` | operations | 운영 최고 관리자가 게시한 고객 안내의 표시를 합성 DB에서 검증 |
| `tests/server/integration/admin-first-operator.test.ts` | admin | 격리 PostgreSQL 최초 운영자 등록·OTP·서명 응답·읽기 권한, 예상 버전·경합·재사용과 감사 롤백 및 전체 세션 회수를 검증한다. |
| `tests/server/integration/admin-pipeline-metrics-evidence.test.ts` | admin | 실행 상태·보드 이력·인수·요청 및 관측 모델의 확장 집계를 합성 PostgreSQL과 서명 요청으로 검증 |
| `tests/server/integration/admin-acceptance-link.test.ts` | admin | 합성 PostgreSQL에서 새 인수의 실행 귀속을 진단·기간 집계·대시보드·가입 후 168시간과 대조 |
| `tests/server/integration/admin-acceptance-link.test.ts` | mcp | 실제 MCP 도구 입력과 본체 서비스로 인수 저장·완료·재전송·실패 격리를 검증 |
| `tests/server/integration/service-guidance.test.ts` | operations | 실제 본체 안내 조회의 화면·일정 경계와 제한 회원 거부, 관리 메타데이터 비노출을 검증 |
| `tests/server/member-web-session.test.ts` | auth | Auth.js 세션 조회·갱신과 로그인 페이지에서 웹 세션 버전 무효화를 검증 |
| `tests/server/integration/pipeline-shared-recipes.test.ts` | `pipeline` | 읽기 전용 카탈로그, 게시 리비전 불변과 하위 조각 철회를 실제 DB에서 검증 |
| `tests/server/integration/pipeline-shared-recipe-binding.test.ts` | mcp | 격리 DB에서 실제 저장·경합·원자성 검증 (deps) |
| `tests/server/integration/pipeline-shared-recipe-binding.test.ts` | `pipeline` | 로컬 큐레이션과 실제 프로젝트 권한·시작·리비전 고정을 연결해 증명 |
<!-- server-internal-tests:end -->

## 검증

`npm run verify:server`는 실제 파일의 TypeScript AST로 import·export-from·타입 질의,
literal dynamic import/require, 방향·순환·공개 경로·runtime 초기화와 목록을 검사한다.
`npm run test:architecture`가 허용·거절 fixture를 실행한다. `npm run check`는
`verify:server`와 해당 fixture를 포함한 `test:scripts`를 실행한다.
미추적 파일도 검사하며 generated·dependency·build 출력은 제외한다.

VM mock 키·빌드 chunk 정규식·상대 파일 읽기의 동작은 관련 시험과 리허설로 따로 확인한다.
주입형 API는 bootstrap 없는 `test:server:colocated`·seed 시험으로, runtime API는 `test:server:bootstrap`과 실제
Next production build·격리 DB 인수로 확인한다. 구조 검사 통과가 인증·원자성 인수를 대신하지 않는다.
