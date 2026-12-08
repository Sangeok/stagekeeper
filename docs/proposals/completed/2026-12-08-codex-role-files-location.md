---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-07"
approved-by: "user"
approved-at: "2026-12-07"
approval-scope: "결정 1~8의 구현, 영향 파일 표의 변경, Verification Plan의 검증. 커밋·푸시·PR·병합은 별도 지시."
completed-at: "2026-12-08"
verification-summary: "#589로 `dev`에 병합해 `main` `1647ee60`으로 승격했고, 역할 정의 문구는 템플릿 R7(`2cf1c00`)로 활성화했다. 단위·전체 시험, 로컬 실제 Codex 업데이트 확인, 공개 CI `shared-distribution-acceptance`의 Windows·macOS·macOS Intel 다리(이전 판 설치를 후보로 업데이트한 뒤 `thread/start` 역할 파일 경고 0건)와 운영 재인수(`docs/test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md`, 업데이트 뒤 경고 9건 → 0건, 역할 실행 4회 거부 0)를 통과했다. 새로 설치한 저장소의 `thread/start` 판정은 계획과 달리 CI에 넣지 않았다."
closed-at: null
closed-by: null
closed-reason: null
owners: ["user:Sangeok"]
related:
  - "docs/test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md"
  - "docs/bugs/completed/2026-12-08-codex-role-files-ignored.md"
  - "docs/test-reports/completed/2026-12-07-codex-539d1fa-acceptance.md"
  - "docs/proposals/completed/2026-10-04-codex-dual-client-support.md"
---

# Codex 역할 파일을 Codex가 찾지 않는 위치로 옮기기

## Summary

init은 Codex 역할 정의를 `.codex/agents/<역할>.toml`에 만든다. Codex는 이 폴더를 하위 에이전트 역할로
자동으로 읽는데, 파일 안의 `[mcp_servers.*]`에 주소가 없어 9개를 모두 "invalid transport"로 버리고 세션마다
경고를 낸다([버그 문서](../../bugs/completed/2026-12-08-codex-role-files-ignored.md)). Stagekeeper 실행기는 이 파일을 직접
읽고 설정을 `-c`로 따로 넘기므로 Codex의 자동 읽기는 쓰이지 않는다. 이 제안은 파일을 형식 그대로
`.codex/stagekeeper/roles/<역할>.toml`로 옮긴다. Codex는 이 위치를 읽지 않고, `.codex` 아래라서 역할
샌드박스의 보호는 지금과 같다. init은 업데이트할 때 수정되지 않은 옛 파일을 지우고, 소유자가 고친 옛 파일은
남긴 채 pending으로 멈춘다.

## Goal

- init을 마친 저장소에서 Codex 세션을 열 때 역할 파일 경고가 나지 않는다.
- 이미 init한 저장소도 init을 다시 하면 경고가 없어진다. 소유자가 고친 옛 역할 파일은 잃지 않는다.
- 역할 실행, 역할 정책 검사, 역할 샌드박스의 보호는 지금과 같다.
- 작업 유형: init 생성 위치 변경, 옛 생성 파일 정리, 실행기·설치 확인 경로 변경, 시험·문서 갱신.

비목표:

- Codex 하위 에이전트 기능으로 Stagekeeper 역할을 부르게 하는 것(2026-12-07 사용자 결정).
- 역할 파일의 형식과 내용 변경.
- Claude의 `.claude/agents/`. Claude Code는 이 파일을 하위 에이전트로 읽는 것이 설계다.

실패로 보는 결과(기술적으로 동작해도):

- 소유자가 고친 옛 역할 파일이 말없이 지워진다.
- 역할이 자기 역할 파일을 고치거나, 구현 사본·명령 사본에 역할 파일이 들어간다.
- 옛 위치의 파일이 남아 경고가 계속 난다.

## Proposal Size

`proposal-size`: `standard`

선택 근거: 사용자 저장소의 생성 파일을 지우는 정리가 있고, 생성 위치 계약이 바뀌며, 다섯 개 이상 파일이 바뀐다.

## Current State

