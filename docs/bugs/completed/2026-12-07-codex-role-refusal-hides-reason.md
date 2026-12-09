---
status: "completed"
stage: null
resolution: "fixed"
severity: "high"
created-at: "2026-12-07"
completed-at: "2026-12-07"
found-in: "539d1fa1 (plugin 0.6.30)"
owners: ["user:Sangeok"]
related:
  - "docs/test-reports/completed/2026-12-07-codex-539d1fa-acceptance.md"
  - "docs/test-reports/completed/2026-12-07-codex-882ab0b-role-policy-regression.md"
primary-area: "plugin/codex-runtime"
observed-environments:
  - "production | Codex CLI 0.174.0 | macOS ARM64 | 소유자 포그라운드 세션"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/578"
conclusion-summary: "역할 실행이 역할 밖 harness 도구의 저장된 허용을 prompt로 덮고, 정책 거부를 codex-role-policy 코드와 역할 정책과 다른 설정의 키 이름으로 알리도록 고쳤다(#578, 플러그인 0.6.31). 실제 Codex 세션에서 두 동작을 확인했다."
follow-up: []
---

# Codex 역할 실행이 거부 사유 없이 `codex-refused`로 끝난다

## Summary

Codex 사용자 설정에서 `harness` 도구 하나를 "항상 허용"으로 저장하면, 그 도구를 쓰지 않는
역할은 모두 모델 턴을 시작하기 전에 거부된다. 역할 실행기는 사용자 설정을 덮어쓰지만 역할 밖
도구의 개별 허용은 덮어쓰지 않아서, 그 허용이 역할 실행에 남고 정책 검사가 거부한다. 포그라운드
실행기는 거부 사유도 버리고 원인을 알 수 없는 `codex-refused`와 `$harness-init` 안내만 보여 준다.
두 원인을 실제 Codex 0.174.0으로 확인하고 [#578](https://github.com/Sangeok/stagekeeper/pull/578)로 고쳤다
(`dev` `882ab0b5`, 플러그인 0.6.31). 실제 Codex 세션에서 고친 동작을 확인해 닫는다.

## Symptom

- Expected: 소유자가 자기 세션에서 저장한 도구 허용은 역할 실행에 영향을 주지 않는다. 역할 정책 검사가
  실행을 막으면 무엇이 정책과 다른지 알려 준다. 같은 사유를 상주 실행기와 CI 진단은 이미
  `role-policy`로 구분한다(`plugin/runtime/managed-diagnostics.mjs:33`).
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
| 상속 설정 덮어쓰기 | `plugin/runtime/codex-server.mjs:59-71` (수정 전) | `harness` 서버를 역할 도구만 `approve`로 다시 정의하고, 사용자 설정의 다른 도구는 건드리지 않음 |
| Codex의 설정 합치기 | 2026-12-07 로컬 확인, Codex CLI 0.174.0, 임시 `CODEX_HOME`, 모델 호출 없음 | `-c mcp_servers={harness={...tools={역할 도구}}}`로 덮어도 사용자 설정의 `tools.board_list.approval_mode = "approve"`가 실제 적용 설정에 남음 |
| 거부 조건 | `plugin/runtime/codex-server.mjs:101` (수정 전) | 역할 도구가 아닌 `harness` 도구가 `approval_mode = "approve"`이면 정책 불일치 |
| 사유를 버리는 곳 | `plugin/bin/harness-codex.mjs:50-55` (수정 전) | 알려진 오류 클래스 4개 외에는 모두 같은 `codex-refused` 문구로 바꾼다 |
| 역할별 도구 | `plugin/runtime/codex-agent.mjs:9-19` | `board_list`는 `work-assigner`·`pm`에만 있다 |
| 다시 init할 때 | 같은 로컬 확인 | `codex mcp add harness`가 `harness` 항목 전체를 새로 써서 `tools.board_list`도 지움 |

## Cause

- Cause: 두 가지가 겹친다.
  1. 역할 실행기의 상속 설정 덮어쓰기는 `harness` 서버의 역할 도구만 `approve`로 정한다. Codex는 `-c`
     덮어쓰기를 사용자 설정과 합치므로, 사용자가 저장한 역할 밖 도구의 `approve`가 역할 실행에 남고
     정책 검사가 거부한다.
  2. `assertRolePolicy`가 던지는 일반 `Error`를 `codexFailure`가 알려지지 않은 오류로 보고 고정 문구로
     바꾼다.
- Introduced: `21a1d6eb`(2026-10-04). 역할 도구만 `approve`로 정하는 덮어쓰기와 역할 밖 도구의
  "항상 허용"을 거부하는 조건이 이 커밋에서 `codex-thread.mjs`에 함께 들어왔다. 거부 조건은
  `770c640b`(2026-10-16)에서 형태만 바뀌었고, `66b7d2e5`(2026-11-30)에서 지금의 `codex-server.mjs`로
  옮겨졌다. 거부 조건을 넣으면서 상속된 허용을 덮지 않아 결함이 생겼다. 고정 문구는 Codex 어댑터를 처음 넣은 `771fd416`(2026-10-03)부터 있다.
- Why it was missed: 시험은 정책 거부를 따로 다루지 않고, 알 수 없는 오류가 `codex-refused`가
  되는 것만 확인한다(`plugin/bin/harness-session.test.mjs:587-588`). CI와 리허설은 새 `CODEX_HOME`을
  쓰므로 사용자 설정에 "항상 허용"이 남는 상황이 없다.

`$harness-init`을 다시 하면 `codex mcp add harness`가 이 허용을 지우므로 지금 안내로도 풀리기는 한다.
하지만 사용자는 이유를 모르고, 자기 세션에서 쓰던 허용도 함께 잃는다.

## Fix

- Approach: 두 원인을 함께 고친다.
  1. 상속 설정 덮어쓰기에서, 사용자 설정에 있는 역할 밖 `harness` 도구를 `approval_mode = "prompt"`로
     덮는다(`inheritedPolicyOverrides`). 일반 역할, 상주 메인 루프, 모델 선택 경로가 모두 이 함수를
     쓴다. 역할 권한은 좁아질 뿐 넓어지지 않고, 사용자 세션의 허용은 그대로 남는다.
  2. 정책 검사가 실패하면 다른 설정의 키 이름을 담은 `RolePolicyMismatch`를 던지고, 포그라운드 실행기는
     이를 `codex-role-policy` 코드와 그 키 이름으로 알린다. 값은 담지 않고, 비밀값이나 지시문이 섞일 수 있는
     이름(`diagnosticIdentifier`를 통과하지 못한 이름)은 보여 주지 않는다. 오류 메시지는 그대로 두어
     상주·CI 진단의 `role-policy` 분류를 유지한다.
- Alternatives:
  - 거부는 두고 도구 이름과 지울 설정 위치만 알려 주기: 사용자가 직접 설정을 지워야 하고 자기 세션의
    허용도 잃으므로 고르지 않았다.
  - 켜지지 않은 도구의 허용은 정책 검사에서 무시하기: 방어 검사가 약해지므로 고르지 않았다.
  - 역할 실행에 사용자 설정을 읽지 않는 별도 Codex 설정 폴더 쓰기: 로그인 정보를 따로 마련해야 하는
    설계 변경이라 이 결함의 범위를 넘는다.
- Affected files: `plugin/runtime/codex-server.mjs`, `plugin/bin/harness-codex.mjs`, 관련 시험,
  `plugin/codex/skills/stagekeeper-pipeline/SKILL.md`, `plugin/README.md`, `docs/architecture/protocol.md`,
  플러그인 매니페스트 버전
- Out of scope: 거부 조건 자체의 변경. 최상위 `sandbox_mode`처럼 덮어쓰기로 지울 수 없는 사용자 설정은
  문서에 적힌 대로(`docs/architecture/protocol.md`) 계속 거부하고, 이제 그 키 이름을 알린다.
- Design change: 없음. `docs/architecture/protocol.md`의 "상속된 설정을 끈다"는 규칙에 빠져 있던 도구
  허용을 채운다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 역할 밖 도구의 "항상 허용"이 역할 실행에서 `prompt`로 덮인다 | 단위 시험 | Pass | `plugin/runtime/codex-server.test.mjs` |
| 같은 설정에서 실제 Codex의 적용 설정이 정책 검사를 통과한다 | 로컬 확인, Codex CLI 0.174.0, 임시 `CODEX_HOME`, 모델 호출 없음 | Pass | 수정 전 코드는 거부, 수정 후 코드는 통과. 설정이 없는 대조군은 둘 다 통과 |
| 정책 거부가 `codex-role-policy` 코드와, 역할 정책과 다른 설정의 키 이름으로 나오고 값과 안전하지 않은 이름은 나오지 않는다 | 단위 시험, 같은 로컬 확인(최상위 `sandbox_mode`) | Pass | `plugin/runtime/codex-server.test.mjs`, `plugin/bin/harness-codex.test.mjs`. 실제 Codex에서 `["sandbox_mode"]` |
| 다른 알 수 없는 오류는 지금처럼 `codex-refused`로 남는다 | 기존 단위 시험 | Pass | `plugin/bin/harness-session.test.mjs:586-590` |
| 실제 Codex에서 "항상 허용"이 남은 채로 역할 단계가 진행된다 | macOS 손 확인, [재확인 보고서](../../test-reports/completed/2026-12-07-codex-882ab0b-role-policy-regression.md) T1 | Pass | `board_list` 항상 허용을 둔 채 `board_list`가 없는 `app-dev` 계획 역할이 모델 턴을 시작해 항목을 `planning → on_hold`로 보류했다(요구사항이 모호하다는 역할의 판단). 운영 DB 읽기 전용 조회로 actor `agent` 전환을 확인했다 |
| 실제 Codex 세션에서 정책 거부의 사유가 보인다 | 같은 보고서 T2, 사용자 설정 맨 위에 `sandbox_mode = "workspace-write"`를 둔다 | Pass | 계획 역할이 모델 턴 전에 `codex-role-policy`로 멈췄고, 세션은 `sandbox_mode`가 역할 정책과 달라 중단됐다고 소유자에게 알렸다. 계획서와 커밋은 생기지 않았다 |

- Regression test: 위 단위 시험 4건.
- 확인 중 발견한 다른 결함: 보류 직후 항목 키로 부른 `pipeline_next`가 계획 실행을 다시 지시했다
  ([버그 문서](2026-12-08-pipeline-next-dispatches-held-item.md)). 두 번째 확인을 준비하며 보류를
  풀 때 Codex 세션이 소유자의 브라우저를 조작했다
  ([버그 문서](./2026-12-09-codex-session-drives-browser-for-owner-actions.md)). 두 결함은 이 문서의
  완료 기준과 관계가 없다.

## Resolution

- Outcome: `fixed`. 수정이 `dev`에 병합됐고 Verification의 완료 기준을 모두 확인했다.
- Fix: [#578](https://github.com/Sangeok/stagekeeper/pull/578), 병합 커밋 `882ab0b5`
  (`ea94c5fb` 수정, `7a927f43` 문서 링크)
- Remaining risk: `main` 승격 전이라 운영 설치본(0.6.30)에는 아직 이 수정이 없다. 확인은 같은 커밋으로
  만든 설치본으로 했고, 승격 뒤의 운영 설치본은 승격 절차의 Codex 재인수가 확인하므로 따로 추적하지 않는다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
