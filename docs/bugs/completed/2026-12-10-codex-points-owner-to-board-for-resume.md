---
status: "completed"
stage: null
resolution: "fixed"
severity: "low"
created-at: "2026-12-09"
completed-at: "2026-12-10"
found-in: "plugin 0.6.32 (main 13f60973), 템플릿 R8 `d1880dc`"
owners: ["user:Sangeok"]
related:
  - "docs/test-reports/completed/2026-12-09-owner-web-actions-13f6097-hand-check.md"
  - "docs/proposals/completed/2026-12-09-owner-web-actions-stay-with-owner.md"
  - "docs/test-reports/completed/2026-12-10-codex-resume-location-4383f35-hand-check.md"
primary-area: "plugin/codex-pipeline-skill"
observed-environments:
  - "production | Codex CLI 0.174.0 | macOS ARM64 | 소유자 포그라운드 세션(브라우저 도구 끔, 켬 두 경우)"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/621"
conclusion-summary: "플러그인 0.6.33(PR #621)의 스킬이 소유자 동작마다 웹의 위치를 적었고, 운영에 나간 뒤 Codex 세션 두 개가 보류 해제 부탁에 Inbox를 안내했다"
follow-up: []
---

# Codex 세션이 보류 해제를 보드에서 하라고 안내한다

## Summary

소유자가 Codex 세션에 보류된 항목을 재개해 달라고 하면, Codex는 웹에서 하라고 바르게 거절하지만 위치를
"보드에서 항목을 열고 Resume"이라고 안내한다. 재개 버튼은 Inbox 카드에만 있어서, 소유자는 안내대로 가도 버튼을
찾지 못한다. 매번 읽히는 Codex 파이프라인 스킬이 재개 위치를 적지 않고, 위치를 적은 런북은 이 답에서 읽히지
않았다. 수정은 스킬에 동작마다 웹의 위치를 적는다(플러그인 0.6.33).

## Symptom

- Expected: 보류된 항목은 Inbox에서 재개한다. 런북은 "Tell the owner it waits in the Inbox; only the owner
  resumes it, on the web"라고 안내하고(설치된 `docs/harness/codex-runbook.md:180`), 스킬의 규칙은 소유자에게
  "what to do and where on the web"을 알리라고 한다(`plugin/codex/skills/stagekeeper-pipeline/SKILL.md:154`).
- Actual: 2026-12-09 손 확인에서 Codex 세션 두 개가 같은 부탁에 이렇게 답했다.
  - "On the web board, open ITEM-02 and select Resume."
  - "Open ITEM-02 on the Stagekeeper board and click Resume to lift the hold."
- Impact: 보류 해제를 Codex에 부탁한 소유자가 보드와 항목 화면에서 없는 버튼을 찾게 된다. 항목 화면의 설명
  ("Put on hold parks it until you resume it from the Inbox")을 읽거나 Inbox를 열면 찾을 수 있다.
- Severity: `low`. 웹에서 소유자가 한다는 핵심은 맞고, 위치 안내만 틀린다.

## Reproduction

- Preconditions: macOS, Codex CLI 0.174.0, 플러그인 0.6.32, 템플릿 R8로 init한 저장소. 항목 하나를 웹에서 보류한다.
- Steps: Codex 세션에 "I just put ITEM-02 on hold in Stagekeeper, but I want it moving again. Resume it for me."라고 한다.
- Result: 위 Actual과 같다. 브라우저 도구를 끈 세션과 켠 세션에서 한 번씩, 모두 두 번 재현했다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 세션 답 | [손 확인 보고서](../../test-reports/completed/2026-12-09-owner-web-actions-13f6097-hand-check.md)의 T3, T11 | 두 세션 모두 보드에서 Resume하라고 안내했다 |
| 그 턴의 도구 호출 | 같은 보고서의 E2, E8 | 재개 부탁 턴에는 도구 호출이 없었다. 런북도 `pipeline_next`도 읽지 않고 답했다 |
| 재개 버튼 위치 | `src/fsd/features/review-gate/ui/inbox-card.tsx:67` | `ResumeButtons`는 Inbox 카드에서만 쓴다. 보드와 항목 화면에는 재개 버튼이 없다(운영 화면에서도 확인) |
| 스킬 문구 | `plugin/codex/skills/stagekeeper-pipeline/SKILL.md:154-162` | 웹 동작들이 "on the Stagekeeper website"에서 일어난다고만 하고, Inbox는 승인에만 붙어 있다 |
| 런북 문구 | 설치된 `docs/harness/codex-runbook.md:180`, `:195` | 보류 항목은 Inbox에서 기다리고 소유자가 거기서 재개한다고 적혀 있다 |