- 생성: `plugin/bin/harness-init.mjs:262`, `:266`이 `.codex/agents/<역할>.toml`을 만들고, `:245`의
  `skip(plan)` 출력도 같은 경로를 쓴다.
- 읽기: `plugin/runtime/codex-thread.mjs:302-304`가 파일을 읽어 `readCodexRole`로 정책을 확인한다. 실제
  역할 설정은 `:360-365`의 `-c` 값(`agents.enabled=false`, `features.multi_agent=false`,
  `mcp_servers={harness={url,enabled_tools}}`)으로 넘긴다.
- 설치 확인: `plugin/runtime/template-installation.mjs:63`이 역할이 준비된 설치에 들어 있는지
  `.codex/agents/<역할>.toml` 경로로 확인한다.
- 잠금 파일: `plugin/runtime/templates/install-manifest.mjs:24`의 `mergeClientLock`은 Codex가 가진 경로의
  옛 항목을 버리고 이번에 쓴 항목만 남긴다. 파일은 지우지 않는다
  (`packages/shared/templates/codex-bundle.test.mjs:55-59`의 `retired.toml`). 그래서 경로만 바꾸면 옛 파일이
  관리 밖에 남아 경고가 계속 난다.
- `.codex` 보호: 역할 샌드박스는 `.codex`를 읽기 전용으로, `pm`·`work-assigner`에는 거부로 둔다
  (`codex-thread.mjs:33-55`). 구현 사본(`implementation-copy.mjs:10`)과 명령 사본(`role-commands.mjs:14`)은
  `.codex`를 빼고, 역할 Git(`role-git.mjs:231`)은 `.codex` 경로를 거부한다. 관리형 메인 루프도 `.codex`를
  거부한다(`codex-main-loop.mjs:156`, `managed-main-loop.mjs:129`).
- 비공개 템플릿: `CODEX.runbook.md`가 역할 파일 위치를 `.codex/agents/`로 두 번 적고, 템플릿 시험
  (`templates.test.mjs`)이 그 접두어로 역할 이름을 뽑는다.

### 확인한 Codex 동작

| ID | 확인한 것 | 근거 |
| --- | --- | --- |
| C1 | 설정 폴더(사용자 `~/.codex`, 프로젝트 `.codex`)의 `agents/` 아래 `*.toml`을 하위 폴더까지 찾아 역할로 읽는다 | `openai/codex` `rust-v0.174.0` `codex-rs/agent-roles/src/discovery.rs`, `loader.rs` |
| C2 | 역할 파일은 설정 층으로 해석되고, `url`과 `command`가 모두 없는 `mcp_servers` 항목은 `invalid transport`로 실패해 파일 전체가 버려진다 | `agent_role_config.rs`, `codex-rs/config/src/mcp_types.rs`. 버그 문서 X1 |
| C3 | 받아들여진 역할 파일은 부모 세션의 하위 에이전트 역할로 등록된다 | `loader.rs`. 버그 문서 X1에서 섹션을 뺀 파일과 주소를 넣은 파일은 경고 없이 받아들여졌다 |
| C4 | 지금 형식 그대로 `.codex/stagekeeper/roles/`에 두면 Codex 0.174.0과 0.167.1 모두 경고가 없다 | 임시 `CODEX_HOME`, App Server `thread/start`, 2026-12-07 |

## Approaches

| 안 | 내용 | 판단 |
| --- | --- | --- |
| A | Codex가 찾지 않는 `.codex/stagekeeper/roles/`로 옮긴다 | 채택. 2026-12-07 사용자가 "Codex가 역할로 읽지 않게 옮김"을 골랐다 |
| A' | `docs/harness/codex-agents/`로 옮긴다 | 버림. 처음 예로 든 위치지만 `.codex`가 받는 보호(구현·명령 사본 제외, 역할 Git 거부, 메인 루프 거부)를 받지 못한다 |
| B | 위치는 두고 두 섹션을 빼 Codex가 받아들이게 한다 | 버림. C3에 따라 부모 대화의 모델이 실행기를 거치지 않고 역할을 부를 수 있고, 그 하위 에이전트는 사용자 설정의 MCP(`harness_owner` 포함)를 물려받는다. 역할 안내의 "부모 대화의 하위 에이전트로 실행하지 않는다"와 어긋난다 |
| C | 섹션에 주소를 넣는다 | 버림. B의 문제에 더해 저장소 파일에 서버 주소가 들어간다 |

