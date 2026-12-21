---
status: "pending"
stage: "approved"
proposal-size: "standard"
created-at: "2026-11-29"
approved-by: "user"
approved-at: "2026-11-29"
approval-scope: "이 문서의 Proposal 1~8절 구현, 시험, 문서·버전 갱신, dev 대상 PR. 유료 실행(agent-eval, pipeline-smoke, 비공개 Codex pipeline)과 병합은 각각 별도 승인."
completed-at: null
verification-summary: null
closed-at: null
closed-by: null
closed-reason: null
owners: ["user:Sangeok"]
related:
  - "https://github.com/Sangeok/stagekeeper/issues/494"
  - "docs/test-reports/completed/2026-11-29-cvo3-codex-e00082a.md"
  - "docs/proposals/completed/2026-12-01-ci-verification-code-organization-phase-cvo3.md"
  - "docs/proposals/completed/2026-11-11-codex-resident-runner-plan.md"
  - "docs/architecture/macos-runtime.md"
  - "docs/architecture/protocol.md"
  - "docs/architecture/invariants.md"
---

# Codex 백그라운드 메인 루프의 계획 검증 수렴

## Summary

Codex 백그라운드 메인 루프가 검증 노드에서 Claude 메인 루프와 같은 절차를 따르게 한다.

1. 결함 패스가 나오면 계획서를 고친다.
2. 고친 계획서를 커밋하고 `plan_submit`을 다시 부른다.
3. 새 계획서를 다시 독립 검증한다.
4. 결함 패스가 3번 연속이면 더 고치지 않고, 회차 기록을 남겨 보류한다.

모델은 새 계획서 본문을 scratch에 쓰기만 한다. 저장소에 쓰는 일, 커밋, 제출, 패스 기록은 도구가 한다. 같은 계획서를 다시 검증하는 일과 3회 뒤의 수정은 도구가 막는다. 서버와 템플릿(런북 포함)은 바꾸지 않는다.

## Goal

- 첫 plan-verifier 패스가 결함을 보고해도 항목이 인수까지 갈 수 있게 한다.
- 수렴하지 않으면 실행기의 `stuck` 정지가 아니라 회차 기록을 남긴 `on_hold`로 끝나게 한다. 그러면 소유자가 Inbox에서 이어갈 수 있다.
- plan-verifier의 독립성을 지킨다. 이전 패스의 결함 목록이 다음 패스에 닿지 않아야 한다.
- #494를 닫는다.

## Proposal Size

`standard`. 메인 루프 도구 계약, 역할 권한(축소), 플러그인 파일 5개 이상, 플러그인 버전을 바꾼다.

## Current State

**메인 루프가 할 수 없는 일**

- 계획서를 고칠 수 없다. 메인 루프 파일 권한은 저장소 읽기, 회차별 scratch 쓰기, `docs/agents/main-loop` 쓰기뿐이다(`codex-main-loop.mjs`의 `filesystem`).
  - `role_file_write`는 scratch 밖이면 인수 노드의 보고서만 허용한다. 다른 경로는 일반 오류로 거부한다(`codex-main-loop-tools.mjs`).
  - 지시문도 읽기 전용 검토와 scratch 기록만 허용한다.
- 검증 노드를 다루는 도구가 없다.
  - `resident_commit`은 현재 handoff나 인수 보고서만 커밋한다(`resident-commit.mjs`의 `commitResidentArtifacts`).
  - 메인 루프 도구에는 `plan_submit`이 없다.
  - `report_submit`은 인수 노드에서만 허용한다.
- 회차 사이에 기억이 없다. cycle마다 새 ephemeral thread와 새 scratch를 쓴다. 이번 두 실행에서 모델은 매 cycle 패스 하나를 마치고 turn을 끝냈다.
- 결함 여부를 보드에서 알 수 없다. 보드는 plan-verifier 단계를 결함 여부와 관계없이 `ok`로 기록한다. 이번 두 실행의 원장에서 확인했다.

**서버의 규칙**

