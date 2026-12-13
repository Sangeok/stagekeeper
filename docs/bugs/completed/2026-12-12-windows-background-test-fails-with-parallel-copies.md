---
status: "completed"
stage: null
resolution: "fixed"
severity: "low"
created-at: "2026-12-09"
completed-at: "2026-12-12"
found-in: "harness/background-liveness-diagnosis `16e66e0f` (2026-11-21)"
owners: ["user:Sangeok"]
related:
  - "docs/test-reports/completed/2026-12-12-windows-background-cleanup-regression-r2.md"
  - "docs/test-reports/completed/2026-12-12-windows-background-cleanup-regression.md"
  - "docs/test-reports/completed/2026-12-12-background-and-doc-audit-regression.md"
  - "https://github.com/Sangeok/stagekeeper/pull/667"
  - "https://github.com/Sangeok/stagekeeper/pull/668"
  - "https://github.com/Sangeok/stagekeeper/issues/412"
  - "https://github.com/Sangeok/stagekeeper/issues/533"
  - "https://github.com/Sangeok/stagekeeper/pull/666"
  - "docs/proposals/active/windows-process-identity.md"
  - "docs/bugs/completed/2026-12-12-windows-restart-locked-after-runner-exit.md"
primary-area: "plugin/background-runner-tests"
observed-environments:
  - "CI | GitHub Actions windows-2022 | Node | harness-background.test.mjs 여러 벌 동시 실행"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/666"
  - "https://github.com/Sangeok/stagekeeper/pull/667"
  - "https://github.com/Sangeok/stagekeeper/pull/668"
conclusion-summary: "종료된 PID와 HTTP 연결을 시험별로 분리한 뒤 Windows에서 한 벌과 두세 벌을 합쳐 240회 모두 통과했다."
follow-up: []
---

# Windows에서 harness-background 시험을 여러 벌 동시에 돌리면 실패한다

## Summary

