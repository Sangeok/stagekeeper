---
status: "completed"
stage: null
resolution: "fixed"
severity: "high"
created-at: "2026-12-07"
completed-at: "2026-12-08"
found-in: "539d1fa1 (plugin 0.6.30)"
owners: ["user:Sangeok"]
related:
  - "docs/test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md"
  - "docs/test-reports/completed/2026-12-07-codex-539d1fa-acceptance.md"
  - "docs/proposals/completed/2026-12-08-codex-mcp-token-helper.md"
primary-area: "plugin/codex-connect"
observed-environments:
  - "production | Codex CLI 0.174.0 | macOS ARM64 | 소유자 포그라운드 세션"
  - "local experiment | Codex CLI 0.174.0, 임시 CODEX_HOME | macOS ARM64 | 가짜 MCP 서버"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/582"
conclusion-summary: "Codex MCP 등록이 토큰을 환경 변수 대신 `http_headers_helper`로 연결마다 기기 저장소에서 읽게 고쳤다(#582, 플러그인 0.6.31). 운영 재인수에서 기기 연결 전부터 떠 있던 데몬을 다시 시작하지 않고 새 세션에 두 서버가 붙는 것을 확인했다."
follow-up: []
---

# 기기 연결 전에 떠 있던 Codex 데몬에서는 `harness` MCP가 시작되지 않는다

## Summary

