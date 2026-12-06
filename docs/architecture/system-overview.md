# 시스템 개요

## 제품 경계

Stagekeeper는 사람이 승인 게이트를 정하고 소유하며 에이전트가 계획, 독립 검증, 구현,
인수를 증거와 함께 수행하도록 조율하는 서비스다. 서비스는 사용자 모델을 직접
실행하지 않는다. 사용자의 Claude Code가 플러그인과 MCP를 통해 연결되며,
Codex foreground·resident 어댑터도 같은 HTTP MCP·원장을 사용한다. OS별 실제
모델 인수와 공개 배포는 [runtime 보고서](../test-reports/active/dual-client-runtime-report.md)와
[macOS 시험 보고서](../test-reports/completed/2026-11-10-codex-macos-native-acceptance.md)에서 구분한다.

2026-10-04 사용자가 승인한 설치 기준: 웹 사용에는 로컬 실행 환경을 요구하지 않는다.
저장소 실행에는 사용자가 선택한 Claude Code 또는 Codex의 기존 native 설치·로그인을
사용하고, Stagekeeper 플러그인 설치와 프로젝트 연결을 기본 사용자 절차로 삼는다.
WSL·VM·컨테이너·별도 Linux checkout이나 선택하지 않은 클라이언트의 설치·로그인을
지원 조건이나 오류 복구 절차로 요구하지 않는다. helper 실행 환경과 완전한 검증 스킬의
전달은 Stagekeeper 패키징 책임이며 사용자가 Node나 외부 스킬을 별도로 설치하게 하지 않는다.
이 기준은 출시 게이트다. 완전한 검증 스킬은 2026-10-28 결정에 따라 plugin source의
`skills/reconciling-proposals-with-codebase`에 포함한다. Windows와 macOS bundle 생성기는 Node/npm·license를
더하고 같은 검증 스킬을 Codex skill 경로에도 둔다. Windows `bin/harness.ps1`과 macOS
`bin/harness`가 검증된 runtime으로 helper를 실행한다. source-only checkout에는 생성 runtime이
없으며 일반 사용자용 설치 배포물이 아니다.
source에서 설치한 Claude Code 플러그인은 예외로 모든 OS에서 PATH의 Node.js로 helper를 실행한다
(2026-10-28 결정). Windows에서는 `bin/harness.ps1`이 runtime 디렉터리가 없을 때만 PATH의
`node.exe`를 쓰고, Codex 호출은 bundle 없이 실행하지 않는다.
Windows Codex는 scoped 파일 MCP와 실제 격리 preflight 뒤 LPAC snapshot 명령을 사용한다.
새 source의 구현·private 로컬 package 시험과 실제 설치 배포·전체 Windows 인수는 별도다.
현재 판정은 runtime 보고서를 따르며 파일/명령 fixture의 성공을 전체 출시로 해석하지 않는다.
WSL 시험 결과는 개발 증거로 보존하며 Windows 지원·최소 설치 인수를 대신하지 않는다.
macOS Codex는 같은 scoped 파일·Git 도구와 Seatbelt snapshot 명령을 사용하며,
독립 구현 검증 복사본과 전용 브라우저 QA를 제공한다. 설치·권한·종료·복구 경계는
[macos-runtime.md](./macos-runtime.md)를 따른다.

```text
[브라우저의 사용자]
        │ GitHub 로그인, 백로그 편집, 게이트 승인
        ▼
[Next.js Web / src/app + src/fsd]
        │
        ▼
[Application Services / src/server] ─────► [Postgres]
        ▲                                      상태의 진실
        │ MCP over HTTP, user token hu_ (/api/mcp, approval server /api/mcp/owner)
        │ 기기 연결: /api/connect, /api/connect/receive, /api/device
[사용자의 Claude Code / Codex foreground·resident 어댑터]
        ▲
        │ 로컬 설치·생성, 기기 연결 저장(~/.stagekeeper/env 또는 사용자 환경 변수)
[plugin + harness.json]
```

## 주체와 권한

