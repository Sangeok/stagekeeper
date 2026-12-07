---
status: "active"
stage: "confirmed"
resolution: null
severity: "high"
created-at: "2026-12-07"
completed-at: null
found-in: "539d1fa1 (plugin 0.6.30)"
owners: ["user:Sangeok"]
related:
  - "docs/test-reports/completed/2026-12-07-codex-539d1fa-acceptance.md"
primary-area: "plugin/codex-runtime"
observed-environments:
  - "production | Codex CLI 0.174.0 | macOS ARM64 | 소유자 포그라운드 세션"
fixed-by: []
conclusion-summary: null
follow-up: []
---

# Codex 역할 실행이 거부 사유 없이 `codex-refused`로 끝난다

## Summary

Codex 사용자 설정에서 `harness` 도구 하나를 "항상 허용"으로 저장하면, 그 도구를 쓰지 않는
역할은 모두 모델 턴을 시작하기 전에 거부된다. 거부 자체는 의도된 보안 검사다. 하지만
포그라운드 실행기는 그 사유를 버리고 원인을 알 수 없는 `codex-refused`와 `$harness-init`
안내만 보여 준다. 원인을 확인했고 수정 PR은 아직 없다.

## Symptom

- Expected: 역할 정책 검사가 실행을 막으면 무엇이 정책과 다른지, 어떻게 고치는지 알려 준다.
  같은 사유를 상주 실행기와 CI 진단은 이미 `role-policy`로 구분한다
  (`plugin/runtime/managed-diagnostics.mjs:33`).
- Actual: `harness codex`가 다음 오류로 끝난다.
  `{"event":"error","code":"codex-refused","reason":"Codex configuration, runtime, binding, permission or server check failed. Keep ownership until owned work is quiescent; resolve with $harness-init. No completion is claimed."}`
- Impact: Codex 승인 질문에서 `harness` 도구를 한 번이라도 "항상 허용"한 사용자. 예를 들어
  `board_list`를 항상 허용하면 역할 9개 가운데 `board_list`가 없는 7개(`work-assigner`·`pm`을 뺀 전부)가
  모두 멈춘다. 사용자는 원인을 화면에서 알 수 없다.
- Severity: `high`. 파이프라인이 막히고 우회 방법(설정 삭제)은 있지만, 오류가 원인을 알려 주지
  않는다.

## Reproduction

- Preconditions: 기기가 연결되고 `$harness-init`을 마친 저장소. Codex 사용자 설정
  `~/.codex/config.toml`에 다음 설정이 있다.

  ```toml
  [mcp_servers.harness.tools.board_list]
  approval_mode = "approve"
  ```

- Steps: `board_list`가 없는 역할(예: 역할 파일 `app-dev`, 정책 키 `dev`)의 단계를 포그라운드 Codex 세션에서 이어서 실행한다.
- Result: 역할 스레드가 시작되기 전에 위의 `codex-refused`로 끝난다. 설정을 지우면 같은 단계가 진행된다.

2026-12-07 macOS 운영 인수에서, 승인 질문에 잘못 들어간 키 입력이 `board_list`를 항상 허용으로
저장해 이 상태가 됐다. 설정을 지운 뒤에는 진행됐다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 운영 인수 관찰 | [Codex 539d1fa 인수 보고서](../../test-reports/completed/2026-12-07-codex-539d1fa-acceptance.md) F4 | `board_list` 항상 허용 상태에서 `codex-refused`, 설정 삭제 후 진행 |
| 거부 조건 | `plugin/runtime/codex-server.mjs:101` | 역할 도구가 아닌 `harness` 도구가 `approval_mode = "approve"`이면 정책 불일치 |
| 거부 메시지 | `plugin/runtime/codex-server.mjs:109` | `Effective role policy differs; no model turn started` |
| 사유를 버리는 곳 | `plugin/bin/harness-codex.mjs:50-55` | 알려진 오류 클래스 4개 외에는 모두 같은 `codex-refused` 문구로 바꾼다 |
| 다른 경로의 처리 | `plugin/runtime/managed-diagnostics.mjs:33` | 상주·CI 진단은 같은 메시지를 `role-policy`로 분류한다 |
| 역할별 도구 | `plugin/runtime/codex-agent.mjs:9-19` | `board_list`는 `work-assigner`·`pm`에만 있다 |

## Cause

- Cause: `assertRolePolicy`가 던지는 일반 `Error`를 `codexFailure`가 알려지지 않은 오류로 보고
  고정 문구로 바꾼다. 거부 조건은 맞지만 사유가 사용자에게 전달되지 않는다.
- Introduced: 고정 문구는 Codex 어댑터를 처음 넣은 `771fd416`(2026-10-03)부터 있다. 역할 밖 도구의
  "항상 허용"을 거부하는 조건은 `770c640b`(2026-10-16)에서 `codex-thread.mjs`에 들어왔고,
  `66b7d2e5`(2026-11-30)에서 지금의 `codex-server.mjs`로 옮겨졌다.
- Why it was missed: 시험은 정책 거부를 따로 다루지 않고, 알 수 없는 오류가 `codex-refused`가
  되는 것만 확인한다(`plugin/bin/harness-session.test.mjs:587-588`). CI와 리허설은 새 `CODEX_HOME`을
  쓰므로 사용자 설정에 "항상 허용"이 남는 상황이 없다.

아직 확인하지 못한 것: `$harness-init`을 다시 실행하면 `codex mcp add harness`
(`plugin/bin/harness-codex.mjs:66`)가 이 하위 설정을 지우는지. 지우지 않는다면 지금 안내는 이
경우에 도움이 되지 않는다.

## Fix

- Approach: 정책 거부를 별도 오류 코드(예: `codex-role-policy`)로 내보내고, 사유에 다른 부분을
  적는다. 이 경우에는 항상 허용된 도구 이름과 지울 설정 위치(`[mcp_servers.harness.tools.<도구>]`)다.
  토큰, 경로 밖의 설정 값은 넣지 않는다.
- Alternatives: 역할 실행 때 `-c` 재정의로 역할 밖 도구를 모두 `prompt`로 덮으면 거부 자체가
  사라진다. 역할 경계를 실행 시점에 바꾸는 결정이라 이 수정에서는 하지 않는다.
- Affected files: `plugin/runtime/codex-server.mjs`, `plugin/bin/harness-codex.mjs`, 관련 시험,
  플러그인 매니페스트 버전
- Out of scope: 거부 조건 자체의 변경
- Design change: 없음

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 역할 밖 도구가 항상 허용이면 별도 코드와 도구 이름, 고칠 위치가 나온다 | 단위 시험 | Not verified yet | |
| 다른 알 수 없는 오류는 지금처럼 `codex-refused`로 남는다 | 단위 시험 | Not verified yet | |
| 출력에 토큰이나 설정 값이 없다 | 단위 시험 | Not verified yet | |
| 실제 Codex에서 재현 조건으로 새 메시지가 나온다 | macOS 손 확인 | Not verified yet | |

- Regression test: 정책 거부를 넣은 `codexFailure` 시험을 추가한다.

## Resolution

아직 닫지 않음.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
