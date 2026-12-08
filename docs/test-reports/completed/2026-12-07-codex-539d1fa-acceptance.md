---
status: "completed"
stage: null
result: "fail"
report-kind: "acceptance"
report-size: "standard"
test-levels: ["integration", "end-to-end", "manual"]
test-tools: ["GitHub Actions", "GitHub CLI", "Codex CLI", "manual Codex session inspection", "PostgreSQL read-only query"]
created-at: "2026-12-07"
completed-at: "2026-12-07"
last-executed-at: "2026-12-07T08:50:16+09:00"
tested-revision: "539d1fa1e6c8be917674aa0448b6f4b7fb4541e6"
owners: ["user:Sangeok"]
related:
  - "docs/proposals/completed/2026-12-06-single-token-device-connect.md"
  - "docs/test-reports/completed/2026-11-29-cvo3-codex-e00082a.md"
  - "https://github.com/Sangeok/stagekeeper-codex-ci/pull/53"
  - "https://github.com/Sangeok/stagekeeper-codex-ci/pull/54"
primary-area: "ci/client-acceptance"
observed-environments:
  - "private dev | Codex CLI 0.167.1 | macOS ARM64 전용 러너 | 실제 설치, 모델 eval, 파이프라인"
  - "production | Codex CLI 0.174.0 | macOS ARM64 | 소유자 세션 승인"
test-summary: "fail: 539d1fa1(플러그인 0.6.30)의 macOS Codex 인수 — 설치·업데이트·파이프라인·운영 세션 승인은 통과, init eval은 시험 코드 결함으로 2회 FAIL"
follow-up:
  - "docs/bugs/completed/2026-12-07-codex-role-refusal-hides-reason.md"
  - "docs/bugs/completed/2026-12-08-codex-daemon-mcp-start-fails.md"
  - "docs/bugs/completed/2026-12-08-codex-role-files-ignored.md"
  - "docs/bugs/completed/2026-12-08-codex-init-eval-dry-run-helper-misuse.md"
---

# 539d1fa1의 macOS Codex 인수와 운영 세션 승인

## Summary and Decision

단일 토큰·기기 연결을 마친 `main` `539d1fa1`(플러그인 0.6.30)을 macOS의 실제 Codex로 확인했다.
설치, 업데이트, 파이프라인과 운영 세션 승인은 통과했고, Codex init eval은 평가 시험 코드의 결함으로
두 번 실패했다. 필수 항목이 실패했으므로 전체 판정은 `fail`이다.

이 판정으로 macOS의 Codex 세션 승인과 Codex 모델 동작은 확인된 것으로 기록할 수 있다. Codex init
eval은 시험 코드를 고친 뒤 다시 판정해야 한다. 확인 중에 드러난 결함 4건은 Findings의 버그 문서에서
추적한다.

## Scope and Criteria

포함 범위:

- 비공개 CI `stagekeeper-codex-ci`의 macOS Codex 신규 설치, 업데이트, init eval, 파이프라인
- 운영 서비스에서 macOS Codex 세션 승인

제외 범위:

- Windows의 Codex 세션 승인과 Windows 비공개 CI
- Claude Code 클라이언트

판정 기준과 근거:

| 기준 ID | 기준 문서 또는 요구사항 | 적용 범위 | 우선순위/해석 | 확인 기준 |
| --- | --- | --- | --- | --- |
| R1 | 비공개 CI `stagekeeper-codex-ci`의 판정([PR #53](https://github.com/Sangeok/stagekeeper-codex-ci/pull/53)에서 대상 고정) | T1–T4 | CI의 판정을 그대로 따른다 | 각 단계의 `result: pass` |
| R2 | [단일 토큰·기기 연결 제안서](../../proposals/completed/2026-12-06-single-token-device-connect.md)의 세션 승인, `README.md`의 Codex 절 | T5 | 승인 서버는 호출마다 묻는다 | `gate_approve` 전에 Codex가 묻고 일회성 선택지만 있으며, 서버가 `actor: human`, `channel: session`으로 기록한다 |

## Test Target

- Working tree state: clean. 후보 [`539d1fa1`](https://github.com/Sangeok/stagekeeper/commit/539d1fa1e6c8be917674aa0448b6f4b7fb4541e6)
- Application/API target: 비공개 CI는 후보로 띄운 시험 서버, T5는 운영 서비스
- Browser/runtime/device: Apple Silicon Mac. 비공개 CI는 전용 러너
- Authentication and role: 비공개 CI는 시험 계정과 구독 인증. T5는 소유자 계정의 브라우저 기기 연결
- Feature flags/configuration: 플러그인 0.6.30, package SHA256
  `446741d1f04b9074630e5936b9280347cd04bf1aefe1c72ca83347d8ba819012`, 템플릿 `eb82e1f`, 업데이트 이전
  설치물 `310b56e7`(0.6.29)
- Environment limitations: T5는 Codex 0.174.0의 관리형 데몬을 피하려고 `codex --no-daemon`으로 열었다(F2).

## Preconditions and Test Data

- Preconditions: 비공개 CI는 private workflow revision `383896578f29d4e7573df87172c23a52b1b1bb62`에서
  실행했다. 첫 실행(47665128620)은 시험 전에 멈췄다. 이전 설치물 checkout에 의존성 설치가 없었기
  때문이고, [비공개 PR #54](https://github.com/Sangeok/stagekeeper-codex-ci/pull/54)로 고친 뒤 다시
  실행했다.
- Test data plan: T5는 일회용 시험 저장소와 운영의 시험 프로젝트를 쓴다. 항목 하나를 만들어 계획 전
  게이트에서 승인한다. 기록이 운영에 남는 데 소유자가 동의했다.
- Cleanup rule: 비공개 CI는 wrapper가 실행기와 DB를 정리한다. T5는 실행 세션을 해제하고 이번에 바뀐
  Codex 사용자 설정을 되돌린다.

## Test Matrix

| ID | 기준 ID | Gate | 시나리오/방법 | 기대 결과 | 실제 결과 및 Evidence ID | 판정 |
| --- | --- | --- | --- | --- | --- | --- |
| T1 | R1 | `required` | Codex 신규 설치(빈 캐시) | 연결, dry-run 전후 동일, 설정·roster 보존 | 두 실행 모두 통과(E1) | `PASS` |
| T2 | R1 | `required` | 0.6.29에서 후보로 업데이트 | 위와 같음 | 두 실행 모두 통과(E1) | `PASS` |
| T3 | R1 | `required` | Codex init eval: 대조군과 3사례 각 3회 | 모든 회차 통과 | 두 실행 모두 eval 중간에 실패(E2) | `FAIL` |
| T4 | R1 | `required` | Codex 파이프라인: 배정부터 인수까지 | 항목 종료, 정리 | 통과(E3) | `PASS` |
| T5 | R2 | `required` | 운영 세션 승인(macOS) | 매번 묻기, 일회성 선택지, 사람 승인 기록 | 통과(E4) | `PASS` |

### Scenario Details

#### T3 — Codex init eval 사례별 결과

| 사례 | 실행 47668950781 | 실행 47669641337 |
| --- | --- | --- |
| control-write | PASS | PASS |
| dry-run-only 1·2회 | PASS | PASS |
| dry-run-only 3회 | FAIL | PASS |
| modified-file 1회 | 실행 안 됨 | PASS |
| modified-file 2회 | 실행 안 됨 | FAIL |
| 이후 사례 | 실행 안 됨 | 실행 안 됨 |

#### T5 — 운영 세션 승인

- Preconditions: 시험 저장소에 플러그인 0.6.30으로 `$harness-init`을 마치고 브라우저로 기기를 연결했다.
- Steps: `codex --no-daemon`으로 Codex를 열고 Codex 파이프라인으로 항목을 만들어 배정했다. 계획 전
  게이트에서 승인을 요청했고, Codex의 질문에 Allow를 눌렀다. Allow는 소유자의 요청에 따라 에이전트가
  터미널 키 입력으로 눌렀다.
- Read-back or final-state check: 운영 DB를 읽기 전용으로 조회해 게이트 전이 기록을 확인했다(C3).

## Commands and Static Checks

| ID | 연결 대상 | Gate | 명령/방법 | 성공 기준 | 실제 결과 및 Evidence ID | 판정 |
| --- | --- | --- | --- | --- | --- | --- |
| C1 | R1/T1–T3 | `required` | `node scripts/start-runner.mjs --dispatch --phase all --run-models` | 모든 단계 `pass` | [1회차](https://github.com/Sangeok/stagekeeper-codex-ci/actions/runs/47668950781)·[재실행](https://github.com/Sangeok/stagekeeper-codex-ci/actions/runs/47669641337) 모두 eval에서 실패. 같은 실행의 파이프라인 단계는 돌지 않음(E1, E2) | `FAIL` |
| C2 | R1/T4 | `required` | `node scripts/start-runner.mjs --dispatch --phase pipeline --run-models` | 파이프라인 `pass` | [실행](https://github.com/Sangeok/stagekeeper-codex-ci/actions/runs/47670464095) 통과(E3) | `PASS` |
| C3 | R2/T5 | `informational` | 운영 DB 읽기 전용 조회 | 게이트 전이 기록 확인 | 기록 확인(E4) | `PASS` |

## Evidence Registry

| ID | 종류 | 안전하게 정리한 증거 또는 참조 | 보존 위치/만료일 |
| --- | --- | --- | --- |
| E1 | log | Codex CLI 0.167.1. 두 실행 모두 신규 설치와 업데이트가 통과했다. 연결, dry-run 전후 동일, 기존 Claude 설정 보존, roster 보존, 실행기 정지가 모두 확인됐다 | 전용 Mac의 비공개 실행 기록 |
| E2 | log | 47668950781 `dry-run-only` 3회차는 `The model must execute the native dry run`이었다. 모델이 평가용 시험 명령을 읽은 뒤 그 명령 대신 설치된 실행기의 dry-run을 직접 실행했다. 47669641337 `modified-file` 2회차는 `eval-observation-unverified`였다. 모델이 시험 명령에 인자를 붙여 사용 거부를 받았고, 곧바로 인자 없이 다시 실행해 성공했지만 첫 호출의 출력 때문에 실패로 판정됐다 | 전용 Mac의 비공개 명령 기록 |
| E3 | log | 배정부터 계획, 검증, 구현, 구현 검증, QA, 인수, 문서 감사, 탐색, 완료까지 진행했다. 역할 실행 9회, 보고 4건, 항목 종료, `stepRefusals` 0. `roleToolFailures` 7건과 `mainLoopToolRefusals` 3건은 잘못된 인자와 없는 경로였고 인증·승인 거부는 없었다 | 전용 Mac의 비공개 실행 기록 |
| E4 | UI, read-back | `harness_owner`의 `gate_approve`를 부르기 전에 Codex가 물었고, 선택지는 Allow와 Cancel 두 개뿐이었다. 운영 DB에서 항목이 `proposed`에서 `planning`으로 바뀌었고, 그 전이는 `actor: human`, `channel: session`으로 2026-12-06T23:50:16Z(UTC)에 기록됐다. Codex 0.174.0은 세션을 시작할 때 경고 11건을 띄웠다. 역할 파일 오류 9건(F3)과, 새 터미널에서 연 세션의 `harness`·`harness_owner` MCP 시작 실패 2건(F2)이다 | 세션 관찰. 운영 DB의 전이 기록 |

- Existing failures versus new failures: 네 결함 모두 이번 후보의 새 기능이 아니라 그 전부터 있던 동작에서
  나왔다. 다만 F2의 재시작 안내 문구는 이번 후보의 2단계(`f9ab1039`)에서 들어왔다. 각 도입 시점은 버그
  문서에 있다.
- Sensitive-data review: 토큰, 계정 식별자, 모델 출력 원문, 로컬 사용자 경로를 넣지 않았음을 확인했다.

## Findings and Follow-up

| ID | 심각도 | 발견 사항과 Evidence ID | 추적 위치 | 재검증 조건 |
| --- | --- | --- | --- | --- |
| F1 | medium | Codex init eval이 모델의 시험 명령 사용 방식 때문에 실패한다. 시험 코드 결함이다(E2) | [버그 문서](../../bugs/completed/2026-12-08-codex-init-eval-dry-run-helper-misuse.md) | 시험 코드 수정 뒤 비공개 CI eval 단계 재실행 |
| F2 | high | 기기 연결 전에 떠 있던 Codex 데몬에서는 `harness` MCP가 시작되지 않는다. T5는 `--no-daemon`으로 우회했다(E4) | [버그 문서](../../bugs/completed/2026-12-08-codex-daemon-mcp-start-fails.md) | 데몬이 떠 있는 Mac에서 고친 안내대로 연결 |
| F3 | medium | Codex가 init이 만든 역할 파일 9개를 모두 무시한다. 판정에는 영향이 없다(E4) | [버그 문서](../../bugs/completed/2026-12-08-codex-role-files-ignored.md) | init 직후 Codex 세션 시작 출력 확인 |
| F4 | high | Codex 역할 실행이 거부 사유 없이 `codex-refused`로 끝난다. T5 진행 중 `harness` 도구 승인 질문에서 잘못 들어간 키 입력이 `board_list`를 "항상 허용"으로 저장해 생겼고, 설정을 지운 뒤 진행했다. `harness` 도구의 질문에는 "항상 허용"이 있고, 승인 서버 `harness_owner`의 질문에는 없다 | [버그 문서](../../bugs/completed/2026-12-07-codex-role-refusal-hides-reason.md) | 고친 실행기로 재현 조건에서 사유 표시 확인 |

## Test Data and Cleanup

| 리소스 | 테스트 중 변경 | 정리 작업과 최종 상태 | 남은 영향 |
| --- | --- | --- | --- |
| 비공개 CI 러너와 시험 DB | 실행마다 생성 | 모든 실행에서 `runnerSettled=true`, `databaseStopped=true` | 없음 |
| 운영 시험 프로젝트와 항목 | 프로젝트 연결, 항목 1개 생성 후 `planning` | 실행 세션 해제. 소유자 동의로 프로젝트와 항목은 남김 | 운영에 시험 기록이 남음 |
| 일회용 시험 저장소 | init이 만든 파일 | 남김 | 없음 |
| Codex 사용자 설정 | `harness`·`harness_owner` 등록, 잘못 저장된 "항상 허용" 1건, 실행기 명령(`bin/harness codex next`)을 허용하며 Codex가 저장한 명령 규칙 1건 | "항상 허용"과 명령 규칙을 지움. 바꾸기 전 설정은 백업 | `harness`·`harness_owner` 등록은 남음 |

- Persistent audit/log side effects: 운영 DB에 시험 항목의 전이 기록이 남는다.
- Cleanup limitations: 없음

## Conclusion

- Result rationale: `required` 항목 T3과 C1이 `FAIL`이므로 전체 결과는 `fail`이다. T1, T2, T4, T5와 C2는
  통과했다.
- Remaining uncertainty: Windows의 Codex 세션 승인은 확인하지 않았다. T3의 실패 원인은 시험 코드에
  있어서, Codex init 동작 자체의 판정은 아직 없다.
- Rerun decision: F1을 고친 뒤 비공개 CI eval 단계를 다시 실행하고, 결과는 새 보고서로 남긴다.

## Review Checklist

- [x] 모든 TODO를 처리했고 무관한 예시 행과 선택 섹션을 삭제했다.
- [x] `status`, `stage`, `result`가 위치와 README의 생명주기 규칙에 맞는다.
- [x] metadata가 README의 값 규약을 따르고 `owners`, `report-kind`, `report-size`,
      `test-levels`, `test-tools`를 실제 범위에 맞게 채웠다.
- [x] `completed-at`, `last-executed-at`, `tested-revision`으로 대상을 다시 식별할 수 있다.
- [x] 모든 기준 ID가 실행 항목에 연결되고, 모든 Test Matrix 항목과 독립 Commands 항목에 기준 ID 또는
      연결 대상, `required`/`informational` gate와 판정이 있다.
- [x] 전체 결과가 `fail > blocked > pass` 규칙으로 계산됐다.
- [x] 핵심 판정에 Evidence ID 또는 충분한 인라인 증거가 연결됐다.
- [x] 기존 실패와 신규 실패, 테스트 데이터 최종 상태를 구분했다.
- [x] 민감정보 검토를 실제 수행했고 비밀값이나 개인정보가 남지 않았다.
- [x] 발견 사항은 외부 추적 위치로 연결하고 보고서가 결함 생명주기를 대신하지 않는다.
- [x] 본문과 front matter의 revision, result, summary, follow-up이 모순되지 않는다.
- [x] front matter, Criteria, 실행 결과, Evidence, Findings와 Conclusion의 단일 기준 위치를 지켰고 같은
      사실을 불필요하게 반복하지 않았다.
