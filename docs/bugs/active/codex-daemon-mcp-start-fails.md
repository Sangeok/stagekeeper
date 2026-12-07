---
status: "active"
stage: "investigating"
resolution: null
severity: "high"
created-at: "2026-12-07"
completed-at: null
found-in: "539d1fa1 (plugin 0.6.30)"
owners: ["user:Sangeok"]
related:
  - "docs/test-reports/completed/2026-12-07-codex-539d1fa-acceptance.md"
primary-area: "plugin/codex-connect"
observed-environments:
  - "production | Codex CLI 0.174.0 | macOS ARM64 | 소유자 포그라운드 세션"
fixed-by: []
conclusion-summary: null
follow-up: []
---

# 기기 연결 전에 떠 있던 Codex 데몬에서는 `harness` MCP가 시작되지 않는다

## Summary

Codex 0.174는 새 터미널에서 연 세션도 이미 떠 있는 관리형 데몬(`codex app-server --managed-daemon`)에
붙는 것으로 보인다. Stagekeeper는 기기 토큰을 환경 변수 `HARNESS_TOKEN`으로 MCP 서버에 넘기는데, 데몬은 시작할
때의 환경만 가진다. 그래서 기기 연결 전에 시작된 데몬에서는 `harness`와 `harness_owner`가 모두
시작되지 않는 것으로 보인다. init 안내의 "새 터미널에서 다시 시작"으로는 풀리지 않았다. 가장 유력한
원인을 찾았고, 데몬을 다시 시작해 확인하는 일이 남았다. 수정 PR은 아직 없다.

## Symptom

- Expected: 연결과 init을 마친 뒤 안내대로 새 터미널에서 Codex를 열면 저장된 연결로 `harness`가
  붙는다. 안내는 "only a new process reads the saved connection"이라고 설명한다
  (`plugin/codex/skills/harness-init/SKILL.md:53-54`).
- Actual: 새 터미널에서 연 Codex가 시작할 때 다음 경고 2건을 띄우고 Stagekeeper 도구를 쓸 수 없다.
  ``MCP client for `harness` failed to start: MCP startup failed: Environment variable HARNESS_TOKEN for MCP server 'harness' is not set``,
  `harness_owner`도 같은 문구다.
- Impact: 기기를 연결하기 전부터 Codex 관리형 데몬이 떠 있던 macOS 사용자. 데몬이 재시작될 때까지
  모든 새 세션에서 파이프라인과 세션 승인을 쓸 수 없다.
- Severity: `high`. 연결이 막히고, 우회 방법(`codex --no-daemon` 또는 데몬 재시작)이 안내되지 않는다.

## Reproduction

- Preconditions: Codex 관리형 데몬이 떠 있는 상태에서 `$harness-init`으로 기기를 처음 연결한다.
- Steps: 안내대로 새 터미널을 열고 `codex`를 실행한다.
- Result: 위의 MCP 시작 실패 경고 2건. 같은 Mac에서 `codex --no-daemon`으로 열면 두 서버가 붙었다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 운영 인수 관찰 | [Codex 539d1fa 인수 보고서](../../test-reports/completed/2026-12-07-codex-539d1fa-acceptance.md) E4 | 새 터미널의 Codex에서 MCP 시작 실패 2건, `codex --no-daemon`에서는 정상 |
| 데몬 프로세스 | 인수한 Mac의 `ps` | 2026-12-04에 시작된 `codex app-server --remote-control --listen unix:// --analytics-default-enabled --managed-daemon`, 환경에 `HARNESS_TOKEN` 없음. 기기 연결은 2026-12-06 |
| 토큰 전달 방식 | `plugin/bin/harness-codex.mjs:66` | `codex mcp add <서버> --url <주소> --bearer-token-env-var HARNESS_TOKEN`으로 등록 |
| 재시작 안내 | `plugin/codex/skills/harness-init/SKILL.md:53-54` | 새 터미널(macOS)이나 새 창(Windows)에서 다시 시작하라고만 안내 |
| 기존 시험 절차 | `docs/architecture/verification.md:952` | 손 인수는 이미 `codex --no-daemon`으로 연다 |