## Scope

포함:

- 역할 파일 생성·읽기·설치 확인의 경로 변경과 경로 함수 하나로의 통일
- init 업데이트의 옛 파일 정리와 잠금 파일 처리
- 공유 배포 인수의 실제 Codex 경고 판정과 업데이트 경로 확인
- 플러그인 README와 시험·리허설 fixture
- 비공개 템플릿 저장소의 위치 문구와 시험(별도 PR)

제외:

- 역할 파일 형식, `readCodexRole`의 정책 검사 내용
- Claude 역할 파일

## Proposal

### 결정

1. **위치는 `.codex/stagekeeper/roles/<역할>.toml`이다.** Codex의 역할 검색은 `.codex/agents/`만 보므로(C1)
   읽히지 않고(C4), `.codex` 아래라서 위 Current State의 보호가 그대로 적용된다. 파일 형식과 내용은 바꾸지 않는다.
2. **경로는 함수 하나로 만든다.** `plugin/runtime/codex-agent.mjs`에 `codexRoleFile(agent)`를 두고 init, 실행기,
   설치 확인, 시험 fixture가 모두 이 함수를 쓴다. 옛 접두어 `.codex/agents/`도 같은 곳에 상수로 둔다.
3. **init은 옛 파일을 정리한다.** Codex init은 잠금 파일에 기록된 `.codex/agents/*.toml` 항목마다:
   - 파일이 없으면 항목만 지운다.
   - 내용 hash가 기록과 같으면 파일을 지우고 `remove: <경로>`를 출력한다.
   - 다르면(소유자가 고침) 파일과 항목을 남기고
     `keep(modified): <경로> — Stagekeeper no longer reads this file; save any changes you need elsewhere, delete it and run init again`
     을 출력한다. 설치는 지금의 `skip(modified)`와 같은 오류로 pending에 머문다. 관리 대상 역할 파일은 고친 채로
     준비 완료가 될 수 없으므로(`planWrites`, 설치 확인의 hash 비교) 고친 내용을 새 경로로 옮기라고 안내하지 않는다.
   - 정리 뒤 `.codex/agents/`가 비면 폴더를 지운다. 잠금 파일에 없는 파일은 건드리지 않는다.
   - `--dry-run`은 같은 줄을 출력만 하고 아무것도 지우지 않는다.
4. **잠금 파일의 Codex 소유 경로**는 새 접두어와 옛 접두어 둘 다다. 그래야 옛 항목이 정리되고, 남긴 옛 파일의
   항목은 다음 init에서 다시 비교된다.
5. **업데이트 뒤 init을 다시 하지 않은 저장소**는 설치 확인(`template-installation.mjs:63`)에서
   `Codex role files moved; run init before continuing`으로 멈춘다. 지금은 `Role is not part of this ready installation`
   이 나 원인을 알 수 없다. 설치 확인은 역할 이름과 관계없이 Codex 설치 목록에 옛 경로가 하나라도 있으면
   멈춘다. 그래서 세션 준비(`prepare`), `next`, `complete-init`이 첫 단계에서 서버 호출과 세션 생성 전에 멈춘다.
   실행기는 새 위치만 읽고 옛 위치로 되돌아가지 않으며, 새 위치에 역할 파일이 없으면 읽기 전에 설치 확인을 돌린다.
   오류 코드는 `codex-role-files-moved`이고, 포그라운드 결과와 백그라운드 진단 기록에 일반 거부 대신 이 코드가 남는다.
6. **회귀 판정은 공개 CI에서 한다.** `shared-distribution-acceptance`의 실제 Codex `thread/start`에서
   `Ignoring malformed agent role definition` 경고가 하나라도 나면 실패한다. 이전 판으로 만든 설치를 후보로
   업데이트한 저장소에서 옛 파일이 지워지고 새 파일이 생겼는지도 확인한다. 소유자 수정 재현 단계는 새 경로를 쓴다.
