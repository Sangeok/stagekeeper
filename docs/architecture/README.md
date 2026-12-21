# Stagekeeper 아키텍처

이 디렉터리는 Stagekeeper의 현재 아키텍처와 새 코드가 따라야 할 경계를 정의하는
source of truth다. 구현 계획은 `docs/proposals/`, 결함 기록은 `docs/bugs/`, 조사 기록은
`docs/investigations/`, 결정의 배경은 `docs/ADR/`에 둔다. 기본적으로 여기의 규칙은
**현재 적용할 구조와 규칙**이다. 구현 전 합의가 필요한 전환 계약은 예외적으로
`status: planned`와 활성화 조건을 명시하여 두며, 현행 규칙을 덮어쓰지 않는다.

## 현재 상태

2026-09-01 기준 Phase 0·1이 구현·검증 완료된 상태다(스모크 인수:
`docs/test-reports/completed/2026-09-01-phase-1-smoke-acceptance.md`). 아래 구조가
실제 저장소와 일치하며, `npm run verify:fsd`·`npm run verify:server`·`npm run verify:shared`·`npm run test:architecture`가 경계를
강제한다. `plugin/templates/`는 의도적으로 git 미추적이다 — 원본은 별도 private
저장소(`Sangeok/harness-templates`), 배포는 DB 경유다. legacy는 `Template`, versioned는 불변 release/entry와 실행별 pin을 사용한다.
현재 저장·설치·운영 계약은 [template-releases.md](./template-releases.md)를 따른다.

Phase 4(2026-09-03)부터 에이전트 템플릿 본문은 파일로 나가지 않는다. `/api/templates`는
플랜에 맞춰 잘라 낸 것만 준다 — 에이전트 파일은 첫 `## step:` 앞의 **스텁**, 플랜 밖 보고
에이전트는 제외한다. 기본 런북은 `CLAUDE.runbook.md`이며 Codex 요청은 `CODEX.runbook.md`를 선택한다. 예전 Free variant는 배포하지 않는다. 단계 본문은
`agent_next`(MCP)가 한 번에 하나씩 준다. 무엇을 내려줄지는 `packages/shared/templates/deliver.mjs`
하나가 정하고, 서버(`src/server/rest/templates.ts`)와 생성기(`plugin/bin/harness-init.mjs`의
로컬 우회로)가 같은 함수를 쓴다. 플랜·상한은 `packages/shared/plans/limits.mjs`.

2026-10-03 작업 트리에는 dual-client 계약과 Codex foreground 어댑터가 구현되어 있다.
서버 원장·승인·token 모델은 공통이고 여기에 client를 저장하지 않는다. Runner 실행
metadata에는 2026-10-24 격리 후보부터 client를 저장한다. Codex 역할은
`plugin/runtime/codex-thread.mjs`의 fresh App Server thread와 역할별 MCP bridge로 실행한다.
현재 Windows의 실제 모델·권한 경계·설치·resident 기본 graph 인수는
[격리 시험 보고서](../test-reports/completed/2026-10-24-codex-resident-live.md)에 기록했다.
macOS native 설치·명령·복구·선택 검증 역할은 [macOS runtime](./macos-runtime.md)에 구현되어 있다.
실제 설치·전체 역할·110분 유휴 인수는 [macOS 시험 보고서](../test-reports/completed/2026-11-10-codex-macos-native-acceptance.md)에 기록했다.
물리적 clean Windows·혼합 호스트·운영 seed와 공개 bundle 배포는 별도다. 이 소스 구조를
전체 제품 지원 인증으로 해석하지 않는다. 그 밖의 조건은 [runtime 보고서](../test-reports/active/dual-client-runtime-report.md),
실제 source 계약은 [protocol.md](./protocol.md)의 dual-client 절을 따른다.

사용자는 선택한 native 클라이언트의 기존 설치·로그인으로 연결할 수 있어야 한다.
WSL이나 다른 클라이언트 로그인, 별도 Node·검증 스킬 설치를 사용자에게 요구하는
경로는 출시 기준을 충족하지 않는다. 예외로 2026-10-28 결정에 따라 source에서 설치한 Claude
Code 플러그인은 모든 OS에서 PATH의 Node.js로 helper를 실행하며, 이 경로는 Node.js를 요구한다.
별도 Node 없이 연결하는 경로는 install bundle이다. [system-overview.md](./system-overview.md)의
최소 설치 기준과 [후속 계획](../proposals/completed/2026-11-12-codex-dual-client-runtime-follow-ups.md)의
Windows 실행·패키징 게이트를 자동 watch의 공개 지원·출시 전에 해결한다. 현재 PC의
격리 개발·통합시험은 2026-10-24 승인된 후속 계획의 순서에 따라 먼저 진행할 수 있다.