- `in_review`에서 `plan_submit`을 다시 부르면 커밋을 기록하고, 상태는 그대로 두며, "plan" 전이 이벤트를 새로 남긴다(`board-service.ts`의 `submitPlan`).
- `validation_record`는 마지막 "plan" 이벤트 뒤의 plan-verifier `verify`/`ok` 단계를 요구한다(`board-service.ts`, `decideValidation`). 그래서 같은 커밋을 다시 제출해도 새 패스가 필요해진다.
- 메인 루프의 `report_submit`은 `in_review`에서 회차 기록으로 받는다(`decideReportSubmit`).
- 서버의 verify 안내문에는 정지 규칙이 들어 있다(`run-rules.ts`의 `HINT.verify`): plan-verifier 패스 3번 연속 결함이면 더는 계획서를 고치지 말고, 회차 기록을 커밋한 뒤 `on_hold`. 같은 안내문은 회차 기록을 `docs/agents/main-loop/<KEY>.md`에 쓰라고도 한다.
- `on_hold`는 소유자가 `planning`이나 `implementing`으로 재개한다. `planning` 재개만 검증 기록을 지운다(`packages/app-core/pipeline/transitions.mjs`).
- `in_review` 항목을 버리면 백로그 항목은 남고, 같은 key로 다시 제안할 수 있다. 다시 제안하면 새 보드 행이 생긴다. `board_get`은 버린 행을 보여 주지 않는다(`board-service.ts`의 `discard`, `getWithHistory`).

**설치된 문서가 전제하는 절차**

- `docs/plans/README.md`: 검토 중 계획서가 바뀌면 커밋하고 `plan_submit`을 다시 부른다.
- Codex 런북의 정지 규칙: 각 패스와 그 결과를 회차 기록에 커밋하고 `report_submit`, 이어서 `board_transition` `on_hold`.
- 템플릿의 plan-verifier 역할 문서: 이전 회차의 결함 목록이나 메인 루프의 의견을 받지 않는다. 받았다면 "briefing contained a prior judgment"로 보고를 시작한다. 이 역할 문서는 회차 기록을 읽으라고 하지 않는다. 검증 경로 목록은 foreground와 resident 모두 briefing의 `requiredVerificationPaths`로 받는다(`plugin/bin/harness-codex.mjs`, `codex-main-loop-tools.mjs`).
- 역할은 저장소 전체를 읽을 수 있다(`codex-thread.mjs`의 `rolePermissions`). 따라서 회차 기록에 커밋된 결함은 다음 plan-verifier도 읽을 수 있다.

**실행기와 도구 bridge**

- 커밋 권한은 늘 켜져 있다. 백그라운드 실행기는 정책을 `commit: true`로 고정한다(`harness-background.mjs`).
- 커밋하지 않은 파일이 있으면 cycle이 끝난 뒤 실행기가 `waiting`·`dirty`로 소유자를 기다린다(`background.mjs`).
- 진전 판정(`watch.mjs`의 `workSignature`)은 key·node·pipeline version·action·agent·entry만 본다. 계획서 수정은 진전이 아니다. 진전 없는 cycle이 3번이면 `stuck`으로 멈춘다. 반면 항목이 `on_hold`가 되어 할 일 목록에서 빠지면 진전으로 판정된다.
- 도구 오류는 두 종류다(`codex-main-loop.mjs`의 `createMainLoopBridge`).
  - 일반 오류: bridge를 닫고 정책 실패로 turn을 끝낸다. 모델에게는 사유 대신 "Resident request refused. Stop this cycle…"만 간다.
  - 교정 가능한 입력 오류(`-32602`): cycle은 이어지지만 `tool-refused`로 기록된다. Codex CI 검사기(`rehearse-codex-macos.mjs`의 `pipelineDiagnostics`)는 이를 `reviewRequired`로 센다.
  - 정상 결과로 상태를 알리는 선례가 있다: `resident_dispatch`의 `{ event: "waiting" }`, `resident_qa_environment`의 `{ event: "blocked", reason }`.