7. **비공개 템플릿**은 위치를 적지 않는 문구로 바꾸고(예: "Agent definitions generated by `$harness-init`"),
   템플릿 시험은 파일 이름으로 역할 이름을 뽑는다. 예전·새 플러그인 모두와 맞으므로 이 PR과 따로 병합할 수 있다.
   운영 릴리스와 활성화는 지금 절차대로 소유자 승인으로 한다.
8. **플러그인 버전**은 올리지 않는다. `dev`가 이미 `main`(0.6.30)보다 높은 0.6.31이다.

### 결과

| 경우 | 지금 | 바꾼 뒤 |
| --- | --- | --- |
| 새 저장소 init | 역할 파일 9개가 경고 9건 | 경고 없음 |
| 기존 저장소, 수정 안 한 역할 파일, init 다시 | 경고 계속 | 옛 파일 삭제, 경고 없음. 소유자는 삭제를 커밋한다 |
| 기존 저장소, 고친 역할 파일, init 다시 | 고친 파일은 `skip(modified)`로 pending | 옛 파일을 남기고 pending, 새 위치로 옮기라고 안내 |
| 플러그인만 업데이트하고 init 안 함 | 해당 없음 | 역할 실행 전 "run init"으로 멈춤 |
| 부모 대화에서 역할을 하위 에이전트로 부름 | Codex가 파일을 버려서 불가 | Codex가 파일을 읽지 않아서 불가(같음) |

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `plugin/runtime/codex-agent.mjs` | update | `codexRoleFile`, 옛 접두어 상수(결정 2) | low |
| `plugin/bin/harness-init.mjs` | update | 생성 경로, `skip(plan)` 출력, 옛 파일 정리(결정 3) | medium: 사용자 파일 삭제 |
| `plugin/runtime/templates/install-manifest.mjs` | update | 두 접두어 소유와 남긴 옛 항목 보존(결정 4) | medium |
| `plugin/runtime/codex-thread.mjs` | update | 새 경로 읽기(302행), 파일이 없을 때 설치 확인 먼저(결정 5) | low |
| `plugin/runtime/template-installation.mjs` | update | 새 경로 확인과 옛 경로 안내, `CodexRoleFilesMoved` 오류(결정 5) | low |
| `plugin/bin/harness-codex.mjs`, `plugin/runtime/managed-diagnostics.mjs` | update | 옛 배치 오류의 이유를 일반 거부로 바꾸지 않고 그대로 보고(결정 5) | low |
| `plugin/bin/harness-init-dual.test.mjs`, `plugin/bin/harness-init.test.mjs` | update | 새 위치 생성, 옛 파일 삭제·보존·pending, dry-run | low |
| `packages/shared/templates/codex-bundle.test.mjs` | update | 잠금 파일 병합의 두 접두어 | low |
| `plugin/runtime/template-installation.test.mjs` | update | 옛 경로만 있는 잠금의 안내 | low |
| `plugin/bin/harness-session.test.mjs`, `plugin/runtime/implementation-copy.test.mjs`, `tests/plugin/template-fixture.mjs`, `tests/templates/private-template-release.test.ts` | update | fixture 경로 | low |
| `scripts/macos/probe-codex-host.mjs`, `scripts/rehearsals/rehearse-dual-client-runtime.ts` | update | 손 리허설 fixture 경로 | low |
| `scripts/rehearsals/rehearse-shared-distribution.mjs`, `scripts/rehearsals/shared-codex-mcp.mjs` | update | 경고 판정, 업데이트 경로 확인, 수정 재현 경로(결정 6) | medium: CI 판정 추가 |
| `docs/architecture/verification.md` | update | CI 표 "공유 배포 실물 설치·서버 호환성" 행 설명 | low |
| `plugin/README.md` | update | 86행의 생성 파일 목록 | low |
| `plugin/skills/watch/SKILL.md` | update | 사전 점검 모듈 목록에 `runtime/codex-agent.mjs` 추가. 설치 확인이 이 모듈을 불러오게 되어 목록 일치 시험이 요구한다 | low |
| 비공개 `harness-templates`의 `en/CODEX.runbook.md`, `templates.test.mjs` | update(별도 PR) | 결정 7 | low |

## Safety Analysis