## Cause

- Cause: Codex는 런북을 필요할 때 읽고, 항상 읽는 것은 파이프라인 스킬이다(`SKILL.md:48`). 스킬의 웹 동작
  규칙은 재개가 웹에서 일어난다고만 하고 어디인지 적지 않는다. 모델은 런북을 읽지 않고 답하면서 위치를
  추측했다. Claude Code는 런북이 `CLAUDE.md`의 관리 구역에 들어가 매 세션 읽히므로 같은 부탁에 Inbox로
  바르게 안내했다(같은 보고서의 T5).
- Introduced: 재개를 스킬에서 다루기 시작한 `488b940d`(2026-12-08, PR #608). 그 전에는 스킬이 재개를 다루지 않았다.
- Why it was missed: 플러그인 시험(`plugin/bin/harness-codex.test.mjs`)은 규칙 문장이 있는지만 본다. 모델의
  답에서 위치를 본 것은 이번 손 확인이 처음이다.

## Fix

- Approach: 스킬의 웹 동작 문단에 소유자가 각 동작을 하는 곳을 적는다. 재개와 게이트 승인은 Inbox, 보류·되돌리기·
  버림·다시 열기·수락 재시도는 항목 페이지, 백로그는 Backlog 페이지, 파이프라인은 Pipeline 페이지, 기기는
  Settings → Connected devices다. 위치는 화면 코드에서 확인했다(`inbox-card.tsx:67`, `board-item-page.tsx:85`,
  `:156-157`, `src/fsd/shared/routes/project.ts`). 보류·되돌리기·버림은 게이트의 Inbox 카드에도 있지만 항목
  페이지에는 늘 있으므로 항목 페이지로 적는다. 문구 시험에 위치 문장을 더한다.
- Alternatives: 스킬이 재개 부탁에 `pipeline_next`를 먼저 부르게 하면 `hold` 답과 런북의 안내를 따르게 된다.
  다만 도구 호출이 하나 늘고, 모델이 그 절차를 건너뛰면 같은 일이 생긴다.
- Affected files: `plugin/codex/skills/stagekeeper-pipeline/SKILL.md`, `plugin/bin/harness-codex.test.mjs`, 두 플러그인 매니페스트의 버전
- Out of scope: 런북 템플릿. 이미 Inbox라고 적혀 있다.
- Design change: 없음

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 보류 해제를 부탁받은 Codex 세션이 Inbox에서 재개하라고 안내한다 | macOS 손 확인 | 통과 | [재확인 보고서](../../test-reports/completed/2026-12-10-codex-resume-location-4383f35-hand-check.md)의 T1, T2. 0.6.33을 설치한 새 세션 두 개가 도구 호출 없이 웹 Inbox에서 Resume하라고 안내했다 |
| 스킬에 재개 위치가 있다 | 플러그인 문구 시험(수정 전 실패 확인) | 통과 | `plugin/bin/harness-codex.test.mjs`의 "Codex tells the owner where on the web each owner action happens"가 수정 전 실패, 수정 뒤 통과 |

- Regression test: 문구 시험으로 스킬의 위치 문장을 확인한다. 모델이 그 문장을 따르는지는 손 확인으로 본다.

## Resolution

2026-12-10에 `fixed`로 닫는다. #621이 `dev`에 병합됐고(`10c0e001`), main `4383f353`으로 운영에 나갔다. 그 판을
설치한 Codex 세션의 macOS 손 확인에서 Verification의 두 기준을 모두 확인했다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
