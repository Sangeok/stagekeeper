---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-05"
approved-by: "user"
approved-at: "2026-12-05"
approval-scope: "1·2·3단계 구현과 검증. 3단계(옛 토큰 테이블 삭제)는 1·2단계 승격 후 운영 확인을 거쳐 진행한다. 커밋·푸시·PR·병합은 별도 지시."
completed-at: "2026-12-06"
verification-summary: "1·2단계는 PR #558·#565로 `dev`에 병합되어 `main` `310b56e7`로 승격했고, 후속 문구·접근성 정리 #569는 `89086a7b`로, 3단계는 PR #571로 `main` `539d1fa1`로 승격했다. 승격마다 client-init-smoke·agent-eval·pipeline-smoke(Windows·macOS)와 공유 배포 인수가 통과했고 pipeline-smoke의 harnessErrors·stepRefusals는 0이었다. 운영에서 브라우저 기기 연결 한 건이 받기까지 끝났고, 3단계 뒤 운영 DB에 `ProjectToken`·`OwnerToken`이 없음을 읽기 전용으로 확인했다. 완료 뒤 2026-12-07에 `539d1fa1`을 macOS의 실제 Codex로 확인했다(`docs/test-reports/completed/2026-12-07-codex-539d1fa-acceptance.md`, 판정 fail). 비공개 Codex CI의 설치·업데이트·파이프라인과 운영 세션 승인은 통과했고, init eval은 평가 시험 코드 결함으로 실패했다. Windows의 Codex 세션 승인은 확인하지 않았다."
closed-at: null
closed-by: null
closed-reason: null
owners: []
related:
  - "docs/architecture/protocol.md"
  - "docs/architecture/invariants.md"
  - "docs/architecture/system-overview.md"
  - "docs/architecture/repository-disconnection.md"
  - "docs/conventions/product-copy.md"
  - "docs/proposals/active/codex-natural-language-pipeline.md"
  - "docs/proposals/completed/2026-09-09-session-approval-channel.md"
  - "docs/proposals/completed/2026-09-22-user-scoped-project-identity.md"
---

# 토큰을 하나로 줄이고 기기 연결로 바꾸기

## Summary

지금 사용자는 프로젝트 토큰(`hs_`), owner 토큰(`ho_`), 사용자 토큰(`hu_`) 세 가지를 발급하고, 각각을 다른 환경변수에 저장해야 한다. 소유자도 각 토큰의 역할을 설명하지 못할 만큼 헷갈린다. 이 제안은 세 단계로 이를 정리한다. 1단계는 사용자 토큰 하나만 남기고 세션 승인을 그 토큰의 "승인 허용" 스위치로 옮긴다. 2단계는 토큰 복사·저장을 브라우저 기기 연결로 바꿔 화면에서 "토큰"이라는 말을 없앤다. 3단계는 옛 토큰 테이블을 지운다. 사용자는 아직 없으므로 옛 토큰은 전환 기간 없이 바로 거부한다.

## Goal

- 사용자가 토큰 종류를 구분하거나 저장 위치를 알 필요가 없게 한다. 목표 상태에서 사용자가 하는 일은 `/harness:init` → 브라우저에서 터미널의 코드를 입력하고 [허용] → 클라이언트 재시작이다.
- 세션 승인(Claude Code·Codex 대화에서 게이트 열기, Pro·Max)은 유지하고, Claude Code와 Codex에서 같은 방식으로 동작하게 한다.
- 사람이 없는 실행기(백그라운드 실행기, 역할 에이전트, Codex 관리형 메인 루프)가 승인하지 못한다는 보장은 지금보다 약해지지 않아야 한다.
- 작업 유형: 인증·인가 경계 변경, 데이터 구조 추가(마이그레이션), MCP·REST 계약 변경, 플러그인 동작 변경, 웹 화면·문구 변경, 삭제, 문서 갱신.

비목표:

- 프로젝트별 세션 승인 스위치. 승인 허용은 기기(토큰) 단위다.
- CI처럼 브라우저가 없는 환경의 직접 발급 경로. 필요해지면 별도 제안으로 추가한다.
- MCP OAuth 인가 서버 구축(2026-09-22 제안서 155행에서 보류한 이유가 그대로 유효하다).
- `harness` 식별자(`harness.json`, `/harness:init`, `HARNESS_TOKEN`, `mcp__harness__*`)를 Stagekeeper로 바꾸는 이름 정리.
- Codex 실행 위임 방식 변경.

실패로 보는 결과(기술적으로 동작해도):

- 화면이나 안내에 토큰 종류가 여전히 둘 이상 보인다.
- 백그라운드 실행기, 역할 에이전트, `tools:` 줄이 없는 Claude 하위 에이전트 중 하나라도 `gate_approve`를 호출할 수 있다.
- 토큰 값이 에이전트 대화, 셸 기록, 화면 출력, 공유되는 dotfile(`~/.zshrc` 등)에 남는다.
- 연결 링크만으로 다른 사람의 컴퓨터가 내 계정에 연결된다.

## Proposal Size

`proposal-size`: `standard`

선택 근거: 인증 흐름 변경, 마이그레이션 두 건(1·3단계), MCP·REST 계약 변경, 라우트 삭제·이름 변경, 다섯 개 이상 파일 변경, 단순 revert로 되돌릴 수 없는 데이터 삭제(3단계)가 모두 해당한다.

## Current State

### 세 토큰과 쓰임

| 토큰 | 발급 위치 | 저장 위치 | 하는 일 |
| --- | --- | --- | --- |
| `hs_` 프로젝트 토큰 | 프로젝트 Tokens 탭, 웹 프로젝트 생성 직후(`src/fsd/features/create-project/api/create-project.server.ts:43`) | 터미널마다 `HARNESS_TOKEN` | 프로젝트 하나에 대한 에이전트 도구·REST 호출. 프로젝트가 토큰에 묶여 있어 slug가 필요 없다 |
| `hu_` 사용자 토큰 | `/settings/tokens` | 사용자 환경변수 `HARNESS_TOKEN` | 내가 소유한 모든 프로젝트에 대한 에이전트 도구·REST 호출. 호출마다 slug로 프로젝트를 고르고 `ownerUserId`로 확인한다(`src/server/rest/scope.ts:33-45`) |
| `ho_` owner 토큰 | 프로젝트 Tokens 탭(Pro·Max) | 터미널마다 `HARNESS_OWNER_TOKEN` | `/api/mcp/owner`의 `gate_approve` 한 개(`src/server/mcp/owner-tools.ts:30`) |

토큰 형식과 종류는 `packages/shared/tokens/format.mjs:1`의 `TOKEN_KINDS` 하나가 정한다. CI 게이트 리허설(client-init-smoke, pipeline-smoke, Codex macOS, shared-distribution)은 이미 `hu_`만 쓴다.

### 세션 승인과 실행기 격리

