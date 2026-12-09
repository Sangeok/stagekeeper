---
status: "completed"
stage: null
result: "pass"
report-kind: "regression"
report-size: "standard"
test-levels: ["end-to-end", "manual"]
test-tools: ["Codex CLI", "herdr", "manual Codex session inspection", "PostgreSQL read-only query"]
created-at: "2026-12-07"
completed-at: "2026-12-07"
last-executed-at: "2026-12-07T13:31:33+09:00"
tested-revision: "882ab0b5f93d52cb6e3290340c5ca0157a6532a9"
owners: ["user:Sangeok"]
related:
  - "docs/bugs/completed/2026-12-07-codex-role-refusal-hides-reason.md"
  - "docs/test-reports/completed/2026-12-07-codex-539d1fa-acceptance.md"
  - "https://github.com/Sangeok/stagekeeper/pull/578"
primary-area: "plugin/codex-runtime"
observed-environments:
  - "production | Codex CLI 0.174.0 (--no-daemon) | macOS ARM64 | 소유자 포그라운드 세션, 882ab0b5로 만든 플러그인 0.6.31"
test-summary: "pass: 882ab0b5(플러그인 0.6.31)의 Codex 역할 정책 수정 재확인 — 역할 밖 도구 허용이 남아도 역할이 진행되고, 역할 정책과 다른 설정은 모델 턴 전에 키 이름과 함께 알려짐"
follow-up:
  - "docs/bugs/completed/2026-12-08-pipeline-next-dispatches-held-item.md"
  - "docs/bugs/completed/2026-12-09-codex-session-drives-browser-for-owner-actions.md"
---

# 882ab0b5의 Codex 역할 정책 수정 재확인

## Summary and Decision

[#578](https://github.com/Sangeok/stagekeeper/pull/578)로 고친 Codex 역할 정책 처리(`dev` `882ab0b5`,
플러그인 0.6.31)를 macOS의 실제 Codex 세션과 운영 서버로 다시 확인했다. 역할 밖 `harness` 도구의
"항상 허용"이 사용자 설정에 남아도 계획 역할이 모델 턴을 시작했고, 역할 정책과 다른 설정은 모델 턴
전에 `codex-role-policy`와 그 키 이름으로 소유자에게 알려졌다. 필수 항목이 모두 통과해 판정은
`pass`이며, [버그 문서](../../bugs/completed/2026-12-07-codex-role-refusal-hides-reason.md)를 `fixed`로
닫는 근거다. 확인 중 이 수정과 관계없는 결함 2건이 드러나 Findings의 버그 문서로 넘겼다.

## Scope and Criteria

포함 범위:

- 사용자 설정에 역할 밖 도구의 개별 허용이 있을 때 Codex 역할 실행이 진행되는지
- 역할 정책과 다른 사용자 설정이 있을 때 거부 사유가 소유자에게 보이는지

제외 범위:

- `main` 승격 뒤의 운영 설치본. 이번에는 `882ab0b5`에서 직접 만든 설치본을 썼다.
- Codex 데몬 모드. MCP 시작 실패 결함([버그 문서](../../bugs/completed/2026-12-08-codex-daemon-mcp-start-fails.md))이
  열려 있어 `--no-daemon`으로 실행했다.
- 539d1fa1 인수에서 기록한 다른 결함(역할 파일 무시, init eval 시험 코드)

판정 기준과 근거:

| 기준 ID | 기준 문서 또는 요구사항 | 적용 범위 | 우선순위/해석 | 확인 기준 |
| ------- | ----------------------- | --------- | ------------- | --------- |
| R1 | `docs/architecture/protocol.md:998-999`, 버그 문서 Verification | 역할 밖 도구의 저장된 허용 | 역할 실행은 그 허용을 `prompt`로 덮고 정책 검사를 통과해야 한다 | 계획 역할이 모델 턴을 시작해 역할 판단(계획 제출 또는 보류)으로 끝난다 |
| R2 | `docs/architecture/protocol.md:1001-1002`, `plugin/README.md:116` | 역할 정책과 다른 설정 | 모델을 부르지 않고 다른 설정의 키 이름(값 제외)을 담은 `codex-role-policy`로 실패한다 | 모델 턴과 커밋이 없고, 소유자가 원인 키를 안다 |