| 주체 | 할 수 있는 일 | 할 수 없는 일 |
| --- | --- | --- |
| 웹 사용자 | 프로젝트·백로그 관리, 그래프의 게이트(어느 자리든), 파이프라인 편집(Pro·Max), 백로그에서 보드에 올리기, 반려·재개, 기기 연결 허용·거부, 연결된 기기의 이름 변경·승인 허용·연결 해제 | 에이전트 역할로 증거를 대신 작성 |
| 클라이언트 역할 에이전트 | MCP로 항목 조회·제안·보고·허용된 상태 전이, feature-scout의 근거 있는 백로그 추가(run당 3건) | 사람 전용 게이트 전이 |
| 사용자의 세션(승인 허용이 켜진 `hu_`, Pro·Max) | 사용자가 그 대화에서 승인하라고 할 때 그래프의 어느 게이트든 열기(세션 채널, 호출마다 클라이언트 권한 확인) | 되돌리기·보류·Reopen·폐기·백로그 편집·그래프 편집 |
| 백그라운드 실행기(24시간 위임 자격) | 에이전트 MCP·프로젝트 범위 REST 호출 | 게이트 승인, 프로젝트 등록, 다른 자격 발급 |
| 파이프라인(서버, 그래프의 자동 경계) | 게이트 없는 경계 전이(actor `pipeline`, 원장에 남는다) | 게이트가 있는 경계, 되돌리기·보류·Reopen·폐기 |
| Stagekeeper 서버 | 인증·인가, 상태 기계, 동시성, 감사 이벤트 강제 | 사용자 모델 실행 |
| 플러그인 | 에이전트 정의·템플릿·MCP 연결을 사용자 저장소에 물질화, 기기 연결로 받은 `hu_`를 기기에 저장 | 서비스 상태의 원본 보관, 토큰 출력 |

사람 전용 게이트는 프롬프트 관례가 아니라 서버의 도구 집합과 전이 규칙으로
강제한다. FSD 폴더 구조는 이 보안 경계를 대체하지 않는다.

개인 프로젝트는 한 사용자에게 직접 귀속된다. `projects/access-query`가 직접 소유권과 저장된
사용 가능 상태를 읽고 entitlement facade를 통해 웹/MCP/템플릿/런북에 같은 판정을 제공한다.
`projects/availability-service`는 등록·플랜·사용 목록의 원자적 변경과 원장을 소유한다.
`projects/connection-service`는 데이터 보존형 연결 해제·웹 재연결을 소유한다. 두 writer는 같은 User 행 잠금을
공유한다. `tokens`는 기기 연결 요청과 그 발급, 사용자 토큰의 이름·승인 허용·사용 기록과 실행기 위임 자격 발급을 소유하며 이 잠금을 쓰지 않는다.
연결된 미선택 프로젝트는 웹 읽기·사용 선택·연결 해제와 agent MCP project_get을 허용한다.
해제된 프로젝트는 등록 상한을 점유하지 않고 소유자에게 읽기 전용으로 남는다. 토큰은 폐기하지 않으며
project_get을 포함한 새 연동 요청을 차단한다. 재연결은 기존 id/slug/데이터를 복원하는
명시적 웹 동작이다. 상세 계약과 활성화 순서는 [repository-disconnection.md](./repository-disconnection.md)를 따른다.
repoOwner는 GitHub 계정이며 외부 owner DTO로 변환한다. 개인 프로젝트의 ProjectMember와 legacy owner
storage는 제거됐다. 일반 runtime은 legacy 구조를 읽거나 쓰지 않는다. 구버전 D2 복구 CLI·SQL과
D3 리허설은 2026-10-23 폐기했고, 현행 무결성의 읽기 전용 검사와 migration 이력은 유지한다.
운영 복구는 [repository-disconnection.md](./repository-disconnection.md)의 현재 상태 보존 계약을 따른다.

**에이전트 정의는 스텁으로 물질화된다(Phase 4).** 플러그인이 사용자 저장소에 쓰는
`.claude/agents/*.md`는 역할·굳은 규칙·구동 규칙까지이고, 절차의 단계 본문은
서버에 남는다. 서브에이전트는 `mcp__harness__agent_next`로 지금 할 한 단계를 받아
수행하고 `outcome`과 반환받은 `receipt`를 함께 보낸다. 커서는 `AgentRun`이며
범위가 확인된 outcome 시도마다 `AgentRunStep`에 수락/거절 감사 기록을 남긴다.
수락 기록과 커서 revision 갱신은 원자적이고, 거절 기록은 단계 증거가 아니다.
무엇을 내려줄지는 `packages/shared/templates/deliver.mjs` 하나가
정하고, 서버와 생성기의 로컬 우회로가 같은 함수를 쓴다.

## 데이터와 규칙의 소유권