- Claude Code: init 지침이 `HARNESS_OWNER_TOKEN`이 있을 때만 `harness_owner`를 사용자 범위로 등록한다(`plugin/skills/init/SKILL.md:162-163,206-207`).
- Codex: init(`plugin/bin/harness-codex.mjs:88`)은 `harness`만 등록한다. owner 토큰 발급 화면이 Codex용 등록 명령을 보여 주므로(`src/fsd/entities/project-token/model/connect-command.ts:52-53`) 손으로만 등록할 수 있다. Codex 파이프라인 지침은 "Do not approve gates yourself"라고 적는다(`plugin/codex/skills/stagekeeper-pipeline/SKILL.md:139-140`).
- 백그라운드 Claude 실행기는 허용 목록에 `mcp__harness`만 둔다(`plugin/runtime/background.mjs`의 `backgroundSettings`). 승인 서버 도구는 명시적으로 금지되지 않고 목록에 없어서 막힌다. 실행 모드가 `auto`일 수 있다(`runArguments`).
- Codex 관리형 프로세스(메인 루프, 역할)는 `harness` 외의 모든 MCP 서버를 끄고 환경변수를 비운 채 실행된다(`plugin/runtime/codex-server.mjs`의 `inheritedPolicyOverrides`, `plugin/runtime/codex-agent.mjs:55`).
- Claude 하위 에이전트의 도구 제한은 역할 정의의 `tools:` 줄에 기댄다. `plugin/runtime/claude-agent.mjs`의 `renderClaudeRole`은 있는 줄만 고치고, 줄이 없는 역할을 거부하는 검사는 이 저장소에 없다. 역할 본문은 별도 템플릿 저장소에서 온다.

### 토큰에 묶인 다른 상태

- 실행 기록의 토큰 id는 외래 키가 없는 문자열이다: `Runner.tokenId`(`prisma/schema.prisma:91`), `AgentRun.tokenId`(`:377`), `ModelAttempt.tokenId`(`:610`). 테이블을 지워도 기록이 cascade로 지워지지 않는다.
- 하지만 실행 소유권은 토큰 id로 비교한다: `src/server/pipeline/model-execution.ts:41,104,199`, `src/server/pipeline/board-service.ts:363`. 옛 토큰으로 잡힌 작업은 새 토큰으로 이어받지 못하고 "ownership changed"로 거부된다.
- 저장소 연결 해제는 그 프로젝트의 `hs_`·`ho_`를 폐기한다(`src/server/projects/connection-service.ts:47-48`). 화면 문구도 두 토큰을 말한다(`src/fsd/features/manage-project-connection/ui/project-connection-control.tsx:90,93`).
- 보드 첫 안내의 "토큰 발급" 단계는 활성 `hs_` 개수로 판단한다(`src/fsd/widgets/turn-banner/api/turn-data.server.ts:38`).

### 토큰 저장

- Windows: 발급 화면의 PowerShell 명령이 사용자 환경변수(레지스트리)에 저장한다(`connect-command.ts:24-36`). Windows 로그인 자동 시작은 레지스트리에서 `HARNESS_TOKEN`을 읽는다(`plugin/bin/harness-background.mjs:528-534,558`).
- macOS·Linux: 사용자가 `export HARNESS_TOKEN="hu_…"`를 `~/.zshrc`나 `~/.bashrc`에 직접 넣는다(`connect-command.ts:39-41`). 값이 dotfile 안에 그대로 남는다.
- MCP 등록에는 `${HARNESS_TOKEN}` 참조만 들어간다. 2026-09-22 제안서(709행)는 토큰 값을 에이전트 대화로 받지 않기 위해 "기기당 1회 수동 저장"을 남겼다.

## Decisions

소유자와의 설계 대화(2026-12-05)에서 정한 내용이다.

1. 세션 승인은 유지한다.
2. 사용자 토큰은 `hu_` 한 종류만 남기고 `hs_`·`ho_`는 없앤다.
3. 승인 허용은 토큰(기기)마다 있는 스위치다. 새 토큰은 기본으로 켜지고, 기존 `hu_`는 꺼진 상태로 옮긴다.
4. 스위치는 웹에서만, 언제든 바꿀 수 있고, 다음 승인 요청부터 바로 적용된다. 로컬 설정으로는 바꿀 수 없다. 실행기나 유출된 토큰을 가진 쪽이 스스로 켤 수 없어야 하기 때문이다.
5. 프로젝트별 승인 스위치는 만들지 않는다.
6. 옛 토큰은 배포 즉시 거부한다. 별도 공지는 하지 않으며, 오류 없이 깔끔하게 거부만 되면 된다. 테이블은 3단계에서 지운다.
7. init은 Claude Code와 Codex 모두에서 승인 서버를 항상 등록한다. 요금제나 스위치가 바뀌어도 init을 다시 할 필요가 없다.
8. Codex 세션 승인은 Claude Code와 같게 한다.
9. 진행 중인 Codex 제안서의 `hs_` 조건과 승인 절차 문구는 1단계 변경에서 함께 고친다.
10. 토큰 복사·저장을 브라우저 기기 연결로 바꾼다. 화면 이름은 "연결된 기기(Connected devices)"다.
11. 연결 허용은 코드 확인을 거친다(방식은 결정 15). 요청은 10분 뒤 만료된다.
12. macOS·Linux에서 토큰 값은 `~/.stagekeeper/` 아래 파일(권한 600)에 두고, 셸 설정 파일에는 그 파일을 불러오는 줄만 넣는다.
13. 웹에서 프로젝트를 만든 직후에는 토큰 대신 연결 안내를 보여 준다.
14. 사람이 없는 백그라운드 실행기는 토큰 단계까지 막는다. 실행기가 띄우는 자식 프로세스(모델 세션과 그 안에서 실행되는 저장소 코드)는 승인할 수 없는 자격만 받는다. 사람이 보는 대화 세션은 도구 단계 보호와 권한 확인을 유지한다(설계 검토 후 결정).
15. 연결 코드는 사용자가 웹에 직접 입력한다. 링크에는 코드를 넣지 않는다(설계 검토 후 결정).
16. 플러그인은 서버 주소 기본값 `https://stagekeeper.dev`를 갖는다. 2026-09-22 제안서의 C11(서버 주소 기본값 금지)에 대한 예외로 승인되었다. `HARNESS_SERVER`와 `--server`는 계속 우선한다(설계 검토 후 결정).
17. 2단계의 토큰 저장 보호는 지금 수준을 유지한다(2026-12-06, 1단계 구현 검토 후 결정). OS 격리나 OS 자격 저장소를 쓰지 않는다. 같은 사용자의 프로세스가 저장 파일, 레지스트리, 프로세스 환경에서 실제 `hu_`를 읽는 경로는 남는 위험으로 둔다. 백그라운드 실행기는 자식 프로세스 환경에 실제 토큰을 넣지 않는 데까지 보장한다.

설계자가 정한 것(소유자 확인 대상):