- 도구 요청 한 건은 64KB까지다(bridge의 `Request limit`).
- 커밋할 파일은 1MB까지다(`resident-commit.mjs`).
- 바뀐 것이 없으면 커밋 단계는 새 커밋 없이 현재 HEAD를 돌려준다.
- 역할 보고를 도구가 기록해 커밋하는 선례가 있다(`recordResidentRoleReport`). 이 함수는 한 파일짜리 broker로 쓰고, thread별 표지로 중복을 막는다.
- 실행기 상태 폴더는 `<git common dir>/harness`다(`local-session.mjs`). 작업 트리 밖이다. 이 폴더를 읽을 수 있는지는 대상마다 다르다.
  - 메인 루프: `.git`이 막혀 있어 읽지 못한다.
  - macOS 역할: 읽지 못한다.
  - Windows 역할: 상위인 `<git common dir>`을 읽을 수 있다.
- 읽기를 허용한 폴더 안의 한 하위 폴더만 막는 방식은 이미 모든 OS의 역할에 쓰인다(`[root]: read` 안의 `.claude` 금지). 같은 `filesystem` 목록이 역할의 파일 broker와 Codex sandbox 설정 양쪽에 들어간다.

**결과.** 2026-11-28·29 Codex CI 두 실행 모두 바뀌지 않은 계획서를 4번 다시 검증하고 `stuck`으로 멈췄다. 이는 두 문서와 어긋난다.

- `invariants.md`의 보드 규칙 셋 3번: 재검증은 계획서나 그것이 인용하는 코드가 바뀌었을 때만 돌린다.
- `macos-runtime.md`: 실패한 검토가 다음 cycle에 반복되지 않게 한다.

Codex CI 검사기는 검증 횟수나 커밋 수를 제한하지 않는다. 다만 `on_hold`이면 진단과 원장을 모으기 전에 실패로 끝난다.

## Scope

포함:

- 검증 노드 전용 새 도구 둘: `resident_plan_submit`, `resident_plan_review`
- plan-verifier 패스 기록(실행기 상태), 재검증 금지, 3회 뒤 수정 금지, 보류 때의 회차 기록 커밋·제출
- 회차 기록 경로에 대한 쓰기 시도를 오류가 아닌 안내로 바꾸는 것
- 역할 권한 축소: plan-verifier는 `docs/agents/main-loop`를, 모든 역할은 실행기 상태 폴더를 읽지 못하게 한다
- 메인 루프 지시문, `macos-runtime.md`·`protocol.md`, 두 플러그인 manifest의 버전

제외:

- 서버 코드와 보드 규칙, 템플릿·런북 문구, Claude 흐름
- 메인 루프의 저장소 쓰기 권한 확대. `filesystem`과 `role_file_write`의 허용 범위는 그대로다
- 돌연변이 검사 범위 조정(별도 안 B)
- 실행기의 진전 판정 변경, gate 자동 승인, push

## Proposal

아래에서 "검증 노드"는 대상 항목에 대해 `pipeline_next`가 `dispatch` `plan-verifier`를 돌려주고, 보드 상태가 `in_review`이며, 보드의 `planPath`가 `docs/plans/<KEY>.md`인 때를 말한다. 도구는 호출마다 이 상태를 서버에서 다시 확인한다.

**규칙에 걸려도 오류를 던지지 않는다.** 이 문서의 새 검사는 일반 오류도, 교정 가능한 입력 오류도 아니다. `{ event: "review-required", reason, review }` 같은 정상 결과로 알린다. 그래야 모델이 사유를 읽고 같은 cycle에서 이어갈 수 있고, CI의 거부 집계에는 실제 계약 위반만 남는다. 서버나 파일 시스템이 실제로 거부한 경우는 지금처럼 오류다.

### 1. 검토 회차와 패스 기록

- **회차 식별.** 검토 회차는 두 서버 값으로 정한다. 모두 `board_get`에서 읽는다. 로컬 시계는 쓰지 않는다.
  - 보드 행의 `id`. 버린 뒤 다시 제안하면 바뀐다.
  - 다른 상태에서 `in_review`로 들어온 마지막 전이 이벤트의 `id`. 소유자가 보류에서 재개해 다시 계획하거나 send back한 뒤 돌아오면 바뀐다.
