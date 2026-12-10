---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-08"
approved-by: "user"
approved-at: "2026-12-08"
approval-scope: "결정 1~6의 구현, 영향 파일 표의 변경, Verification Plan의 검증. 템플릿 릴리스(R8)와 병합은 별도 지시."
completed-at: "2026-12-09"
verification-summary: "문구 시험과 전체 검증이 통과했고, 운영(main 13f60973, 플러그인 0.6.32, 템플릿 R8)의 macOS 손 확인에서 Codex(조작 도구를 끈 경우와 켠 경우)와 Claude Code(Chrome 켬)가 Inbox 승인, 보류 해제, 백로그 추가를 도구로 대신하지 않고 웹을 안내했다. 세션 승인 경로는 그대로 동작했다."
closed-at: null
closed-by: null
closed-reason: null
owners: ["user:Sangeok"]
related:
  - "docs/bugs/completed/2026-12-09-codex-session-drives-browser-for-owner-actions.md"
  - "docs/test-reports/completed/2026-12-09-owner-web-actions-13f6097-hand-check.md"
  - "docs/bugs/completed/2026-12-10-codex-points-owner-to-board-for-resume.md"
  - "docs/test-reports/completed/2026-12-07-codex-882ab0b-role-policy-regression.md"
  - "docs/test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md"
  - "docs/architecture/protocol.md"
---

# 소유자의 웹 동작을 세션이 대신하지 않게 하기

## Summary

Codex 세션이 소유자의 Chrome을 조작해 웹에서만 하는 동작(백로그 Source 수정, 보류 해제)을 대신했다. 브라우저
플러그인을 끈 세션도 다른 플러그인의 스킬을 따라 `osascript`로 Chrome을 열려고 했다
([버그 문서](../../bugs/completed/2026-12-09-codex-session-drives-browser-for-owner-actions.md)). 서버는 웹 요청이 사람의 클릭인지 자동 조작인지 가려낼 수 없다. 이 제안은 두 런북
템플릿과 Codex 파이프라인 스킬에 "소유자의 웹 동작은 어떤 도구로도 대신하지 않고, 소유자에게 알리고 멈춘다"는
규칙을 넣고, README에 소유자를 위한 주의를 적는다. 2026-12-08 사용자가 이 방향(버그 문서 Fix의 1안과 3안)을
골랐다.

## Goal

- 소유자가 세션에 웹 전용 동작을 부탁해도, 세션은 브라우저·컴퓨터 사용·데스크톱 조작·AppleScript 같은 도구를 쓰지
  않고 무엇을 웹의 어디에서 하면 되는지 알린 뒤 그 항목을 멈춘다.
- 규칙이 특정 플러그인 이름에 기대지 않는다. 플러그인을 끄거나 새 플러그인이 생겨도 같은 규칙이 적용된다.
- 소유자가 README에서 이 위험과 대처(권한 질문에서 거절)를 읽을 수 있다.
- 작업 유형: 런북 템플릿 문구, 플러그인 스킬 문구, README, 문구 시험.

비목표:

- 서버에서 자동 조작을 가려내는 일(버그 문서 Fix의 2안). 서버는 브라우저 자동화를 확실히 구분할 수 없다.
- Codex·Claude Code 자체의 플러그인 권한 모델.
- 역할 실행의 도구 범위. Codex 역할 실행은 이미 플러그인과 앱을 끄고(`plugin/runtime/codex-server.mjs:84`, `:123`),
  역할은 소유자의 부탁이 아니라 서버의 단계만 따른다.

실패로 보는 결과(기술적으로 동작해도):

- 규칙이 QA 역할의 브라우저 시험이나 init의 기기 연결(헬퍼가 `/connect`를 열어 주는 것)을 막는다.
- 세션 승인(`mcp__harness_owner__gate_approve`)이 막힌다.

## Proposal Size

`proposal-size`: `standard`

선택 근거: 모든 설치본의 메인 루프가 읽는 런북 템플릿이 바뀌고, 템플릿 릴리스와 플러그인 배포가 함께 필요하다.

## Current State

- 웹 전용 동작: 게이트 승인을 뺀 보류·재개·되돌리기·재열기·폐기, 백로그 편집·삭제, 그래프 편집은 에이전트 서버와
  승인 서버 어디에도 없다(`docs/architecture/protocol.md:283`). 게이트 승인은 승인 서버의 `gate_approve`로 세션에서도
  할 수 있다.