- 기기 이름은 컴퓨터 이름과 OS로 자동으로 붙이고, 웹에서 바꿀 수 있다. 연결에는 만료일이 없다.
- 이미 연결된 기기에서 init을 다시 하면 기존 연결을 쓴다. 폐기된 연결이면 다시 연결한다.
- 웹의 직접 발급 폼은 2단계에서 지운다.
- 프로젝트 Tokens 탭은 지우고 `/settings/tokens`는 `/settings/devices`로 바꾼다. 옛 주소로 연결해 주는 처리는 두지 않는다.
- Free에서는 승인 스위치를 숨긴다.
- 기존 `hu_`는 승인 꺼짐으로 옮긴다.
- 플러그인 스크립트는 플러그인이 관리하는 저장소(macOS·Linux 파일, Windows 레지스트리)를 먼저 읽고, 없으면 프로세스 환경변수를 읽는다. 셸 설정 파일에 사용자가 예전에 넣은 평문 `HARNESS_TOKEN` 줄은 고치지 않고 위치를 알려 지우도록 안내한다.
- 템플릿 저장소(`Sangeok/harness-templates`)의 런북과 에이전트 문구도 1단계에서 함께 고친다. 고치지 않으면 세션 승인이 프로젝트 누락으로 실패하고, 안내에 옛 토큰이 남는다.

### Approaches

| 접근 | 내용 | 판단 |
| --- | --- | --- |
| A. `hu_` 하나 + 승인 허용 스위치 | 승인 서버는 분리해 두고, 같은 토큰이 스위치와 요금제를 통과할 때만 승인한다 | **채택.** 토큰 종류가 하나가 된다. 실행기 격리는 이미 서버 분리와 실행기 설정이 맡고 있다 |
| B. `hu_`와 계정 단위 `ho_` 두 종류 | `hs_`만 없애고 `ho_`를 계정 단위로 바꾼다 | 기각. "왜 둘인가"라는 헷갈림이 남는다 |
| 세션이 띄운 승인 링크를 웹에서 클릭 | 세션 승인을 웹 클릭으로 대신한다 | 기각. 브라우저를 오가지 않으려는 세션 승인의 목적과 맞지 않는다 |
| 코드 확인 없는 [허용] 링크 | 연결을 한 번의 클릭으로 끝낸다 | 기각. 공격자가 자기 기기에서 시작한 링크를 보내면 그 기기가 피해자 계정에 연결된다 |
| MCP OAuth | 클라이언트 자체 로그인 | 기각. 인가 서버를 새로 지어야 하고, 플러그인 스크립트와 백그라운드 실행기는 클라이언트의 로그인 정보를 쓸 수 없어 별도 자격이 계속 필요하다 |

## Scope

포함 범위:

- 1단계: `hs_`·`ho_` 수용·발급·관리 경로 제거, 승인 허용 스위치, 승인 서버의 `hu_` 수용, 두 클라이언트의 승인 서버 상시 등록, 백그라운드 실행기의 승인 불가 자격, 역할 도구 제한 검사, 템플릿 저장소 런북·에이전트 문구 갱신, 관련 화면·문서·Codex 제안서 갱신.
- 2단계: 기기 연결 흐름(서버·웹·플러그인), "연결된 기기" 화면, 직접 발급 폼 제거, OS별 저장, 서버 주소 기본값, 관련 문서.
- 3단계: `ProjectToken`·`OwnerToken` 테이블과 관계 삭제.

제외 범위:

- 위 비목표 전부.
- 실행 기록에 남은 옛 토큰 id 문자열의 정리. 외래 키가 없고 읽는 화면도 없으므로 남겨 둔다.
- 로그 가림 정규식의 `hs_`·`ho_` 항목(`plugin/runtime/codex-main-loop.mjs`, `codex-thread.mjs`, `resident-commit.mjs`, `harness-watch.mjs`, `mcp-client.mjs`). 남겨도 해가 없으므로 손대지 않는다.

## Proposal

### 1단계 (PR 1): 토큰 한 종류와 승인 허용 스위치

데이터

- `UserToken`에 승인 허용 열을 더한다. 새 행의 기본값은 켜짐이다. 마이그레이션은 기존 행을 꺼짐으로 둔다. 열 이름은 구현자가 정한다.
- `ProjectToken`·`OwnerToken` 테이블은 남기되 어떤 코드도 읽거나 쓰지 않는다.

서버

- `TOKEN_KINDS`와 `parseBearer`는 `hu_`만 받는다. 옛 접두는 형식 오류와 같은 401로 떨어진다.
- `/api/mcp`와 REST 경로(`templates`, `runbook`, `project`, `runner`)는 `hu_`만 받는다. 구현은 사용자 범위 경로(`resolveUserScope`와 slug 확인)로 통일하고, `hs_` 경로는 지운다.
- `/api/mcp/owner`는 `hu_`를 받는다. `gate_approve` 입력에 `project`(slug)가 추가된다. 이는 MCP 계약 변경이다. 확인 순서는 다음과 같다: 토큰 유효 → 프로젝트 소유 → 연결·사용 가능 → 토큰의 승인 허용 → 요금제 → 요청 한도 → 게이트. 스위치가 꺼져 있으면 웹의 연결된 기기 화면(2단계 전에는 `/settings/tokens`)에서 켜라는 문구로 거부한다. 원장 기록(`actor: "human"`, `channel: "session"`, `actorRef: userId`)은 바꾸지 않는다.
- 토큰 사용 기록, 이름 바꾸기, 폐기에서 `agent`·`owner` 종류를 지운다.
- 연결 해제는 더 이상 토큰을 폐기하지 않는다. `hu_`는 지금처럼 보존한다.
- 옛 토큰으로 잡힌 실행 소유권(`Runner`, 진행 중 `ModelAttempt`·배정 실행)이 `hu_` 세션의 이어받기를 막지 않게 한다. 방법(마이그레이션에서 정리할지, 소유 비교에서 퇴역 토큰을 해제된 것으로 볼지)은 구현자가 정한다. 사람이 DB를 손으로 고치지 않아도 되어야 한다.

웹

- 프로젝트 Tokens 탭(`src/fsd/shared/routes/project.ts:7`, `src/app/(app)/p/[slug]/tokens`, `src/fsd/pages/project-tokens`)과 owner 토큰 발급·표시 UI(`manage-token`의 owner 폼, `owner-token-reveal.tsx`)를 지운다.
- `/settings/tokens` 목록에 토큰마다 승인 허용 스위치를 둔다. Free에서는 스위치를 숨기고 "세션 승인은 Pro·Max에서 쓸 수 있다"는 한 줄만 보여 준다. 저장된 값은 요금제와 관계없이 유지되고, 서버가 승인할 때 요금제를 다시 확인한다.
- 웹 프로젝트 생성은 토큰을 발급하지 않는다. 직후 화면과 보드 첫 안내는 "토큰 발급" 대신 "`/settings/tokens`에서 토큰 발급 후 저장소에서 init 실행" 흐름으로 바꾼다(2단계에서 다시 바뀐다). "토큰" 단계의 완료 판단은 활성 `hu_` 보유 여부로 바꾼다.
- 연결 해제 화면의 `hs_`·`ho_` 문구를 지운다.
- 공개 문서 페이지(`src/fsd/pages/docs`의 security, getting-started, approval-gates와 `docs-pages.ts`)의 토큰 세 종류 설명을 한 종류로 고친다.