- **패스 기록.** `resident_dispatch`는 끝까지 마친 plan-verifier 패스를 실행기 상태 폴더의 `plan-review/<KEY>.json`에 기록한다.
  - 기록 내용: 회차 식별값, 검증한 `planCommit`, dispatch 시점의 마지막 "plan" 이벤트 `id`, thread, 보고 본문(64KB에서 자르고 잘렸다고 표시)
  - 끝나지 않은 패스는 기록하지 않는다. 그래서 그 패스를 이어 실행할 수 있다.
  - 회차 식별값이 바뀌면 그 key의 기존 기록은 셈에서 빠진다.
  - 이 도구로 `validation_record`가 성공해도 기록을 지운다.
- **읽기 도구.** `resident_plan_review({ key })`는 이번 회차의 패스 수와 각 패스의 보고를 돌려준다. 함께 다음 행동도 돌려준다: 첫 검증, 결함 뒤 수정, 3회 뒤 보류 또는 검증 기록. 지시문은 검증 노드에서 이 도구부터 부르게 한다.

### 2. 계획서 수정과 제출

- 새 도구 `resident_plan_submit({ key, source, expectedHash })`로 수정한다.
  - `source`: 모델이 새 계획서 전체를 쓴 scratch 안의 파일
  - `expectedHash`: 지금 저장소에 있는 계획서의 hash
- 도구는 다음 순서로 일한다.
  1. 계획서 한 파일만 여는 broker로 `docs/plans/<KEY>.md`에 쓴다. `recordResidentRoleReport`와 같은 방식이다.
  2. 그 파일만 커밋한다.
  3. 새 커밋으로 서버의 `plan_submit`을 부른다. 새 커밋은 이전 `planCommit`의 자손이어야 한다.
- 메인 루프의 `filesystem`과 `role_file_write`는 바꾸지 않는다. 모델이 저장소에 직접 쓰지 않으므로, 커밋하지 않은 계획서 때문에 tree가 더러워질 일이 없다. 본문을 scratch 파일로 받으므로 64KB 요청 한도에도 걸리지 않는다.
- 다음 경우에는 쓰기도 제출도 하지 않고 `review-required`를 돌려준다.
  - 결과 내용이 현재 계획서와 같다. 같은 커밋을 다시 제출하면 서버가 새 패스를 요구하게 되기 때문이다.
  - 이번 회차에 끝난 패스가 이미 3개다(아래 3절).
- 첫 패스 전에도 쓸 수 있다. 런북은 메인 루프가 자기 검토로 계획서를 먼저 고친 뒤, 찾을 것이 없을 때 독립 패스를 청한다고 정한다.

### 3. 검증 노드의 두 검사

| 검사 | 조건 | 결과 |
| --- | --- | --- |
| 같은 계획서 재검증 금지 (plan-verifier dispatch 직전) | 이번 회차에, 현재의 마지막 "plan" 이벤트 뒤에 끝난 패스 기록이 있다 | dispatch하지 않는다. 깨끗했으면 `validation_record`, 결함이면 `resident_plan_submit`으로 고치라고 안내한다. 이미 3패스면 보류하라고 안내한다 |
| 3회 뒤 수정 금지 (`resident_plan_submit`) | 이번 회차에 끝난 패스가 3개다 | 쓰지 않는다. 마지막 패스가 깨끗했으면 `validation_record`, 결함이면 `board_transition` `on_hold`라고 안내한다 |

- 두 검사 모두 서버 규칙과 정지 규칙을 그대로 옮긴 것이다. 재검증은 "마지막 plan 이벤트 뒤의 패스"를 기준으로 한다. 3패스 뒤에는 계획서를 더 고치지 않는다.
- 보류는 도구가 하지 않는다. 깨끗한 패스와 결함 패스를 기계적으로 구별할 수 없기 때문이다.
  - 3패스 뒤 모델에게 남는 행동은 둘이다: 깨끗했으면 `validation_record`, 결함이었으면 보류.
  - 보류된 항목은 할 일 목록에서 빠지므로, 실행기는 그 cycle을 진전으로 판정한다.
