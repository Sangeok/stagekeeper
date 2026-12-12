---
status: "active"
stage: "investigating"
resolution: null
severity: "low"
created-at: "2026-12-09"
completed-at: null
found-in: "harness/background-liveness-diagnosis `16e66e0f` (2026-11-21)"
owners: ["user:Sangeok"]
related:
  - "https://github.com/Sangeok/stagekeeper/issues/412"
  - "https://github.com/Sangeok/stagekeeper/issues/533"
  - "https://github.com/Sangeok/stagekeeper/pull/666"
  - "docs/proposals/active/windows-process-identity.md"
  - "docs/bugs/active/windows-restart-locked-after-runner-exit.md"
primary-area: "plugin/background-runner-tests"
observed-environments:
  - "CI | GitHub Actions windows-2022 | Node | harness-background.test.mjs 여러 벌 동시 실행"
fixed-by: []
conclusion-summary: null
follow-up: []
---

# Windows에서 harness-background 시험을 여러 벌 동시에 돌리면 실패한다

## Summary

`windows-2022`에서 `plugin/bin/harness-background.test.mjs`를 여러 벌 동시에 돌리면 실패한다. 한 벌씩 도는 CI에서도
드물게 실패했지만, 그 원인 가운데 guard 생성 `EPERM`(#404), 생성 시각으로 구분할 수 있는 번호의 수동 해제 거절(#408), 상태 파일 교체 `EPERM`(#550)은
고쳐졌다. 이번 변경은 시험 정리 중 기록된 번호로 다른 프로세스를 끝내는 문제를 다룬다.
모든 과거 실패를 같은 원인으로 설명할 수는 없다. 병렬 실험에서 발견한
[종료 확인 뒤 재시작 거절](./windows-restart-locked-after-runner-exit.md)은 별도로 추적한다.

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

- Cause: 아직 확정 전. 정리 단계가 번호로 신호를 보내는 것은 확인했지만, 그 신호가 각 실패를 일으켰는지는 추적하지 않았다.
- Introduced: 정리 단계의 번호 기반 신호는 `32bb2b35`(2026-10-21)부터 있다.
- Why it was missed: 한 벌씩 돌면 번호를 다른 시험이 받을 일이 없어 이 경로가 드러나지 않는다.

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | 다른 시험의 정리 단계가 재사용된 번호의 프로세스를 끝낸다 | CLI 5건에서 신호 후 약 10~22ms에 출력 없이 종료됐고, 실행기 2건에서 신호 직후 진행이 끊겼다 | 정리 단계가 자기 자식 핸들만 끝내게 고친 뒤 병렬 실행을 반복한다 | likely |
| H2 | 시작 시각을 읽지 못하면 끝난 실행기가 살아 있는 것으로 남는다 | 한 건: 번호를 `conhost`가 가졌고 `Get-Process`가 시작 시각을 돌려주지 않았다 | 병렬 실행 반복에서 같은 경우를 센다 | unverified |
| H3 | `claude-failed`(6건), 멈춤 알림 시간 초과(4건), 파일 시스템 밖의 `corrupt-state`(2건), 그 밖의 release 거절(4건)도 H1에서 나온다 | 같은 실행에서 함께 관찰됨 | H1을 고친 뒤 이 실패들이 남는지 본다 | unverified |

## Fix

- 시험 종료 시 정상 중지를 요청한다. 분리된 실행기와 모의 Claude는 자신을 시작한 시험의
  고유한 임시 파일을 관찰하고 그 파일이 사라지면 스스로 종료한다. 비정상 종료를 재현할 때도
  같은 방법으로 현재 실행만 종료한다. 다음 시작에서는 새 파일을 사용한다.
- 실행기와 모의 Claude는 시험의 직접 자식이 아니어서 시험 코드에 자식 핸들이 없다.
  상태 파일이나 실행 기록의 PID는 진단과 생존 조회에만 쓰고 종료 신호의 대상으로 쓰지 않는다.
- Affected files: `plugin/bin/harness-background.test.mjs`
- Out of scope: 실행기의 자동 정리(`docs/proposals/active/windows-process-identity.md` 2단계). 병렬 실행을 반복한 결과로 정한다.
- Design change: 없음

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 정리 단계가 다른 시험의 프로세스를 끝내지 않는다 | 두 별도 프로세스의 PID를 이전 실행기와 클라이언트 기록에 넣고 정리 후 IPC 응답을 확인한다 | macOS 통과 | 수정 전에는 두 프로세스가 SIGTERM으로 종료됐다. 수정 후 둘 다 응답했다 |
| 두세 벌 동시 실행의 실패가 줄거나 남은 실패의 원인이 설명된다 | #405 방식의 병렬 실행 반복 | Not verified yet | |

- 회귀 시험은 `plugin/bin/harness-background.test.mjs`의 “leaves a different process alive”다.
  두 멈춤 알림 시험은 시작 결과부터 확인해 시작 실패가 알림 시간 초과로 기록되지 않게 했다.
- 커밋 `43b436e9`에서 macOS로 두 벌과 세 벌을 각각 동시에 실행했다. 다섯 번 모두 47개가
  통과하고 OS 전용 항목 3개를 건너뛰었다. 같은 파일의 “keeps both other runner sessions active”는
  세 실행기를 동시에 띄운 뒤 이전 기록에 다른 실행기의 번호를 넣는다. 하나씩 정리할 때마다
  남은 실행기의 세션·PID와 후속 생존 보고를 확인한다. 변경 전에는 첫 정리 뒤 다른 실행기가
  `running: false`를 반환했다. Windows에서 여러 벌을 장기간 반복하는 실험은 별도다.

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