플러그인(공통)

- 토큰 확인은 `hu_`만 받는다. 안내 문구도 맞춘다("must be a project or user token" 등).
- 승인 도구 설명과 두 클라이언트의 지침에 같은 규칙을 둔다: "사용자가 이 대화에서 승인하라고 말했을 때만 `gate_approve`를 호출한다." Codex 지침 139-140행의 "Do not approve gates yourself"를 이 규칙으로 바꾼다.
- 플러그인 버전을 올린다.

플러그인(Claude Code)

- init 지침은 `HARNESS_OWNER_TOKEN` 분기를 지우고, `harness`와 함께 `harness_owner`(`<base>/api/mcp/owner`, `Authorization: Bearer ${HARNESS_TOKEN}`)를 항상 사용자 범위로 등록한다. 권한 허용 목록에 승인 도구를 넣지 않는다. 승인할 때마다 Claude Code의 권한 확인을 거친다.
- 백그라운드 실행기는 설정의 `deny`와 `--disallowedTools` 양쪽에 승인 서버 도구를 넣는다. `auto` 모드에서도 호출할 수 없어야 한다.
- 백그라운드 실행기는 자식 프로세스에 실제 `hu_`를 넘기지 않는다. 지금은 `process.env`를 통째로 넘기고(`plugin/bin/harness-background.mjs:610`), 허용 명령에 저장소의 검증 명령이 들어 있어(`plugin/runtime/background.mjs:87`) 저장소 코드가 토큰으로 승인 서버를 직접 부를 수 있다. 자식은 승인할 수 없는 자격만 받는다. 방식은 서버가 발급하는 승인 불가 보조 토큰과, Codex 실행기처럼 부모가 실제 토큰을 쥐고 `harness` 도구만 중계하는 로컬 중계 중에서 구현자가 고른다. 같은 사용자의 프로세스로서 자식이 `~/.stagekeeper/` 파일, 레지스트리, 다른 프로세스의 환경을 직접 읽는 경로는 이 요구에 포함하지 않는다(결정 17).
- Claude 역할을 만들 때 `tools:` 줄이 없거나 승인 도구를 포함한 역할은 거부한다(fail closed). 검사 위치(템플릿 배포 서버 또는 플러그인 렌더링)는 구현자가 정하되, 두 위치 중 하나에는 반드시 있어야 하고 테스트로 고정한다.

플러그인(Codex)

- `harness-codex.mjs` 등록 단계가 `harness_owner`를 `bearer_token_env_var = "HARNESS_TOKEN"`로 함께 등록한다. 승인 도구는 자동 승인되지 않고 매번 묻도록 둔다.
- 관리형 프로세스가 `harness_owner`를 계속 끈 채 실행되는지 테스트로 고정한다.
- 웹의 Codex owner 등록 명령(`codexOwnerMcpCommand`)을 지운다.

문서

- `protocol.md`, `invariants.md`(46·84·92행 부근), `system-overview.md`, `repository-disconnection.md`, `README.md`의 토큰 표, `product-copy.md` §9와 첫 실행 안내를 한 종류 기준으로 고친다.
- `docs/proposals/active/codex-natural-language-pipeline.md`: 84·142-143행의 `hs_` 조건을 `hu_` 기준으로 바꾸고, 82행의 "소유자 승인은 기존 절차" 부분에 세션 승인을 적는다. 고친 이유로 이 제안서를 링크한다.

템플릿(별도 저장소 `Sangeok/harness-templates`)

- 런북의 "이 세션에서 승인하기" 절은 owner 토큰을 전제로 쓰여 있다. 승인 허용 스위치와 "사용자가 말했을 때만" 규칙 기준으로 고친다.
- 런북의 프로젝트 범위 규칙이 `mcp__harness_owner__gate_approve`에도 `project`를 넣게 한다.
- 에이전트 템플릿의 옛 `hs_` 문구를 지운다.
- 템플릿 릴리스는 서버·플러그인과 같은 승격에 묶는다. 승격 전 `pipeline-smoke`를 `--field templates-ref=<템플릿 브랜치>`로 돌린다. 런북 버전이 바뀌어 필요한 init 재실행은 기존 런북 갱신 안내를 따른다.

### 2단계 (PR 2): 기기 연결

연결 흐름

~~~text
/harness:init (Claude) 또는 $harness-init (Codex)
→ 저장된 토큰이 있고 유효하면 그대로 쓴다
→ 없거나 폐기되었으면 연결 스크립트가 서버에 연결 요청을 만든다
→ 터미널에 연결 주소와 짧은 코드(예: KXRT-4821)를 표시하고 브라우저를 연다. 주소에는 코드를 넣지 않는다
→ 웹(GitHub 로그인 필요): 사용자가 터미널의 코드를 입력하면 기기 이름, OS, 요청 시각을 보여 주고 [허용]/[거부]
→ 스크립트가 받기 전용 비밀로 결과를 받아 저장하고, 재시작을 안내한다
~~~

서버·데이터

- 연결 요청 모델을 더한다. 표시 코드, 받기 비밀의 해시, 기기 이름, OS, 생성·만료(10분) 시각, 상태(대기·허용·거부·수령·만료), 허용한 사용자, 발급된 토큰 id를 저장한다.
- 엔드포인트는 세 개다: 요청 생성, 결과 받기(받기 비밀 필요, 토큰은 정확히 한 번만 내준다), 웹의 코드 입력과 허용·거부(로그인 세션 필요). 요청 생성, 코드 입력, 받기 시도에는 요청 수 제한을 둔다. 코드 입력 제한은 무작위 대입을 막는 수준이어야 한다.
- 허용하면 `hu_`를 발급한다. 승인 허용은 기본 켜짐이고, 기기 이름과 OS는 토큰의 이름과 정보로 남는다. 만료일은 없다.

플러그인

- 연결 스크립트는 토큰 값을 표준 출력, 대화, 명령줄 인자, 셸 기록에 남기지 않는다. 에이전트는 "연결됨/거부됨/만료됨" 같은 상태만 본다.
- 저장
  - Windows: 사용자 환경변수 `HARNESS_TOKEN`·`HARNESS_SERVER`. 값은 인자가 아닌 표준 입력으로 넘긴다.
  - macOS·Linux: `~/.stagekeeper/` 아래 파일(디렉터리 700, 파일 600)에 `HARNESS_TOKEN`·`HARNESS_SERVER`를 둔다. 셸 설정 파일에는 그 파일을 불러오는 한 줄만 중복 없이 넣는다. zsh는 `~/.zshrc`다. bash는 macOS에서 `~/.bash_profile`, Linux에서 `~/.bashrc`다. 그 밖의 셸에는 직접 넣을 한 줄을 안내한다.
