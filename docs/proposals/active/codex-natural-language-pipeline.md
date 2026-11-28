---
status: "pending"
stage: "awaiting-approval"
proposal-size: "standard"
created-at: "2026-11-28"
approved-by: null
approved-at: null
approval-scope: null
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

**배포는 두 번으로 나눈다.** 먼저 자연어와 기존 두 명령이 같은 절차를 사용하게 한다. Windows·macOS의 실제 설치본에서 자연어 시작과 업데이트 전 작업의 재개를 검증한 다음, `$harness-run`과 `$harness-resume`을 배포물에서 제거한다.

## Goal · Scope

| 사용자 요청 | Codex가 해야 할 일 |
| --- | --- |
| “Stagekeeper 파이프라인 진행해 줘” | 연결과 현재 실행 권한을 확인하고 서버가 알려 주는 준비된 일을 수행한다. |
| “Stagekeeper에서 FEAT-12 이어서 해줘” 또는 해당 프로젝트 맥락의 “FEAT-12 이어서 해줘” | 작업 키로 서버에 다음 단계를 조회한다. 승인 대기면 대기 사유를 알리고, 준비됐으면 해당 단계에서 이어간다. |
| “Stagekeeper 파이프라인을 설명해 줘”, “FEAT-12 현황 알려줘”, 일반 파일 수정 | 설명·조회·일반 작업 요청으로 처리한다. 이 요청으로 파이프라인을 시작하거나 실행 권한을 얻지 않는다. |
| “이어서 해줘”의 대상이 불분명함 | 어느 프로젝트 작업을 뜻하는지 확인한다. 새로운 전체 파이프라인을 시작하지 않는다. |

변경 범위는 Codex 대화에서의 시작·재개, Codex용 웹 문구, 플러그인과 별도로 배포되는 Codex 런북, 관련 시험이다. `$harness-init`은 연결을 마치고 멈춘다. Codex 백그라운드 실행은 별도 요청으로 시작한다. Claude의 런북·승인·`/harness:watch`는 회귀 대조군이다. 두 클라이언트가 공유하는 MCP 계약, DB 스키마, 단계 판정과 History 저장 방식에는 변경이 필요하지 않다.

## Current State · 판단 근거

공개 저장소 기준은 `dev@afe0b035`다. 비공개 템플릿은 [설치 검사의 고정 입력](../../../.github/workflows/shared-distribution-acceptance.yml)에 지정된 `8ccb37a4`의 두 런북을 확인했다. 이 커밋은 검사용이며 운영 채널의 활성 릴리스는 구현 시 별도로 확인한다.

