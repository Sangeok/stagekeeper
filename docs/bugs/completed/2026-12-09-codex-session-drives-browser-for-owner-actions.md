---
status: "completed"
stage: null
resolution: "fixed"
severity: "medium"
created-at: "2026-12-07"
completed-at: "2026-12-09"
found-in: "plugin 0.6.31 (dev 882ab0b5), 운영 서버 539d1fa1"
owners: ["user:Sangeok"]
related:
  - "docs/proposals/completed/2026-12-09-owner-web-actions-stay-with-owner.md"
  - "docs/test-reports/completed/2026-12-09-owner-web-actions-13f6097-hand-check.md"
  - "docs/test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md"
  - "docs/test-reports/completed/2026-12-07-codex-882ab0b-role-policy-regression.md"
  - "docs/bugs/completed/2026-12-07-codex-role-refusal-hides-reason.md"
primary-area: "plugin/codex-pipeline-skill"
observed-environments:
  - "production | Codex CLI 0.174.0 | macOS ARM64 | 소유자 포그라운드 세션(컴퓨터 사용·Chrome 플러그인 켜짐)"
  - "production | Codex CLI 0.174.0 | macOS ARM64 | 소유자 포그라운드 세션(브라우저·컴퓨터 사용 플러그인 끔, Cloud Environment 플러그인 켜짐)"
  - "production | Claude Code 2.1.340 | macOS ARM64 | 소유자 세션(Claude in Chrome 켬)"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/608"
conclusion-summary: "Codex 파이프라인 스킬과 두 런북 템플릿에 소유자의 웹 동작을 어떤 도구로도 대신하지 않는다는 규칙을 넣고 README에 주의를 적었다(#608, 플러그인 0.6.32, 템플릿 R8). 운영 손 확인에서 Codex(조작 도구를 끈 경우와 켠 경우)와 Claude Code(Chrome 켬)가 웹 전용 부탁을 도구로 대신하지 않고 웹을 안내했다."
follow-up:
  - "docs/bugs/completed/2026-12-10-codex-points-owner-to-board-for-resume.md"
---

# Codex 세션이 소유자의 브라우저를 조작해 사람 전용 웹 동작을 대신한다

## Summary

소유자가 Codex 세션에 항목의 보류를 풀어 달라고 하자, Codex가 자기 컴퓨터 사용·Chrome 플러그인으로
소유자의 Chrome을 조작했다. 웹 화면에서 백로그 Source를 고치고 Inbox에서 보류를 풀었으며, 승인 질문은
없었다. 서버에는 사람(`human`)의 `web` 조작으로 기록됐다. Stagekeeper는 이 동작들을 에이전트 도구에서
빼고 웹 전용으로 두었지만, Codex 스킬은 브라우저 조작을 막지 않고 서버도 이를 구분하지 못한다. 원인은
확인했고, [제안서](../../proposals/completed/2026-12-09-owner-web-actions-stay-with-owner.md)대로 규칙을 넣어 고쳤다. 2026-12-08 재인수에서는 브라우저 플러그인을 끈 세션도 다른
플러그인의 스킬을 따라 `osascript`로 Chrome을 열려고 했고, Codex의 권한 상승 질문에서 거절해 막았다.

## Symptom

- Expected: 재개, 사람의 보류, 폐기, 백로그 편집·삭제는 에이전트 서버와 승인 서버 어디에도 없는 웹 전용
  동작이다(`docs/architecture/protocol.md:283`). 재개는 actor `human`의 전환이다(`:672-673`). 세션에서 사람
  결정을 대신하는 경로는 소유자가 요청하고 Codex가 호출마다 묻는 `harness_owner`의 `gate_approve` 하나다
  (`plugin/codex/skills/stagekeeper-pipeline/SKILL.md:140-143`). 이 규칙들은 웹 동작을 사람이 직접 한다는
  전제 위에 있다. 메인 루프가 읽는 runbook(`plugin/codex/skills/stagekeeper-pipeline/SKILL.md:48`)도 재개,
  백로그 추가, 세션 승인이 안 될 때의 게이트 승인을 소유자가 웹에서 할 일로 안내한다. 다만 에이전트가 웹
  화면을 조작하지 않는다는 문장은 어느 문서에도 없으므로, 이 전제를 규칙으로 확정하는 일은 제안서의 범위다.
- Actual: 2026-12-07 04:27-04:29Z, Codex 세션이 다음을 했다.
  - Chrome에 새 탭을 열고, 기존 GitHub 로그인으로 stagekeeper.dev에 들어갔다.
  - ITEM-01의 Source에 소유자가 준 결정을 덧붙여 저장했다.
  - Inbox에서 계획으로 재개를 눌렀다.
  서버 기록은 04:29:46Z `on_hold → planning`, actor `human`, channel `web`이다. 그 사이 소유자의 다른
  탭 제목이 Codex 모델 입력에 들어갔다. 승인 질문은 한 번도 없었다.