- 플러그인 스크립트(init, watch, 백그라운드, mcp-client)는 플러그인이 관리하는 저장소(macOS·Linux 파일, Windows 레지스트리)를 먼저 읽고, 없으면 프로세스 환경변수를 읽는다. 재시작 전에도 스크립트는 새 토큰으로 동작하고, 예전 환경변수에 남은 폐기 토큰에 가려지지 않는다. MCP 연결은 클라이언트 재시작 뒤 환경변수로 받는다.
- 셸 설정 파일에 평문 `HARNESS_TOKEN` 대입 줄이 이미 있으면 고치지 않고, 파일과 줄 번호를 알려 지우도록 안내한다. 불러오는 줄은 그 뒤에 넣어 새 값이 이기게 한다.
- 서버 주소는 `--server`, `HARNESS_SERVER`, 저장 파일, 기본값 `https://stagekeeper.dev` 순서로 정한다. `protocol.md`와 init 지침의 "기본 서버 주소 없음"을 고치고, C11 예외를 적는다. 생성기는 지금처럼 저장소 파일에 서버 주소를 쓰지 않는다.

웹

- `/settings/tokens`를 `/settings/devices`(Connected devices)로 바꾼다. 헤더 링크도 바꾼다. 옛 주소로 연결해 주는 처리는 하지 않는다.
- 목록 열은 기기 이름(바꿀 수 있음), OS, 연결 시각, 마지막 사용, 승인 허용 스위치(Pro·Max), [연결 해제]다. 해제는 토큰 폐기다.
- 직접 발급 폼과 `TokenReveal`의 토큰 표시·저장 명령 단계를 지운다.
- 웹 프로젝트 생성 직후 화면과 보드 첫 안내는 "저장소에서 Claude Code나 Codex를 열고 `/harness:init` 또는 `$harness-init` 실행 → 기기 연결 → 파이프라인 실행"이다. "기기 연결" 단계의 완료 판단은 활성 `hu_` 보유다.
- 화면 문장에 "token"을 쓰지 않는다. `HARNESS_TOKEN`은 CI·고급 문서에서 "기기 연결 정보가 저장되는 변수"로만 설명한다.

### 3단계 (PR 3): 옛 테이블 삭제

- 1·2단계가 `main`에 승격되고 운영에서 문제가 없음을 확인한 뒤, `ProjectToken`·`OwnerToken` 테이블과 `Project`·`User`의 관계 필드를 지우는 마이그레이션을 만든다. AGENTS.md의 비호환 마이그레이션 절차(운영 `migrate deploy`와 `main` push를 연달아)를 따른다.
- 마이그레이션은 `20261206150000_drop_legacy_tokens`이다. 두 테이블을 가리키는 다른 테이블의 외래 키는 없어서 `DROP TABLE` 두 줄로 끝난다. 배포된 `main`(`310b56e7`)은 두 테이블을 읽지 않는다. 공유 배포 인수의 이전 서버(`85c66fb1`)는 `hu_` 요청에서 두 테이블을 조회하지 않고, 프로젝트 연결 해제에서만 쓴다. 인수는 연결 해제를 하지 않는다.

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `packages/shared/tokens/format.mjs` | update | 토큰 종류의 단일 정의 | medium: 플러그인과 서버가 함께 쓰는 공유 모듈. `plugin/lib` 생성물 갱신 필요 |
| `src/server/mcp/{auth,deps,owner-deps,owner-tools,tools,api.server}.ts`, `src/app/api/mcp/{route,owner/route}.ts` | update | 검증기와 승인 경로 | high: 인증 경계 |
| `src/server/rest/{scope,project-identity,runner,templates,runbook,project-registration}.ts` | update | `hs_` 경로 제거 | medium |
| `src/server/tokens/*` | update/delete | 발급·이름·폐기·사용 기록에서 `agent`·`owner` 제거 | medium |
| `src/server/projects/connection-service.ts` | update | 해제 시 토큰 폐기 제거 | low |
| `src/server/pipeline/{model-execution,board-service}.ts`, `src/server/runners` | update | 퇴역 토큰 소유권 해제 | medium: 실행 소유권 |
| `prisma/schema.prisma`, `prisma/migrations/*` | update | 승인 허용 열(1단계), 연결 요청(2단계), 테이블 삭제(3단계) | medium(3단계 high) |
| `src/app/(app)/p/[slug]/tokens`, `src/fsd/pages/project-tokens`, `src/fsd/features/manage-token`, `src/fsd/entities/project-token` | delete/update | 프로젝트·owner 토큰 UI | medium: 라우트 삭제 |
| `src/app/(app)/settings/tokens`, `src/fsd/pages/user-tokens`, `src/fsd/features/manage-user-token`, `src/fsd/shared/routes/{user-tokens,project}.ts`, `src/fsd/widgets/app-header` | update/move | 승인 스위치, 연결된 기기 화면, 경로 변경 | medium |
| `src/fsd/features/create-project`, `src/fsd/widgets/turn-banner`, `src/fsd/features/manage-project-connection` | update | 생성 직후 화면, 첫 안내, 해제 문구 | low |
| `src/fsd/pages/docs` | update | 공개 문서 | low |
| 기기 연결 서버 경로(새 파일) | add | 2단계 | high: 새 인증 진입점 |
| `plugin/bin/{harness-init,harness-codex,harness-background,harness-watch,harness-session}.mjs`, `plugin/runtime/{mcp-client,local-session,background,codex-server,claude-agent}.mjs` | update | 토큰 확인, 승인 서버 등록, 실행기 금지, 역할 검사, 저장 파일 읽기 | high: 실행기 격리 |
| 기기 연결·저장 스크립트(새 파일) | add | 2단계 OS별 저장 | high: 사용자 설정 파일 수정 |
| `plugin/skills/{init,watch,background}/SKILL.md`, `plugin/codex/skills/{harness-init,stagekeeper-pipeline}/SKILL.md` | update | 지침 | medium: 모델 행동 |
| 플러그인 manifest 두 개 | update | 버전 상승 | low |
| `docs/architecture/*`, `README.md`, `docs/conventions/product-copy.md`, `docs/proposals/active/codex-natural-language-pipeline.md` | update | 문서. `protocol.md`의 서버 주소 기본값 포함 | low |
| 템플릿 저장소 `Sangeok/harness-templates`의 런북(Claude, Codex)과 에이전트 템플릿 | update | 세션 승인 절차, `gate_approve`의 `project`, 옛 `hs_` 문구 | medium: 별도 저장소 릴리스와 승격 순서 |
| 위 영역의 테스트와 `tests/server`, `tests/templates`, `scripts/rehearsals`의 `hs_`·`ho_` 사용처 | update | `hs_` 픽스처를 `hu_`로 | medium |

## Safety Analysis

확인한 항목:

- [x] 앱 진입점과 라우팅 경계: 프로젝트 Tokens 탭 라우트 삭제, `/settings/tokens`→`/settings/devices`, 기기 연결 라우트 추가. 사용자가 없어 옛 주소 연결은 두지 않는다.
- [x] 정적 `import` / `export from`: `project-token` entity와 `manage-token` feature의 public API를 쓰는 곳을 이 문서의 영향 표에 모았다.
- [ ] dynamic `import()` 또는 lazy loading: 구현 단계에서 확인.
- [x] barrel export: `manage-token/index.ts`가 `NewTokenForm as NewUserTokenForm`을 내보낸다. 삭제할 때 사용자 토큰 폼 경로를 보존해야 한다(1단계).
- [x] 테스트와 스크립트 참조: 검색으로 찾은 `hs_`·`ho_` 사용 테스트 41개와 리허설 5개를 위 영향 표에 묶었다.
- [x] 정적 자산 URL 또는 `public` 직접 접근 가능성: 해당 없음.
- [ ] 타입 선언, 전역 선언, ambient module 영향: 구현 단계에서 확인.
- [x] 런타임 side effect: 2단계 스크립트가 사용자 셸 설정 파일과 레지스트리를 바꾼다. 같은 줄을 중복으로 넣지 않고, 기존 내용은 보존한다.
- [x] API 영향: MCP `gate_approve` 입력에 `project`가 추가된다. REST와 MCP에서 `hs_`를 거부한다. 기기 연결 엔드포인트가 새로 생긴다.
- [x] 출시된 plugin·서버와 함께 쓰는 상태: 아래 표. 사용자가 없어 전환 기간은 두지 않는다.

| 조합 | 결과 | 판단 |
| --- | --- | --- |
| 출시된 플러그인 + `hu_` + 새 서버 | 에이전트 도구와 REST는 그대로 동작. 옛 등록의 `harness_owner`(`${HARNESS_OWNER_TOKEN}`)는 401 | 허용. 플러그인 갱신과 init 재실행으로 해결 |
| 출시된 플러그인 + `hs_`/`ho_` + 새 서버 | 401 | 허용(결정 6) |
| 출시된 플러그인의 `gate_approve`(`project` 없음) + 새 서버 | 프로젝트 누락 오류 | 허용. 옛 등록은 어차피 401 |
| 새 플러그인 + 옛 서버 | 승인 서버가 `hu_`를 거부, 기기 연결 엔드포인트 없음 | 서버를 먼저 배포한다. 같은 `main` 승격에서 함께 나간다 |
| 옛 템플릿 릴리스 + 새 서버·플러그인 | 런북이 owner 토큰을 전제로 하고 `gate_approve`에 `project`를 넣지 않아 세션 승인 실패 | 허용하지 않는다. 템플릿 릴리스를 같은 승격에 묶는다 |

실행기 격리 근거:

- 승인 도구는 별도 서버(`/api/mcp/owner`)에 계속 둔다. 같은 서버에 합치면 `mcp__harness` 허용 규칙이 승인 도구까지 허용한다.
- Claude 백그라운드: 허용 목록 미포함에 더해 명시적 deny와 `--disallowedTools`를 둔다. deny는 권한 모드와 관계없이 우선한다. 자식 프로세스는 승인 불가 자격만 받으므로, 저장소 코드가 토큰을 꺼내 승인 서버를 직접 부르는 경로도 막힌다.
- Codex 관리형 프로세스: `harness` 외 MCP 서버를 끄고 `HARNESS_TOKEN`을 넘기지 않는다(`HARNESS_ROLE_CAPABILITY` 사용). 테스트로 고정한다.
- Claude 하위 에이전트: `tools:` 줄 강제 검사로 상속을 막는다.
- 사람이 앞에 있는 메인 세션: 승인할 때마다 클라이언트의 권한 확인을 거치고, 지침은 사용자가 말했을 때만 호출하게 한다. 이 세션과 하위 에이전트의 셸은 `HARNESS_TOKEN`을 읽을 수 있다. 그래서 토큰으로 승인 서버를 직접 부르는 경로가 남는다. 지금 `ho_`를 설정한 사용자와 같은 수준이며, 명령 실행마다 사람의 권한 확인을 거친다(결정 14).

## Approval

승인 메모:

- 2026-12-05 설계 대화와 설계 검토 질문(A·B·C)에 대한 소유자 답변을 반영한 문서로 구현을 지시받았다. 추가 조건 없음.
- 2026-12-06 1단계 PR #558이 `dev`에 병합되었다(`f05669d2`). 템플릿 저장소 PR(`Sangeok/harness-templates#21`)은 승격 때 함께 병합한다. 소유자가 2단계의 토큰 저장 보호 수준을 정했다(결정 17).
- 2026-12-06 1·2단계가 `main`(`310b56e7`)으로 승격되었다. 운영에서 기기 연결 한 건이 끝까지 성공했다(연결 요청 `received`, macOS 기기의 `hu_` 발급, 플러그인 `--check` 연결됨). 이 확인 뒤 소유자의 지시로 3단계를 진행했다.

## Execution Plan

1. 1단계 구현: 공유 토큰 모듈 → 서버 인증·승인 경로와 마이그레이션 → 실행 소유권 해제 → 웹 → 플러그인(Claude, Codex, 백그라운드 승인 불가 자격) → 문서·Codex 제안서 → 테스트·리허설 갱신 → 플러그인 버전 상승. PR을 `dev`로 연다. 같은 시기에 템플릿 저장소 PR을 열고, 서버·플러그인과 같은 승격에 묶는다. 구현 전에 현재 템플릿 릴리스의 Claude 역할에 `tools:` 줄이 모두 있는지 확인한다.
2. 1단계 병합 후 2단계 구현: 연결 요청 모델과 엔드포인트 → 웹 허용 화면과 연결된 기기 화면 → 연결·저장 스크립트(Windows, macOS·Linux) → init 두 개 → 문서 → 테스트 → 플러그인 버전 상승. PR을 `dev`로 연다.
3. 1·2단계를 `main`으로 승격한다. AGENTS.md의 승격 절차와 게이트(client-init-smoke, agent-eval, pipeline-smoke, shared-distribution-acceptance)를 따른다.
4. 운영 확인 후 3단계 PR.

## Verification Plan

실행할 검증:

~~~bash
npm run check
npm run verify:fsd
npm run verify:server
npm run verify:shared
npm run test:architecture
npm test
npm run test:web
npm run build
~~~

검증 기준:

- `hs_`·`ho_` Bearer는 MCP 두 곳과 REST 전 경로에서 401이다. 서버는 예외 없이 응답한다.
- `hu_` + 승인 허용 켜짐 + Pro는 `gate_approve`가 성공하고, 원장에 `channel: "session"`이 남는다. 꺼짐, Free, 남의 프로젝트, 연결 해제된 프로젝트는 각각의 사유로 거부된다. 스위치를 바꾸면 다음 요청부터 바로 적용된다.
- 백그라운드 실행기 설정에 승인 도구 deny와 `--disallowedTools`가 있다. `auto` 모드 인자에서도 그렇다.
- 백그라운드 실행기의 자식 환경에는 실제 `hu_`가 없다. 자식이 받은 자격으로 `/api/mcp/owner`를 부르면 거부된다. 2단계 이후에도 실행기가 저장 파일이나 레지스트리에서 읽은 실제 토큰은 자식 환경에 들어가지 않는다.
- Codex 관리형 프로세스 설정에서 `harness_owner`가 꺼져 있다. 사용자 범위 등록은 승인 도구를 자동 승인하지 않는다.
- `tools:` 줄이 없거나 승인 도구를 포함한 Claude 역할은 거부된다.
- 옛 토큰 id로 잡힌 `Runner`가 있는 상태에서 `hu_` 세션이 작업을 이어받는다.
- 2단계: 잘못된 코드 입력·만료·거부·두 번째 받기 시도가 모두 실패한다. 연결 주소에는 코드가 없다. 서버 주소가 없는 새 기기에서 init이 기본값으로 연결된다. 토큰은 표준 출력, 명령줄, 셸 기록에 나타나지 않는다. 저장 파일 권한은 600이다. 셸 설정 파일에 넣는 줄은 한 번만 들어가고 비밀값이 없다. 이 검증은 Windows와 macOS 양쪽 CI에서 돈다(`verification.md` 표에 per-OS로 기록).
- 승격 전: `pipeline-smoke`가 세션 승인 없이도 지금처럼 끝까지 돈다. Codex 세션 승인은 Windows·macOS에서 손으로 인수한다.