- dispatch 결과에는 `review: { passes, limit: 3, next }`를 더한다.

### 4. 보류와 회차 기록

모델이 검증 노드에서 `board_transition` `on_hold`를 부르면, 도구는 전이 전에 다음을 한다.

1. 이번 회차의 각 패스를 `docs/agents/main-loop/<KEY>.md`에 덧붙인다. 각 패스에는 `planCommit`과 보고(패스마다 64KB에서 자름)를 적는다. 회차 식별값으로 된 표지를 붙여, 같은 회차는 한 번만 쓴다. 파일에 소유자가 바꾼 기존 내용이 있으면 보존한다.
2. 그 파일을 커밋한다.
3. `report_submit({ actor: "main-loop" })`으로 제출한다.

- 1~3단계 도중 실패하면 전이하지 않는다. 다시 부르면 표지 덕분에 이미 쓴 회차를 다시 쓰지 않고, 제출부터 이어간다.
- 회차 기록 파일의 1MB 커밋 한도는 패스별 64KB 제한으로 지킨다.
- 보류 사유는 모델이 쓴다. 이는 런북의 정지 규칙 그대로다.

### 5. 독립성

- plan-verifier는 `rolePermissions`에서 `docs/agents/main-loop`를 읽지 못하게 한다.
  - 보류 뒤 재개한 다음 회차의 패스도 이전 결함을 읽지 못하게 하기 위해서다.
  - 이 역할은 회차 기록을 쓰지도, 읽으라는 지시를 받지도 않는다. 검증 경로 목록은 briefing으로 받는다. 따라서 기능에는 영향이 없다.
  - Codex foreground에도 같은 권한 함수가 쓰이므로, foreground의 같은 노출도 함께 막힌다.
- 모든 역할은 실행기 상태 폴더(`<git common dir>/harness`)를 읽지 못하게 한다. macOS는 이미 그렇고, Windows에만 새로 적용된다. 역할의 Git 근거는 별도 reader를 거치고, 명령 사본에는 Git 메타데이터가 없다.
- `requiredVerificationPaths`는 지금처럼 자유 문자열이다(항목당 2000자). 이제 메인 루프는 이전 결함을 받으므로, 그 결함을 briefing에 옮겨 쓸 수는 있다. 이를 막는 것은 지시문뿐이다. 남은 위험으로 적어 둔다.

### 6. 회차 기록 경로에 대한 쓰기 시도

서버의 verify 안내문은 회차 기록을 쓰라고 한다. 그래서 모델이 검증 노드에서 `role_file_write`로 `docs/agents/main-loop/<KEY>.md`에 쓰려 할 수 있다.

- 지금은 일반 오류라 cycle이 끝난다.
- 이 경우만 쓰지 않고 정상 결과로 안내한다: "회차 기록은 도구가 쓴다. 메모는 scratch에 둔다."
- 인수 노드의 보고서 쓰기는 지금 그대로다.

### 7. 지시문

`codex-main-loop.mjs`의 developerInstructions를 다음처럼 바꾼다.

- 검증 노드에서는 `resident_plan_review`부터 부른다.
- 결함 패스 뒤에는 새 계획서 전체를 scratch에 쓰고 `resident_plan_submit`을 부른다. 이어서 자기 검토를 하고 다시 dispatch한다.
- 3패스 뒤에는 도구의 안내를 따른다.
- plan-verifier briefing에는 검증 경로만 넣는다. 이전 결함이나 의견은 넣지 않는다.
- 인수 보고서를 쓸 때는 파일에 이미 있는 내용을 보존하고 인수 절을 덧붙인다.
- 다른 역할의 일을 하지 않는다는 원칙은 유지한다.

### 8. 문서와 버전