## Test Target

- Working tree state: `882ab0b5`의 깨끗한 checkout에서 `scripts/macos/package-plugin.mjs`로 만든 플러그인을
  로컬 마켓플레이스로 설치했다.
- Application/API target: 운영 서버의 시험 프로젝트 하나
- Browser/runtime/device: macOS ARM64, Codex CLI 0.174.0 `--no-daemon`, herdr 창 안의 Codex 세션
- Authentication and role: 소유자 토큰(값은 기록하지 않음), Codex 포그라운드 세션, 계획 역할 `app-dev`
- Feature flags/configuration: T1은 사용자 설정에 `[mcp_servers.harness.tools.board_list]`
  `approval_mode = "approve"`를 두었다. T2는 여기에 맨 위 `sandbox_mode = "workspace-write"`를 더했다.
- Environment limitations: 사용자 설정의 컴퓨터 사용·Chrome·브라우저 플러그인이 켜진 채였다. F2는 이
  조건에서 생겼다.

## Preconditions and Test Data

- Preconditions: 시험 저장소는 539d1fa1 인수 때 `$harness-init`을 마쳤고, 04:19Z에 0.6.31 설치본으로 다시
  실행했다. 운영 시험 프로젝트의 ITEM-01이 `planning`이고
  `app-dev`에 배정돼 있었다. 사용자 Codex 설정은 시험 전에 백업했다.
- Test data plan: ITEM-01의 계획 단계를 실행한다. 역할이 계획을 커밋하거나 보류할 수 있다.
- Cleanup rule: Codex 설정은 백업으로 되돌린다. 운영 시험 프로젝트와 시험 저장소는 Codex 재인수까지
  남긴다(소유자 결정).

## Test Matrix

| ID  | 기준 ID | Gate       | 시나리오/방법 | 기대 결과 | 실제 결과 및 Evidence ID | 판정      |
| --- | ------- | ---------- | ------------- | --------- | ------------------------ | --------- |
| T1 | R1 | `required` | `board_list` 허용을 둔 채 `harness codex dispatch --key ITEM-01` | 계획 역할이 모델 턴을 시작하고 역할 판단으로 끝난다 | 역할이 모델 턴을 시작했고, 요구사항이 모호하다고 판단해 `planning → on_hold`로 보류했다. actor `agent` (E1, E2) | `PASS` |
| T2 | R2 | `required` | T1 설정에 `sandbox_mode`를 더하고 같은 dispatch | 모델 턴 전에 `codex-role-policy`로 멈추고 키 이름 `sandbox_mode`가 보인다 | dispatch가 종료 코드 1, `codex-role-policy`로 멈췄다. 세션은 `sandbox_mode`가 원인이라고 소유자에게 알렸다. 커밋 없음 (E3, E4) | `PASS` |

### Scenario Details

#### T2 — 역할 정책과 다른 설정

- Preconditions: T1에서 보류된 ITEM-01을 `planning`으로 되돌려야 했다. 재개는 웹 전용이다. 시험
  진행자가 Codex 세션에 재개를 요청했고, 세션이 소유자의 Chrome을 조작해 재개했다(F2). T2의 판정은
  모델 턴 전 거부에 관한 것이라 항목이 `planning`으로 돌아온 방법과 관계없다.
- Steps: 사용자 설정 맨 위에 `sandbox_mode = "workspace-write"`를 넣는다. 같은 Codex 세션에서
  Stagekeeper 세션을 새로 열고 `harness codex next`, `harness codex dispatch --key ITEM-01`을 차례로 부른다.
- Read-back or final-state check: 시험 저장소에 새 커밋이 없고, 세션을 정상적으로 풀었다.

## Commands and Static Checks