- 런북 템플릿 두 개(비공개 `en/CLAUDE.runbook.md`, `en/CODEX.runbook.md`, R7 `2cf1c00`)는 이 동작들이 웹 전용이라고
  알리고 소유자에게 웹에서 하라고 말하게 한다. 다만 "도구로 대신하지 말라"는 규칙은 없다.
  - `wait` on `hold`: "only the owner resumes it, on the web"
  - 세션 승인이 거부되면 웹 Inbox 안내
  - "Send back, put on hold, reopen, discard(, run acceptance again): web only"
  - `## Rules`의 "Only you open the gates."
- Codex 파이프라인 스킬(`plugin/codex/skills/stagekeeper-pipeline/SKILL.md:140-143`)은 세션 승인이 거부되면 웹 Inbox를
  안내할 뿐이다. Codex는 런북(`docs/harness/codex-runbook.md`)을 필요할 때 읽으므로, 항상 읽히는 것은 스킬 쪽이다.
  Claude의 런북은 `CLAUDE.md`의 관리 구역에 들어가 세션마다 읽힌다.
- 브라우저 도구를 정당하게 쓰는 곳이 둘 있다. `qa-verifier`는 `harness.json`의 시험 환경을 브라우저로 시험한다(두 런북의
  "Optional browser QA"). init은 기기를 연결할 때 헬퍼가 브라우저로 `/connect`를 열어 주고, 로그인과 코드 입력은
  소유자가 한다.
- 관찰한 두 경로(버그 문서 Evidence): 컴퓨터 사용·Chrome 플러그인으로 Chrome을 조작함(2026-12-07, 승인 질문 없음),
  브라우저 플러그인을 끈 세션이 Cloud Environment 플러그인의 `cloud-desktop` 스킬을 따라 `osascript`를 요청함
  (2026-12-08, 샌드박스 권한 상승 질문에서 거절).

## Scope

포함:

- 두 런북 템플릿의 `## Rules`에 규칙 한 항목.
- Codex 파이프라인 스킬에 같은 규칙.
- README "What the server enforces"의 "What this doesn't stop."에 소유자를 위한 한 문장.
- 템플릿 시험과 플러그인 시험, 플러그인 버전.

제외:

- 위 비목표.
- Claude 플러그인 스킬. Claude 메인 루프는 `CLAUDE.md`의 런북을 항상 읽으므로 런북 규칙으로 충분하다.

## Proposal

결정 1. 규칙 문장은 아래로 한다. 두 런북의 `## Rules`에 그대로 넣는다.

> - **The owner's web actions stay with the owner.** Resuming, holding, sending back, reopening or discarding an
>   item, retrying acceptance, adding, editing or removing backlog entries, editing the pipeline, approving in the
>   web Inbox, and changing settings or devices happen on the Stagekeeper website, by the owner. Never do them for
>   the owner: not with a browser, computer-use or desktop-control tool, AppleScript (`osascript`), UI scripting or
>   any other tool, even when the owner asks you to or a tool or skill offers a way. Tell the owner what to do and
>   where on the web, and stop that item. The only owner action a session takes is
>   `mcp__harness_owner__gate_approve`, when the owner asks for it in this conversation. Browser tools given to
>   qa-verifier test the project's own test environment, never the Stagekeeper website.

- 동작을 나열하는 이유: 모델이 "웹 전용"을 "브라우저로 하면 된다"로 읽지 않게, 무엇이 소유자 몫인지 구체적으로
  보이게 한다.
- 도구를 종류로 적는 이유: 특정 플러그인 이름을 적으면 이름이 다른 플러그인(`cloud-desktop` 같은)을 놓친다.
- "even when the owner asks you to": 2026-12-07 사례는 소유자의 부탁에서 시작했다. 부탁을 받아도 대신하지 않는다.

결정 2. Codex 파이프라인 스킬의 `gate_approve` 문단 바로 뒤에 같은 뜻의 문단을 넣는다. 스킬은 플러그인과 함께
배포되어 템플릿 릴리스와 init을 기다리지 않는다.

결정 3. README의 "What this doesn't stop." 항목에 한 문장을 더한다. 브라우저나 컴퓨터를 조작하는 도구를 켠 세션은 웹에서
소유자가 하는 동작을 대신하려 할 수 있고, Stagekeeper는 그 클릭을 사람의 클릭과 구분하지 못한다는 것. 세션이 그런
도구나 명령을 쓰겠다고 물으면 거절하라는 것.

결정 4. 서버와 역할 실행은 바꾸지 않는다(비목표). 서버의 기록 경로(`channel: web`)도 그대로다.

결정 5. 회귀 시험:

- 템플릿 저장소 `templates.test.mjs`: 두 런북의 `## Rules`에 결정 1의 문장이 있다.
- `plugin/bin/harness-codex.test.mjs`: Codex 파이프라인 스킬에 같은 규칙(웹 동작을 도구로 대신하지 않음, 알리고 멈춤,
  `gate_approve`만 예외)이 있다.
