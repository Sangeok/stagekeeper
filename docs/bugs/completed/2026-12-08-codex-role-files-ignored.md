---
status: "completed"
stage: null
resolution: "fixed"
severity: "medium"
created-at: "2026-12-07"
completed-at: "2026-12-08"
found-in: "539d1fa1 (plugin 0.6.30)"
owners: ["user:Sangeok"]
related:
  - "docs/test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md"
  - "docs/test-reports/completed/2026-12-07-codex-539d1fa-acceptance.md"
  - "docs/proposals/completed/2026-12-08-codex-role-files-location.md"
primary-area: "plugin/codex-role-files"
observed-environments:
  - "private dev | Codex CLI 0.167.1 | macOS ARM64 전용 러너 | 실제 설치, 모델 eval, 파이프라인"
  - "production | Codex CLI 0.174.0 | macOS ARM64 | 소유자 포그라운드 세션"
  - "local experiment | Codex CLI 0.174.0, 0.167.1, 임시 CODEX_HOME | macOS ARM64 | 역할 파일 변형 시험"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/589"
conclusion-summary: "역할 파일을 Codex가 찾지 않는 `.codex/stagekeeper/roles/`로 옮기고 업데이트가 수정되지 않은 옛 파일을 지우게 고쳤다(#589, 플러그인 0.6.31). 운영 재인수에서 업데이트 뒤 Codex 세션 시작의 역할 파일 경고가 9건에서 0건이 됐다."
follow-up: []
---

# Codex가 init이 만든 `.codex/agents/*.toml` 9개를 모두 무시한다

## Summary