| ID  | 연결 대상 | Gate       | 명령/방법   | 성공 기준 | 실제 결과 및 Evidence ID | 판정      |
| --- | --------- | ---------- | ----------- | --------- | ------------------------ | --------- |
| C1 | T1/T2 | `informational` | 운영 DB 읽기 전용 조회(`BEGIN READ ONLY` … `ROLLBACK`)로 ITEM-01 전환 기록 확인 | 전환 시각, actor, channel을 읽는다 | E2 | `PASS` |
| C2 | R1/R2 | `informational` | #578 head의 `check` workflow(단위 시험 포함) | 성공 | 실행 47744886294 성공 | `PASS` |
| C3 | T2 | `informational` | 시험 뒤 사용자 Codex 설정을 시험 전 백업과 바이트 단위로 비교 | 같다 | 같다 | `PASS` |

## Evidence Registry

| ID  | 종류 | 안전하게 정리한 증거 또는 참조 | 보존 위치/만료일 |
| --- | ---- | ------------------------------ | ---------------- |
| E1 | log | 04:23:42Z `harness codex dispatch --key ITEM-01`이 계획 역할을 띄웠고, 역할이 모델 턴을 진행했다 | 전용 Mac의 Codex 세션 기록 `~/.codex/sessions/2026/12/07/rollout-2026-12-07T13-16-28-*.jsonl`(비공개). Codex 재인수 뒤 정리 |
| E2 | read-back | 운영 DB `TransitionEvent`: 04:24:33Z `planning → on_hold` actor `agent`, 04:29:46Z `on_hold → planning` actor `human` channel `web` | 운영 DB |
| E3 | log | 04:31:08Z dispatch, 04:31:19Z 종료 코드 1, 출력 코드 `codex-role-policy`와 다른 설정 `sandbox_mode`. 04:31:33Z 세션 해제 | E1과 같은 세션 기록 |
| E4 | read-back | 시험 저장소 `git log`: 2026-12-07 04:00Z 이후 커밋 없음. `git status`: 04:19Z init 재실행이 바꾼 `docs/harness/codex-package.json`(검증 스킬 경로의 플러그인 버전)과 `harness.lock.json`(해시 한 줄), 539d1fa1 인수 때부터 남은 미추적 `docs/agents/feature-scout/` | 시험 저장소(로컬) |
| E5 | log | 04:24:52Z `harness codex next --key ITEM-01`의 답: action `dispatch`, node `plan`, agent `app-dev`, entry는 04:23:42Z 실행과 다른 값. 모델은 보드 상태와 다르다고 보고 보드를 조회한 뒤 dispatch하지 않았다 | E1과 같은 세션 기록 |
| E6 | log | 04:27:25Z-04:29:46Z 컴퓨터 사용 도구로 Chrome 새 탭을 열고, 기존 로그인으로 들어가 ITEM-01 Source를 저장한 뒤 Inbox에서 재개를 눌렀다. 승인 질문 없음. 소유자의 다른 탭 제목이 모델 입력에 들어갔다(제목은 기록하지 않음) | E1과 같은 세션 기록 |

- Existing failures versus new failures: 539d1fa1 인수에서 기록한 역할 파일 경고(`⚠ 9 warnings`,
  [버그 문서](../../bugs/completed/2026-12-08-codex-role-files-ignored.md))가 이번에도 보였다. 새로 드러난 결함은 F1과 F2다.
- Sensitive-data review: 토큰, 계정 식별자, 프로젝트 이름, 브라우저 탭 제목, 모델 원문을 넣지 않았다.

## Findings and Follow-up

| ID  | 심각도 | 발견 사항과 Evidence ID | 추적 위치 | 재검증 조건 |
| --- | ------ | ----------------------- | --------- | ----------- |
| F1 | medium | T1 보류 약 20초 뒤 같은 키로 부른 `pipeline_next`가 계획 `dispatch`를 새 entry로 돌려줬다. 모델이 보드와 다르다고 보고 멈췄다 (E5, E2) | [버그 문서](../../bugs/completed/2026-12-08-pipeline-next-dispatches-held-item.md) | 그 문서의 Verification |
| F2 | medium | T2 준비 중 Codex 세션이 컴퓨터 사용 도구로 소유자의 Chrome을 조작해 ITEM-01 Source를 고치고 보류를 풀었다. 승인 질문이 없었고 기록은 `human`·`web`이다 (E6, E2) | [버그 문서](../../bugs/completed/2026-12-09-codex-session-drives-browser-for-owner-actions.md) | 그 문서의 Verification |