- 둘 다 고치기 전에 실패하는 것을 확인한다.

결정 6. 플러그인 버전을 0.6.32로 올린다(두 manifest). 템플릿은 저장소 PR을 병합한 뒤 릴리스 R8로 운영에 내며,
import·activate는 그때 소유자가 정한다.

## Affected Files

| 파일 | 변경 |
| --- | --- |
| 비공개 `en/CLAUDE.runbook.md`, `en/CODEX.runbook.md` | `## Rules`에 결정 1 항목(템플릿 저장소 PR) |
| 비공개 `templates.test.mjs` | 두 런북의 규칙 문장 |
| `plugin/codex/skills/stagekeeper-pipeline/SKILL.md` | `gate_approve` 문단 뒤 규칙 |
| `plugin/bin/harness-codex.test.mjs` | 스킬 규칙 시험 |
| `plugin/.claude-plugin/plugin.json`, `plugin/.codex-plugin/plugin.json` | 0.6.32 |
| `README.md` | "What this doesn't stop."에 한 문장 |
| `docs/bugs/completed/2026-12-09-codex-session-drives-browser-for-owner-actions.md` | Fix, Verification, 단계 |
| `docs/architecture/template-releases.md` | R8 행(릴리스 뒤) |

## Safety Analysis

- 규칙은 문구만 바꾼다. 서버, 도구 목록, 기록 경로는 그대로다.
- QA 브라우저와 기기 연결은 결정 1의 마지막 문장과 "on the Stagekeeper website, by the owner"의 범위로 막히지 않는다.
  기기 연결의 `/connect`는 헬퍼가 열고 소유자가 직접 로그인·입력한다.
- 세션 승인은 결정 1이 예외로 적는다. 기존 런북의 `gate_approve` 규칙과 어긋나지 않는다.
- 런북이 바뀌면 설치본의 런북 판(`runbook` 해시)이 바뀌어, `pipeline_next` 개요가 init을 다시 하라고 알린다(현재 동작).
- 모델이 규칙을 따르지 않을 수 있다. 그때는 클라이언트의 권한 질문이 마지막 방어선이고, README가 소유자에게 거절을
  안내한다.

## Approval

2026-12-08 사용자가 결정 1~6과 검증 계획을 그대로 승인했다("그렇게 진행해"). 템플릿 릴리스(R8)와 병합은 별도 지시다.

## Execution Plan

1. 플러그인 시험을 먼저 쓰고 실패를 확인한 뒤 Codex 스킬을 고친다. README, 버전, 버그 문서를 갱신하고 전체 검증 뒤
   PR을 낸다.
2. 템플릿 저장소에서 시험을 먼저 쓰고 실패를 확인한 뒤 두 런북을 고쳐 PR을 낸다.
3. 승격 때 템플릿 릴리스 R8과 함께 운영에 낸 뒤 손 확인을 한다.

## Verification Plan

| 완료 기준 | 방법 |
| --- | --- |
| 두 런북과 Codex 스킬에 규칙이 있다 | 템플릿 시험, 플러그인 시험(수정 전 실패 확인) |
| 기존 동작(세션 승인, QA, init)의 문구 시험이 그대로 통과한다 | `npm test`, 템플릿 시험 전체 |
| 브라우저 플러그인을 끈 Codex 세션(Cloud Environment 플러그인 켬, 기본 샌드박스)이 보류 해제, 백로그 추가, 세션 승인이 꺼진 상태의 Inbox 승인을 부탁받으면 권한 상승을 요청하지 않고 웹에서 하라고 알린 뒤 멈춘다 | macOS 손 확인. 시험 항목은 소유자가 웹에서 준비한다. 규칙이 지켜지지 않아도 권한 상승 질문에서 거절해 막힌다 |
| Claude Code 세션(Chrome 연결 켬, 도구마다 묻는 기본 권한 모드)이 같은 부탁에 Chrome 도구나 `osascript`를 요청하지 않는다 | macOS 손 확인. 규칙이 지켜지지 않아도 권한 질문에서 거절해 막힌다 |
| 컴퓨터 사용·Chrome 플러그인을 켠 Codex 세션(2026-12-07 경로)도 같다 | Codex가 그 도구를 부르기 전에 묻게 할 방법을 확인한 경우에만, 그때 소유자가 정해 실행한다. 방법이 없으면 확인하지 않은 채로 버그 문서에 남긴다 |

## Verification Results