- 삭제 범위: 잠금 파일에 Codex 생성물로 기록되고 내용 hash가 기록과 같은 `.codex/agents/*.toml`만 지운다.
  hash가 다르거나 기록에 없는 파일은 남긴다. 폴더는 비었을 때만 지운다. 저장소 밖 경로는 `safeTarget`이 막는다.
- 역할 보호: 새 위치가 `.codex` 아래이므로 샌드박스 읽기 전용·거부, 사본 제외, 역할 Git 거부가 그대로 적용된다.
  역할은 지금처럼 자기 역할 파일을 고칠 수 없다.
- Codex 동작: 부모 세션이 역할을 하위 에이전트로 부를 수 없는 것은 지금과 같다(지금은 파일이 버려져서, 바꾼
  뒤에는 읽히지 않아서). 역할 실행의 `-c` 설정은 바뀌지 않는다.
- 출시된 판과의 호환:

  | 상황 | 결과 |
  | --- | --- |
  | 예전 플러그인(0.6.30)이 새 배치의 저장소에서 init | 예전 init은 `.codex/agents/`에 다시 만들고, 새 위치 항목은 예전 소유 접두어가 아니라 잠금에 남는다. 새 플러그인으로 init하면 다시 정리된다 |
  | 예전 플러그인이 새 배치의 저장소에서 역할 실행 | 설치 확인이 `.codex/agents/<역할>.toml`을 찾지 못해 멈춘다. 기기마다 플러그인을 올려야 한다 |
  | 새 플러그인, init 전 | 결정 5의 안내로 멈춘다 |
  | 서버 | 역할 파일 경로를 모른다. 바뀌지 않는다 |

확인한 항목:

- [x] 시험과 스크립트 참조(`.codex/agents` 문자열과 `/agents/${` 조합 검색)
- [x] 런타임 side effect(파일 삭제는 init에서만, 잠금 기록 기준)
- [x] 외부 SDK 영향(Codex 역할 검색 위치, C1·C4)
- [x] 출시된 plugin·서버와 함께 쓰는 상태: 위 호환 표
- [ ] Windows 실제 동작(구현 단계의 공유 배포 인수로 검증)

## Approval

승인 메모:

- 2026-12-07 사용자가 방향 A(Codex가 역할로 읽지 않게 옮김)를 골랐다.
- 2026-12-07 사용자가 이 문서의 위치(`.codex/stagekeeper/roles/`)와 결정 1~8을 승인했다.
- 2026-12-07 구현 중 처음 승인한 `keep(modified)` 문구("고친 내용을 새 경로로 옮기고 지운 뒤 init")를 따르면 새
  파일이 수정됨으로 잡혀 pending이 반복되는 것을 실제로 확인했다. 사용자가 결정 3의 문구 변경을 승인했다.

## Execution Plan

1. 경로 함수, 옛 파일 정리, 잠금 소유, 설치 확인 안내의 실패 시험을 먼저 쓰고 실패를 확인한다.
2. 생성·읽기·설치 확인 경로를 바꾸고 옛 파일 정리를 구현한다.
3. 시험·리허설 fixture와 플러그인 README, CI 표 설명을 고친다.
4. 공유 배포 인수에 경고 판정과 업데이트 경로 확인을 넣고, 로컬에서 실제 Codex로 먼저 돌린다.
5. 비공개 템플릿 PR을 따로 만든다.

## Verification Plan

실행할 검증:

```bash
npm test
npm run check
npm run verify:fsd && npm run verify:server && npm run verify:shared && npm run test:architecture
npm run verify:plugin-version
```

검증 기준:

- 단위 시험: 새 위치에 생성하고 옛 위치에는 만들지 않는다. 수정 안 한 옛 파일은 지우고, 고친 옛 파일은 남기며
  pending으로 멈춘다. dry-run은 지우지 않는다. 잠금에 없는 옛 파일은 남는다. 옛 경로만 있는 잠금은 "run init"
  안내로 멈춘다.
- 실제 Codex, 모델 없음(`shared-distribution-acceptance`, Windows·macOS): 새 설치와 업데이트한 설치 모두
  `thread/start`에 역할 파일 경고가 없다. 업데이트한 설치에서 옛 파일이 없고 새 파일이 있다.
