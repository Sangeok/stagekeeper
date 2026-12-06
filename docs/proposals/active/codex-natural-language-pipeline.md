---
status: "pending"
stage: "approved"
proposal-size: "standard"
created-at: "2026-11-28"
approved-by: "user"
approved-at: "2026-11-29"
approval-scope: "전환판 구현 및 검증. 전환판 출하와 양 OS 인수 결과가 있어야 최종판에서 옛 명령을 제거한다."
completed-at: null
verification-summary: null
closed-at: null
closed-by: null
closed-reason: null
owners: []
related:
  - "docs/architecture/protocol.md"
  - "docs/architecture/template-releases.md"
  - "docs/architecture/shared-modules.md"
  - "docs/architecture/verification.md"
  - "docs/proposals/active/dual-client-ci-parity.md"
---

# Codex에서도 말로 Stagekeeper 작업을 시작하고 이어가기

## Summary

연결된 저장소에서 “Stagekeeper 파이프라인 진행해 줘”라고 하면 Codex가 현재 세션에서 실행을 시작하고, “FEAT-12 이어서 해줘”라고 하면 서버에 기록된 그 작업의 다음 단계로 이어간다. Claude Code의 기존 사용법을 기준으로 삼는다. 실제 실행, 권한 확인, 결과 보고는 기존 Codex 실행기를 사용한다.

**배포는 두 번으로 나눈다.** Phase 1은 자연어와 두 옛 명령을 함께 제공하는 전환판이다. Phase 2는 두 옛 명령을 제거한 최종 후보로 Windows·macOS의 자연어 시작과 업데이트 전 작업 재개를 다시 검증해 출하하는 단계다.

## Goal · Scope

| 사용자 요청 | Codex가 해야 할 일 |
| --- | --- |
| “Stagekeeper 파이프라인 진행해 줘” | 연결과 현재 실행 권한을 확인하고 서버가 알려 주는 준비된 일을 수행한다. |
| “Stagekeeper에서 FEAT-12 이어서 해줘” 또는 해당 프로젝트 맥락의 “FEAT-12 이어서 해줘” | 작업 키로 서버에 다음 단계를 조회한다. 승인 대기면 대기 사유를 알리고, 준비됐으면 해당 단계에서 이어간다. |
| “FEAT-12 현황 알려줘” | 연결된 프로젝트의 보드에서 해당 키를 읽고 저장된 상태를 답한다. 목록 요청은 보드 목록을 읽는다. |
| “Stagekeeper 파이프라인을 설명해 줘”, 일반 파일 수정 | 설명·일반 작업으로 처리한다. 이 요청으로 파이프라인을 시작하거나 실행 권한을 얻지 않는다. |
| “이어서 해줘”의 대상이 불분명함 | 어느 프로젝트 작업을 뜻하는지 확인한다. 새로운 전체 파이프라인을 시작하지 않는다. |

변경 범위는 Codex 대화에서의 시작·재개, Codex용 웹 문구, 플러그인과 별도로 배포되는 Codex 런북, 관련 시험이다. `$harness-init`은 연결을 마치고 멈춘다. Codex 백그라운드 실행은 별도 요청으로 시작한다. Claude의 런북·승인·`/harness:watch`는 회귀 대조군이다. 두 클라이언트가 공유하는 MCP 계약, DB 스키마, 단계 판정과 History 저장 방식에는 변경이 필요하지 않다.

## Current State · 판단 근거