init이 저장소에 만드는 Codex 역할 파일 9개를 Codex가 하나도 읽지 않는다. Codex는 세션을 시작할
때마다 파일마다 "invalid transport" 오류를 낸다. Stagekeeper 실행기는 이 파일을 직접 읽고 서버
설정을 따로 넘기므로 역할 실행은 영향을 받지 않았다. 2026-10-03부터 있던 결함이고, 비공개 CI도
이 오류를 출력했지만 판정하는 검사가 없었다. 원인은 실제 Codex로 확인했다. 파일 안의
`[mcp_servers.*]`에 주소가 없어 Codex가 파일 전체를 버린다. Codex가 찾지 않는 위치로
옮겨 고쳤고([제안서](../../proposals/completed/2026-12-08-codex-role-files-location.md), [#589](https://github.com/Sangeok/stagekeeper/pull/589)), `1647ee60` 운영 재인수에서 경고가 없어진 것을 확인했다.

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
| Codex 소스 | `openai/codex` `rust-v0.174.0`의 `codex-rs/agent-roles/src/discovery.rs`, `agent_role_config.rs`, `codex-rs/config/src/mcp_types.rs` | 설정 폴더의 `agents/` 아래 `*.toml`을 하위 폴더까지 찾아 역할로 읽는다. 역할 파일은 설정 층으로 해석되고, 주소(`url`)와 명령(`command`)이 모두 없는 `mcp_servers` 항목은 `invalid transport`로 실패해 파일 전체가 버려진다 |
| 실제 Codex 시험 X1 | 임시 `CODEX_HOME`과 신뢰한 임시 저장소, App Server `thread/start`, 2026-12-07 | Codex 0.174.0과 0.167.1 모두 같은 결과. 지금 형식과 `harness_owner` 섹션만 있는 파일은 경고가 나고, 두 섹션을 뺀 파일과 주소를 넣은 파일은 경고 없이 받아들여진다. 지금 형식 그대로 `.codex/stagekeeper/roles/`에 두면 경고가 없다 |

## Cause

- Cause: 확정(X1). Codex는 `.codex/agents/` 아래 파일을 하위 에이전트 역할로 읽고, 파일 안의
  `[mcp_servers.<이름>]`를 완전한 서버 정의로 해석한다. 두 섹션에 연결 방식(주소 또는 명령)이 없어
  파일 전체를 거부한다.
- Introduced: 이 파일 형식은 Codex 어댑터를 넣은 `771fd416`(2026-10-03)부터 같다.
- Why it was missed: 비공개 CI는 Codex의 시작 오류를 비공개 기록에만 남기고 판정하지 않는다. 역할
  실행은 파일이 아니라 `-c` 재정의로 서버를 받기 때문에 결과에 드러나지 않았다.

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | `mcp_servers` 섹션에 연결 방식이 없어 Codex가 역할 파일 전체를 거부한다 | 파일 9개와 오류 9건이 맞고, 두 섹션 모두 주소·명령이 없다. 오류 문구가 transport를 가리킨다 | 두 섹션을 뺀 파일과 주소를 넣은 파일을 각각 Codex 0.174에 읽혀 오류가 사라지는지 본다 | confirmed (X1) |
| H2 | 다른 필드(`sandbox_mode`, `[agents]`)가 원인이다 | 오류 문구가 transport만 말한다 | H1 확인에서 오류가 남는지 본다 | rejected (X1: 두 섹션만 빼면 경고가 없다) |

## Fix

- Approach: 역할 파일을 Codex가 찾지 않는 `.codex/stagekeeper/roles/<역할>.toml`로 옮긴다. 형식과 내용은
  그대로이고, 실행기와 설치 확인이 새 위치를 읽는다. init은 업데이트할 때 수정되지 않은 옛 파일을 지우고,
  소유자가 고친 옛 파일은 남긴 채 pending으로 멈춘다. 2026-12-07 사용자가 이 방향(Codex가 역할로 읽지
  않게 옮김)을 골랐다. 자세한 결정은 [제안서](../../proposals/completed/2026-12-08-codex-role-files-location.md)에 있다.
- Alternatives: 위치는 두고 Codex가 받아들이는 형식으로 바꾸면 Codex가 9개 역할을 부모 대화의 하위
  에이전트로 등록한다. 그 하위 에이전트는 사용자 설정의 MCP(소유자 승인 서버 포함)를 물려받고, 역할
  안내의 "부모 대화의 하위 에이전트로 실행하지 않는다"와 어긋나서 버렸다. 오류 출력만 끄는 방법은
  찾지 않았다.
- Affected files: 제안서의 Affected Files
- Out of scope: Codex의 역할 파일 형식 자체, Claude의 `.claude/agents/`
- Design change: 있음. 생성 파일 위치가 바뀌므로 제안서 승인을 받았다(2026-12-07).

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| H1 확인 | Codex 0.174 손 확인 | Verified | X1 |
| 업데이트 뒤 경고가 없어진다(로컬) | 현재 `dev` init 뒤 후보 init, Codex 0.174.0·0.167.1 `thread/start` | Verified (로컬) | 제안서 Verification Results: 경고 18건 → 0건 |
| init 직후 Codex 세션 시작에 역할 파일 오류가 없다 | `shared-distribution-acceptance`(실제 Codex, 모델 없음), 운영 재인수 | Verified | 공개 CI [47964090613](https://github.com/Sangeok/stagekeeper/actions/runs/47964090613)(`1647ee60`)의 Windows·macOS·macOS Intel 다리에서 후보 init 직후 `thread/start`에 역할 파일 경고 0건. [재인수 보고서](../../test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md) T2: init 뒤 새 세션에서 0건. CI의 판정은 업데이트한 설치에서만 하고 새로 설치한 저장소에는 없다. 새 설치가 새 위치에만 만드는 것은 단위 시험이 막는다 |
| 역할 파일 경고가 나면 CI가 실패한다 | 판정 코드 확인 | Verified | `scripts/rehearsals/shared-codex-mcp.mjs`는 `thread/start` 중에 경고가 하나라도 오면 실패한다. 옛 위치의 파일이 `thread/start`에서 경고를 내는 것은 로컬에서 확인했다(위 행) |
| 기존 저장소를 업데이트해도 오류가 없어진다 | `shared-distribution-acceptance`의 이전 판 설치를 후보로 업데이트, 운영 재인수 | Verified | 같은 실행의 세 다리: 이전 판(`85c66fb1`) 설치를 후보로 업데이트하자 옛 폴더와 잠금의 옛 항목이 없어졌고 경고는 0건. 재인수 보고서 T1·T2: 0.6.30으로 만든 시험 저장소를 업데이트하자 옛 파일 9개가 지워지고 새 위치에 9개가 생겼으며, 세션 시작 경고가 9건에서 0건이 됐다 |

- Regression test: 공개 CI의 `shared-distribution-acceptance`가 Windows·macOS에서 이전 판으로 만든 설치를 후보로
  업데이트한 뒤 실제 Codex로 `thread/start`를 하고, 역할 파일 경고가 하나라도 나면 실패한다. 새 설치가 새
  위치에 만드는 것은 단위 시험이 막는다.

## Resolution

- Outcome: `fixed`. 수정이 `dev`에 병합됐고 Verification의 완료 기준을 모두 확인했다.
- Fix: [#589](https://github.com/Sangeok/stagekeeper/pull/589), 병합 커밋 `5028b196`. `main` `1647ee60`으로 승격했다.
  역할 정의를 위치 없이 설명하는 템플릿 문구는 R7(`2cf1c00`)로 활성화했다.
- Remaining risk: 공개 CI는 새로 설치한 저장소의 `thread/start` 경고를 판정하지 않는다(제안서의 검증 계획과
  다름). Codex가 역할 검색 위치를 넓히면 다시 읽힐 수 있고, CI의 Codex 고정판을 올릴 때 업데이트 경로의 판정이
  잡는다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