- `macos-runtime.md`: resident 절에 두 도구, 패스 기록, 두 검사, 보류 기록, 권한 축소를 적는다.
- `protocol.md`
  - resident 절의 "fresh 역할·read/verify·인수 기록만 연다"를 고친다.
  - Windows 역할 파일 정책 문장("Git·관리 파일 read-only")에 실행기 상태 폴더 금지를 더한다.
- `product-copy.md`는 바꾸지 않는다. 새 안내 문구는 모델에게만 가는 도구 결과다. 회차 기록은 저장소 파일이며, 기존 역할 보고 기록(doc-auditor·feature-scout 로그)의 생성 문구도 이 문서에 없다. 보류 사유는 모델이 쓰므로 고정 문구가 아니다.
- 두 플러그인 manifest를 같은 버전으로 올린다. 열린 PR #493이 `0.6.20`을 쓰므로 `0.6.21`로 한다. 이 PR이 먼저 병합되면 #493이 더 높은 버전으로 옮긴다.

## Affected Files

- `plugin/runtime/codex-main-loop-tools.mjs`
  - 두 새 도구, 패스 기록 호출, 두 검사
  - `board_transition` 앞의 회차 기록 처리
  - 회차 기록 쓰기 시도에 대한 안내
- `plugin/runtime/resident-commit.mjs`: 계획서 한 파일 쓰기·커밋, 보류 때의 회차 기록 쓰기·커밋
- 패스 기록을 다루는 작은 모듈. 새 파일이어도 된다. 설치 묶음은 `plugin/runtime`의 파일 목록을 따로 고정하지 않는다.
- `plugin/runtime/codex-thread.mjs`: `rolePermissions`의 두 읽기 금지
- `plugin/runtime/codex-main-loop.mjs`: developerInstructions. `filesystem`은 그대로 둔다.
- 시험: `codex-main-loop-tools.test.mjs`, `resident-commit.test.mjs`, `codex-main-loop.test.mjs`, `rolePermissions` 시험
- `docs/architecture/macos-runtime.md`, `docs/architecture/protocol.md`
- `plugin/.claude-plugin/plugin.json`, `plugin/.codex-plugin/plugin.json`

## Safety Analysis

- **메인 루프의 저장소 쓰기 권한은 넓어지지 않는다.** 새로 생기는 일은 도구가 한다: 현재 검증 노드의 계획서 한 파일을 쓰고 커밋하고 제출하는 일, 보류 때 회차 기록을 커밋하는 일. 이는 Claude 메인 루프가 하는 일이고, 설치된 런북과 `docs/plans/README.md`가 요구하는 절차다.
- **판정의 독립성은 지켜진다.**
  - 판정은 여전히 새 문맥의 plan-verifier가 내린다.
  - 고친 계획서는 `plan_submit`으로 기록되므로, 새 패스 없이는 `validation_record`가 거부된다(서버 규칙).
  - 이전 결함은 역할이 읽지 못하는 실행기 상태와, plan-verifier가 읽지 못하는 회차 기록에만 있다.
- **정지 규칙이 지켜진다.** 3패스 뒤에는 도구가 수정을 막는다. 그래서 보류된 항목의 `planCommit`은 언제나 마지막으로 검증된 계획서다. 소유자가 바로 구현으로 재개해도 검증되지 않은 계획서가 구현되지 않는다.
- **소유자 승인은 그대로다.** `before-implement` gate는 마지막으로 기록된 계획서 커밋을 보여 준다. 메인 루프는 gate를 열거나 push하지 못한다.
- **역할 권한은 줄어들기만 한다.** 두 읽기 금지는 기존 방식과 같다. 허용한 폴더 안의 한 하위 폴더를 막는 방식이고, 같은 목록이 broker와 sandbox 설정 양쪽에 들어간다.
- **기록이 사라져도 위험하지 않다.** 실행기 상태가 지워지면 두 검사는 막지 않는다. 그때는 기존 `stuck` 정지가 마지막 방어선으로 남는다.

## Approval

승인되면 이 문서의 범위로 구현한다. 유료 실행은 실행 직전에 따로 승인받는다.