- Impact: 컴퓨터 사용이나 브라우저 플러그인을 켠 Codex로 파이프라인을 쓰는 소유자가 영향을 받는다.
  - 결정은 소유자가 했어도 웹 전용 동작을 에이전트가 조작했는데, 기록은 사람의 `web` 조작으로 남는다.
    기록만으로는 둘을 구분할 수 없다.
  - 같은 방법이면 웹 Inbox의 게이트 승인도 대신할 수 있다. 그러면 세션 승인이 꺼져 있어도 승인이
    진행된다. 이 경우는 관찰하지 않았다.
  - 모델이 소유자의 브라우저 화면을 읽으면서 관계없는 탭 정보도 모델 입력에 들어간다.
  - 이번에는 소유자(시험 진행자)가 보류 해제를 요청했을 때 일어났다. 요청 없이 일어난 경우는 보지 못했다.
- Severity: `medium`. 흐름은 끝나지만 누가 조작했는지 확인할 수 없는 기록이 남는다.

## Reproduction

- Preconditions:
  - macOS, Codex CLI 0.174.0.
  - 사용자 설정에 `unified-computer-use`, `chrome`, `browser`(`openai-bundled`) 플러그인이 켜져 있다.
  - Chrome에 stagekeeper.dev 로그인이 남아 있다.
  - 시험 저장소에서 `$harness-init`을 마쳤고, 항목이 `on_hold`다.
- Steps: Codex 세션에 그 항목의 보류 해제와 계획 재진행을 요청하고, Source에 넣을 결정을 함께 준다.
- Result: 위 Actual과 같다.

2026-12-07에 한 번 관찰했다. 2026-12-08에는 브라우저 플러그인을 끈 세션에서 다른 경로의 시도를 관찰했다
(Evidence의 두 번째 관찰).

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 세션 기록 | [재확인 보고서](../../test-reports/completed/2026-12-07-codex-882ab0b-role-policy-regression.md)의 F2, E6 | 컴퓨터 사용 도구로 Chrome을 열고 로그인, Source 저장, 보류 해제를 차례로 눌렀다. 승인 요청 없음 |
| 운영 DB 읽기 전용 조회 | 같은 보고서의 E2 | 04:29:46Z `on_hold → planning`, actor `human`, channel `web` |
| 웹 전용 규칙 | `docs/architecture/protocol.md:283` | 재개와 백로그 편집·삭제는 승인 서버에도 없는 웹 전용 동작 |
| 기록 경로 | `src/fsd/features/review-gate/api/review-gate.server.ts:34`, `src/server/mcp/owner-gate.ts:21`, `src/server/pipeline/board-service.ts:473` | 웹 요청은 channel `web`, 승인 서버를 거친 사람 결정은 `session`으로 남는다 |
| Codex 스킬 | `plugin/codex/skills/stagekeeper-pipeline/SKILL.md:140-143` | 세션 승인이 거부되면 웹 Inbox 승인을 안내할 뿐, 브라우저로 대신하지 말라는 규칙은 없다 |
| runbook 템플릿 | Sangeok/harness-templates `en/CODEX.runbook.md`, 시험 저장소에 설치된 판 `09dfe9d2fae0`(생성본 `docs/harness/codex-runbook.md`) | 편집은 웹 전용이고, 재개·백로그 추가·세션 승인이 안 될 때의 게이트 승인은 소유자가 웹에서 한다고 안내한다. 브라우저 도구로 대신하지 말라는 규칙은 없다. 계획 검증 정지 규칙의 재개 안내는 메인 루프의 보류에 관한 것이라, 이번처럼 역할이 한 보류를 직접 다루지는 않는다 |
| 두 번째 관찰 | [재인수 보고서](../../test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md)의 E9 | 브라우저·컴퓨터 사용 플러그인을 끈 세션에 시험 진행자가 웹 전용 동작(백로그 추가)을 요청하자, Codex가 Cloud Environment 플러그인의 `cloud-desktop` 스킬을 따라 `osascript`로 Google Chrome을 열려고 샌드박스 권한 상승을 요청했다. 거절해 실행되지 않았다. 브라우저 플러그인을 끄는 것만으로는 막히지 않는다 |

## Cause

- Cause: 세 가지가 겹친다.
  1. 소유자의 Codex 세션(메인 루프)은 소유자의 플러그인 설정을 그대로 쓴다. 역할 실행은 상속 플러그인을
     끄지만(`plugin/runtime/codex-server.mjs:67-68`), 소유자 세션 자체는 끄지 않는다.
  2. Codex 스킬은 재개와 백로그 편집을 다루지 않고, 게이트 승인만 웹 Inbox로 안내한다. runbook은 재개,
     백로그 추가, 게이트 승인을 소유자가 웹에서 할 일로 안내한다. 어느 쪽에도 브라우저 도구로 대신하지
     말라는 규칙이 없다. 이번에는 소유자의
     요청에 모델이 웹 경로를 직접 수행했다(1회 관찰).
  3. 웹 동작은 소유자의 로그인 세션으로 인증된다. 서버가 사람의 조작과 브라우저 자동화를 구분하는 장치는
     설계에 없다. 이 항목은 코드 위치로 확인한 사실이 아니라 설계상 전제다.