## Cause

- Cause: 아직 확정 전. 확인한 사실은 세 가지다. 데몬의 환경에 `HARNESS_TOKEN`이 없었고, 새 터미널의
  Codex는 "HARNESS_TOKEN is not set"으로 실패했으며, `--no-daemon`으로 열면 붙었다. 여기서 Codex의
  MCP 연결을 데몬 프로세스가 맺고 `bearer_token_env_var`를 그 프로세스의 환경에서 읽는다고 추론한다
  (H1). 그렇다면 Codex의 동작에 맞춘 안내가 Stagekeeper에 없는 것이 결함이다.
- Introduced: 토큰을 환경 변수로 넘기는 방식은 Codex 어댑터를 넣은 `771fd416`(2026-10-03)부터다.
  "새 프로세스가 저장된 연결을 읽는다"는 지금의 안내는 브라우저 기기 연결 `f9ab1039`(2026-12-06)에서
  들어왔다.
- Why it was missed: CI와 리허설은 `codex exec`나 `app-server --stdio`로 매번 새 프로세스를 띄우고,
  손 인수 절차는 `--no-daemon`을 쓴다. 데몬이 미리 떠 있는 사용자 환경을 재현하는 검사가 없다.

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | 새 세션이 연결 전에 시작된 관리형 데몬에 붙고, 데몬의 환경에는 토큰이 없다 | 데몬 환경에 토큰 없음, `--no-daemon`이면 정상, 오류 문구가 환경 변수를 가리킴 | 연결 뒤 데몬을 다시 시작하고 새 터미널의 Codex에서 `harness`가 붙는지 본다 | likely |

아직 확인하지 못한 것:

- 관리형 데몬이 언제 어떤 경로로 시작되는지(Codex 앱, 원격 제어 설정 등)와 사용자가 데몬을 다시
  시작하는 공식 명령.
- Windows의 Codex에도 같은 데몬이 있는지.

## Fix

- Approach: Codex init 안내를 고친다. 연결한 뒤에는 관리형 데몬을 다시 시작하거나
  `codex --no-daemon`으로 열라고 알리고, `harness` 시작 실패 경고가 보이면 같은 조치를 하라고 적는다.
  가능하면 init 확인 단계에서 이 상태를 찾아 알려 준다.
- Alternatives: 토큰을 환경 변수가 아닌 방식으로 넘기는 것. Codex 설정에 토큰 값을 직접 적는 방식은
  평문 저장이라 쓰지 않는다. 다른 전달 방식을 고르려면 proposal이 필요하다.
- Affected files: `plugin/codex/skills/harness-init/SKILL.md`, `README.md`의 Codex 절, 필요하면
  `plugin/bin/harness-codex.mjs`와 시험, 플러그인 매니페스트 버전
- Out of scope: Codex 데몬 자체의 동작 변경
- Design change: 안내만 고치면 없음. 토큰 전달 방식을 바꾸면 proposal을 쓴다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 안내에 데몬 재시작 또는 `--no-daemon`과 경고 문구별 조치가 있다 | 문서 검토 | Not verified yet | |
| H1 확인: 연결 뒤 데몬을 다시 시작하면 새 터미널의 Codex에서 `harness`가 붙는다 | macOS 손 확인 | Not verified yet | |
| 데몬이 떠 있는 Mac에서 새 안내대로 하면 `harness`·`harness_owner`가 붙는다 | macOS 손 확인 | Not verified yet | |
| init 확인 단계에서 감지한다면, 그 판정이 토큰 값을 출력하지 않는다 | 단위 시험 | Not verified yet | |

- Regression test: 안내만 고치면 자동 시험은 추가하지 않고 손 확인으로 닫는다. 감지 코드를 넣으면
  그 판정 시험을 추가한다.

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