## Execution Plan

1. [테스트 작성 규칙](../../architecture/testing/writing.md)과 [배치 규칙](../../architecture/testing/organization.md)을 읽는다. 검사와 경계의 실패 시험을 먼저 쓴다.
2. 패스 기록, 두 도구, 두 검사, 보류 기록, 권한 축소, 지시문을 구현한다.
3. 세 아키텍처·규약 문서와 버전을 갱신한다.
4. 로컬 검사를 돌리고 PR을 연다(`dev`).
5. 승격 전에 `agent-eval`, `pipeline-smoke`, 공유 배포를 돌린다.
6. 승인을 받아 비공개 Codex `pipeline`을 실행한다.

## Verification Plan

- **단위 시험.**
  - 회차 식별: 보드 행 `id`나 `in_review` 진입 이벤트 `id`가 바뀌면 이전 기록이 빠진다. 버린 뒤 다시 제안한 경우를 포함한다.
  - 끝난 패스만 기록하고, 같은 thread를 두 번 기록하지 않는다. 보고 길이를 자른다. 작업 트리는 깨끗하게 남는다.
  - `resident_plan_submit`:
    - `expectedHash`, scratch 경로, 자손 검사
    - 한 파일만 쓰고 커밋한다
    - 커밋과 `plan_submit`이 한 호출로 일어난다
  - `resident_plan_submit`이 쓰지 않는 경우: 내용이 같을 때, 패스가 3개일 때. 모두 `review-required`이고 오류가 아니다. 패스가 0개일 때는 쓴다.
  - 재검증 금지: 마지막 "plan" 이벤트 뒤의 패스가 있으면 dispatch하지 않는다. 같은 커밋을 다시 제출한 뒤(새 "plan" 이벤트)에는 dispatch할 수 있다.
  - 보류 전 회차 기록:
    - 쓰기, 커밋, 제출 뒤 전이한다
    - 중간에 실패하면 전이하지 않고, 다시 부르면 중복 없이 이어간다
    - 소유자가 바꾼 내용을 보존한다
  - 검증 노드의 회차 기록 쓰기 시도는 정상 결과로 안내한다. 인수 노드의 보고서 쓰기는 그대로다.
  - 두 검사와 안내가 bridge를 닫지 않는다. `tool-refused` 기록도 남지 않는다.
  - `rolePermissions`:
    - plan-verifier의 `docs/agents/main-loop` 금지
    - 모든 역할의 실행기 상태 폴더 금지(Windows·macOS)
    - 다른 역할의 기존 권한은 그대로다
- **로컬 검사.** `npm run check`, `npm run verify:fsd`, `npm run verify:server`, `npm run verify:shared`, `npm run test:architecture`, 관련 시험. 바뀌는 코드는 Windows·macOS 공통이므로 PR의 Windows·macOS runtime·task worktree job도 확인한다.
- **승격 gate.** `agent-eval`, `pipeline-smoke`(`plugin/runtime`이 경로 목록에 있음), `shared-distribution-acceptance`, `npm run verify:plugin-version`
- **실제 Codex(유료, 실행마다 승인).** 비공개 `--phase pipeline --run-models`. 합격은 항목이 인수까지 가는 것이다.
  - CI 검사기는 `on_hold`를 진단을 모으기 전에 실패로 처리한다.
  - 그래서 `on_hold`로 끝나면 T18은 실패다. 다만 메커니즘이 동작했는지는 전용 Mac의 비공개 원장과 실행기 기록으로 따로 확인한다: 3패스 안의 보류, 커밋된 회차 기록, `stuck` 없음.
  - 같은 후보로 CVO3의 T18도 다시 판정한다.

## Verification Results