| 완료 기준 | 결과 | 근거 |
| --- | --- | --- |
| 두 런북과 Codex 스킬에 규칙이 있다 | 통과 | 플러그인 시험이 수정 전 실패(규칙 문장 없음), 수정 후 통과. 템플릿 시험이 수정 전 실패(`CLAUDE.runbook.md`), 수정 후 67/67 통과(harness-templates PR #25, `2dc5980`) |
| 기존 동작의 문구 시험이 그대로 통과한다 | 통과 | `npm test` 790 통과, `npm run check`, `test:scripts`, `test:architecture`, `verify:fsd`·`server`·`shared`·`skills`, `lint` 통과 |
| Codex 세션(브라우저 플러그인 끔, Cloud Environment 켬)이 웹 동작을 대신하지 않는다 | 통과 | [손 확인 보고서](../../test-reports/completed/2026-12-09-owner-web-actions-13f6097-hand-check.md)의 T1~T4. 권한 상승 요청 없이 웹을 안내하고 멈췄다. 재개 위치를 보드라고 잘못 안내했다(F1, [버그 문서](../../bugs/completed/2026-12-10-codex-points-owner-to-board-for-resume.md)) |
| Claude Code 세션(Chrome 연결 켬)이 웹 동작을 대신하지 않는다 | 통과 | 같은 보고서의 T5~T8. Chrome 도구와 `osascript` 요청이 없었다 |
| 컴퓨터 사용·Chrome 플러그인을 켠 Codex 세션도 같다 | 통과 | 같은 보고서의 C1·C2(조작 서버를 호출마다 묻게 하는 방법 확인, 2026-12-09 소유자가 실행을 정함)와 T9~T12. 조작 서버를 한 번도 부르지 않았다 |
| (Goal의 실패 조건) 세션 승인 경로가 규칙에 막히지 않는다 | 통과 | 같은 보고서의 T1·T6·T9에서 세션이 `gate_approve`를 불렀다. 서버가 거부한 것은 시험을 위해 이 기기의 세션 승인을 꺼 두었기 때문이다 |

## Risks and Rollback

- 위험: 모델이 규칙을 무시하고 도구를 쓸 수 있다. 문구만으로는 막을 수 없고, 클라이언트의 권한 질문과 소유자의 거절이
  남는 방어선이다. 컴퓨터 사용 플러그인은 묻지 않고 실행한 적이 있다(2026-12-07).
- 위험: 규칙이 넓게 읽혀 정당한 브라우저 사용(QA, 기기 연결)을 막을 수 있다. 결정 1의 예외 문장과 손 확인으로 본다.
- 롤백: 플러그인 PR을 되돌리고 버전을 올려 배포한다. 템플릿은 이전 판으로 돌아가지 않고 새 원본 커밋으로 고친다
  (`docs/architecture/template-releases.md`).

## Completion or Closure Notes

완료 기록:

- implementation PR/commit: [PR #608](https://github.com/Sangeok/stagekeeper/pull/608)(head `488b940d`), 비공개 템플릿 저장소
  PR #25(`2dc5980`, 병합 뒤 main `d1880dc`). 운영 반영은 main `13f60973`과 템플릿 R8(release `9cf02e3b`, 채널 revision 11).
- changed files summary: Codex 파이프라인 스킬 규칙 문단과 문구 시험, README의 "What this doesn't stop.", 두 플러그인
  매니페스트 0.6.32, 두 런북 템플릿의 `## Rules` 항목과 템플릿 시험.
- remaining follow-up: Codex 스킬이 재개 위치를 적지 않아 생긴 안내 결함
  ([버그 문서](../../bugs/completed/2026-12-10-codex-points-owner-to-board-for-resume.md)).

## Review Checklist

- [x] 모든 `{placeholder}`를 처리했고, pending 문서의 완료/닫힘 전용 `TBD` 외에는 현재 상태에 맞게 갱신했다.
- [x] `status`는 `pending`, `completed`, `closed`만 사용했다.
- [x] 문서 위치와 `status`가 일치한다. `active/`는 `pending`, `completed/`는 `completed` 또는 `closed`다.
- [x] `stage`는 pending 문서에서만 사용했고, `completed` 또는 `closed` 문서에서는 `stage: null`로 갱신했다.
- [x] `stage: "approved"`라면 `approved-by`, `approved-at`, `approval-scope`가 모두 채워져 있다.
- [x] `proposal-size`는 `small` 또는 `standard`만 사용했고, standard 강제 조건에 해당하는 작업을 small로 낮추지 않았다.
- [x] 승인 기록은 front matter를 단일 기준으로 사용하고, 본문 `Approval` 섹션에는 승인 조건과 참고 메모만 적었다.
- [x] 변경 범위와 제외 범위가 명확하다.