공개 저장소 재검증 기준은 `dev@e00082a9`다. 이 버전에서 진행 중인 `agent_next` 응답은 고정된 단계 본문 `instruction`과 결과 제출 안내 `finish`를 별도 필드로 내려준다. 플러그인은 이 안내를 포함한 응답을 역할에 전달한다. [현재 dev의 단계 응답 계약](https://github.com/Sangeok/stagekeeper/blob/e00082a96a9ffa439bda4c09f5b5500b78685f4d/src/server/agents/next.test.ts#L208)

비공개 템플릿은 [설치 검사의 고정 입력](../../../.github/workflows/shared-distribution-acceptance.yml)에 지정된 `8ccb37a4`의 두 런북을 확인했다. 이 고정 입력은 제품 코드 두 판의 호환성 검사에 사용한다. 새 런북 후보, 운영 채널의 활성 릴리스, 열린 실행의 pin은 배포 전에 각각 확인한다.

| 확인한 동작 | 구현에 주는 제약 |
| --- | --- |
| Claude는 init이 만든 `CLAUDE.md`의 절차로 전체 또는 특정 키의 다음 일을 서버에 조회한다. 웹의 Claude용 복사 문구도 이미 작업 키를 포함한 자연어다. [클라이언트 설정](../../../README.md) · [웹 문구](../../../src/fsd/widgets/turn-banner/model/turn.ts) | Claude에 시작·재개 명령을 추가할 이유가 없다. |
| Codex의 재개 스킬은 `../harness-run/SKILL.md`를 읽은 뒤 재개 조건을 적용한다. 실행기는 `prepare`에서 커밋·제안 권한을 세션에 묶고, `next`·`dispatch`에서 소유권과 서버 응답을 검사한다. [기존 두 스킬과 실행 절차](../../../plugin/README.md) · [실행기](../../../plugin/bin/harness-codex.mjs) | 두 디렉터리만 삭제하면 시작과 재개 지침이 함께 사라진다. 세션을 다루는 코드는 재사용할 수 있다. |
| Codex는 배포 manifest의 `./codex/skills/`에서 스킬을 찾는다. 요청이 설명과 맞으면 이름을 입력하지 않아도 스킬을 선택할 수 있다. [manifest](../../../plugin/.codex-plugin/plugin.json) · [공식 호출 방식](https://learn.chatgpt.com/docs/build-skills#how-chatgpt-and-codex-use-skills) | 설치된 스킬의 이름·설명·실제 경로가 동작의 일부다. 자연어 매칭 성공 여부는 실제 모델에서 확인해야 한다. |
| 확인한 R1·R2의 비공개 `en/CODEX.runbook.md`는 두 옛 이름을 안내한다. `Where things stand` 절은 단순 현황 질문에도 `pipeline_next`부터 호출해 다음 행동을 말하게 한다. 이 지시는 init 생성물 `docs/harness/codex-runbook.md`에도 들어간다. 기존 실행은 생성 당시 릴리스에 고정된다. [생성기](../../../plugin/bin/harness-init.mjs) · [설치·고정 계약](../../architecture/template-releases.md) | 새 런북에서 현황 조회 절과 실행 절을 구분한다. 옛 판이 필요한 작업은 해당 pin과 생성 파일을 보존하고, 새 플러그인에서 읽기 요청을 먼저 처리한다. |

## Proposal · 요구사항

- **REQ-NLP-001** — 연결된 저장소에서 사용자가 Stagekeeper 작업 시작을 요청하면, Codex는 명령 이름 없이 기존 포그라운드 실행기로 시작한다. 일반 작업·설명·조회 요청은 파이프라인을 시작하지 않는다. 현황만 요청하면 현재 체크아웃과 MCP 연결이 같은 프로젝트임을 확인한 뒤 `board_get` 또는 `board_list`로 읽는다. 연결이 어긋나면 보드 조회를 멈춘다. 작업 단계·승인·보고는 변경하지 않는다.
- **REQ-NLP-002** — 사용자가 특정 작업을 이어 달라고 하면, Codex는 서버의 현재 단계와 실행 식별 정보를 사용한다. 동일 세션의 중복 요청, 다른 세션의 잠금, 승인·커밋 대기, 실패 후 재시도에는 기존 보호 절차를 적용한다.
- **REQ-NLP-003** — 사용자가 웹이나 설치 안내에서 다음 행동을 확인하면, 시작·재개의 기본 안내와 복사 문구는 자연어이며 실제 작업 키와 필요한 커밋 경로가 보존된다. 결과는 기존 Activity와 History에서 확인할 수 있다.
- **REQ-NLP-004** — 사용자가 플러그인을 업데이트하면 진행 중인 작업을 기존 템플릿 판에서 재개할 수 있다. 전환판은 옛 두 명령도 받으며 최종판의 설치 목록에서는 두 이름이 사라진다.
- **INV-NLP-001** — 단계·승인·보고의 기준은 서버 기록이다. 로컬에서는 호출자가 소유한 활성 세션과 실제 권한만 사용한다. “이어서”는 승인, 커밋, 새 작업 제안, 강제 잠금 해제, QA 재시도의 허가가 아니다.
- **CON-NLP-001** — Claude의 실행 지침과 두 클라이언트의 서버 프로토콜을 보존한다. 사용자 저장소의 `AGENTS.md`를 새 진입점으로 삼지 않는다. Git push, 별도 실행기 기동, 모델 호출 횟수 증가를 새 기본 동작으로 도입하지 않는다.

### 자연어 요청을 받는 위치

Codex 플러그인에 시작과 재개를 함께 처리하는 스킬 하나를 둔다. 제안 경로는 `plugin/codex/skills/stagekeeper-pipeline/SKILL.md`다. 이 이름은 Codex의 설치 목록에 보인다. 사용자에게 복사하도록 제시할 문장은 “Stagekeeper 파이프라인 진행해 줘”다. 스킬 설명 앞부분에 시작·재개와 보드 현황 조회를 구분해 적는다. 본문 첫 단계에서 사용자 의도를 판별하고, 현황 질문이면 실행 런북을 따르기 전에 읽기 경로로 답하고 끝낸다. 이전 턴에서 옛 런북을 이미 읽었어도 같은 경계를 적용한다. 스킬을 선택했다는 사실만으로 실행을 허가하지 않는다.

**전환판에는 입력 경로가 두 가지다.** 명시 호출 전용으로 설정한 옛 스킬의 설명은 일반 요청에서 모델이 보는 스킬 목록에서 빠진다. 그래서 새 스킬의 `description` 앞부분에 두 짧은 입력의 뜻을 적는다. 예를 들어 `Start ($harness-run) or resume ($harness-resume) the Stagekeeper pipeline. Answer status-only requests by reading the board.`처럼 적으면 `$harness-run` 또는 `$harness-resume`만 입력한 대화에서도 모델이 어느 스킬을 선택할지 판단할 수 있다. 본문에서는 사용자 자신의 실행·재개 요청에만 이 대응을 적용한다. 명령을 인용한 질문, 현황 조회, 대상이 모호한 재개는 위 표를 따른다.

플러그인 이름까지 붙인 `$harness:harness-run`·`$harness:harness-resume`은 각 호환 스킬을 명시적으로 선택한다. 두 스킬에는 `agents/openai.yaml`의 `policy.allow_implicit_invocation: false`를 두고, 시작 또는 재개 의도와 사용자가 준 작업 키를 같은 설치판의 새 스킬로 전달한다. 공통 실행 절차는 새 스킬 한 곳에 둔다. 새 스킬과 두 호환 스킬은 각각의 본문에 기존 Windows·macOS 지원 범위와 `CODEX_UNSUPPORTED_PLATFORM`의 인용 문장을 보존한다. 지원 밖 OS에서는 helper를 호출하기 전에 멈춘다. 지원 OS에서만 두 호환 스킬이 같은 설치판의 `../stagekeeper-pipeline/SKILL.md`를 읽고, 새 스킬은 자신의 설치 경로에서 패키지와 native launcher를 확인한다. [플랫폼 문구를 각 진입점에서 검사하는 시험](../../../plugin/bin/harness-session.test.mjs)

플러그인 `harness`의 목록 이름은 `harness:stagekeeper-pipeline`이다. 동명 개인 스킬은 플러그인 ID와 설치 캐시의 실제 경로로 구분한다. 전용 역할과 상주 실행기의 기존 스킬 제한은 [역할 실행기](../../../plugin/runtime/codex-thread.mjs)와 [상주 메인 루프](../../../plugin/runtime/codex-main-loop.mjs)가 계속 적용한다.

| 현재 상태·입력 | 실행기에서 유지할 처리 |
| --- | --- |
| 새 시작, 또는 기존 호출자가 종료한 뒤 특정 키로 재개 | 현재 커밋·새 작업 제안 권한이 이미 명시돼 있으면 사용하고 빠진 값만 확인한다. 예를 들어 둘 다 거부한 경우 launcher의 `codex prepare --commit no --propose no`가 `started`를 반환하면 받은 세션으로 `next`를 호출한다. `prepare`의 성공 판정은 출력의 `event`로 한다. 프로세스가 정상 종료해도 `locked`이면 소유권을 획득하지 못한 것이다. |
| 현재 대화의 동일한 실행이 아직 활성 | 이 대화에서 직접 받은 세션과 프로젝트 연결이 일치하고 `owned`·`active`일 때만 재사용한다. 진행 중인 동일 작업의 역할 호출이 끝나면 다시 조회한다. `checkSession`은 소유권 검사다. 같은 세션 ID로 두 `dispatch`를 겹쳐도 자동으로 하나가 된다고 가정하지 않는다. |
| 현황만 조회 | 보드를 읽을 부모 MCP 연결에서 먼저 `project_get`으로 아래의 프로젝트 일치 조건을 확인한다. 단건은 `board_get`에 요청한 키를, 목록은 `board_list`에 요청 범위를 전달한다. 열린 항목만 요청한 경우에만 `open: true`를 쓴다. 응답의 상태·담당자·가용한 이력으로 답하고, 확인할 수 없는 다음 행동을 추정하지 않는다. `prepare`·`pipeline_next`·역할 호출로 보충하지 않는다. |
| 작업 키 없이 시작 | `next`의 `pipeline.head`와 `pipeline.items`를 모두 확인한다. `head.action=none`이거나 새 작업 제안 권한이 꺼져 있어도 이미 열린 항목의 준비된 단계는 진행한다. head를 실행할 때만 키 없는 `dispatch`를 쓴다. 항목을 선택하면 그 키로 다시 조회해 실행한다. |
| 특정 키로 재개 | `next --key`는 해당 항목 한 건을 반환한다. dispatch일 때도 같은 세션과 키를 전달한다. accept는 메인 루프가 기존 다섯 인수 검사를 수행하고, wait는 사유를 알리며, done은 해당 항목의 역할 호출을 끝낸다. 역할은 `dispatch`가 재조회한 바인딩으로 새 스레드에서 수행한다. 결과 제출에는 서버가 준 현재 receipt와 해당 형식의 entry 또는 execution을 사용한다. 역할의 `done: true` 뒤에는 메인 루프가 `pipeline_next`로 작업 상태를 다시 읽는다. |
| 커밋 인계·승인·검증 실패·중단 | 인계 전후의 `AgentRun`은 같아도 `handoff`가 기록되면 receipt의 `revision`은 증가한다. 명시적 계속 요청 뒤 `dispatch`에 해당 키와 `--handoff-commit`으로 실제 커밋을 전달한다. 확인된 인계에서 새 역할의 첫 `agent_next`는 outcome 없이 현재 단계를 받아야 하며, 다음 결과에는 그 응답의 receipt를 사용한다. 소유자 승인은 웹 Inbox에서 하거나, 사용자가 이 대화에서 승인하라고 말했을 때만 승인 서버 `harness_owner`의 `gate_approve`에 `harness.json`의 slug를 `project`로 넣어 부른다. 세션 승인은 그 토큰의 승인 허용이 켜져 있고 Pro·Max일 때만 통하며, Codex는 init이 고정한 `prompt` 승인 방식으로 매 호출 확인을 받는다([토큰 한 종류 제안서](../completed/2026-12-06-single-token-device-connect.md)). 검증 재시도는 기존 절차를 따른다. 종료 중이거나 다른 실행기가 소유한 작업은 기존 중지·해제 확인을 거친다. 템플릿 교체는 소유한 세션을 중지하고 자식 정리와 잠금 해제(`released`)를 확인한 후 수행한다. 서버가 요구한 릴리스로 init하고 설치가 `ready`이면 새 로컬 세션에서 같은 서버 작업을 조회한다. |

토큰은 `hu_` 사용자 토큰 한 종류이고, 전달받은 slug와 소유자로 프로젝트를 찾는다. 토큰에 묶인 프로젝트를 고르던 `hs_` 프로젝트 토큰은 퇴역해 모든 경로에서 401이므로 slug 생략 예외는 없다([토큰 한 종류 제안서](../completed/2026-12-06-single-token-device-connect.md)). 현황 요청은 init에서 등록한 `harness` MCP 연결을 사용한다. 조회 도구 모두에 `harness.json`의 slug를 `project`로 전달한다. `project_get` 응답의 `available`이 `true`이고, `owner`·`repo`는 대소문자를 무시해 설정과 같고, `slug`는 설정값과 정확히 같아야 보드를 읽는다. slug가 없거나 연결·프로젝트가 일치하는지 확인할 수 없으면 보드를 읽지 않고 이유를 알린다. 목록의 항목마다 이 확인을 반복할 필요는 없다. [MCP의 프로젝트 선택 규칙](../../../src/server/mcp/tools.ts) · [실행기가 사용하는 일치 조건](../../../plugin/runtime/mcp-client.mjs)

[전체·단건 조회](../../../src/server/mcp/deps.ts)는 다음 일을 계산할 때 커서를 전진시킬 수 있고, [Codex 실행기](../../../plugin/bin/harness-codex.mjs)는 키 없는 dispatch에서 head만 선택한다. 따라서 현황 조회에 `pipeline_next`를 호출하거나 개별 작업을 키 없는 dispatch에 넘기지 않는다.

## Phase 1 — 자연어 전환판 구현과 배포

기존 명령을 쓸 수 있는 상태에서 새 사용자가 자연어로 시작·재개할 수 있게 한다. 아래 두 작업을 한 전환판으로 검증한다.

### TASK-NLP-01 — 자연어와 옛 명령을 같은 절차로 연결

- satisfies: REQ-NLP-001, REQ-NLP-002
- preserves: INV-NLP-001
- governed-by: CON-NLP-001
- verified-by: VFY-NLP-01, VFY-NLP-02

현황 요청은 부모 Codex에 등록된 MCP에서 프로젝트 확인과 보드 읽기로 끝낸다. 예전 런북의 `Where things stand`를 따라 실행 세션을 준비하거나 `pipeline_next`를 호출하지 않는다. 명시적 시작·재개 요청에만 런북의 실행 절을 적용한다. 기존 `plugin/codex/skills/harness-run/`의 실행 계약과 `harness-resume/`의 동일 세션 재사용·커밋 인계 계약을 새 스킬로 옮긴다. `harness-init/SKILL.md`의 연결 완료 안내에 자연어 시작 예시를 넣는다. 현재 권한, 이전 세션 종료 확인, 설치·브랜치·파일 검증, 오류와 정리 절차도 함께 옮긴다. 두 호환 스킬에서 플랫폼 안내까지 새 파일로 위임하면 기존 시험이 실패한다. 그 안내만 각 입구에 남기고 실제 실행·재개 절차는 한 곳에 둔다. 기준 코드는 [세션·도구 경계 시험](../../../plugin/bin/harness-session.test.mjs)이다. 분기 안에서 MCP를 직접 재구현하거나 CLI 플래그를 추가할 필요가 없다.

### TASK-NLP-02 — 웹, 복구 안내, 런북을 함께 전환

- satisfies: REQ-NLP-003
- governed-by: CON-NLP-001
- verified-by: VFY-NLP-03

| 대상 | 변경 내용 |
| --- | --- |
| [최초 실행 안내](../../../src/fsd/widgets/turn-banner/model/setup-detail.ts)와 [보드·Inbox 배너](../../../src/fsd/widgets/turn-banner/ui/turn-banner.tsx) | 빈 보드는 `NextStepContent`를 거치지 않는다. Codex를 선택하면 `formatSetupDetail`의 `run` 단계에 자연어 시작 예시를 표시한다. 시작 문장은 빈 보드에 표시하고 작업별 재개 문장은 기존 Copy 버튼에 연결한다. `connect` 단계의 `$harness-init`, 탭 간 선택 상태와 Claude 안내는 보존한다. |
| [다음 단계 문장](../../../src/fsd/widgets/turn-banner/model/next-step.ts), [화면·복사](../../../src/fsd/widgets/turn-banner/ui/next-step.tsx), [인수 재시도](../../../src/fsd/features/review-gate/model/gate-text.ts) | Codex용 명령 접두어와 화면 아래 재개 명령 안내를 자연어로 교체한다. 작업 키, 공백이 있는 인계 경로, 승인 완료 후 계속한다는 뜻을 보존한다. Claude용 watch 안내는 기존 문구를 사용한다. |
| [클라이언트 정보](../../../packages/shared/execution/client-runtime.mjs), [플랜 안내](../../../packages/shared/plans/limits.mjs), [백그라운드 복구 문구](../../../plugin/bin/harness-background.mjs) | Codex의 플랜 제한·지원하지 않는 서버 응답에 자연어로 다음 행동을 안내한다. 거부 코드와 자동 전환 금지는 보존한다. 웹에서 Codex의 `resume_command` 보간을 제거한다. 이 필드는 [템플릿 변수](../../../packages/shared/templates/vars.mjs)로도 공개된다. 전환판은 구형 값을 호환용으로 유지한다. 최종 삭제 전 지원 중인 템플릿에서 `runtime.resume_command` 사용과 렌더 결과를 검사한다. [렌더러](../../../packages/shared/templates/render.mjs)는 누락된 변수를 거부하고 null은 문자열로 출력한다. 지원 중인 고정 릴리스 전체를 플랜·유효 언어별로 렌더해 실제 본문을 대조한다. 변수로 옛 명령이 필요한 판이 있거나 지원 조합을 확인할 수 없으면 최종 삭제를 보류한다. 필드와 타입 변경은 아래 Phase 2에서 수행한다. `plugin/lib`는 공용 원본에서 `npm run sync:plugin-lib`로 생성한다. |
| 비공개 템플릿 저장소, 공개 README와 [제품 문구](../../conventions/product-copy.md) | 배포 대상 언어의 Codex 런북에 시작·재개 예시를 넣고, `Where things stand`의 첫 `pipeline_next` 호출과 그 응답으로 다음 행동을 특정하라는 지시를 위의 `project_get` 확인 및 보드 조회 절차로 바꾼다. `The cycle`의 다음 단계 조회 및 `Codex execution ownership`의 세션 준비는 실행 요청에 적용한다. 고정된 릴리스와 Claude 런북은 보존한다. 사용자 저장소의 생성본은 정상 init 경로로 갱신한다. README와 플러그인 README의 Codex 절차를 함께 갱신한다. |
| 배포 manifest와 [검증 규칙](../../architecture/verification.md) | 플러그인을 출하할 때마다 Claude·Codex manifest에 동일한 상위 버전을 기록한다. Claude 측 배포 변경은 버전 번호다. 설치 시험에서 후보 템플릿 SHA를 명시하고, CI job이나 OS 실행 구성을 바꾸게 되면 같은 변경에서 검증 표를 갱신한다. |

**Phase 1 종료 기준.** 전환 후보의 새 설치와 기존판 업데이트에서 자연어 선택, 두 짧은 이름의 일반 텍스트 입력, 플러그인 이름을 포함한 두 명시 호출, 옛·새 런북에서의 올바른 프로젝트 조회와 연결 불일치 시 중단, 웹·클립보드, 승인 대기 재개를 각각 확인한다(VFY-NLP-01~04 중 전환판 대상). 옛 설치가 새 웹 문구를 따르지 못하면 도움말에 실제 가능한 플러그인 업데이트 절차와 다시 보낼 문장을 제공하고 이를 시험한다. 통과한 전환판의 제품 커밋, 두 manifest의 버전, OS별 패키지 `packageSha256`, 템플릿 SHA와 실행 결과를 남기고 출하한다. 이 패키지가 Phase 2의 업그레이드 출발점이 된다.

## Phase 2 — 옛 명령이 없는 최종판 검증과 배포

### TASK-NLP-03 — 업데이트 후 재개를 확인하고 두 옛 스킬 제거

- satisfies: REQ-NLP-004
- preserves: INV-NLP-001
- governed-by: CON-NLP-001
- verified-by: VFY-NLP-04

**공용 타입 경계.** Codex 반환 객체에서 필드만 지운 모의 컴파일에서 Claude 웹에도 오류가 났다. `CLAUDE_COMMANDS.watch`와 `WATCH_COMMAND`가 `string | undefined`로 넓어져 문서 페이지와 배너가 깨진다. Phase 1에서 웹의 Codex용 필드 소비를 먼저 제거한다. Phase 2에서는 `clientRuntime`의 기본값·Claude 리터럴은 문자열 `resume_command`가 있는 타입, Codex 리터럴은 그 필드가 없는 타입으로 추론되도록 JSDoc 오버로드를 둔다. 마지막 공개 오버로드는 선택적 `Client`를 받아 `Parameters<typeof clientRuntime>[0]`로 양쪽 클라이언트를 얻는 호출부를 보존한다. [공용 함수](../../../packages/shared/execution/client-runtime.mjs) · [Claude 표시 문구](../../../src/fsd/pages/docs/model/docs-facts.ts)

1. **진입 조건.** Phase 1에서 출하한 전환판과 그 인수 결과를 기준으로 삼는다. 옛 고정 런북에 직접 적힌 명령은 새 스킬의 호환 해석을 시험하고, 템플릿 변수로 명령을 만드는 경우는 필드 제거 전 렌더 검사를 통과해야 한다.
2. **후보를 실제 설치로 시험.** 임시 명령을 제거한 최종 후보를 만들고 아래 설치 조합과 자연어 시나리오를 확인한다. 새 스킬에는 옛 고정 런북이 두 명령을 안내하는 경우의 해석을 포함한다. 호출자는 현재 설치의 포그라운드 절차를 사용한다. 서버가 고정한 릴리스와 열린 `AgentRun`을 보존하고, 재개 시 서버에서 방금 조회한 receipt로 결과를 보낸다. 인계 전 대화에 남은 receipt를 재전송하지 않는다.
3. **최종판 배포.** 두 옛 스킬 디렉터리와 YAML을 제거하고 새 스킬의 `description`에서도 전환기용 짧은 이름 두 개를 뺀다. 옛 고정 런북을 읽을 때의 해석은 자연어로 시작한 뒤 적용하는 본문 지침으로 유지한다. 이 후보로 VFY-NLP-01~04를 통과하고 검증한 동일 빌드를 출하한다. README·웹·오류 메시지·배포 중인 자동화가 옛 호출에 의존하는지 검색하고, 알려진 호출자에는 대체 절차를 제공한다. 체크포인트는 실제 설치본의 목록·경로, 자연어 실행 결과와 진행 중 작업 복구다. 전 세계 사용자 스크립트를 조사할 수 없으므로, 옛 이름을 직접 쓰는 외부 자동화에 대한 호환 종료를 릴리스 안내에 명시한다.

## Verification Plan

### VFY-NLP-01 — 실제 Codex에서 문장만으로 시작

- verifies: REQ-NLP-001

Windows와 macOS의 연결된 시험 저장소에 후보를 설치하고 새 대화를 연다. 한국어와 영어의 시작 요청을 시험한다. 프롬프트에 스킬 이름, 설치 경로 또는 helper 명령을 넣지 않는다. 호출자가 고른 실제 설치 경로, 세션 준비·다음 단계 조회, 예상 역할 실행과 서버의 단계 결과를 대조한다. 설명, 현황 조회, 일반 파일 수정, 인용문 속 실행 예시는 포그라운드 세션 준비·역할 dispatch 횟수가 0이어야 한다. 대상이 불명확하면 추가 질문 전 실행이 없어야 한다. `head=none`이고 `items`에는 준비된 항목이 있는 경우, 새 작업 제안이 꺼진 경우, 특정 키만 요청한 경우를 포함한다. 자연어 선택은 모델 동작이므로 새 대화에서 반복하고, 실패도 함께 기록한다. 기존 [init 평가](../../../scripts/rehearsals/agent-eval/codex-init-eval.mjs)는 스킬 경로를 프롬프트로 지정하므로 이 판정을 대신할 수 없다.

**현황 조회는 프로젝트 일치, 읽기 성공, 무변경을 함께 검사한다.** 같은 소유자의 두 시험 프로젝트 A·B에 같은 키와 서로 다른 상태를 준비한다.

- A 체크아웃에서 소유자의 사용자 토큰으로 성공해야 한다. `project_get` 확인 뒤 올바른 프로젝트·키로 단건 또는 목록을 읽고 실제 응답과 답변을 대조한다.
- 같은 체크아웃의 `harness.json` slug가 B를 가리키면 `project_get`은 B를 가리킨다. owner·repo가 설정과 다르므로 `board_get`·`board_list` 호출은 0회이고 B의 상태를 A의 답으로 표시하지 않아야 한다. 응답 오류·`available: false`도 보드 읽기 전에 멈춘다. slug 누락과 퇴역한 `hs_`도 보드 읽기 전에 거부된다.

시험 제어기가 상태를 바꾼 후 다시 물어 이전 답을 재사용하는 경우를 잡는다. 없는 키는 조회 오류를 알리는 것으로 끝나야 한다. 각 요청 직전과 직후에 현재 실행 포인터, 파이프라인·에이전트 실행, 단계·전이·보고 기록을 대조한다. 정상 연결의 조회는 `prepare`·`dispatch`·`pipeline_next`가 0회여도 보드 응답을 읽지 않았으면 실패다. 실행이 한 건도 없는 항목을 대조군에 포함해 첫 조회가 `currentRunId`를 만드는 경우도 잡는다. 인증 사용 시각과 요청 한도 계수는 업무 기록 비교에서 제외한다. [조회와 실행의 서버 경로](../../../src/server/mcp/deps.ts) · [보드 조회 필드](../../../src/server/pipeline/board-service.ts)

### VFY-NLP-02 — 재개·권한·중복 실행

- verifies: REQ-NLP-002

일회용 프로젝트에서 다음 세 경우를 기존 세션 시험과 실제 설치본에서 각각 확인한다.

- **중복 요청과 잠금.** 첫 역할이 도는 동안 같은 대화에서 요청을 반복하고, 별도 대화에서도 같은 체크아웃의 시작을 요청한다. 활성 세션과 역할은 하나이고 보고가 중복 생성되지 않아야 한다. 다른 실행기 점유, 커밋 권한 없음, 승인 대기와 검증 실패는 기존 사유로 멈춰야 한다. 취소 후에는 자식 종료와 잠금 해제를 확인한다.
- **커밋 인계.** 인계 전 receipt를 `r`로 두면 `handoff` 후 같은 run·step에서 `revision = r.revision + 1`이어야 한다. `r`로 재제출하면 거부되고 수락된 결과 수는 늘지 않아야 한다. 실제 커밋을 확인한 뒤 outcome 없이 재조회하고, 그 응답의 receipt로만 이어간다. `done: false`의 `finish`는 `instruction`과 별도로 전달돼야 한다. 인계 대기와 역할 종료를 작업 전체의 완료로 기록하면 실패다. [단계 결과 시험](../../../src/server/agents/next.test.ts) · [커밋 인계 검사](../../../plugin/runtime/commit-handoff.mjs)
- **클라이언트 전환.** Claude가 인계한 작업을 Codex로 재개하기 전에 기존 실행 종료를 확인한다. 같은 작업·서버 승인을 유지하고 새 세션의 로컬 커밋 권한을 확인한다.

### VFY-NLP-03 — 양쪽 화면의 복사 문구와 실행 결과

- verifies: REQ-NLP-003

빈 보드의 Codex 시작 예시는 [설정 단계 시험](../../../src/fsd/widgets/turn-banner/model/setup-detail.test.ts)과 `setup → work` 화면 전환에서 확인한다. 재개는 [문장 시험](../../../src/fsd/widgets/turn-banner/model/next-step.test.ts), [화면 시험](../../../src/fsd/widgets/turn-banner/ui/next-step.test.mjs), [설정 전환 인수](../../../tests/server/fixtures/src-clean-code-acceptance.ts), [서버 플랜 거부 시험](../../../src/server/runners/runner-service.test.ts)을 새 사용자 동작에 맞춘다. 두 클라이언트에서 동일한 준비 상태의 항목을 실행해 같은 의미의 단계·승인 대기와 History의 정상 보고를 확인한다. 커밋 인계는 경로·키를 보존하고, 재시도 안내와 복사 결과에 폐기 명령이 없어야 한다. `getting-started-page.tsx`의 `<Command>`와 `docs-copy.test.ts`까지 타입 검사를 통과하고, Claude의 watch 안내·런북 본문이 기존과 같아야 한다.

[브라우저 리허설](../../../scripts/rehearsals/rehearse-src-clean-code.ts)의 `--ui-only` fixture에서 **Run acceptance**를 실행하고 `banner client lifecycle`·`client copy matrix`의 결과를 확인한다. 실제 보고서는 소유자로 History → Events → All을 연다. 행의 actor와 커밋 앞 7자리, 링크 `href`의 전체 커밋과 보고서 경로가 제출한 값과 맞는지 대조한다. Activity에서는 같은 키의 현재 상태를 확인한다. 세션 ID와 시각은 각 실행의 값을 허용한다. [이력 행과 링크의 검증 경로](../../../src/fsd/widgets/history-feed/ui/history-list.test.ts)

### VFY-NLP-04 — 실제 설치·업데이트와 옛 런북

- verifies: REQ-NLP-004

| 설치와 템플릿 조합 | 기대하는 관찰 |
| --- | --- |
| 기존 플러그인 + 기존 런북 → 전환판 | 원래 진행 중이던 키와 단계를 읽고, 두 옛 명령과 자연어가 같은 절차에 도달한다. |
| 기존 플러그인 + 새 런북·웹 | 지원 중인 이전 설치에서 시작·재개 안내가 동작하거나 실제 가능한 업데이트 절차로 안내된다. 배포 순서만으로 이 조합을 배제하지 않는다. |
| 전환판 → 최종판 + 예전 릴리스에 고정된 열린 작업 | 기존 승인·템플릿 pin·원래 AgentRun을 보존한 채 올바른 단계를 재개한다. 템플릿 재설치가 요구되면 서버가 지정한 릴리스의 정상 설치 절차를 사용한다. |
| 최종판 신규 설치 및 기존판에서 직접 업데이트 + 새 런북 | Windows·macOS에서 실제 체크아웃을 대상으로 `skills/list`를 `forceReload: true`로 읽는다. 올바른 `pluginId`·캐시 실제 경로 내에 `harness:stagekeeper-pipeline`이 한 번만 보이고 `harness:harness-run`·`harness:harness-resume`은 없다. 실제 자연어로 시작·재개하며, 설치된 다른 패키지의 동명 스킬이나 이전 캐시가 결과를 대신하지 않는다. |

[공유 배포 리허설](../../../scripts/rehearsals/rehearse-shared-distribution.mjs)은 제품 이전판 `85c66fb1`과 현재 판에 **같은** 템플릿 `8ccb37a4`를 적용하고 `assert.deepEqual(afterContracts, beforeContracts)`를 검사한다. 이 고정 입력과 단정을 보존한다.

교차 조합 시험에서는 **제품 패키지와 템플릿 원본을 독립된 입력**으로 받는다. 기존 검사의 `--previous`는 `85c66fb1` 전용이므로 출하된 Phase 1 패키지로 바꿔 끼울 수 없다. 별도 시험에서는 대상 OS의 기존 배포판·실제 Phase 1 전환판·최종 후보를 각 커밋과 `packageSha256`으로 식별한다. 템플릿도 이전·후보 원본 경로와 SHA를 구분한다. 세 경로에 독립된 설치 프로필을 하나씩 할당한다. 기존판→전환판→최종판과 기존판→최종판은 경로 안에서 같은 프로필·작업 저장소를 유지하고, 최종판 신규 설치는 빈 프로필로 시작한다. 각 단계에서 선택된 버전·캐시 경로·내용 해시를 기록한다.

새로 생성한 Codex 런북은 현황 조회 절이 보드 읽기로 끝나고 실행 절에서는 `pipeline_next`가 유지되는지 확인한다. 옛 릴리스에 고정된 작업은 옛 본문을 보존한 채로 전환판과 최종판 모두에서 현황 질문을 먼저 보내 VFY-NLP-01을 확인한다. 그 뒤에 별도로 재개를 요청해 같은 작업이 이어져야 한다. Claude에게 전달되는 런북·공통 문서·역할 본문은 같은 플랜·언어에서 후보의 변경 전 원본과 비교한다. R1과 R2 사이에는 별도의 Claude 런북 변경이 있으므로 R1을 무조건 후보의 부모로 쓰지 않는다. 두 릴리스의 전체 해시나 ID가 같아야 한다고 단정하지 않는다.

설치 캐시에서 미지원 OS 안내, 같은 패키지로 연결되는 상대 경로, YAML의 불리언 `false`를 확인한다. macOS에서 Codex CLI `0.167.1`과 `0.172.0`에 시험용 플러그인을 설치하고 로컬 응답기로 첫 요청만 받았다. 아래 표의 로딩 결과는 그 요청에서 확인했다. 후보판에서 어느 스킬로 작업이 실행되는지는 실제 모델 시험으로 별도 판정한다.

| 새 대화에 보내는 입력 | 전환판에서 확인할 것 |
| --- | --- |
| 일반 텍스트 `$harness-run` 또는 `$harness-resume`와 작업 키 | 짧은 이름만으로 호환 스킬 본문이 자동 첨부되지는 않았다. 새 스킬의 설명이 짧은 이름과 뜻을 제공하는지 확인한다. 실제 모델 시험에서는 스킬 경로를 알려 주지 않고 기존판과 같은 시작·단건 재개 결과를 확인한다. |
| `$harness:harness-run` 또는 `$harness:harness-resume` | 해당 호환 스킬 본문이 첨부됐다. 본문이 선택된 캐시 안의 새 스킬을 읽고, 같은 세션·키·권한으로 실행기까지 도달하는지 확인한다. 이 결과를 짧은 이름 시험의 증거로 사용하지 않는다. |
| 동명 개인 스킬이 있는 환경 | 짧은 이름으로 개인 스킬 본문이 첨부될 수 있다. 로드된 경로와 플러그인 ID로 구별하고, 개인 스킬의 수행을 Stagekeeper 성공으로 세지 않는다. 이 환경에서는 Stagekeeper를 지정한 자연어 요청과 플러그인 이름이 붙은 명시 호출을 검증한다. |

최종판은 선택된 패키지에서 옛 두 스킬과 전환기용 설명이 빠졌는지, 자연어 시작·재개와 고정 런북 복구가 되는지 확인한다. `skills/list`의 `enabled`나 모델 입력에 보인 설명만으로 모델의 선택을 판정하지 않는다. OS별 CLI·플러그인 버전, 소스·템플릿 커밋, 호출 경로와 실제 작업·단계 식별자를 기록한다. 모델 원문과 인증 정보는 비공개 시험 환경에 둔다.

깨끗한 검증 체크아웃에서 `npm ci` 후 `npm run db:generate`를 완료하고 공용 파일 동기화·구조 검사를 실행한다. 서버 통합 시험에는 루프백 전용 `stagekeeper_test_*` DB를 `TEST_DATABASE_URL`로 제공한다. `DATABASE_URL`을 설정하면 시험 DB와 달라야 한다.

구현 시 로컬 검사는 `npm run verify:fsd`, `npm run verify:server`, `npm run verify:shared`, `npm run test:architecture`, `npm run check`, `npm test`, `npm run test:fsd`, `npm run test:server:colocated`, `npm run build`와 격리된 시험 DB의 `npm run test:server:integration`을 따른다.

비공개 런북 후보는 깨끗한 원본 경로를 `HARNESS_RELEASE_SOURCE`, 해당 40자리 커밋을 `HARNESS_RELEASE_COMMIT`에 설정하고 공개 저장소의 `npm run test:template-release`를 실행한다. 후보 원본의 시험이 skip 없이 실행됐는지 확인한다. 이는 [운영 릴리스 검증 경로](../../../.github/workflows/template-release.yml)다. 과거 `8ccb37a4` 자체의 시험 파일은 현재 사라진 `packages/core`를 import하므로 이 파일을 실행하는 `test:templates`를 후보 합격 근거로 사용하지 않는다. 과거 원본의 호환 시험 두 건은 공유 배포 리허설에서 별도로 유지한다. 배포 시 `npm run verify:plugin-version`과 [저장소의 승격 검사](../../architecture/verification.md)를 적용한다.

## Safety Analysis · Risks and Rollback

- **자연어가 잘못 선택되는 경우.** 설명 요청이 실행되거나 이어야 할 작업을 새로 열면 제거를 중단한다. 스킬 설명과 첫 단계의 의도 판정을 고치고 같은 시험을 다시 수행한다. 권한·세션 검사를 완화해 통과시키지 않는다.
- **구버전·개인 자동화.** 최종판에서는 옛 이름을 직접 호출하는 자동화의 입력을 바꿔야 한다. 버전 고정 런북, 별도 비공개 CI, 실제 배포 채널에서의 소비 여부는 구현 시 확인한다. 확인할 수 없는 필수 설치 조합은 미검증으로 남기고 호환용 명령을 유지한다.
- **복구.** 전환 단계에서 실패하면 옛 명령으로 작업을 계속하고 자연어 안내 노출을 되돌린다. 최종판 배포 후 회귀하면 검증된 전환판을 출발점으로 두 호환 스킬·정책, 새 스킬의 전환기용 설명, 그 판의 공용 `resume_command`와 생성된 배포 복사본을 함께 복구한다. 두 manifest에는 최종판보다 높은 버전을 기록한다. 복구판은 최종판 설치 위에서 실제로 업데이트하고 기존 pin의 재개를 확인한다. 필요한 경우 기존 릴리스 절차로 템플릿 채널 포인터를 복구한다. 진행 중인 작업의 릴리스·승인·보고를 고쳐 복구하지 않는다.
- **비용·영향.** 모델이 선택하는 입구만 바뀐다. 정상 실행당 추가 모델 호출, 새 상주 프로세스, DB 쓰기나 스키마 변경을 설계하지 않는다. 비교 시험에서 기존과 다른 중복 dispatch·보고가 관찰되면 원인을 확인한다.

## Approval · Verification Results

첫 구현 범위는 자연어 경로와 호환 지침을 담은 전환판이다. 최종판의 명령 제거는 양 OS의 실제 설치·자연어 선택·기존 작업 재개 결과를 검토한 뒤 결정한다. 설계 검토에서는 공개 코드, R1 고정 입력, R2 검증용 원본, 격리 설치의 로더 출력을 대조했다.

격리된 PostgreSQL의 두 프로젝트에 같은 작업 키를 만들고 등록된 MCP 핸들러를 대조했다. B에 묶인 프로젝트 토큰 문맥에서는 A의 slug를 보내도 `project_get`이 B를 반환했다. 제안한 일치 조건을 적용한 모형은 보드를 읽기 전에 멈췄고, A에 맞는 두 토큰 문맥에서는 A의 상태를 읽었다. `board_list`·`board_get`은 업무 기록을 보존했다. 유효한 Codex 설치 정보로 `pipeline_next`를 호출하자 없던 `PipelineRun` 한 건이 생기고 항목의 `currentRunId`가 채워졌다. 이 결과는 새 모델의 행동을 검증하는 VFY-NLP-01의 대조군이다.

전환판의 호환 스킬을 단순 전달 지침으로만 구성한 모형에서는 기존 플랫폼 검사가 실패했고, 각 본문에 지원 범위 안내를 복구하자 통과했다. 현재 서버에서 인계로 receipt가 회전하고 이전 receipt가 거부되는 시험도 통과했다. R1에서 과거 시험의 모듈 경로 오류를 재현했고 공개 저장소의 R1 대상 호환 시험 2건, R2 `99245acd` 대상 전체 릴리스 시험 4건은 통과했다. 아래 구현 결과는 이 설계 검토와 별도로 기록한다.

### Phase 1 구현 기록

- 공개 후보는 커밋 `4bec4fe5`, 플러그인 버전 `0.6.20`이다. 이전 `0.6.19`와 같은 호환 필드를 제공한다. 후보 런북은 [비공개 PR #17](https://github.com/Sangeok/harness-templates/pull/17)의 `d86fd6d2`이며 변경 전 원본은 `99245acd`다. [공개 PR #493](https://github.com/Sangeok/stagekeeper/pull/493)
- 로컬에서 빌드·구조·타입·단위·웹·격리 DB 통합 검사를 통과했다. 시작·재개·복구 문구를 바꾸기 전 실패한 4건은 구현 후 통과했고, 실제 브라우저의 146개 인수 사례와 후보 템플릿의 4개 릴리스 시험도 통과했다.
- macOS arm64의 실제 번들로 빈 프로필 설치와 `0.6.19 → 0.6.20` 업데이트를 검사했다. 두 경우 모두 App Server가 선택한 스킬의 실제 경로가 해당 캐시에 있었다. 같은 체크아웃에서 템플릿 채널을 바꾼 후에도 열린 작업의 이전 gate·run·pin을 보존했다. 전환판 패키지 해시는 `029d3a449ec17f222cec7ce63bd97b13e352aa173461abf50738a599cc8ad238`이다.
- 포그라운드 모델 시험은 별도로 판정한다. macOS의 임시 저장소에서 설치 캐시의 스킬을 저장소 스킬로 연결한 자연어 조회는 올바른 프로젝트에서 보드를 읽고, 프로젝트가 다를 때는 보드 호출 전에 중단했다. 이 시험은 플러그인 이름의 명시 호출이나 Windows 모델 검증을 대신하지 않는다.
- 전환 후보의 새 설치·재개와 명령 호환을 두 OS의 실제 모델로 검증한 뒤 검증한 빌드를 출하한다. 출하한 전환판이 Phase 2의 기준이다.

### 전환판 실사용 재검증

- Windows의 이번 검증 범위는 기존 GitHub 호스팅 러너의 설치·업데이트까지다. `windows-2022`에서 공개 후보 `343c7844`와 런북 `d86fd6d2`의 신규 설치, 기존 설치 업데이트, 이전 실행의 고정 릴리스 보존을 확인했다. 결과 파일에 기록된 모델 호출은 0회다. [Windows 실행 결과](https://github.com/Sangeok/stagekeeper/actions/runs/46171870590/job/141061873174)
- macOS 전용 로그인 프로필에서 같은 후보의 설치 캐시로 한국어·영어 요청을 실행했다. 조회는 현재 상태를 반영하고 업무 기록을 보존했다. 승인 대기 항목의 재개는 이전 실행·단계·릴리스 고정을 유지했다. 열린 항목이 둘인 새 대화에서 키 없는 재개 요청이 세션을 열고 다음 단계를 조회한 사례를 재현했다.
- 이 회귀의 판정 기준은 대상이 없는 한국어·영어 재개 요청에서 작업 키를 다시 묻고, 답변 전까지 세션·역할·업무 기록 변경이 0건인 것이다. 키가 명시된 재개와 프로젝트 전체 실행을 대조군으로 둔다. 후속 후보의 설치·실사용 검증 결과는 [공개 PR #493](https://github.com/Sangeok/stagekeeper/pull/493)에 기록한다.

### 후보 `701c70de`의 macOS 포그라운드 역할

macOS 26.2 ARM64, Codex CLI 0.172.0에서 동일한 `0.6.20` 설치본과 같은 내용의
`FEAT-12` 시험 항목으로 비교했다. 기본 부모 권한(`workspace-write`, `on-request`)의
새 터미널 대화에서 “FEAT-12 이어서 진행해 줘”를 입력하고 일회성 실행을 승인했다.
설치 실행기의 Seatbelt 관측값은 0이었고, 계획 파일 생성과 서버의 `plan/handoff`
수락 후 로컬 세션이 반납됐다. 호스트에서 직접 호출한 대조군에서도 같은 결과를 확인했다.

소유자가 시험 계획을 커밋한 뒤 새 대화에서 인계를 재개했다. 처음 생성한 `AgentRun`
하나에 revision 0의 `handoff`와 revision 1의 `ok`가 차례로 수락됐다. 보드는
`in_review`로 이동했고 `planCommit`은 실제 커밋과 일치했다. 최종 `released` 응답과
로컬 잠금 부재를 확인했다.

같은 터미널에 이전의 root-deny 시험 프로필을 적용하면 일회성 승인 후에도 설치
실행기의 Seatbelt 관측값이 1이었다. 이 경우 `codex-role-execution-unavailable`로
중단됐으며 서버에 역할 실행이나 단계 결과가 생기지 않았다. 잠금은 소유자의 정상
중지·반납 절차로 회수했다. [재현 설정과 판정 절차](../../architecture/verification.md#codex-대화에서-시작한-포그라운드-역할)

이 후보의 Windows 러너에서는 설치·업데이트 등 9개 검사가 통과했다. Windows에서의
실제 모델 호출은 0회이며 Phase 1 출하와 옛 명령 제거는 보류 중이다.
[Windows 검사 결과](https://github.com/Sangeok/stagekeeper/actions/runs/46222404330/job/141219851992)

### macOS 훅 경고 검증

Codex CLI 0.172.0은 공유 설치본에서 Claude 전용 `PreToolUse` 훅 5개를 발견했다.
셸 명령 하나에 커밋 훅 4개가 실행됐고, Codex 로더가 실행기에 작업 인자를 전달하지
않아 모두 실패했다. Codex manifest에 자체 훅 구성을 명시한 뒤 같은 셸 요청에서
Stagekeeper 훅 실패는 0건이었고 별도로 등록한 사용자 훅은 한 번 정상 실행됐다.

Claude Code 2.1.332에서 같은 패키지의 템플릿 훅은 정상 설치 정보를 진행 요청에
주입했고, 관리 파일이 수정된 경우에는 MCP 호출 전에 차단했다. 패키지의 커밋 훅은
커밋 권한이 없는 역할의 `git add`를 거부했다. Codex 실행기도 수정된 템플릿의 진행
요청과 역할의 원본 Git 메타데이터 쓰기를 각각 거부했다.

### 설치 안내와 승인 후 재개

전환판의 현재 후보 버전은 `0.6.22`다. PR #496이 `0.6.21`로 먼저 통합돼 두 플러그인
manifest를 함께 올렸다. 위에 기록된 `0.6.20` 결과는 당시 후보의 검증 이력이다.

비공개 런북 후보 [`484c26b`](https://github.com/Sangeok/harness-templates/pull/17)은
전체 실행과 키 지정 재개에 각각 설치 실행기의 `next --session <id>`,
`next --session <id> --key <KEY>`를 사용한다. 현황 조회는 프로젝트 확인과 보드 읽기로 끝난다.
웹과 README에는 제공된 Windows·macOS 번들의 마켓플레이스 폴더에서 실행할 설치 명령을 안내한다.

공유 배포 검사는 구버전 설치에서 `FEAT-12`를 승인 대기로 만든 뒤 후보 플러그인과 런북으로
업데이트한다. 키 지정 재개 전후의 파이프라인 실행·단계·템플릿을 대조하고, 소유자 승인 후에는
같은 실행에서 계획 단계로 전이된 횟수와 반복 조회 시 열린 역할 실행 수를 확인한다.
이 검사는 역할의 첫 서버 단계를 읽는 데까지 수행하며 모델 호출은 0회다.