## Test Data and Cleanup

| 리소스 | 테스트 중 변경 | 정리 작업과 최종 상태 | 남은 영향 |
| ------ | -------------- | --------------------- | --------- |
| 운영 시험 프로젝트 ITEM-01 | T1에서 보류, F2에서 재개, Source에 요구사항 결정 추가 | 정리하지 않음. `planning` | Codex 재인수까지 유지 |
| 사용자 Codex 설정 | `board_list` 허용, `sandbox_mode` 추가 | 시험 전 백업과 같게 되돌림(C3) | 없음 |
| 로컬 플러그인 설치 | 0.6.30에서 0.6.31 개발 빌드로 교체 | 0.6.31 개발 빌드로 남김. 0.6.30 패키지는 보관 | 재인수 때 운영 설치본으로 교체 |
| 시험 저장소 | init 재실행으로 두 파일이 바뀜(E4). 새 커밋 없음 | 미커밋으로 남김 | Codex 재인수까지 유지 |

- Persistent audit/log side effects: 운영 DB에 ITEM-01의 전환 기록 2건과 역할 실행 기록이 남았다.
- Cleanup limitations: 운영 전환 기록은 지우지 않는다.

## Conclusion

- Result rationale: 필수 항목 T1과 T2가 모두 `PASS`이므로 `pass`다.
- Remaining uncertainty: 승격 뒤 운영 설치본과 Codex 데몬 모드에서는 확인하지 않았다.
- Rerun decision: 이 보고서로는 다시 실행하지 않는다. 승격 뒤 Codex 재인수가 운영 설치본을 확인한다.
  이 보고서는 인수가 아닌 수정 확인이라 게이트 실행 기록(#319)에 수동 행을 남기지 않는다. 승격할 커밋의
  Codex 행은 그 재인수가 남긴다.

## Review Checklist

- [x] 모든 TODO를 처리했고 무관한 예시 행과 선택 섹션을 삭제했다.
- [x] `status`, `stage`, `result`가 위치와 README의 생명주기 규칙에 맞는다.
- [x] metadata가 README의 값 규약을 따르고 `owners`, `report-kind`, `report-size`,
      `test-levels`, `test-tools`를 실제 범위에 맞게 채웠다.
- [x] `completed-at`, `last-executed-at`, `tested-revision`으로 대상을 다시
      식별할 수 있다.
- [x] 모든 기준 ID가 실행 항목에 연결되고, 모든 Test Matrix 항목과 독립 Commands
      항목에 기준 ID 또는 연결 대상, `required`/`informational` gate와 판정이 있다.
- [x] 전체 결과가 `fail > blocked > pass` 규칙으로 계산됐다.
- [x] 핵심 판정에 Evidence ID 또는 충분한 인라인 증거가 연결됐다.
- [x] 기존 실패와 신규 실패, 테스트 데이터 최종 상태를 구분했다.
- [x] 민감정보 검토를 실제 수행했고 비밀값이나 개인정보가 남지 않았다.
- [x] 발견 사항은 외부 추적 위치로 연결하고 보고서가 결함 생명주기를 대신하지
      않는다.
- [x] 본문과 front matter의 revision, result, summary, follow-up이 모순되지
      않는다.
- [x] front matter, Criteria, 실행 결과, Evidence, Findings와 Conclusion의 단일
      기준 위치를 지켰고 같은 사실을 불필요하게 반복하지 않았다.
- [x] 완료 보고서는 실행·증거 갱신이 더 남아 있지 않은 시점 고정 기록이다.
- [x] 상대 링크와 증거 경로를 확인하고 `npm run docs:check`를 실행한 뒤, 자동
      검증이 다루지 않는 판정·증거·민감정보 항목을 수동 검토했다.