Windows Codex 역할은 scoped 파일 MCP backend로 읽기·목록·검색·guarded 쓰기와 중지를
실행한다. 검증된 Windows bundle은 별도 LPAC snapshot 명령 backend와 Node/npm·완전한
verifier를 포함한다. 명령 산출물은 복사본에서 버리고 원본 변경은 guarded 파일 도구로
수행한다. WSL이나 다른 클라이언트 로그인은 사용하지 않는다. 실제 설치·전체 제품 인수와
배포 준비 상태는 runtime 보고서에서 따로 추적한다. 상세 경계는 [protocol.md](./protocol.md)의
Windows 역할 backend 절을 따른다.

Phase 4는 2026-09-04에 완료됐다(제안서:
`docs/proposals/completed/2026-09-04-harness-platform-phase-4-entitlement.md`).
플랜은 Free/Pro/Max이고 상한은 5축이다 — 프로젝트·워크스페이스·백로그·이력 창·에이전트.
서버가 세우는 벽 셋: `report_submit`은 `implementing`에서 verify 원장을 요구하고,
생성·추가·동기화는 상한을 넘으면 `capReason`의 문장으로 거부하며, 상한 초과 프로젝트는
**선택되지 않은 상태로 보존된다**. 사용 가능 집합은 `Project.available`이며 소유자는 직접
`Project.ownerUserId`로 연결된다. 웹 읽기·사용 선택·연결 해제는 유지하고, agent MCP는 `project_get`만
허용한다. 이력 창은 조회만 자르고 저장은 전부 한다.
`/billing`은 플랜을 비교하고 결제가 활성화된 경우 구독을 관리하는 화면이다.