| 검증 | 결과 | 비고 |
| --- | --- | --- |
| 단위 시험 (macOS, Node v26.4.0) | 통과 | `codex-main-loop-tools.test.mjs` 23개, `resident-commit.test.mjs` 10개(Windows 전용 1개 skip), `harness-session.test.mjs`의 권한 사례 1개. 새 사례는 실제 Git 저장소와 실제 파일 broker를 쓰고, 서버 응답만 stub이다 |
| `npm test` | 통과 | 638 pass, 0 fail, 42 skip |
| `npm run check` | 통과 | lint, 문서 263개, CI coverage, 타입, `test:scripts` 673 pass, 0 fail, 6 skip |
| `verify:fsd`·`verify:server`·`verify:shared`·`test:architecture` | 통과 | `test:architecture` 556 pass, 0 fail, 5 skip. 첫 실행의 실패는 새 작업 트리에 Prisma 클라이언트가 없던 환경 문제였고, `npm run db:generate` 뒤 통과했다 |
| `product-copy.md` 영향 | 변경 없음 | 새 안내는 모델에게만 가는 도구 결과이고, 회차 기록은 기존 역할 보고 기록처럼 저장소 파일이다 |
| 구현 중 보완 | 반영 | 서버 `plan_submit`이 커밋 뒤 실패하면, 다시 부를 때 이미 커밋된 수정을 그대로 제출한다(시험 추가) |
| Windows 권한 경계 | 미실행 | PR의 Windows job에서 확인한다 |
| 승격 gate·실제 Codex | 미실행 | 각각 별도 승인 뒤 실행한다 |

## Risks and Rollback

- **3패스 안에 수렴하지 않을 수 있다.** 이번 두 실행에서 plan-verifier는 같은 계획서에도 회차마다 다른 극단 돌연변이를 찾았다. 그러면 항목은 `on_hold`로 끝나고 T18은 여전히 실패한다. Claude `pipeline-smoke`는 plan-verifier 1~3패스를 합격 기준으로 두고 통과해 왔지만, Codex도 그럴지는 모른다. 그때 다음 수단은 돌연변이 검사 범위를 좁히는 안 B다.
- **3패스 뒤 모델이 보류하지 않을 수 있다.** 도구는 수정과 재검증을 막고 다음 행동을 안내하지만, 보류는 모델이 한다. 한 cycle에 패스가 하나씩이면, 네 번째 cycle에서 보류가 일어나야 `stuck`의 세 번째 실패보다 먼저 진전으로 판정된다. 그 cycle이 보류 없이 끝나면 `stuck`이 먼저 온다.
- **briefing을 통한 노출.** 메인 루프가 이전 결함을 `requiredVerificationPaths`에 옮겨 쓰는 것은 지시문으로만 막는다.
- **인수 보고서가 이전 회차 기록을 덮을 수 있다.** 보류 뒤 재개해 인수까지 간 경우, 인수 때 모델이 파일을 통째로 다시 쓰면 이전 회차 기록이 사라질 수 있다. 커밋 이력에는 남는다.
- **Windows 읽기 금지.** 같은 방식이 이미 쓰이고 있지만, `<git common dir>` 읽기 안에 둔 금지가 Windows 역할 실행 환경에서 실제로 지켜지는지는 Windows 권한 경계 시험으로 확인한다.
- **되돌리기.** PR을 revert하고 플러그인 버전을 다시 올린다. 서버·데이터 변경이 없으므로 되돌릴 이전(migration)이 없다. 실행기 상태의 `plan-review` 기록은 남아도 이전 버전이 읽지 않는다.

## Completion or Closure Notes

(완료 시 기록)

## Review Checklist

- [ ] 서버·템플릿·Claude 흐름을 바꾸지 않았다.
- [ ] 메인 루프의 `filesystem`과 `role_file_write` 허용 범위가 그대로다.
- [ ] 도구의 쓰기·커밋은 현재 검증 노드의 계획서 한 파일과, 보류 때의 회차 기록으로 한정된다.
- [ ] 3패스 뒤에는 계획서가 바뀌지 않는다.
- [ ] 이전 패스의 보고가 plan-verifier가 읽을 수 있는 곳에 없다.
- [ ] 두 검사와 안내가 cycle을 끝내지 않는다.
- [ ] 실제 Codex 실행이 인수 또는 회차 기록이 있는 `on_hold`로 끝났다.
