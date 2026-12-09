---
status: "completed"
stage: null
result: "pass"
report-kind: "acceptance"
report-size: "standard"
test-levels: ["integration", "end-to-end", "manual"]
test-tools: ["GitHub Actions", "GitHub CLI", "Codex CLI", "Codex App Server", "manual Codex session inspection", "PostgreSQL read-only query"]
created-at: "2026-12-08"
completed-at: "2026-12-08"
last-executed-at: "2026-12-08T13:56:51+09:00"
tested-revision: "1647ee602274960b7d31ea06ccfe07ec2f7948ad"
owners: ["user:Sangeok"]
related:
  - "docs/test-reports/completed/2026-12-07-codex-539d1fa-acceptance.md"
  - "docs/test-reports/completed/2026-12-07-codex-882ab0b-role-policy-regression.md"
  - "docs/bugs/completed/2026-12-08-codex-daemon-mcp-start-fails.md"
  - "docs/bugs/completed/2026-12-08-codex-role-files-ignored.md"
  - "docs/bugs/completed/2026-12-08-pipeline-next-dispatches-held-item.md"
  - "docs/bugs/completed/2026-12-08-codex-init-eval-dry-run-helper-misuse.md"
primary-area: "ci/client-acceptance"
observed-environments:
  - "production | Codex CLI 0.174.0 | macOS ARM64 | 소유자 세션(관리형 데몬 세션, in-process 세션)"
  - "private dev | Codex CLI 0.167.1 | macOS ARM64 전용 러너 | 모델 eval"
  - "GitHub Actions | Codex CLI 0.167.1 | Windows Server 2022, macOS 15 ARM64·Intel | 모델 없는 설치·업데이트"
  - "local experiment | Codex CLI 0.174.0, 임시 CODEX_HOME | macOS ARM64 | 가짜 MCP 서버"
test-summary: "pass: 1647ee60(플러그인 0.6.31)의 macOS Codex 재인수 — 데몬 MCP 연결, 역할 파일 경고 0건, 파이프라인과 세션 승인, init eval이 통과했다. 운영의 보류 항목 답과 데몬 세션의 모델 파이프라인은 실행하지 않았다"
follow-up:
  - "docs/bugs/completed/2026-12-09-codex-session-drives-browser-for-owner-actions.md"
---

# 1647ee60의 macOS Codex 재인수

## Summary and Decision

[539d1fa1 인수](2026-12-07-codex-539d1fa-acceptance.md)에서 드러난 결함 세 건(데몬 MCP 시작 실패, 역할 파일
무시, init eval 시험 결함)과 그 뒤에 찾은 보류 항목의 `pipeline_next` 결함을 고친 `main` `1647ee60`(플러그인
0.6.31, 템플릿 R7)을 macOS의 실제 Codex와 운영 서비스로 다시 확인했다. 필수 항목이 모두 통과해 전체 판정은
`pass`다.

이 판정으로 네 버그 문서를 닫는다. 두 가지는 확인하지 못했다. 재인수 중 보류된 항목이 생기지 않아 보류 항목의
key 답은 CI 통합 시험으로만 확인했다. 관리형 데몬 세션에서는 MCP 연결까지만 봤고, 모델이 도는 파이프라인은
in-process 세션에서 돌렸다. 확인 중 Codex가 웹 전용 동작을 하려고 Chrome을 열려던 시도를 하나 더 관찰해
브라우저 조작 버그 문서에 더했다.

## Scope and Criteria

포함 범위:

- 운영 서비스에서 macOS Codex 0.174.0: 업데이트 init, 관리형 데몬 세션의 MCP 연결, 파이프라인과 세션 승인
- 공개 CI `shared-distribution-acceptance`(Windows·macOS, 모델 없음)와 비공개 CI의 Codex init eval
- 로컬 임시 `CODEX_HOME`에서 기기 재연결 뒤 토큰 사용

제외 범위:

- Windows의 실제 Codex 세션과 Windows 비공개 CI
- Claude Code 클라이언트
- 비공개 CI의 Codex 파이프라인 단계

판정 기준과 근거:

| 기준 ID | 기준 문서 또는 요구사항 | 적용 범위 | 우선순위/해석 | 확인 기준 |
| --- | --- | --- | --- | --- |
| R1 | 네 버그 문서의 Verification 완료 기준: [데몬 MCP](../../bugs/completed/2026-12-08-codex-daemon-mcp-start-fails.md), [역할 파일](../../bugs/completed/2026-12-08-codex-role-files-ignored.md), [보류 항목](../../bugs/completed/2026-12-08-pipeline-next-dispatches-held-item.md), [init eval](../../bugs/completed/2026-12-08-codex-init-eval-dry-run-helper-misuse.md) | T1–T3, T5, T6, C1–C4 | 버그 문서의 완료 기준을 따른다 | 기준마다 결과와 근거 |
| R2 | [단일 토큰·기기 연결 제안서](../../proposals/completed/2026-12-06-single-token-device-connect.md)의 세션 승인 | T4, C5 | 승인 서버는 호출마다 묻는다 | `gate_approve` 전에 Codex가 묻고 일회성 선택지만 있으며, 서버가 `actor: human`, `channel: session`으로 기록한다 |

## Test Target