- 로컬: Codex 0.174.0과 CI 고정판 0.167.1로 같은 판정을 먼저 돌린다.
- 기존 실패와 신규 실패는 `dev` 기준 실행과 비교해 구분한다.

## Verification Results

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| `npm test` | Pass | 837개 중 787 통과, 실패 0, 나머지 건너뜀. 첫 실행에서 watch 스킬 사전 점검 목록 시험이 `runtime/codex-agent.mjs` 누락으로 실패해 목록에 추가했다 |
| `npm run check` | Pass | plugin-lib 확인, lint, docs:check, verify:ci-coverage, typegen, tsc, test:scripts(715개 중 707 통과, 8 건너뜀) |
| `npm run verify:fsd`, `verify:server`, `verify:shared`, `test:architecture` | Pass | test:architecture 597개 중 590 통과, 7 건너뜀 |
| `npm run verify:plugin-version` | Pass | 0.6.30 -> 0.6.31 |
| `npm run test:template-release` | Pass | 6개 모두 건너뜀(로컬에 비공개 템플릿 없음) |
| 로컬 실제 Codex 업데이트 경로(가짜 HOME·CODEX_HOME, 모델 없음) | Pass | 현재 `dev`(3cd687ed)의 init이 옛 위치에 9개를 만들면 Codex 0.174.0 `thread/start`에 경고 18건(파일마다 2건). 후보 dry-run은 `remove:` 9줄을 내고 지우지 않는다. 후보 init은 9개를 지우고 옛 폴더를 없애며 새 위치에 9개를 만들고 ready가 된다(잠금의 옛 항목 0). 이후 0.174.0과 0.167.1 모두 경고 0건 |
| 로컬 고친 옛 파일(같은 조건) | Pass | 종료 1, `keep(modified):` 1줄, pending, 그 파일만 남는다(Codex 경고 2건 유지). 그 파일을 지우고 init하면 ready가 되고 옛 폴더도 지워진다. 이 확인에서 빈 옛 폴더가 남는 것을 찾아, 잠금에 옛 항목이 있던 실행이면 비었을 때 폴더를 지우게 고쳤다 |
| 실행기의 새 경로 읽기(`scripts/macos/probe-codex-host.mjs`, 가짜 HOME) | 부분 | 역할 파일 읽기와 해석은 통과. 그 뒤 CI에서만 만드는 macOS 런타임이 로컬에 없어 멈췄다. 이 스크립트와 `rehearse-codex-macos.mjs`는 공개 workflow가 실행하지 않는다. 실제 역할 실행은 비공개 Codex CI의 pipeline 단계(승격을 막지 않음)와 재인수에서 확인한다 |
| init을 다시 하지 않은 저장소 | Pass | 처음 구현은 역할 이름이 있을 때만 옛 배치를 잡아, 세션 준비와 `pipeline_next`를 지나 역할 실행에서야 멈췄고 그것도 안내 대신 ENOENT였다(실패 시험으로 재현). 고친 뒤 역할 이름 없는 설치 확인에서도 `codex-role-files-moved`로 멈추고, 역할 실행도 프로세스 없이 같은 코드로 멈춘다. 백그라운드 진단의 첫 멈춤 이유도 같은 코드다. 로컬에서는 macOS 런타임이 없어 `prepare`를 끝까지 돌리지 못했고, 시작 순서는 코드(`harness-codex.mjs`의 `connectionInput`이 첫 확인)로 확인했다 |
| 실제 Codex macOS·Windows CI(`shared-distribution-acceptance`) | Pass | PR #589의 [47849874721](https://github.com/Sangeok/stagekeeper/actions/runs/47849874721)과 `1647ee60`의 [47964090613](https://github.com/Sangeok/stagekeeper/actions/runs/47964090613). `1647ee60` 실행의 세 다리에서 이전 판 설치를 후보로 업데이트하자 옛 폴더와 잠금의 옛 항목이 없어지고 `thread/start` 역할 파일 경고가 0건이었다. 계획과 달리 새로 설치한 저장소에는 경고 판정을 넣지 않았다. 새 설치의 위치는 단위 시험이 막는다 |
| 운영 재인수(macOS, Codex 0.174.0) | Pass | [재인수 보고서](../../test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md) T1·T2·T4: 0.6.30으로 만든 시험 저장소를 업데이트하자 옛 파일 9개가 지워지고 새 위치에 9개가 생겼으며, 세션 시작 경고가 9건에서 0건이 됐다. 새 위치의 역할 파일로 역할 실행 4회가 거부 없이 끝났다 |