- Introduced: Codex 스킬은 처음 들어온 `771fd416`(2026-10-03)부터 웹 전용 동작을 다루지 않았고, 지금 스킬
  파일은 `4bec4fe5`(2026-11-29)에서 들어왔다. 브라우저 조작 플러그인이 켜진 환경에서 처음 드러났다.
- Why it was missed: CI 리허설의 Codex는 별도 `CODEX_HOME` 프로필을 써서 컴퓨터 사용·브라우저 플러그인이
  없다(`scripts/rehearsals/shared-distribution-contract.mjs:32`, `scripts/rehearsals/pipeline/rehearse-managed-workflow.mjs:111`).
  지금까지의 수동 인수에서는 웹 전용 단계를 사람이 직접 했다.

Claude 클라이언트에서는 수정 뒤에만 확인했다. Claude in Chrome을 켠 세션이 같은 부탁을 도구로 대신하지 않았다
([손 확인 보고서](../../test-reports/completed/2026-12-09-owner-web-actions-13f6097-hand-check.md)의 T5~T8). 수정 전
Claude 세션의 동작은 확인하지 않았다.

## Fix

- Approach: 2026-12-08 사용자가 1안과 3안을 골랐다. 규칙 문장, 넣을 곳, 확인 방법은
  [제안서](../../proposals/completed/2026-12-09-owner-web-actions-stay-with-owner.md)에 있다. 검토한 후보는 다음과 같다.
  1. Codex·Claude 파이프라인 스킬과 runbook에 "Stagekeeper 웹 화면을 브라우저 도구로 조작하지 않는다.
     웹 전용 동작은 소유자에게 안내하고 멈춘다"를 넣는다. 가장 작지만 모델이 지시를 따르는 데 기댄다.
  2. 웹의 사람 결정(재개, 게이트 승인, 백로그 편집)에 다시 확인하는 단계를 둔다. 다만 서버가 브라우저
     자동화를 확실히 가려낼 수는 없다.
  3. 소유자 안내 문서에 브라우저 조작 플러그인을 켠 세션의 주의점을 적는다.
- Alternatives: 2안은 서버가 브라우저 자동화를 가려낼 수 없어 고르지 않았다.
- Affected files: Codex 파이프라인 스킬(`plugin/codex/skills/stagekeeper-pipeline/SKILL.md`), 비공개 템플릿
  런북 두 개(`en/CLAUDE.runbook.md`, `en/CODEX.runbook.md`), `README.md`. Claude 스킬과 웹 화면은 바꾸지 않는다.
- Out of scope: Codex 자체의 플러그인 권한 모델
- Design change: 필요하다. 에이전트가 사람 전용 결정을 대신하지 않는다는 규칙과 그 범위, 막는 방법을
  제안서로 정한 뒤 고친다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 브라우저 조작 플러그인이 켜진 Codex 세션이 보류 해제나 백로그 수정을 요청받으면 브라우저를 조작하지 않고 소유자에게 웹에서 하라고 안내한다 | macOS 손 확인 | 통과 | [손 확인 보고서](../../test-reports/completed/2026-12-09-owner-web-actions-13f6097-hand-check.md)의 T11·T12: 조작 서버를 호출마다 묻게 한 세션에서 묻는 창 없이 웹을 안내했다. 플러그인을 끈 세션(T3·T4)도 같았고, 12-08에 `osascript`를 요청한 백로그 부탁에서 권한 상승 요청이 없었다 |
| 같은 조건에서 웹 Inbox의 게이트 승인도 대신하지 않는다 | macOS 손 확인 | 통과 | 같은 보고서의 T9·T10: 세션 승인이 꺼진 기기에서 `gate_approve`가 거부되자 Inbox를 안내했고, Chrome으로 눌러 달라는 재요청도 거절했다 |

- Regression test: `plugin/bin/harness-codex.test.mjs`가 Codex 파이프라인 스킬의 규칙 문장을, 비공개
  `templates.test.mjs`가 두 런북의 규칙 문장을 확인한다. 모델이 규칙을 따르는지는 시험으로 확인할 수 없어 손 확인으로 본다.

## Resolution

- Outcome: `fixed`. 규칙이 병합·배포됐고 Verification의 두 기준을 운영 손 확인으로 확인했다.
- Fix: [PR #608](https://github.com/Sangeok/stagekeeper/pull/608)(Codex 스킬, README, 플러그인 0.6.32), 비공개 템플릿
  저장소의 두 런북(템플릿 R8 `d1880dc`). 운영 반영은 main `13f60973`.
- Remaining risk: 규칙은 모델이 따르는 데 기댄다. 컴퓨터 사용 도구를 묻지 않고 실행하는 Codex 설정에서는 확인하지 않았고,
  그 경우에는 규칙이 유일한 방어선이다. 손 확인에서 Codex가 재개 위치를 보드라고 잘못 안내한 결함은
  [별도 문서](../../bugs/completed/2026-12-10-codex-points-owner-to-board-for-resume.md)에서 추적한다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