2026-10-02부터 신규 AgentRun 사용량은 계정 전체의 첫 커밋부터 5시간 구간으로 집계한다.
Free 20회·Pro 100회·Max 무제한이며 기존 실행 재개는 허용한다. `/settings/usage`는 사용률과 현재 구간의 초기화 시각을 표시한다.
설정에서 초기화권 1장을 쓰면 현재 구간의 실행 횟수만 0이 되고 종료 시각은 유지된다.
가입 1장과 첫 유료 결제 3장은 무기한이다. 자세한 내용은 [초기화권](./protocol.md#사용량-초기화권)을 따른다.
보호 API 요청은 별도로 계정 1,200회·프로젝트 300회/10분 DB window를 공유한다.
토큰은 사용자 토큰 `hu_` 한 종류이고 여러 개 발급할 수 있으며 선택 만료·이름 변경·활성/종료 목록을 제공한다.
Pro·Max에서는 토큰마다 세션 승인 허용 스위치를 웹에서 켜고 끈다.
저장·인증·응답 계약은 [protocol.md](./protocol.md)의 실제 요청 제한과 제품 사용량 절을 따른다.

D2 코드는 플랜 변경·등록·사용 선택을 Serializable transaction으로 처리하고 변경된 목록의 version과
event를 함께 저장한다. upgrade는 기존 목록을 유지하고 downgrade만 현재 목록을 줄인다.
저장소 연결 해제·재연결도 같은 소유자 잠금과 version/event 경계에서 처리한다. 해제는 프로젝트와
이력을 읽기 전용으로 보존하며 토큰은 폐기하지 않는다. 다시 연결할 때 기존 프로젝트를
복원한다. 연결 해제·재연결은 별도 기능 스위치 없이 소유자의 웹 세션에서 사용할 수 있다.
최종 개인 프로젝트 모델에는 ProjectMember와 legacy Project.owner가 없다. `ownerUserId`와 `repoOwner`는
필수이고 사용자 삭제는 소유 프로젝트를 cascade한다. 외부 harness.json·MCP·template의 repository
owner 이름은 adapter가 유지한다. D3 cleanup의 운영 적용은
[완료 기록](../proposals/completed/2026-09-15-individual-project-availability-phase-d3.md)에 보존한다.
2026-10-23 구버전 D2 복구 CLI·SQL·D3 리허설을 폐기했다. 현행 소유권 무결성의 읽기 전용
검사와 기존 migration 이력은 유지한다. 현재 운영 복구 계약은
[repository-disconnection.md](./repository-disconnection.md)를 따른다.

루트 `app/`은 Phase 0에서 `src/app/`으로 이동 완료됐다. Next.js는 루트 `app/`과
`src/app/`이 동시에 있으면 `src/app/`을 무시하므로 루트 `app/`을 다시 만들지
않는다 — 검사기가 동시 존재를 실패로 잡는다.

```text
stagekeeper/
├── src/
│   ├── app/                 # Next.js 라우팅·composition root
│   │   └── _fonts/          # 라우팅에서 제외한 앱 전역 폰트·라이선스·이미지용 로더
│   ├── fsd/                 # 프런트엔드 FSD root
│   │   ├── pages/
│   │   ├── widgets/
│   │   ├── features/
│   │   ├── entities/
│   │   └── shared/
│   ├── server/              # 인증·파이프라인·MCP·DB application services
│   └── generated/           # 생성 코드, 직접 수정 금지
├── packages/app-core/       # 웹·서버의 순수 제품 정책
├── packages/shared/         # 플러그인에도 제공하는 명시적 공통 계약
├── plugin/                  # Claude/Codex manifest·skill·로컬 생성/실행 helper
├── prisma/                  # DB schema와 migration
├── scripts/                 # 저장소 검사·복사본 동기화·수동 운영 스크립트 (앱 런타임 아님, verification.md)
├── tests/server/            # 서버 전용 bootstrap·교차 모듈 테스트, integration/은 격리 PostgreSQL 필요
└── docs/architecture/       # 현재 문서
```

## 문서 지도

- [shared-modules.md](./shared-modules.md): 공유 소유권·공개 entry·runtime·플러그인 배포 계약

- [system-overview.md](./system-overview.md): 제품 주체, 런타임, 데이터 소유권,
  최상위 모듈의 관계
- [fsd.md](./fsd.md): FSD layer·slice·segment, import 방향, public API,
  Next.js Server/Client 경계
- [server.md](./server.md): 서버 모듈 소유권·공개 API·초기화 경계·시험 내부 참조 목록
- [테스트 공통 기준](./testing/README.md)에서 테스트 변경에 필요한 문서를 찾는다.
  - [작성](./testing/writing.md)은 동작 계약·위험·검증 환경·재현성·실행 근거를 다룬다.
  - [배치](./testing/organization.md)는 위치·이름·소유권과 의존성 경계를 정한다.
  - [유지보수](./testing/maintenance.md)는 기존 테스트의 평가·통합·삭제 근거를 다룬다.
- [verification.md](./verification.md): 자동 경계 검사, 저장소 스크립트 목록, 리뷰 체크리스트
- [ADR-0001](../ADR/0001-adopt-feature-sliced-design.md): 이 구조를 선택한
  이유와 받아들인 trade-off
- [ADR-0002](../ADR/0002-test-code-organization.md): 대상 옆 테스트 배치와
  실행 경계별 분리를 선택한 이유
- [ADR-0003](../ADR/0003-server-module-boundaries.md): 서버 모듈과 공개 진입점 분리의 배경
- [ADR-0004](../ADR/0004-organize-repository-scripts.md): 저장소 스크립트의 책임별 배치와 실행 범위
- [ADR-0005](../ADR/0005-organize-core-modules.md): 공유 규칙의 책임별 배치와 배포 경로 보존
- [ADR-0007](../ADR/0007-share-github-url-modules.md): GitHub URL 규칙의 독립 공유 영역
- [CONTEXT.md](../../CONTEXT.md): 구현과 독립적인 Stagekeeper 도메인 용어
- [invariants.md](./invariants.md): 깨면 이 파이프라인이 아닌 불변식 여덟과 보드 규칙 셋
- [protocol.md](./protocol.md): MCP 도구 계약, 상태 기계, 보드 기록 규약, 계획서 절 일곱
- [qa-verifier.md](./qa-verifier.md): 선택적 브라우저 QA 역할, 테스트 환경, 실행·보고 결합
- [impl-verifier.md](./impl-verifier.md): 선택적 구현 독립 검증 역할, 검증 사본, 실행·보고 결합
- [macos-runtime.md](./macos-runtime.md): macOS Codex 설치 bundle, native 명령·종료·복구와 선택 검증 역할
- [pipeline-execution.md](./pipeline-execution.md): 정의 재사용, 직접 실행의 입력 조건, 실행 이력과 인수의 분리
- [repository-disconnection.md](./repository-disconnection.md): 연결 상태·토큰·읽기 보존 계약과 운영 배포·복구 절차
- [rationale.md](./rationale.md): 규칙이 무엇을 겪고 생겼는지 — 골든 diff와 첫 스모크 요약

## 반드시 지키는 규칙

1. `src/app`은 URL, Next.js 특수 파일, 전역 provider와 composition만 소유한다.
   재사용 가능한 제품 코드는 `src/fsd`에 둔다.
2. FSD 의존성은 `pages → widgets → features → entities → shared` 방향으로만
   흐른다. 같은 layer의 다른 slice를 직접 import하지 않는다.
3. slice 밖에서는 해당 slice의 public API(`index.ts`·`index.tsx`·`index.server.ts`)만
   import한다. 같은 slice 내부에서는 실제 파일을 상대 경로로 참조한다. slice가
   없는 `shared`의 공개 경로는 [FSD 규칙](./fsd.md#shared의-공개-경로)을 따른다.
4. `src/server`는 `src/fsd`를 import하지 않는다. 서버 Action/API adapter만
   FSD slice의 `api` segment에서 `src/server`를 호출할 수 있다.
5. 웹·서버의 순수 제품 정책은 `packages/app-core`, 플러그인에도 제공하는 공통 계약은
   `packages/shared`, 서버 전용은 `src/server`, 플러그인 전용은 `plugin/runtime`이 소유한다.
   공개 entry·runtime·배포와 의존 방향은 [shared-modules.md](./shared-modules.md)를 따른다.
6. `components/`, `hooks/`, `utils/`, `types/` 같은 기술 종류별 최상위 폴더를
   만들지 않는다. 함께 바뀌는 코드는 같은 slice에 둔다. 예외로 모델의 판단을 재는 평가지는 루트
   `evals/<대상>/`에 모은다([ADR 0015](../ADR/0015-keep-evals-in-a-root-evals-folder.md)).
7. 새 layer나 예외 import를 만들기 전에 이 문서와 ADR을 먼저 바꾼다.

## 새 코드를 둘 위치

아래 순서로 결정한다.

1. URL 또는 Next.js 실행 진입점인가? → `src/app`
2. DB·인증·MCP·트랜잭션 같은 서버 기능인가? → `src/server`
3. 플러그인에도 제공하는 공통 계약인가? → `packages/shared`; 웹·서버 공통 순수 정책인가? → `packages/app-core`; 플러그인 전용인가? → `plugin/runtime`
4. 전체 화면인가? → `src/fsd/pages/<slice>`
5. 여러 화면에서 재사용하거나 한 화면 안에서 독립적인 큰 UI 블록인가? → `widgets/<slice>`
6. 사용자가 수행하는 의미 있는 동작인가? → `features/<slice>`
7. 도메인 명사와 표현인가? → `entities/<slice>`
8. Stagekeeper가 아닌 앱에서도 쓸 수 있는 기반인가? → `shared/<segment>`

둘 이상의 후보가 떠오르면 현재 책임을 소유한 page 또는 slice에서 시작한다.
내부 파일 분리, 별도 slice 분리, 재사용을 위한 추출의 판단 기준은
[FSD 코드 배치와 추출 판단](./fsd.md#코드-배치와-추출-판단)을 따른다.

## 개발 시작과 종료

코드를 작성하기 전에 이 문서와 작업에 관련된 세부 문서를 읽는다. Next.js 파일을
바꾸기 전에는 `node_modules/next/dist/docs/`의 해당 버전 문서도 읽는다.
테스트를 추가·수정·이동할 때는 [작성 기준](./testing/writing.md)과
[배치 규칙](./testing/organization.md)을 읽고, 실행 명령과 자동 검사 범위는
[verification.md](./verification.md)를 확인한다. 기존 테스트를 평가·통합·삭제할 때는
[유지보수 기준](./testing/maintenance.md)에 따라 판단 근거를 확인한다.

```powershell
npm run check      # CI와 같은 게이트 — 복사본 동기화 검사 · lint · 타입 · 아키텍처 테스트
npm run verify:fsd
npm run verify:server
npm run verify:shared
npm run test:architecture
```

경계 검사에 예외가 필요하면 검사기를 우회하지 않는다. 구조를 바꾸는 결정이라면
ADR을 새로 만들고, 제한된 일시 예외라면 `verification.md`에 소유자와 제거 조건을
기록한 뒤 검사기에 가장 좁은 범위로 반영한다.
