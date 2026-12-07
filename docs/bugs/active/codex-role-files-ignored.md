---
status: "active"
stage: "investigating"
resolution: null
severity: "medium"
created-at: "2026-12-07"
completed-at: null
found-in: "539d1fa1 (plugin 0.6.30)"
owners: ["user:Sangeok"]
related:
  - "docs/test-reports/completed/2026-12-07-codex-539d1fa-acceptance.md"
primary-area: "plugin/codex-role-files"
observed-environments:
  - "private dev | Codex CLI 0.167.1 | macOS ARM64 전용 러너 | 실제 설치, 모델 eval, 파이프라인"
  - "production | Codex CLI 0.174.0 | macOS ARM64 | 소유자 포그라운드 세션"
fixed-by: []
conclusion-summary: null
follow-up: []
---

# Codex가 init이 만든 `.codex/agents/*.toml` 9개를 모두 무시한다

## Summary

init이 저장소에 만드는 Codex 역할 파일 9개를 Codex가 하나도 읽지 않는다. Codex는 세션을 시작할
때마다 파일마다 "invalid transport" 오류를 낸다. Stagekeeper 실행기는 이 파일을 직접 읽고 서버
설정을 따로 넘기므로 역할 실행은 영향을 받지 않았다. 2026-10-03부터 있던 결함이고, 비공개 CI도
이 오류를 출력했지만 판정하는 검사가 없었다. 가장 유력한 원인을 찾았고, 고치는 방향은 결정이
필요하다.

## Symptom

- Expected: init이 `.codex/agents/`에 만드는 파일은 Codex가 받아들이는 역할 정의다. 그렇지 않다면
  Codex가 읽는 위치에 두지 않는다.
- Actual: 파일마다 다음 오류가 난다.
  `Ignoring malformed agent role definition: failed to deserialize agent role file at <저장소>/.codex/agents/app-dev.toml: invalid transport`
  역할 9개(`app-dev`, `doc-auditor`, `feature-scout`, `impl-verifier`, `plan-verifier`, `pm`, `qa-verifier`,
  `work-assigner`, `work-discoverer`) 모두 같다.
- Impact: init을 마친 저장소에서 Codex를 여는 사용자. 관찰한 Codex 0.167.1과 0.174.0에서 모두 생긴다.
  세션을 열 때마다 오류 9건이 보이고, Codex는 이 파일들을 역할로 등록하지 않는다("Ignoring").
- Severity: `medium`. 실행은 끝나지만 사용자가 매번 원인을 알 수 없는 오류를 본다.

## Reproduction

- Preconditions: Codex 플러그인으로 `$harness-init`을 마친 저장소
- Steps: 그 저장소에서 Codex 세션을 연다(대화형 또는 `codex exec`).
- Result: 역할 파일마다 위의 오류. Codex 0.167.1과 0.174.0에서 같다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 비공개 CI 기록 | 전용 Mac에 남은 `stagekeeper-codex-ci` 실행 36회 | 플러그인 0.6.12부터 0.6.30까지 모든 실행에서 같은 오류. Codex 0.167.1 |
| 운영 인수 관찰 | [Codex 539d1fa 인수 보고서](../../test-reports/completed/2026-12-07-codex-539d1fa-acceptance.md) E4 | Codex 0.174.0 시작 경고 11건 중 9건이 이 오류 |
| 파일을 만드는 곳 | `plugin/runtime/codex-agent.mjs:55` | `[mcp_servers.harness]`에 `enabled_tools`만, `[mcp_servers.harness_owner]`에 `enabled = false`만 쓴다. 주소나 명령이 없다 |
| 파일을 읽는 곳 | `plugin/runtime/codex-agent.mjs:58-75` | 실행기가 같은 파일을 읽어 역할 정책을 확인하며, 두 섹션을 필수로 요구한다 |
| 실제 역할 실행 | `plugin/runtime/codex-thread.mjs:364`, `plugin/runtime/codex-server.mjs:64` | 실행기는 `-c mcp_servers={harness={url=…}}`로 전체 서버 설정을 따로 넘긴다 |
| 파이프라인 결과 | 비공개 CI [47670464095](https://github.com/Sangeok/stagekeeper-codex-ci/actions/runs/47670464095) | 오류가 난 상태에서도 배정부터 인수까지 통과 |

## Cause

- Cause: 아직 확정 전. 역할 파일 안의 `[mcp_servers.<이름>]`를 Codex가 완전한 서버 정의로 읽는데,
  두 섹션에 연결 방식(주소 또는 명령)이 없어 거부한다는 가설이 가장 유력하다.
- Introduced: 이 파일 형식은 Codex 어댑터를 넣은 `771fd416`(2026-10-03)부터 같다.
- Why it was missed: 비공개 CI는 Codex의 시작 오류를 비공개 기록에만 남기고 판정하지 않는다. 역할
  실행은 파일이 아니라 `-c` 재정의로 서버를 받기 때문에 결과에 드러나지 않았다.

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | `mcp_servers` 섹션에 연결 방식이 없어 Codex가 역할 파일 전체를 거부한다 | 파일 9개와 오류 9건이 맞고, 두 섹션 모두 주소·명령이 없다. 오류 문구가 transport를 가리킨다 | 두 섹션을 뺀 파일과 주소를 넣은 파일을 각각 Codex 0.174에 읽혀 오류가 사라지는지 본다 | likely |
| H2 | 다른 필드(`sandbox_mode`, `[agents]`)가 원인이다 | 오류 문구가 transport만 말한다 | H1 확인에서 오류가 남는지 본다 | unverified |

## Fix

- Approach: 결정이 먼저 필요하다. Codex가 이 파일을 역할(하위 에이전트)로 읽어야 하는가?
  - 읽지 않아야 한다면: Codex가 읽지 않는 위치나 형식으로 옮기고, 실행기의 읽기(`readCodexRole`)를 함께 옮긴다.
  - 읽어야 한다면: Codex가 받아들이는 형식으로 바꾼다. 다만 역할 안내는 "부모 대화의 하위 에이전트로
    실행하지 않는다"고 하므로(`codex-agent.mjs:54`), 부모 세션이 이 역할을 하위 에이전트로 부를 수
    있게 되는 영향을 먼저 검토한다.
- Alternatives: 오류 출력만 끄는 방법은 찾지 않았다. 찾더라도 원인이 남으므로 고르지 않는다.
- Affected files: `plugin/runtime/codex-agent.mjs`, init 생성기와 그 시험, 이미 만들어진 파일을
  옮기는 업데이트 경로, 플러그인 매니페스트 버전
- Out of scope: Codex의 역할 파일 형식 자체
- Design change: 결정 결과가 파일 위치나 역할 계약을 바꾸면 proposal을 쓰고 여기에 연결한다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| H1 확인 | Codex 0.174 손 확인 | Not verified yet | |
| init 직후 Codex 세션 시작에 역할 파일 오류가 없다 | 비공개 CI의 Codex 출력 확인 | Not verified yet | |
| 비공개 CI가 이 오류를 실패로 판정한다 | 비공개 CI 판정 코드와 시험 | Not verified yet | |
| 기존 저장소를 업데이트해도 오류가 없어진다 | 비공개 CI `init update` | Not verified yet | |

H1이 틀리면 H2를 확인하고, 둘 다 아니면 가설을 다시 세운 뒤 이 표를 고친다.

- Regression test: 생성한 역할 파일을 실제 Codex가 오류 없이 읽는지 비공개 CI에서 판정한다.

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