Codex 0.174는 새 터미널에서 연 세션도 이미 떠 있는 관리형 데몬에 붙고, MCP 연결은 그 데몬 프로세스가
맺는다. Stagekeeper는 기기 토큰을 환경 변수 `HARNESS_TOKEN`으로 MCP 서버에 넘기는데, 데몬은 자기가 시작될
때의 환경에서만 이 변수를 읽는다. 그래서 기기 연결 전에 시작된 데몬에서는 `harness`와 `harness_owner`가
모두 시작되지 않는다. 임시 Codex로 원인을 확인했다. 데몬을 다시 시작하는 안내로는 Codex가 업데이트될 때마다
다시 깨지므로, 토큰 전달 방식을 바꾸는 [제안서](../../proposals/completed/2026-12-08-codex-mcp-token-helper.md)대로
[#582](https://github.com/Sangeok/stagekeeper/pull/582)에서 고쳤고, `1647ee60` 운영 재인수에서 데몬을 다시 시작하지 않고 확인했다.

## Symptom

- Expected: 연결과 init을 마친 뒤 안내대로 새 터미널에서 Codex를 열면 저장된 연결로 `harness`가
  붙는다. 안내는 "only a new process reads the saved connection"이라고 설명한다
  (`plugin/codex/skills/harness-init/SKILL.md:53-54`).
- Actual: 새 터미널에서 연 Codex가 시작할 때 다음 경고 2건을 띄우고 Stagekeeper 도구를 쓸 수 없다.
  ``MCP client for `harness` failed to start: MCP startup failed: Environment variable HARNESS_TOKEN for MCP server 'harness' is not set``,
  `harness_owner`도 같은 문구다.
- Impact: Codex 관리형 데몬을 쓰는 사용자. Codex 0.174는 데몬 자동 시작(`daemon_auto_start`)과 데몬
  업데이트(`daemon_updates`)가 기본으로 켜져 있어, 설정을 바꾸지 않은 사용자는 모두 해당한다. 기기 연결 전에 시작된 데몬이 남아
  있는 동안 모든 새 세션에서 파이프라인과 세션 승인을 쓸 수 없다.
- Severity: `high`. 연결이 막히고, 우회 방법(`codex --no-daemon` 또는 데몬 재시작)이 안내되지 않는다.

## Reproduction

- Preconditions: Codex 관리형 데몬이 떠 있는 상태에서 `$harness-init`으로 기기를 처음 연결한다.
- Steps: 안내대로 새 터미널을 열고 `codex`를 실행한다.
- Result: 위의 MCP 시작 실패 경고 2건. 같은 Mac에서 `codex --no-daemon`으로 열면 두 서버가 붙었다.
- 격리 재현: 토큰 없는 환경에서 임시 `CODEX_HOME`의 데몬을 띄우고, 토큰이 있는 셸에서 같은 `CODEX_HOME`으로
  `codex`를 연다(아래 Evidence의 X1). 모델 없이 `codex app-server proxy`로 데몬에 붙어 `thread/start`를 보내도 같은
  실패가 `mcpServer/startupStatus/updated` 알림으로 온다(X4).

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 운영 인수 관찰 | [Codex 539d1fa 인수 보고서](../../test-reports/completed/2026-12-07-codex-539d1fa-acceptance.md) E4 | 새 터미널의 Codex에서 MCP 시작 실패 2건, `codex --no-daemon`에서는 정상 |
| 데몬 프로세스 | 인수한 Mac의 `ps` | 2026-12-04에 시작된 관리형 데몬 `codex app-server … --managed-daemon`, 환경에 `HARNESS_TOKEN` 없음. 기기 연결은 2026-12-06 |
| 데몬 시작 경로 | 인수한 Mac의 `ps`·Codex 설정 | 데몬 자동 시작은 꺼져 있었지만 데몬 업데이트 루프(`codex app-server daemon pid-update-loop`)가 Codex 0.174 설치 시각에 데몬을 다시 띄웠다(시작 시각과 부모 프로세스로 추론) |
| 토큰 전달 방식 | `plugin/bin/harness-codex.mjs:69` | `codex mcp add <서버> --url <주소> --bearer-token-env-var HARNESS_TOKEN`으로 등록 |
| 재시작 안내 | `plugin/codex/skills/harness-init/SKILL.md:53-54` | 새 터미널(macOS)이나 새 창(Windows)에서 다시 시작하라고만 안내 |
| 기존 시험 절차 | `docs/architecture/verification.md:952` | 손 인수는 이미 `codex --no-daemon`으로 연다 |
| X1 격리 실험 | 2026-12-07, Codex 0.174.0, 임시 `CODEX_HOME`, `dummy-` 값만 기록하는 가짜 MCP 서버 | 토큰 없는 데몬에 토큰 있는 셸의 Codex가 붙으면 운영과 같은 "HARNESS_TOKEN … is not set"이 나고 서버로 간 요청이 없다 |
| X2 대조 | 같은 조건 | `codex --no-daemon`이면 서버가 클라이언트 셸의 토큰을 받는다 |
| X3 데몬 재시작 | 같은 조건 | 토큰 있는 셸에서 `codex app-server daemon restart`를 하면 새 데몬이 그 셸의 토큰을 갖고, 이후 세션은 각 클라이언트 셸이 아니라 데몬의 토큰을 보낸다 |
| X4 모델 없는 재현 | 같은 조건, 데몬 제어 소켓(WebSocket)에 `codex app-server proxy`로 연결 | 클라이언트 환경에 토큰이 있어도 `thread/start` 뒤 `harness`의 시작 상태가 "HARNESS_TOKEN … is not set"으로 `failed`가 되고 서버로 간 요청이 없다 |

## Cause

- Cause: 확정. Codex 0.174의 관리형 데몬 모드에서는 MCP 연결을 데몬 프로세스가 맺고,
  `bearer_token_env_var`를 데몬 프로세스의 환경에서 읽는다. 클라이언트 셸의 환경은 쓰이지 않는다(X1·X2·X3).
  Stagekeeper는 토큰을 환경 변수로만 넘기므로, 기기 연결 전에 시작된 데몬에서는 토큰이 없다. 데몬은 자동 시작
  설정을 꺼도 Codex 업데이트 때 업데이트 루프가 자기 환경으로 다시 띄우므로, 데몬을 한 번 다시 시작하는
  조치는 다음 업데이트까지만 유효하다.
- Introduced: 토큰을 환경 변수로 넘기는 방식은 Codex 어댑터를 넣은 `771fd416`(2026-10-03)부터다.
  "새 프로세스가 저장된 연결을 읽는다"는 지금의 안내는 브라우저 기기 연결 `f9ab1039`(2026-12-06)에서
  들어왔다.
- Why it was missed: CI와 리허설은 `codex exec`나 `app-server --stdio`로 매번 새 프로세스를 띄우고, 손 인수
  절차는 `--no-daemon`을 쓴다. CI의 `complete-init` 확인은 설정만 읽고, 사용자 범위 Codex MCP 등록으로 서버에
  붙는 CI 단계는 없다. 데몬이 미리 떠 있는 사용자 환경을 재현하는 검사가 없다.

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | 새 세션이 연결 전에 시작된 관리형 데몬에 붙고, 데몬의 환경에는 토큰이 없다 | 운영 관찰, X1·X2·X3 | 임시 `CODEX_HOME`의 데몬으로 격리 재현 | confirmed |

아직 확인하지 못한 것:

- Windows의 Codex에도 같은 관리형 데몬이 있는지. 수정 방식은 데몬 여부와 상관없이 동작하도록 정한다.

## Fix

- Approach: [제안서](../../proposals/completed/2026-12-08-codex-mcp-token-helper.md)대로 Codex MCP 등록이 토큰을 환경 변수가
  아니라 Codex의 `http_headers_helper`로 받게 한다. helper 명령은 연결마다 기기 저장소에서 토큰을 읽고, 저장된
  서버가 등록 주소와 같을 때만 `Authorization` 헤더를 낸다.
- Alternatives: 데몬 재시작 안내, stdio 중계기, 설정 파일에 토큰 값 저장, 환경 변수와 helper 동시 등록,
  helper에 환경 변수 전달. 버리는 이유는 제안서의 Approaches에 있다.
- Affected files: 제안서의 Affected Files
- Out of scope: Codex 데몬 자체의 동작 변경, Claude Code 등록 방식
- Design change: 있음. Codex에서 환경 변수로만 준 토큰은 MCP 연결에 쓰이지 않게 된다. 제안서는 2026-12-07에 승인됐다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 기기 연결 전에 시작된 데몬이 남은 Mac에서 init 뒤 새 Codex 세션의 `harness`·`harness_owner`가 데몬 재시작 없이 붙는다 | macOS 실제 Codex 0.174.0, 운영 서버 | Verified | [재인수 보고서](../../test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md) T3: 2026-12-04에 시작해 기기 연결 뒤에도 다시 시작하지 않은 데몬에 새 터미널의 `codex`가 붙었다. `harness` 도구 16개와 `harness_owner` 도구 1개가 연결됐고 시작 경고는 없었다 |
| 데몬 없이 연 Codex(`--no-daemon`)에서도 같다 | macOS 실제 Codex, 공개 CI | Verified | 로컬: Codex 0.174.0·0.167.1, 임시 `CODEX_HOME`과 가짜 MCP 서버로 데몬 없는 App Server와 토큰 없이 띄운 데몬 모두 저장된 토큰으로 두 서버가 시작됐고, 저장된 서버가 다르면 토큰 없이 요청해 실패했다. 공개 CI `shared-distribution-acceptance` [47964090613](https://github.com/Sangeok/stagekeeper/actions/runs/47964090613)(`1647ee60`)의 세 다리에서 저장된 연결로 두 서버 ready, 다른 서버는 failed. 운영 재인수의 in-process 세션(T4)도 두 서버로 파이프라인을 끝냈다 |
| Windows의 Codex에서 두 서버가 붙는다 | 공개 CI(Windows Server 2022, Codex 0.167.1, 모델 없음) | Verified (CI) | 같은 실행의 Windows 다리: 저장된 연결로 두 서버 ready, 다른 서버는 failed. Windows의 실제 세션은 보지 않았다 |
| 기기를 다시 연결하면 다음 세션부터 새 토큰을 쓴다 | macOS 실제 Codex 0.174.0, 임시 HOME·`CODEX_HOME`, 가짜 MCP 서버 | Verified (로컬) | 0.6.31 설치물의 등록 코드로 토큰 A를 저장·등록하고 세션을 연 뒤, 등록은 그대로 두고 기기 저장소만 토큰 B로 바꿨다. 다음 세션에서도 두 서버가 ready였고, 서버가 받은 요청은 첫 세션 6건이 모두 토큰 A, 둘째 세션 6건이 모두 토큰 B였다 |
| 등록과 출력에 토큰 값이 없고, 역할 실행은 소유자 토큰을 쓰지 않는다 | 단위 시험 | Verified | `plugin/bin/harness-codex.test.mjs` "replaces both Stagekeeper registrations with a helper that reads the stored connection …", `plugin/runtime/codex-server.test.mjs` "replaces the owner's stored-connection helper with one that sends no header in every managed Codex process". #582의 `check`에서 통과 |

- Regression test: 등록 모양과 역할 설정의 helper 덮기는 단위 시험이 막는다. 실제 Codex로 두 서버가 붙는지는
  Windows·macOS의 `shared-distribution-acceptance`(`codex-mcp-uses-stored-connection`)가 막고, macOS에서는
  토큰 없이 먼저 띄운 데몬 경로도 확인한다.

## Resolution

- Outcome: `fixed`. 수정이 `dev`에 병합됐고 Verification의 완료 기준을 모두 확인했다.
- Fix: [#582](https://github.com/Sangeok/stagekeeper/pull/582), 병합 커밋 `2687f208`. `main` `1647ee60`으로 승격했다.
- Remaining risk: 데몬에 붙은 세션에서 모델이 도는 파이프라인은 돌리지 않았다. 세션마다 브라우저 도구를 끄는
  설정 덮기를 주면 Codex가 데몬 대신 세션 안의 App Server를 쓰기 때문이다([재인수 보고서](../../test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md)의 T6).
  데몬과 in-process는 MCP 연결을 맺는 프로세스만 다르고, 연결 뒤 도구 호출은 같은 서버로 간다. Windows는 모델
  없는 CI로만 확인했고, Windows Codex에 관리형 데몬이 있는지는 확인하지 않았다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