| 확인한 동작 | 구현에 주는 제약 |
| --- | --- |
| Claude는 init이 만든 `CLAUDE.md`의 절차로 전체 또는 특정 키의 다음 일을 서버에 조회한다. 웹의 Claude용 복사 문구도 이미 작업 키를 포함한 자연어다. [클라이언트 설정](../../../README.md) · [웹 문구](../../../src/fsd/widgets/turn-banner/model/turn.ts) | Claude에 시작·재개 명령을 추가할 이유가 없다. |
| Codex의 재개 스킬은 `../harness-run/SKILL.md`를 읽은 뒤 재개 조건을 적용한다. 실행기는 `prepare`에서 커밋·제안 권한을 세션에 묶고, `next`·`dispatch`에서 소유권과 서버 응답을 검사한다. [기존 두 스킬과 실행 절차](../../../plugin/README.md) · [실행기](../../../plugin/bin/harness-codex.mjs) | 두 디렉터리만 삭제하면 시작과 재개 지침이 함께 사라진다. 세션을 다루는 코드는 재사용할 수 있다. |
| Codex는 배포 manifest의 `./codex/skills/`에서 스킬을 찾는다. 요청이 설명과 맞으면 이름을 입력하지 않아도 스킬을 선택할 수 있다. [manifest](../../../plugin/.codex-plugin/plugin.json) · [공식 호출 방식](https://learn.chatgpt.com/docs/build-skills#how-chatgpt-and-codex-use-skills) | 설치된 스킬의 이름·설명·실제 경로가 동작의 일부다. 자연어 매칭 성공 여부는 실제 모델에서 확인해야 한다. |
| 비공개 `en/CODEX.runbook.md`는 두 옛 이름을 직접 안내한다. 프로젝트의 `docs/harness/codex-runbook.md`는 init 생성물이다. 기존 실행은 생성 당시 템플릿 릴리스에 고정된다. [생성기](../../../plugin/bin/harness-init.mjs) · [설치·고정 계약](../../architecture/template-releases.md) | 런북 원본과 새 설치 안내를 고친다. 기존 실행을 새 릴리스로 강제 이동하거나 사용자 파일을 일괄 치환하지 않는다. |

## Proposal · 요구사항

- **REQ-NLP-001** — 연결된 저장소에서 사용자가 Stagekeeper 작업 시작을 요청하면, Codex는 명령 이름 없이 기존 포그라운드 실행기로 시작한다. 일반 작업·설명·조회 요청은 역할 호출을 일으키지 않는다.
- **REQ-NLP-002** — 사용자가 특정 작업을 이어 달라고 하면, Codex는 서버의 현재 단계와 실행 식별 정보를 사용한다. 동일 세션의 중복 요청, 다른 세션의 잠금, 승인·커밋 대기, 실패 후 재시도에는 기존 보호 절차를 적용한다.
- **REQ-NLP-003** — 사용자가 웹이나 설치 안내에서 다음 행동을 확인하면, 시작·재개의 기본 안내와 복사 문구는 자연어이며 실제 작업 키와 필요한 커밋 경로가 보존된다. 결과는 기존 Activity와 History에서 확인할 수 있다.
- **REQ-NLP-004** — 사용자가 플러그인을 업데이트하면 진행 중인 작업을 기존 템플릿 판에서 재개할 수 있다. 전환판은 옛 두 명령도 받으며 최종판의 설치 목록에서는 두 이름이 사라진다.
- **INV-NLP-001** — 단계·승인·보고의 기준은 서버 기록이다. 로컬에서는 호출자가 소유한 활성 세션과 실제 권한만 사용한다. “이어서”는 승인, 커밋, 새 작업 제안, 강제 잠금 해제, QA 재시도의 허가가 아니다.
- **CON-NLP-001** — Claude의 실행 지침과 두 클라이언트의 서버 프로토콜을 보존한다. 사용자 저장소의 `AGENTS.md`를 새 진입점으로 삼지 않는다. Git push, 별도 실행기 기동, 모델 호출 횟수 증가를 새 기본 동작으로 도입하지 않는다.

### 자연어 요청을 받는 위치

Codex 플러그인에 시작과 재개를 함께 처리하는 스킬 하나를 둔다. 제안 경로는 `plugin/codex/skills/stagekeeper-pipeline/SKILL.md`다. 이 이름은 Codex의 설치 목록에 보인다. 사용자에게 복사하도록 제시할 문장은 “Stagekeeper 파이프라인 진행해 줘”다. 스킬 설명 앞부분에 시작·재개 조건을 쓰고, 본문 첫 단계에서 요청이 실행인지 설명·조회인지 구별한다. 스킬을 선택했다는 사실만으로 실행을 허가하지 않는다.

공통 절차의 원본은 이 스킬 한 곳이다. 전환판에서 옛 두 스킬은 명시 호출을 받는 짧은 호환 지침으로 바꾸고, 자연어 요청에서는 새 스킬과 경쟁하지 않도록 각 호환 스킬의 `agents/openai.yaml`에 `policy.allow_implicit_invocation: false`를 적용한다. 각 호환 지침은 자기 설치 위치에서 새 스킬을 찾아 읽도록 한다. 새 스킬은 자신의 실제 설치 경로에서 패키지와 native launcher를 확인한다. 사용자가 다른 곳에 같은 이름의 스킬을 설치한 환경도 설치 검사에서 구분한다.

| 현재 상태·입력 | 실행기에서 유지할 처리 |
| --- | --- |
| 새 시작, 또는 기존 호출자가 종료한 뒤 특정 키로 재개 | 현재 커밋·새 작업 제안 권한이 이미 명시돼 있으면 사용하고 빠진 값만 확인한다. `prepare --commit yes\|no --propose yes\|no` 후 받은 세션으로 `next`를 호출한다. 키가 있으면 `--key`로 범위를 제한한다. |
| 현재 대화의 동일한 실행이 아직 활성 | 저장된 세션·클라이언트·소유권을 확인한 뒤 재사용한다. `prepare`를 중첩 호출하지 않는다. 다른 대화·호스트의 세션 ID를 받아 현재 세션으로 간주하지 않는다. |
| 서버 응답이 dispatch, wait, accept, done 중 하나 | 기존 분기를 따르고 dispatch 직전 현재 바인딩을 다시 확인한다. 역할은 격리된 새 스레드에서 수행한다. 단계 결과는 실제 `agent_next` 응답의 receipt와 entry로 제출하고 인수·종료도 기존 실행 절차를 따른다. |
| 커밋 인계·승인·검증 실패·중단 | 커밋 인계는 해당 파일과 실제 커밋을 대조한 뒤 명시적 계속 요청으로 재개한다. 소유자 승인과 검증 재시도는 기존 절차를 따른다. 종료 중이거나 다른 실행기가 소유한 작업은 기존 중지·해제 확인을 거친다. |

## Execution Plan · Affected Files

### TASK-NLP-01 — 자연어와 옛 명령을 같은 절차로 연결

- satisfies: REQ-NLP-001, REQ-NLP-002
- preserves: INV-NLP-001
- governed-by: CON-NLP-001
- verified-by: VFY-NLP-01, VFY-NLP-02

기존 `plugin/codex/skills/harness-run/`의 실행 계약과 `harness-resume/`의 동일 세션 재사용·커밋 인계 계약을 새 스킬로 옮긴다. `harness-init/SKILL.md`의 연결 완료 안내에 자연어 시작 예시를 넣는다. 현재 권한, 이전 세션 종료 확인, 설치·브랜치·파일 검증, 오류와 정리 절차도 함께 옮긴다. 기준 코드는 [세션·도구 경계 시험](../../../plugin/bin/harness-session.test.mjs)이다. 분기 안에서 MCP를 직접 재구현하거나 CLI 플래그를 추가할 필요가 없다.

### TASK-NLP-02 — 웹, 복구 안내, 런북을 함께 전환

- satisfies: REQ-NLP-003
- governed-by: CON-NLP-001
- verified-by: VFY-NLP-03

| 대상 | 변경 내용 |
| --- | --- |
| [다음 단계 문장](../../../src/fsd/widgets/turn-banner/model/next-step.ts), [화면·복사](../../../src/fsd/widgets/turn-banner/ui/next-step.tsx), [인수 재시도](../../../src/fsd/features/review-gate/model/gate-text.ts) | Codex용 명령 접두어와 화면 아래 재개 명령 안내를 자연어로 교체한다. 작업 키, 공백이 있는 인계 경로, 승인 완료 후 계속한다는 뜻을 보존한다. Claude용 watch 안내는 기존 문구를 사용한다. |
| [클라이언트 정보](../../../packages/shared/execution/client-runtime.mjs), [플랜 안내](../../../packages/shared/plans/limits.mjs), [백그라운드 복구 문구](../../../plugin/bin/harness-background.mjs) | Codex의 플랜 제한·지원하지 않는 서버 응답에 자연어로 다음 행동을 안내한다. 거부 코드와 자동 전환 금지는 보존한다. 웹에서 Codex의 `resume_command` 보간을 제거한다. 이 필드는 [템플릿 변수](../../../packages/shared/templates/vars.mjs)로도 공개된다. 전환판은 구형 값을 호환용으로 유지한다. 최종 삭제 전 지원 중인 템플릿에서 `runtime.resume_command` 사용과 렌더 결과를 검사한다. 옛 템플릿이 명령을 요구하면 최종 삭제를 보류한다. 확인 뒤 Codex 필드를 제거하고 Claude 값·타입·생성물을 대조한다. `plugin/lib`는 공용 원본에서 `npm run sync:plugin-lib`로 생성한다. |
| 비공개 템플릿 저장소, 공개 README와 [제품 문구](../../conventions/product-copy.md) | 배포 대상 언어의 Codex 런북 원본을 수정해 자연어로 시작·재개하는 예시를 싣는다. hash를 갖는 기존 릴리스는 보존하고 새 릴리스를 준비한다. 사용자 저장소의 생성본은 정상 init 경로로 갱신한다. README와 플러그인 README의 Codex 절차를 함께 갱신한다. |
| 배포 manifest와 [검증 규칙](../../architecture/verification.md) | 플러그인을 출하할 때마다 Claude·Codex manifest에 동일한 상위 버전을 기록한다. Claude 측 배포 변경은 버전 번호다. 설치 시험에서 후보 템플릿 SHA를 명시하고, CI job이나 OS 실행 구성을 바꾸게 되면 같은 변경에서 검증 표를 갱신한다. |

### TASK-NLP-03 — 업데이트 후 재개를 확인하고 두 옛 스킬 제거

- satisfies: REQ-NLP-004
- preserves: INV-NLP-001
- governed-by: CON-NLP-001
- verified-by: VFY-NLP-04

1. **전환판 배포.** 자연어 경로와 두 호환 지침을 같은 패키지로 출하한다. 새 웹 문구를 넓게 노출하기 전에 기존 설치에서도 전환 안내를 따라갈 수 있는지 확인한다. 지원되는 신·구 조합이 실패하면 전환판을 유지한다.
2. **후보를 실제 설치로 시험.** 임시 명령을 제거한 최종 후보를 만들고 아래 설치 조합과 자연어 시나리오를 확인한다. 새 스킬에는 옛 고정 런북이 두 명령을 안내하는 경우의 해석을 포함한다. 호출자는 현재 설치의 포그라운드 절차를 사용하고, 실제 실행에는 서버가 요구한 릴리스와 원래 receipt를 쓴다.
3. **최종판 배포.** 두 옛 스킬 디렉터리와 임시 호환 설정을 제거한다. README·웹·오류 메시지·배포 중인 자동화가 옛 호출에 의존하는지 검색하고, 알려진 호출자에는 대체 절차를 제공한다. 체크포인트는 실제 설치본의 목록·경로, 자연어 실행 결과와 진행 중 작업 복구다. 전 세계 사용자 스크립트를 조사할 수 없으므로, 옛 이름을 직접 쓰는 외부 자동화에 대한 호환 종료를 릴리스 안내에 명시한다.

## Verification Plan

### VFY-NLP-01 — 실제 Codex에서 문장만으로 시작

- verifies: REQ-NLP-001

Windows와 macOS의 연결된 시험 저장소에 후보를 설치하고 새 대화를 연다. 한국어와 영어의 시작 요청을 시험한다. 프롬프트에 스킬 이름, 설치 경로 또는 helper 명령을 넣지 않는다. 호출자가 고른 실제 설치 경로, 세션 준비·다음 단계 조회, 예상 역할 실행과 서버의 단계 결과를 대조한다. 설명, 현황 조회, 일반 파일 수정, 인용문 속 실행 예시는 포그라운드 세션 준비·역할 dispatch 횟수가 0이어야 한다. 대상이 불명확하면 추가 질문 전 실행이 없어야 한다. 자연어 선택은 모델 동작이므로 새 대화에서 반복하고, 실패도 함께 기록한다. 기존 [init 평가](../../../scripts/rehearsals/agent-eval/codex-init-eval.mjs)는 스킬 경로를 프롬프트로 지정하므로 이 판정을 대신할 수 없다.

### VFY-NLP-02 — 재개·권한·중복 실행

- verifies: REQ-NLP-002

일회용 프로젝트에서 같은 작업의 시작·재개 요청을 반복한다. 동일 호출자의 활성 세션은 하나여야 하며, 진행 중인 역할·보고가 중복 생성되면 실패다. 다른 호출자나 백그라운드 실행기가 점유한 상태, 커밋 권한 없음, 낡은 receipt, 승인 대기, 검증 실패도 각각 재현한다. 현재 작업·단계·보류 사유와 기존 원장을 대조한다. Claude가 작업을 인계한 뒤 Codex로 이어가는 경우에는 기존 Claude 실행 종료를 확인하고, 서버 승인을 유지하되 새 세션의 로컬 커밋 권한을 확인한다. 명시적 커밋 인계 뒤에는 같은 작업 단계를 재개하고, 취소 시에는 자식 종료 확인 뒤 잠금이 해제되어야 한다. 기존 세션 시험과 실제 설치 재개를 각각 기록한다.

### VFY-NLP-03 — 양쪽 화면의 복사 문구와 실행 결과

- verifies: REQ-NLP-003

[문장 시험](../../../src/fsd/widgets/turn-banner/model/next-step.test.ts), [화면 시험](../../../src/fsd/widgets/turn-banner/ui/next-step.test.mjs), [설정 전환 인수](../../../tests/server/fixtures/src-clean-code-acceptance.ts), [서버 플랜 거부 시험](../../../src/server/runners/runner-service.test.ts)을 새 사용자 동작에 맞춘다. 두 클라이언트에서 동일한 준비 상태의 항목을 실행해 같은 의미의 단계·승인 대기와 History의 정상 보고를 확인한다. 커밋 인계는 경로·키를 보존하고, 재시도 안내와 복사 결과에 폐기 명령이 없어야 한다. Claude의 명령·런북·watch 문구는 기존 출력과 대조한다. 내부 세션 ID나 시각의 바이트 일치는 요구하지 않는다.

### VFY-NLP-04 — 실제 설치·업데이트와 옛 런북

- verifies: REQ-NLP-004

| 설치와 템플릿 조합 | 기대하는 관찰 |
| --- | --- |
| 기존 플러그인 + 기존 런북 → 전환판 | 원래 진행 중이던 키와 단계를 읽고, 두 옛 명령과 자연어가 같은 절차에 도달한다. |
| 기존 플러그인 + 새 런북·웹 | 지원 중인 이전 설치에서 시작·재개 안내가 동작하거나 실제 가능한 업데이트 절차로 안내된다. 배포 순서만으로 이 조합을 배제하지 않는다. |
| 전환판 → 최종판 + 예전 릴리스에 고정된 열린 작업 | 기존 승인·템플릿 pin·원래 AgentRun을 보존한 채 올바른 단계를 재개한다. 템플릿 재설치가 요구되면 서버가 지정한 릴리스의 정상 설치 절차를 사용한다. |
| 최종판 신규 설치 및 기존판에서 직접 업데이트 + 새 런북 | Windows·macOS에서 선택된 캐시의 `skills/list`에 새 스킬이 한 번만 보이고 두 옛 이름은 없다. 실제 자연어로 시작·재개하며, 설치된 다른 패키지의 동명 스킬이나 이전 캐시가 결과를 대신하지 않는다. |

[공유 배포 리허설](../../../scripts/rehearsals/rehearse-shared-distribution.mjs)의 실제 패키지 inventory와 새 설치·업데이트 경로를 재사용한다. 이전·후보 템플릿의 SHA를 각각 고정한 fixture로 교차 조합을 만든다. 모델 없는 설치 성공과 실제 모델의 자연어 선택 성공을 별개 결과로 남긴다. OS별 CLI·플러그인 버전, 소스·템플릿 커밋, 성공·실패와 재개된 작업·단계 식별자를 기록한다. 모델 원문과 인증 정보는 비공개 시험 환경에 둔다.

구현 시 로컬 검사는 `npm run verify:fsd`, `npm run verify:server`, `npm run verify:shared`, `npm run test:architecture`, `npm run check`, `npm test`, `npm run test:web`, `npm run build`와 격리된 시험 DB의 `npm run test:server:integration`을 따른다. 비공개 런북은 후보 원본으로 `npm run test:templates`를 실행한다. 배포 시 `npm run verify:plugin-version`과 [저장소의 승격 검사](../../architecture/verification.md)를 적용한다.

## Safety Analysis · Risks and Rollback

- **자연어가 잘못 선택되는 경우.** 설명 요청이 실행되거나 이어야 할 작업을 새로 열면 제거를 중단한다. 스킬 설명과 첫 단계의 의도 판정을 고치고 같은 시험을 다시 수행한다. 권한·세션 검사를 완화해 통과시키지 않는다.
- **구버전·개인 자동화.** 최종판에서는 옛 이름을 직접 호출하는 자동화의 입력을 바꿔야 한다. 버전 고정 런북, 별도 비공개 CI, 실제 배포 채널에서의 소비 여부는 구현 시 확인한다. 확인할 수 없는 필수 설치 조합은 미검증으로 남기고 호환용 명령을 유지한다.
- **복구.** 전환 단계에서 실패하면 옛 명령으로 작업을 계속하고 자연어 안내 노출을 되돌린다. 최종판 배포 후 회귀하면 전환판의 두 호환 지침을 복구한 더 높은 버전을 양 manifest로 배포한다. 필요한 경우 기존 릴리스 절차로 템플릿 채널 포인터를 복구한다. 진행 중인 작업의 릴리스·승인·보고를 고쳐 복구하지 않는다.
- **비용·영향.** 모델이 선택하는 입구만 바뀐다. 정상 실행당 추가 모델 호출, 새 상주 프로세스, DB 쓰기나 스키마 변경을 설계하지 않는다. 비교 시험에서 기존과 다른 중복 dispatch·보고가 관찰되면 원인을 확인한다.

## Approval · Verification Results

제안 단계다. 첫 구현 범위는 자연어 경로와 호환 지침을 담은 전환판이다. 최종판의 명령 제거는 양 OS의 실제 설치·자연어 선택·기존 작업 재개 결과를 검토한 뒤 결정한다. 이번 문서에서는 공개 코드와 고정 템플릿 입력을 대조했다. 구현, 실제 모델 시험, 운영 템플릿 교체 및 배포는 아직 수행하지 않았다.