기존 실패와 신규 실패의 구분: 1단계 시작 전 `dev` 기준으로 같은 명령을 한 번 돌려 결과를 기록하고 비교한다.

## Verification Results

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| 기준선(`dev` ffd524af): `check`, `npm test`, `test:fsd`, `test:server`, `test:architecture` | 모두 통과 | 2026-12-05, 1단계 시작 전 |
| `npm run check` (lint·verify:fsd·verify:server·verify:shared·docs·ci-coverage·tsc·test:scripts) | 통과, 705 중 697 통과·8 건너뜀, 경고 0 | 1단계 작업 트리, 2026-12-05 |
| `npm test` | 768 중 721 통과·47 건너뜀·0 실패 | 플러그인 |
| `npm run test:fsd` | 375/375 | |
| `npm run test:server` | 489/489, 157/157 | colocated, bootstrap |
| `npm run test:architecture` | 587 중 580 통과·7 건너뜀 | |
| `npm run build`, `npm run test:build-output` | 통과, 15/15 | `/api/runner/credential` 생성, 프로젝트 Tokens 라우트 없음 |
| `npm run test:server:integration` | 로컬 미실행 | PostgreSQL이 없어 CI에서 확인. 퇴역 토큰 401, 마이그레이션, 승인 스위치, 위임 자격 사례 포함 |
| 템플릿 저장소 `templates.test.mjs` | 65/65 | 부모 저장소 미러에서 실행 |
| 2단계 `npm run check` (plugin-lib·lint·verify:fsd·verify:server·verify:shared·docs·ci-coverage·tsc·test:scripts) | 통과, 715 중 707 통과·8 건너뜀·0 실패 | 최종 리뷰 수정 뒤 `dev` 19e5c80e 위로 rebase한 커밋, 2026-12-06, macOS에서 `TMPDIR`을 realpath로 두고 실행 |
| 2단계 `npm run lint` | 통과(ESLint 경고 0, FSD·server·shared 경계와 design 토큰 검사 통과) | `check`와 별도로 한 번 더 실행 |
| 2단계 `npm run docs:check` | 통과, Markdown 271개·상대 링크 1586개·시험 보고서 70개 | `check` 안에서 실행. 지운 토큰 화면을 가리키던 완료 제안서 링크 2개는 커밋 고정 주소로 바꿨다 |
| 2단계 `npm run verify:ci-coverage` | 통과, job 27개·표 19행 | `check` 안에서 실행 |
| 2단계 `npm test` | 818 중 769 통과·49 건너뜀·0 실패 | 플러그인. 건너뜀은 Windows 전용이거나 이 호스트에서 돌 수 없는 사례 |
| 2단계 `npm run test:fsd` | 397/397 | |
| 2단계 `npm run test:server` | 525/525, 157/157 | colocated, bootstrap |
| 2단계 `npm run test:architecture` | 597 중 590 통과·7 건너뜀·0 실패 | |
| 2단계 agent-eval 스크립트 시험(`agent-eval-summary.test.mjs`, `codex-init-eval.test.mjs`) | 25/25 | eval 셸 래퍼의 단독·묶음 기기 확인 응답과 `--start`·`--wait` 표시 포함 |
| 2단계 `npm run build`, `npm run test:build-output` | 통과, 15/15 | `/connect`·`/settings/devices`·`/api/connect`·`/api/device` 생성 |
| 2단계 플러그인 판 | 두 매니페스트 0.6.29 | `verify:plugin-version`은 커밋된 ref만 비교하므로 작업 트리는 같은 `inspectPluginVersion`으로 확인(0.6.27→0.6.29, 문제 없음) |
| 2단계 템플릿 저장소 `templates.test.mjs` | 65/65 | 런북 승인 거절 안내를 Settings → Connected devices와 기기 단위로 바꿈. 부모 저장소 미러에서 실행 |
| 2단계 리허설(`rehearse-account-usage-and-tokens.ts`, `rehearse-web-http-contracts.ts`, client-init·pipeline 스모크) | 로컬 미실행 | DB·production build·CI 러너가 필요하다. 형식 검사(`tsc`)·lint와 스모크 단계 단위 시험만 통과 |
| CI·승격 때만 도는 검증 | 로컬 미실행 | PostgreSQL 통합 시험(`test:server:integration`: 연결 요청 상태 전이·마이그레이션)과 DB 리허설은 CI의 PostgreSQL에서, Windows 경로(레지스트리 저장, `harness.ps1 connect`, Windows 전용 건너뜀 사례)는 Windows CI에서, 실제 모델의 `agent-eval`(Claude init 3사례)과 Codex init eval은 승격 전 `agent-eval` workflow와 private Mac 리허설에서 돈다 |
| 3단계 운영 확인(읽기 전용) | 기기 연결 1건 `received`, macOS 기기 `hu_` 활성 | 2026-12-06. 두 테이블을 가리키는 외래 키와 뷰 없음, `ProjectToken` 15행·`OwnerToken` 0행, 마지막 적용 마이그레이션 `20261206090000_device_connect` |
| 3단계 `npm run check` | 통과, 715 중 707 통과·8 건너뜀·0 실패 | macOS, `TMPDIR` realpath. Prisma 클라이언트를 다시 생성한 뒤 실행 |
| 3단계 `npm run lint` | 통과 | |
| 3단계 `npm run test:server` | 157/157 | bootstrap. colocated 시험은 `check`와 `test:architecture` 범위에서 통과 |
| 3단계 `npm run test:architecture` | 597 중 590 통과·7 건너뜀·0 실패 | |
| 3단계 `npm run test:fsd` | 418/418 | |
| 3단계 `npm run build`, `npm run test:build-output` | 통과, 15/15 | |
| 3단계 `test:server:integration`, 공유 배포 인수 | 로컬 미실행 | PostgreSQL이 없어 CI에서 확인. 삭제 마이그레이션 시험과 이전 서버(`85c66fb1`)의 삭제 후 스키마 실행 포함 |
| 3단계 PR #571 CI | 통과 | `check (required)`, server tests(삭제 마이그레이션 시험과 옛 토큰 401 시험 포함), 공유 배포 인수 3개 OS, 런타임 계약 |
| 3단계 승격(`539d1fa1`) | 통과 | client-init-smoke 4구간, agent-eval, pipeline-smoke(Windows·macOS, harnessErrors 없음·stepRefusals 0), 공유 배포 인수, post-merge 4개. 운영 `migrate deploy` 뒤 `main` push, Vercel 반영과 두 테이블 삭제를 확인했다. 게이트 기록에 Codex 모델 행 없음 |