`windows-2022`에서 `plugin/bin/harness-background.test.mjs`를 여러 벌 동시에 돌리면 실패한다. 한 벌씩 도는 CI에서도
드물게 실패했지만, 그 원인 가운데 guard 생성 `EPERM`(#404), 생성 시각으로 구분할 수 있는 번호의 수동 해제 거절(#408), 상태 파일 교체 `EPERM`(#550)은
고쳐졌다. 이번 변경은 시험 정리 중 기록된 번호로 다른 프로세스를 끝내는 문제를 다룬다.
모든 과거 실패를 같은 원인으로 설명할 수는 없다. 병렬 실험에서 발견한
[종료 확인 뒤 재시작 거절](./2026-12-12-windows-restart-locked-after-runner-exit.md)은 별도 결함으로 수정했다.

## Symptom

- Expected: 시험은 같은 머신에서 다른 시험과 함께 돌아도 자기 결과만으로 통과하거나 실패한다.
- Actual: 동시에 도는 벌 수에 따라 실패가 늘었다(#412의 표).

  | 동시에 도는 벌 수 | 실패한 실행 |
  | --- | --- |
  | 1 | 300번 중 0번 |
  | 2 | 약 8% (80번 중 6번, 7번) |
  | 3 | 약 18~24% (120번 중 22번, 29번) |

- Impact: CI는 이 파일을 한 벌씩 돌리므로 이 조건은 CI에서 생기지 않는다. 드문 실패를 자주 일으켜 원인을 찾는
  실험(#405)에서 생긴다. 다만 같은 원인이 한 벌 실행의 드문 실패에도 섞였을 수 있다.
- Severity: `low`. 제품 동작이 아니라 시험의 격리 문제이고, 막는 검증은 실험용 병렬 실행뿐이다.

## Reproduction

- Preconditions: `windows-2022` 러너.
- Steps: #405의 임시 워크플로처럼 `node --test plugin/bin/harness-background.test.mjs`를 두세 벌 동시에 반복한다.
- Result: 실행 `44882810826`에서 파일 실행 200회 중 36회가 실패했다. 하위 시험 실패는 38건이고
  그중 33건에 상세 기록이 있다. 파일 실행 32회에서 나온 기록이며 한 번에 하위 시험 두 개가 실패한 경우가 있다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 병렬 실행 증거 | [실행 44882810826](https://github.com/Sangeok/stagekeeper/actions/runs/44882810826), `16e66e0f`의 `.github/tmp/stress.mjs:91-96` | 상세 기록 33건 중 10건에서 다른 시험이 종료를 요청한 PID와 일치했다. 이 중 7건은 시각과 실패 양상이 맞고 2건은 순서가 모호하며 1건은 다른 프로세스였다 |
| 정리 단계 | `plugin/bin/harness-background.test.mjs:200-201` | 기록한 번호가 살아 있는지만 보고(`alive`, `:100`) 신호를 보낸다. 그 번호가 아직 자기 프로세스인지는 보지 않는다 |
| 번호 재사용 | #412 | Windows는 끝난 프로세스의 번호를 수 초 안에 새 프로세스에 준다(약 5,000개 중 70~90%) |
| 고쳐진 원인 | #404, #408, #550 | guard 생성 `EPERM`, 재사용된 번호의 `--release` 거절, 상태 파일 교체 `EPERM` |
| 실패 증거 출력 | #544 | 대기가 시간 초과로 실패하면 실행기 기록과 상태를 출력한다(#412 "다음" 2번) |
| 한 벌 CI 결과 | `windows-role-runtime`의 `dev` push 실행 `47354653797`부터 `48932450256`까지 | #550 병합 후 100회 모두 최종 통과했다. 같은 파일을 여러 벌 실행한 결과는 아니다 |

## Cause

- Cause: 재사용된 번호로 다른 프로세스에 신호를 보내는 문제를 대조 실험으로 확인했다.
  병합 뒤에도 남은 실패 중에는 종료 알림이나 실행기 종료보다 먼저 시험이 끝나는 경우가 있다.
  과거의 개별 실패와 원인을 일대일로 연결할 수는 없다.
- Introduced: 정리 단계의 번호 기반 신호는 `32bb2b35`(2026-10-21)부터 있다.
- Why it was missed: 한 벌씩 돌면 번호를 다른 시험이 받을 일이 없어 이 경로가 드러나지 않는다.

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | 다른 시험의 정리 단계가 재사용된 번호의 프로세스를 끝낸다 | CLI 5건에서 신호 후 약 10~22ms에 출력 없이 종료됐고, 실행기 2건에서 신호 직후 진행이 끊겼다 | 기록된 번호로 다른 실행기를 가리키고 정리 후 세션·생존 보고를 확인했다. 개별 과거 실패와의 연결은 추정이다 | likely |
| H2 | 시작 시각을 읽지 못하면 끝난 실행기가 살아 있는 것으로 남는다 | 한 건: 번호를 `conhost`가 가졌고 `Get-Process`가 시작 시각을 돌려주지 않았다 | 병렬 실행 반복에서 같은 경우를 센다 | unverified |
| H3 | `claude-failed`(6건), 멈춤 알림 시간 초과(4건), 파일 시스템 밖의 `corrupt-state`(2건), 그 밖의 release 거절(4건)도 H1에서 나온다 | 같은 실행에서 함께 관찰됨 | 번호로 종료하는 코드를 제거한 뒤에도 미정산 잠금 해제 실패를 관찰했다. 과거 건은 원인 미확정이다 | unverified |

### 병합 뒤 확인한 종료 순서

- `plugin/bin/harness-background.mjs`의 `finish`는 상태를 `stopped`로 저장하고 잠금을
  지운 뒤 보호 구간을 빠져나와 알림을 기록한다. 자격 증명을 받지 못한 경우의 시험은 앞의 두 조건만
  기다렸다. 모의 알림 기록만 500ms 늦추자 오류 알림을 검사하는 단언이 실패했다.
- 잠금이 사라진 시점에도 실행기는 폴더를 쓴다. [추가 실험](https://github.com/Sangeok/stagekeeper/actions/runs/48963192473/job/150596919266)에서
  로그인 시작 시험의 실패 5건은 모두 정리 훅의 `rmdir`에서 발생한 `ENOTEMPTY`였다.
  잠금을 지운 직후 실행기를 700ms 멈추고 정리 시작 시점을 관찰하니 로그인 시작·변경 대기·중단된
  작업의 세 시험 모두 실행기가 보호 구간을 벗어나기 전에 폴더 삭제를 시작했다.
  원래 실패한 모든 회차에 파일 오류 코드나 단언 위치가 남아 있지는 않다.

### 미정산 잠금 해제

2026-12-12에 [별도 Windows 실행](https://github.com/Sangeok/stagekeeper/actions/runs/48968640074/job/150614128043)에서
`holds an unconfirmed child settlement until the owner releases it`을 세 벌씩 총 144회 실행했다.
시험 복사본에서 해제 명령의 생존 조회 결과와 반환 코드만 수집했다. 조회 결과를 바꾸지 않았다.

- 143회는 해제 전 조회, 다른 세션의 해제 거부, 소유자의 해제를 차례로 통과했다.
- 11회차 셋째 실행에서는 최초 해제 전 조회가 `release-check` 대신 `still-running`을 반환했다.
  시험이 자식의 종료를 확인한 뒤 해제 명령이 조회했을 때 실행기 번호는 두 번 모두 비어 있었고,
  자식 번호는 두 번 모두 사용 중이었다. 번호 재사용이 확인돼 제외된 프로세스라면 두 번째 생존 조회를 하지 않는다.
  생성 시각 조회가 실패했는지, 기록 시각과의 차이가 허용 오차 이내였는지는 수집하지 않았다.
- 로컬 CLI 대조에서 첫 검사 뒤 실행기 또는 자식 번호만 사용 중으로 바꾸면 최종 해제도
  `still-running`으로 거부됐다. 두 번호가 계속 비어 있으면 해제됐다.
  Windows 전체 파일 반복에서 실패한 각 회차의 생존 조회를 이 대조로 대신할 수는 없다.

실제 사용 중 해제 거부를 다시 조사한다면 `replacedProcesses`가 생성 시각을 받았는지와 2초 허용 오차를 넘었는지를
구분해 기록한다. 번호가 사용 중이라는 이유만으로 새 프로세스라고 판단해 잠금을 지우지 않는다.

### 소유자 해제와 로그인 시작의 대조

[2026-12-12의 추가 실험](https://github.com/Sangeok/stagekeeper/actions/runs/48974944595)에서 두 시험을
한 파일로 실행했다. Windows 2022 러너 네 대에서 세 벌씩 20회차를 실행했다. 모의 자격 증명 요청
240건 모두 HTTP 200을 반환했다. [미정산 시험 한 건](https://github.com/Sangeok/stagekeeper/actions/runs/48974944595/job/150634117276)에서는
실행기 PID가 첫 조회에서 비어 있었고 자식 PID는 사용 중이었다. 다음 실행기 조회는 사용 중이었다.
종료가 확인된 번호가 다시 쓰이는 상황에서 보호 동작을 거부로 판정한 경우다.

로컬 대조에서 자식 종료 확인 후 같은 번호를 사용 중으로 돌려주자 기존 `release-check` 단언이
실패했다. 로그인 시작 시험에서는 재사용한 HTTP 연결에서 자격 증명을 요청할 때만 연결을 끊자
`busy` 대신 `runner-credential`이 반환됐다. 실제 이전 Windows 실패의 네트워크 원인은 확정할 수 없다.

## Fix

- 시험 종료 시 정상 중지를 요청한다. 분리된 실행기와 모의 Claude는 자신을 시작한 시험의
  고유한 임시 파일을 관찰하고 그 파일이 사라지면 스스로 종료한다. 비정상 종료를 재현할 때도
  같은 방법으로 현재 실행만 종료한다. 다음 시작에서는 새 파일을 사용한다.
- 실행기와 모의 Claude는 시험의 직접 자식이 아니어서 시험 코드에 자식 핸들이 없다.
  상태 파일이나 실행 기록의 PID는 진단과 생존 조회에만 쓰고 종료 신호의 대상으로 쓰지 않는다.
- [PR #667](https://github.com/Sangeok/stagekeeper/pull/667)에서는 각 시험이 만든 로컬 연결로
  실행기와 모의 클라이언트가 종료됐는지 확인한 뒤 임시 폴더를 지운다. 비정상 종료를 재현하는
  훅은 정상 정리로 사라진 잠금을 다시 읽다 실패하지 않게 했다. 오류 알림까지 기다리되
  30초 제한과 기존 단언은 유지한다.
- [PR #668](https://github.com/Sangeok/stagekeeper/pull/668)은 미정산 시험에서 실제 실행기와
  자식의 종료를 먼저 확인한다. 이후 Windows에서는 두 PID의 생존 조회만 종료 상태로 고정한다.
  자식이 살아 있거나 권한 오류로 확인할 수 없을 때 소유자의 해제도 거부하고 잠금을 보존하는
  대조를 추가했다. 실제 실행기와 다른 살아 있는 프로세스로 하는 기존 해제 시험은 유지한다.
  로그인 거절 시험의 모의 서버는 HTTP 연결을 재사용하지 않는다. 자격 증명 응답이 끊긴 별도
  시험에서는 시작 요청과 잠금이 모두 없음을 확인한다.
- Affected files: `plugin/bin/harness-background.test.mjs`
- Out of scope: 실행기의 자동 정리(`docs/proposals/active/windows-process-identity.md` 2단계).
  생존 여부가 불확실한 실행기의 잠금은 보존한다.
- Design change: 없음

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 정리 단계가 다른 시험의 프로세스를 끝내지 않는다 | 두 별도 프로세스의 PID를 이전 실행기와 클라이언트 기록에 넣고 정리 후 IPC 응답을 확인한다 | macOS와 [Windows](https://github.com/Sangeok/stagekeeper/actions/runs/48963192581/job/150596942282) 통과 | 수정 전에는 두 프로세스가 SIGTERM으로 종료됐다. 수정 후 둘 다 응답했다 |
| 두세 벌 동시 실행의 실패가 줄거나 남은 실패의 원인이 설명된다 | #405 방식의 병렬 실행 반복 | 36/200회에서 7/200회, 4/200회, 0/200회로 감소 | [최종 보고서](../../test-reports/completed/2026-12-12-windows-background-cleanup-regression-r2.md) |

- 회귀 시험은 `plugin/bin/harness-background.test.mjs`의 “leaves a different process alive”다.
  두 멈춤 알림 시험은 시작 결과부터 확인해 시작 실패가 알림 시간 초과로 기록되지 않게 했다.
- 커밋 `43b436e9`에서 macOS로 두 벌과 세 벌을 각각 동시에 실행했다. 다섯 번 모두 47개가
  통과하고 OS 전용 항목 3개를 건너뛰었다. 같은 파일의 “keeps both other runner sessions active”는
  세 실행기를 동시에 띄운 뒤 이전 기록에 다른 실행기의 번호를 넣는다. 하나씩 정리할 때마다
  남은 실행기의 세션·PID와 후속 생존 보고를 확인한다. 변경 전에는 첫 정리 뒤 다른 실행기가
  `running: false`를 반환했다.
- `8f6722e0`에서 한 벌 1/40, 두 벌 3/80, 세 벌 4/120회 실패했다. 과거 실험과 코드·실행 시점이 달라
  차이 전체를 정리 방식 변경의 효과로 볼 수 없다. [정리 순서 수정 후 재검증](../../test-reports/completed/2026-12-12-windows-background-cleanup-regression.md)은 별도로 집계한다.

시험 종료 순서를 고친 `589ff1f6`에서 한 벌 0/40회, 두 벌 2/80회,
세 벌 2/120회 실패했다. 폴더 정리와 알림 기록의 실패는 관찰하지 않았다.
미정산 잠금 해제 3건과 로그인 시 `busy` 대신 `runner-credential`이 관찰된 1건이 남았다.

[후속 시험 변경](../../test-reports/completed/2026-12-12-windows-background-cleanup-regression-r2.md)에서
한 벌 40회, 두 벌 80회, 세 벌 120회 모두 통과했다. [병합 뒤 Windows 기본 검사](https://github.com/Sangeok/stagekeeper/actions/runs/48979118588/job/150647419162)에서도
백그라운드 시험 단계가 통과했다.

## Resolution

PR #666, #667, #668이 dev에 병합됐다. 다른 시험의 프로세스를 종료하는 경로를 제거했고
반복 실험에서 두 종료 순서의 경합과 미정산 해제, 로그인 시작의 실패는 다시 발생하지 않았다.
시험의 격리 문제를 닫는다. 기존의 생성 시각 허용 오차와 읽기 실패 시 보존 규칙은 바꾸지 않는다.
다른 프로세스인지 확인할 수 없는 경우 자동으로 잠금을 지우는 동작은 도입하지 않았다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