## Risks and Rollback

잔여 리스크:

- 공개 CI는 새로 설치한 저장소의 `thread/start` 경고를 판정하지 않는다. 새 설치의 위치는 단위 시험만 막는다.
- Codex가 역할 검색 위치를 `.codex/agents/` 밖으로 넓히면 다시 읽힐 수 있다. 공개 CI의 경고 판정이 Codex 고정판을
  올릴 때 잡는다.
- 여러 기기에서 같은 저장소를 쓰면서 한 기기만 플러그인을 올리면, 예전 플러그인 기기의 역할 실행이 멈춘다.
- 소유자가 고친 옛 역할 파일이 있으면 그 저장소는 소유자가 옮길 때까지 pending이다.

롤백 방법:

- 구현 PR을 되돌린다. 되돌린 플러그인으로 init하면 `.codex/agents/`에 다시 만든다. 새 위치의 파일은 예전
  플러그인이 정리하지 않으므로 소유자가 지운다.

## Completion or Closure Notes

완료 기록(`status: "completed"`일 때 작성):

- completed-at: 2026-12-08
- verification-summary: front matter와 같다. 세부 결과는 Verification Results에 있다.
- implementation PR/commit: [#589](https://github.com/Sangeok/stagekeeper/pull/589)(병합 `5028b196`). `main` `1647ee60`으로 승격했다. 템플릿 저장소의 역할 정의 문구는 R7(`2cf1c00`)로 활성화했다.
- changed files summary: 변경 파일은 구현 PR에 있다. 설계 범위는 Affected Files 표다.
- remaining follow-up: 없음. 남은 확인은 Risks and Rollback에 있다.

닫힘 기록(`status: "closed"`일 때 작성):

- closed-at: TBD
- closed-by: TBD
- closed-reason: TBD
- close summary: TBD
- remaining follow-up: TBD

## Review Checklist

- [x] 모든 `{placeholder}`를 처리했고, pending 문서의 완료/닫힘 전용 `TBD` 외에는 현재 상태에 맞게 갱신했다.
- [x] `status`는 `pending`, `completed`, `closed`만 사용했다.
- [x] 문서 위치와 `status`가 일치한다. `active/`는 `pending`, `completed/`는 `completed` 또는 `closed`다.
- [x] `stage`는 pending 문서에서만 사용했고, `completed` 또는 `closed` 문서에서는 `stage: null`로 갱신했다.
- [x] `stage: "approved"`라면 `approved-by`, `approved-at`, `approval-scope`가 모두 채워져 있다.
- [x] `proposal-size`는 `small` 또는 `standard`만 사용했고, standard 강제 조건에 해당하는 작업을 small로 낮추지 않았다.
- [x] 승인 기록은 front matter를 단일 기준으로 사용하고, 본문 `Approval` 섹션에는 승인 조건과 참고 메모만 적었다.
- [x] 변경 범위와 제외 범위가 명확하다.
- [x] 영향 파일별 작업과 판단 근거가 적혀 있다.
- [x] 안전성 분석에서 라우팅, import, 자산, 타입, 런타임 side effect를 필요한 만큼 확인했다.
- [x] 검증 명령과 성공 기준이 적혀 있다.
- [x] 검증 실패가 있다면 기존 실패와 신규 실패를 구분했다.
- [x] 잔여 리스크를 명시했다. 없으면 "없음"이라고 적었다.
- [ ] 완료 문서라면 `completed-at`, `verification-summary`, Completion or Closure Notes가 실제 수행 결과로 갱신되어 있다.
- [ ] 닫힌 문서라면 `closed-at`, `closed-by`, `closed-reason`, Completion or Closure Notes가 닫힘 결정과 일치한다.