## Risks and Rollback

잔여 리스크:

- 템플릿 저장소의 Claude 역할 중 `tools:` 줄이 없는 역할이 있으면, 1단계 배포 순간부터 그 역할의 배포가 거부된다. 1단계 구현 전에 현재 템플릿 릴리스를 확인하고, 필요하면 템플릿을 먼저 고친다.
- 2단계 스크립트는 사용자 셸 설정 파일을 고친다. 셸 종류와 파일 위치의 경우의 수가 많다. 지원하지 않는 경우에는 고치지 않고 안내만 한다.
- 1단계 구현 검토(2026-12-05)에서 확인: 같은 사용자의 프로세스는 저장된 `hu_`(레지스트리, 셸 설정 파일)와 그 값을 받은 프로세스의 환경(macOS `ps -E`, Linux `/proc/<pid>/environ`)을 읽을 수 있다. 그래서 백그라운드 실행기의 위임 자격은 자식 환경 변수 경로만 막고, 저장소 코드가 일부러 읽는 경로는 막지 못한다. 2단계의 "자식이 저장 파일이나 레지스트리에서 실제 토큰을 얻지 못한다"는 요구는 파일 권한만으로는 충족할 수 없다. 소유자는 2026-12-06에 OS 격리(실행기 자식의 파일·프로세스 읽기 제한)와 OS 자격 저장소를 쓰지 않고 지금 수준을 유지하기로 했다(결정 17).
- 사람이 보는 대화 세션에서는 하위 에이전트의 셸이 `HARNESS_TOKEN`으로 승인 서버를 직접 부를 수 있다. 지금 `ho_` 사용자와 같은 수준이고, 명령마다 권한 확인을 거친다. 이 경로까지 막으려면 Claude 세션 전체를 중계 방식으로 바꿔야 하며, 이번 범위 밖이다.
- 마이그레이션은 퇴역 토큰이 연 work-assigner 실행을 닫는다. 백그라운드 실행기가 `pipeline_next`로 이어 가면 그 작업 실행은 "배정 없음"으로 끝나므로, 소유자가 웹 Run에서 Start를 한 번 눌러야 한다. 이력을 지우지 않으려고 이 방식을 골랐다.
- 승인 허용이 기본 켜짐이라, 사용자가 CI 같은 무인 환경에 연결하면 그 기기가 승인할 수 있다. 무인 환경용 연결 경로가 없는 동안은 실제 위험이 작지만, 그 경로를 만들 때는 기본값을 다시 정한다.

롤백 방법:

- 1·2단계: PR revert. 옛 테이블과 행이 남아 있으므로 revert하면 옛 토큰이 다시 동작한다. 추가된 열과 연결 요청 테이블은 비어 있어도 해가 없다. 플러그인은 이전 버전으로 다시 올린다.
- 3단계: 테이블 삭제는 되돌릴 수 없다. 운영 확인 전에는 진행하지 않는다. 3단계 배포 뒤에는 1·2단계를 revert해도 옛 토큰이 돌아오지 않는다.

## Left to the Builder

- 승인 허용 열, 연결 요청 모델, 새 엔드포인트, 스크립트의 이름과 파일 위치(FSD·서버 경계 규칙 안에서).
- 퇴역 토큰 소유권을 해제하는 방법.
- 백그라운드 실행기의 승인 불가 자격 방식(서버 보조 토큰 또는 로컬 중계).
- 역할 `tools:` 검사를 두는 위치(템플릿 배포 서버 또는 플러그인 렌더링).
- 연결 코드 길이와 문자 집합, 요청 수 제한 값(만료 10분은 고정).
- 화면 문구(`product-copy.md` 규칙을 따른다).

## Completion or Closure Notes

완료 기록(`status: "completed"`일 때 작성):

- completed-at: 2026-12-06
- verification-summary: front matter와 같다. 세부 결과는 Verification Results에 있다.
- implementation PR/commit: 1단계 PR #558(merge `f05669d2`), 2단계 PR #565(merge `310b56e7`), 후속 정리 PR #569(merge `e9432faf`), 3단계 PR #571(merge `539d1fa1`). 템플릿 저장소 `Sangeok/harness-templates` #21·#22는 릴리스 R6(`eb82e1f`)으로 운영에 활성화했다. 운영 `main`은 `539d1fa1`이다.
- changed files summary: Affected Files 표와 같다. 3단계는 `prisma/schema.prisma`, 마이그레이션 `20261206150000_drop_legacy_tokens`, 공유 배포 인수의 검토 해시, 관련 시험과 문서를 바꿨다.
- remaining follow-up: macOS의 Codex 세션 승인과 Codex 모델 동작은 완료 뒤 [Codex 539d1fa 인수 보고서](../../test-reports/completed/2026-12-07-codex-539d1fa-acceptance.md)로 확인했다. init eval 실패와 함께 드러난 결함 4건은 그 보고서의 `follow-up`에 있는 버그 문서에서 추적한다. Windows의 Codex 세션 승인은 확인하지 않았다. 공개 설치 검사의 템플릿 고정값은 R4(`7b3370fa`)로 두기로 했다. 무인 환경용 연결 경로를 만들 때 승인 허용 기본값을 다시 정한다(Risks).

닫힘 기록(`status: "closed"`일 때 작성):

- closed-at: TBD
- closed-by: TBD
- closed-reason: TBD
- close summary: TBD
- remaining follow-up: TBD

## Review Checklist

- [x] 모든 `{placeholder}`를 처리했고, pending 문서의 완료/닫힘 전용 `TBD` 외에는 현재 상태에 맞게 갱신했다.
- [x] `status`는 `pending`, `completed`, `closed`만 사용했다.
- [x] 문서 위치와 `status`가 일치한다.
- [x] `stage`는 pending 문서에서만 사용했다.
- [x] `stage: "approved"`이고 `approved-by`, `approved-at`, `approval-scope`가 채워져 있다.
- [x] `proposal-size`는 `standard`다.
- [x] 승인 기록은 front matter를 단일 기준으로 사용한다.
- [x] 변경 범위와 제외 범위가 명확하다.
- [x] 영향 파일별 작업과 판단 근거가 적혀 있다.
- [x] 안전성 분석에서 라우팅, import, 자산, 런타임 side effect를 필요한 만큼 확인했다. 미확인 항목은 체크하지 않았다.
- [x] 검증 명령과 성공 기준이 적혀 있다.
- [x] 검증 실패 구분 방법을 적었다.
- [x] 잔여 리스크를 명시했다.
- [ ] 완료 문서 항목(해당 없음)
- [ ] 닫힘 문서 항목(해당 없음)