| 대상 | 단일 소유 위치 | 이유 |
| --- | --- | --- |
| 프로젝트, 백로그, 보드, 게이트 이벤트, 보고 경로 | Postgres | 여러 세션과 기기에서 공유하는 상태의 진실 |
| 상태 전이·텍스트 제한 같은 순수 규칙 | `packages/app-core` | 웹과 MCP가 같은 판정을 재사용 |
| 인증·인가·트랜잭션·MCP 등록 | `src/server` | 런타임과 저장소에 결합된 application service |
| 화면 조합과 사용자 상호작용 | `src/fsd` | 제품 의미에 따라 응집된 프런트엔드 코드 |
| GitHub 저장소 주소 해석 | `packages/shared/github/repo-url.mjs` | 웹·서버·플러그인의 공통 계약 |
| GitHub 파일 URL 생성 | `src/fsd/entities/board-item/model/doc-link.ts` | 보드 표현의 public API |
| URL과 Next.js lifecycle | `src/app` | framework adapter이자 composition root |
| 계획서·행위자 상세 기록 | 연결된 사용자 저장소 | 코드 변경과 함께 검토되는 산출물 |
| 워크스페이스·검증 명령 | 사용자 저장소의 `harness.json` | 코드와 함께 변하는 코드 인접 설정 |
| **에이전트 절차의 단계 본문** | Postgres(`Template`) — 원문은 private 저장소 | 본문이 서비스의 실체다. 파일로 내려가면 로컬 파이프라인이 그대로 선다 |
| **에이전트가 지금 서 있는 단계** | Postgres(`AgentRun`·`AgentRunStep`) | 커서가 서버에 있어야 단계 열거를 막고 감사가 남는다 |
| **파이프라인 그래프와 커서** | Postgres(`Pipeline`·`PipelineDefinition`·`PipelineRule`·`PipelineVersion`·`PipelineRun`) — 규칙은 `packages/app-core/pipeline/pipeline.mjs` | 순서가 서버에 있어야 강제·계수·감사가 된다. 런북에 글로 있으면 세션이 순서를 기억으로 바꿔도 서버가 모른다 |
| 플랜과 상한 | `packages/shared/plans/limits.mjs`의 `LIMITS` | 웹 화면·MCP·생성기가 같은 표로 판정하고 `/billing`이 그것을 렌더 |

## 최상위 의존성

```text
src/app ─────► src/fsd
   │              │ api/*.server.ts 또는 "use server" adapter만
   └──────────► src/server ─────────► packages/app-core
                    │
                    ├───────────────► Prisma/Postgres
                    └───────────────► 외부 인증·MCP 라이브러리

src/fsd/pages → widgets → features → entities → shared

src/fsd, src/server ───────► packages/app-core ─────► packages/shared 공개 entry
src/fsd, src/server ───────► packages/shared 공개 entry
plugin ───────► plugin/runtime, plugin/lib (shared 명세 closure의 생성물)
packages/shared ─X─► src, app-core, plugin, npm package
packages/app-core ─X─► src, plugin, npm package, Node 전용 모듈
src/server ─X─► src/fsd
```

`src/app`과 서버 전용 FSD adapter가 조합을 담당한다. `src/server`가 UI 모델을
알게 하거나, entity가 feature를 import하게 해 순환을 만들지 않는다.

## 런타임 경계

- 기본은 React Server Component다. 상호작용이 필요한 가장 작은 leaf에만
  `"use client"`를 둔다.
- Client Component가 import하는 `index.ts`는 브라우저 안전해야 한다.
- DB, secret, `server-only` 코드가 필요한 export는 `index.server.ts`에서만
  공개한다.
- Route Handler와 page는 직접 정책을 재구현하지 않고 `src/server` 또는 FSD의
  server public API를 호출한다.
- object-level 인가는 실제 데이터를 읽거나 바꾸는 page, Route Handler, Server
  Action에서 수행한다. layout/proxy 검사만으로 대신하지 않는다.

## 배포 단위와 비배포 단위

현재 저장소는 단일 Next.js package다. `packages/shared`·`packages/app-core`·`plugin`은 별도 npm
workspace가 아니라 같은 저장소의 배포 재료다. 서버 endpoint가 크게 늘거나
독립 배포가 필요해질 때만 backend package 분리를 새 ADR로 검토한다.

## 슬롯 실행 저장 경계

`pipeline/run-service.ts`, `pipeline/board-service.ts`, `agents/run-service.ts`는 주입된 Prisma client를 사용한다. `pipeline/api.ts`와 `agents/api.ts`는 주입형 진입점이며 `agents/runs.ts`도 주입된 보드 factory를 쓴다. 운영 singleton 연결은 `pipeline/board.ts`와 각 모듈의 `api.server.ts`가 맡는다. slots-v1은 entry별 실행과 보고서를 결합하며, owner 행 잠금 아래 개설 상한을 지킨다. 기존 null 형식은 별도 호환 경로로 읽는다. 사용자 정의 역할과 Workspace 스키마 확장은 포함하지 않는다.