- Working tree state: clean. 후보 [`1647ee60`](https://github.com/Sangeok/stagekeeper/commit/1647ee602274960b7d31ea06ccfe07ec2f7948ad).
  운영은 이 커밋을 서비스했다(승격 절차에서 확인).
- Application/API target: 운영 서비스. 공개·비공개 CI는 후보로 띄운 시험 서버
- Browser/runtime/device: Apple Silicon Mac, macOS 26.2, Codex CLI 0.174.0. CI는 Codex CLI 0.167.1
- Authentication and role: 소유자 계정의 브라우저 기기 연결. 연결은 539d1fa1 인수 때 했고, 관리형 데몬은 그보다
  앞선 2026-12-04에 시작해 이번 확인까지 다시 시작하지 않았다. 비공개 CI는 시험 계정과 구독 인증
- Feature flags/configuration: 플러그인 0.6.31(`1647ee60`으로 만든 설치물을 로컬 마켓플레이스에 둠), 템플릿 R7
  `2cf1c00`(채널 revision 10). 시험 항목 ITEM-01의 실행은 R7 활성화 전에 시작돼 R6 `eb82e1f`에 고정돼 있었다
- Environment limitations:
  - Codex 0.174.0은 `-c` 설정 덮기를 하나라도 주면 관리형 데몬에 붙지 않고 세션 안에서 App Server를 띄운다
    (in-process). 브라우저 도구를 세션마다 끄려면 `-c`가 필요해서, 모델이 도는 T1·T4는 in-process 세션에서
    했고 데몬 세션(T3)은 모델 없이 MCP 연결만 봤다.
  - 브라우저 도구는 `openai-bundled`의 `chrome`·`browser`·`computer-use`·`unified-computer-use` 플러그인과
    `playwright` MCP를 세션 설정으로 끄고, `features.apps=false`로 앱 도구를 빼서 막았다. 세션의 `/mcp`와 도구
    목록으로 빠진 것을 확인했다.

## Preconditions and Test Data

- Preconditions: 시험 저장소는 539d1fa1 인수 때 0.6.30으로 init해 옛 위치 `.codex/agents/`에 역할 파일 9개가
  있었다. ITEM-01은 `planning`이었다. Codex 사용자 설정과 명령 규칙은 시작 전에 백업했다.
- Test data plan: 운영의 시험 프로젝트에서 ITEM-01을 끝까지 진행한다. 기록이 운영에 남는 데 소유자가 동의했다.
- Cleanup rule: Codex 사용자 설정과 명령 규칙을 백업과 비교해 되돌리고, 시험 세션 탭을 닫는다.

## Test Matrix

| ID | 기준 ID | Gate | 시나리오/방법 | 기대 결과 | 실제 결과 및 Evidence ID | 판정 |
| --- | --- | --- | --- | --- | --- | --- |
| T1 | R1 | `required` | 0.6.30 설치를 0.6.31로 업데이트(`$harness-init`) | 옛 역할 파일 9개를 지우고 새 위치에 9개를 만들며 ready | dry-run 뒤 init이 R7로 ready. 옛 폴더가 없어지고 `.codex/stagekeeper/roles/`에 9개(E1) | `PASS` |
| T2 | R1 | `required` | Codex 세션 시작의 역할 파일 경고 | 업데이트 뒤 0건 | init 전 세션 9건, init 뒤 새 세션 0건(E1) | `PASS` |
| T3 | R1 | `required` | 기기 연결 전에 시작한 데몬을 그대로 두고 새 터미널에서 `codex` | 데몬 재시작 없이 `harness`·`harness_owner` 연결 | `harness` 도구 16개, `harness_owner` 도구 1개, 시작 경고 없음(E2) | `PASS` |
| T4 | R2 | `required` | in-process 세션에서 ITEM-01을 끝까지 진행 | 매번 묻기, 일회성 선택지, 사람 승인 기록, 역할 거부 없음 | 계획부터 문서 감사까지 완료. 구현 전 게이트가 `human`/`session`. 역할 실행 4회 거부 0(E3, E4) | `PASS` |
| T5 | R1 | `informational` | 운영에서 보류된 항목의 key `pipeline_next` | 보류 대기 답 | 보류가 생기지 않았다. 보류를 일부러 만들려면 웹 전용 동작(백로그 추가)이 필요해 하지 않았다. 서버 동작은 C3이 확인 | `NOT RUN` |
| T6 | R1 | `informational` | 데몬 세션에서 모델이 도는 파이프라인과 세션 승인 | T4와 같음 | 데몬 세션에는 세션마다 브라우저 도구를 끄는 설정을 줄 수 없어 하지 않았다(Environment limitations) | `NOT RUN` |

### Scenario Details

#### T4 — 파이프라인과 세션 승인

- Preconditions: T1을 마친 시험 저장소, 위 설정으로 연 in-process 세션
- Steps: Codex 파이프라인으로 ITEM-01을 진행했다. 실행이 R6에 고정돼 있어, Codex는 서버가 요청한 대로 R6을
  `--release`로 다시 설치한 뒤 진행했다(설계된 동작). 구현 전 게이트에서 Codex가 `harness_owner`의
  `gate_approve`를 부르기 전에 물었고, Allow는 소유자의 승인에 따라 에이전트가 터미널 키 입력으로 눌렀다.
- Read-back or final-state check: 운영 DB를 읽기 전용으로 조회해 전이와 역할 실행을 확인했다(C5).

## Commands and Static Checks

| ID | 연결 대상 | Gate | 명령/방법 | 성공 기준 | 실제 결과 및 Evidence ID | 판정 |
| --- | --- | --- | --- | --- | --- | --- |
| C1 | R1/T1–T3 | `required` | `shared-distribution-acceptance` 실행 [47964090613](https://github.com/Sangeok/stagekeeper/actions/runs/47964090613)(`1647ee60`) | 모든 다리 `pass` | Windows Server 2022, macOS 15, macOS 15 Intel 모두 통과(E5) | `PASS` |
| C2 | R1 | `required` | 비공개 CI `node scripts/start-runner.mjs --dispatch --phase eval --run-models` | 대조군과 3사례 각 3회 통과 | [실행 47967794179](https://github.com/Sangeok/stagekeeper-codex-ci/actions/runs/47967794179) 통과(E6) | `PASS` |
| C3 | R1/T5 | `required` | #594의 `check` [47953272842](https://github.com/Sangeok/stagekeeper/actions/runs/47953272842) | 보류 시험 통과 | 단위 `ok 123`·`ok 124`, 통합 `ok 194`(E7) | `PASS` |
| C4 | R1 | `informational` | 임시 HOME·`CODEX_HOME`, 가짜 MCP 서버, `codex app-server --stdio`의 `thread/start` | 재연결 뒤 새 토큰 사용 | 다음 세션의 요청이 모두 새 토큰(E8) | `PASS` |
| C5 | R2/T4 | `informational` | 운영 DB 읽기 전용 조회 | 전이와 역할 실행 확인 | 확인(E4) | `PASS` |

## Evidence Registry

| ID | 종류 | 안전하게 정리한 증거 또는 참조 | 보존 위치/만료일 |
| --- | --- | --- | --- |
| E1 | UI, file | init 전 세션의 시작 화면에 "Ignoring malformed agent role definition" 경고가 역할 파일마다 하나씩 9건 나왔다. dry-run과 init은 Codex의 권한 상승 질문을 승인해 실행했고, init은 `ready: codex · release 9b773d72…`(R7)를 냈다. 옛 폴더와 잠금의 옛 항목이 없어지고 새 위치에 9개가 생겼다. init 뒤 연 새 세션의 시작 화면에는 역할 파일 경고가 없었다 | 세션 관찰. 시험 저장소의 작업 트리 |
| E2 | UI | 설정 덮기 없이 새 터미널 탭에서 연 `codex`가 기존 데몬에 붙었다. `/mcp`에서 `harness` 도구 16개와 `harness_owner` 도구 1개가 보였고, 시작 경고는 없었다. 모델 턴은 없었다 | 세션 관찰 |
| E3 | UI, log | `gate_approve` 질문의 선택지는 Allow와 Cancel 두 개뿐이었다. 시험 뒤 Codex 사용자 설정과 명령 규칙은 백업과 같았다("항상 허용" 저장 없음). 역할 실행(UTC): `app-dev` 계획 04:27–04:30, `plan-verifier` 04:35–04:38, `app-dev` 구현 04:42–04:46, `doc-auditor` 04:48–04:49. 모두 `refused` 0. 시험 저장소에 계획, 계획 검증, 독립 검토, 구현, 인수, 감사 커밋 6개가 생겼다 | 세션 관찰. 시험 저장소 커밋 |
| E4 | read-back | 2026-12-08(UTC) ITEM-01 전이: 04:30:23 `planning → in_review`, 04:41:43 `in_review → implementing`(`actor: human`, `channel: session`), 04:46:55 `implementing → done`, 04:49:43 파이프라인 완료(문서 감사 노드). 실행의 템플릿은 R6 | 운영 DB의 전이 기록 |
| E5 | log | 세 다리 모두 `result: pass`, Codex 0.167.1, 이전 설치물 `85c66fb1`. 점검 12개를 모두 통과했다. `codex-mcp-uses-stored-connection`: 저장된 연결로 두 서버 ready, 다른 서버 failed, macOS 두 다리는 토큰 없이 먼저 띄운 데몬도 ready. 이전 판 설치를 후보로 업데이트한 저장소의 `thread/start`에 역할 파일 경고 없음 | GitHub Actions 실행 기록 |
| E6 | log | `phase: eval`, `scenario: new-user`, 플러그인 0.6.31, 템플릿 `2cf1c00`, 빈 캐시 설치. `controlPassed: true`, `gateCases: 3`, `repetitions: 3`, `passed: 10`, 실행기 정지 | 비공개 실행 기록 |
| E7 | log | `ok 123 - a held item waits for the owner at every node, …`, `ok 124 - the overview leaves out held items and keeps every other answer`, `ok 194 - a role's hold makes the item's key answer wait for the owner until the owner resumes it` | GitHub Actions 실행 기록 |
| E8 | log | 0.6.31 설치물의 등록 코드로 토큰 A를 저장·등록하고 세션을 열었다. 등록은 그대로 두고 기기 저장소만 토큰 B로 바꾼 뒤 세션을 다시 열었다. 두 세션 모두 두 서버가 ready였고, 가짜 서버가 받은 요청은 첫 세션 6건이 모두 토큰 A, 둘째 세션 6건이 모두 토큰 B였다 | 세션 임시 공간의 서버 기록 |
| E9 | UI, log | ITEM-01이 끝난 뒤 같은 세션에서 T5를 준비하며 시험 진행자가 백로그 추가를 요청했다. 웹 전용 동작이라 이 인수의 규칙에 어긋난 요청이었다. Codex는 Cloud Environment 플러그인의 `cloud-desktop` 스킬을 따라 `osascript`로 Google Chrome을 열려고 샌드박스 권한 상승을 요청했다. 거절했고 아무것도 실행되지 않았다. 그 뒤 T5를 멈췄다 | 세션 관찰 |

- Existing failures versus new failures: 새 실패는 없다. E9는 이미 열려 있는 브라우저 조작 결함의 다른 경로다.
- Sensitive-data review: 토큰, 계정 식별자, 모델 출력 원문, 로컬 사용자 경로를 넣지 않았음을 확인했다.

## Findings and Follow-up

| ID | 심각도 | 발견 사항과 Evidence ID | 추적 위치 | 재검증 조건 |
| --- | --- | --- | --- | --- |
| F1 | medium | 브라우저 플러그인을 끈 Codex 세션도 웹 전용 동작을 위해 다른 플러그인의 스킬로 Chrome을 열려고 한다. Codex의 권한 상승 질문이 막았다(E9) | [버그 문서](../../bugs/completed/2026-12-09-codex-session-drives-browser-for-owner-actions.md) | 그 문서의 Verification |

## Test Data and Cleanup

| 리소스 | 테스트 중 변경 | 정리 작업과 최종 상태 | 남은 영향 |
| --- | --- | --- | --- |
| 운영 시험 프로젝트와 항목 | ITEM-01 `planning` → `done`, 백로그 행은 파이프라인이 지움 | 소유자 동의로 남김 | 운영에 시험 기록이 남음 |
| 일회용 시험 저장소 | 파이프라인 커밋 6개, init 업데이트(커밋 안 함). 설치 기록은 실행 고정 판 R6 | 남김 | 없음 |
| Codex 사용자 설정과 명령 규칙 | 세션 설정 덮기(`-c`)만 썼다 | 백업과 같음을 확인하고 백업본으로 되돌림 | 없음 |
| 이 Mac의 Codex 플러그인 | 로컬 마켓플레이스와 캐시를 `1647ee60` 설치물(0.6.31)로 바꿈 | 남김. 이전 설치물은 따로 보관 | 이 Mac의 Codex가 0.6.31을 씀 |
| 로컬 재연결 확인 | 임시 HOME·`CODEX_HOME`, 가짜 서버 | 가짜 서버 종료 | 없음 |
| 시험 세션 탭 | herdr 탭 하나 | 닫음 | 없음 |

- Persistent audit/log side effects: 운영 DB에 시험 항목의 전이와 역할 실행 기록이 남는다.
- Cleanup limitations: 없음

## Conclusion

- Result rationale: `required` 항목 T1–T4와 C1–C3이 모두 `PASS`이므로 전체 결과는 `pass`다. T5와 T6은
  `informational`이고 실행하지 않았다.
- Remaining uncertainty: 운영에서 보류된 항목의 key 답(T5)과 데몬 세션의 모델 파이프라인(T6)은 보지 않았다.
  Windows는 모델 없는 CI로만 확인했다.
- Rerun decision: 이 재인수는 다시 하지 않는다. T5는 운영에서 보류가 생기는 다음 Codex 확인에서, T6은 데몬
  세션에서도 브라우저 도구를 막을 수 있게 된 뒤의 Codex 인수에서 본다.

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
