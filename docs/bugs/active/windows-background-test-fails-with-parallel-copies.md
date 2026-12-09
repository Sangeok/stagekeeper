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
  - "docs/proposals/active/windows-process-identity.md"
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
드물게 실패했지만, 그 원인 가운데 guard 생성 `EPERM`(#404), 재사용된 프로세스 번호(#408), 상태 파일 교체 `EPERM`(#550)은
고쳐졌고 2026-12-04 이후 `windows-role-runtime`의 `dev` push 실행은 모두 통과했다. 남은 것은 시험 정리 단계가 기록된
프로세스 번호만 보고 신호를 보내는 문제와, 원인을 밝히지 못한 실패들이다. #412에서 옮긴 기록이다.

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
- Result: 위 표와 같다. 실행 `44882810826`은 200번 중 36번 실패했고 33번에 증거가 붙었다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 병렬 실행 증거 | 실행 `44882810826` | 실패 33건 중 10건에서 다른 시험의 정리 단계가 이 시험의 프로세스에 신호를 보냈다 |
| 정리 단계 | `plugin/bin/harness-background.test.mjs:200-201` | 기록한 번호가 살아 있는지만 보고(`alive`, `:100`) 신호를 보낸다. 그 번호가 아직 자기 프로세스인지는 보지 않는다 |
| 번호 재사용 | #412 | Windows는 끝난 프로세스의 번호를 수 초 안에 새 프로세스에 준다(약 5,000개 중 70~90%) |
| 고쳐진 원인 | #404, #408, #550 | guard 생성 `EPERM`, 재사용된 번호의 `--release` 거절, 상태 파일 교체 `EPERM` |
| 실패 증거 출력 | #544 | 대기가 시간 초과로 실패하면 실행기 기록과 상태를 출력한다(#412 "다음" 2번) |
| 한 벌 CI 결과 | `windows-role-runtime` `dev` push 실행 | 2026-12-04 이후 37번 통과, 실패 0번 |

## Cause

- Cause: 아직 확정 전. 정리 단계가 번호로 신호를 보내는 것은 확인했지만, 그 신호가 각 실패를 일으켰는지는 추적하지 않았다.
- Introduced: 정리 단계의 번호 기반 신호는 `32bb2b35`(2026-10-21)부터 있다.
- Why it was missed: 한 벌씩 돌면 번호를 다른 시험이 받을 일이 없어 이 경로가 드러나지 않는다.

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | 다른 시험의 정리 단계가 재사용된 번호의 프로세스를 끝낸다 | 실패 33건 중 10건에서 신호가 기록됨 | 정리 단계가 자기 자식 핸들만 끝내게 고친 뒤 병렬 실행을 반복한다 | likely |
| H2 | 시작 시각을 읽지 못하면 끝난 실행기가 살아 있는 것으로 남는다 | 한 건: 번호를 `conhost`가 가졌고 `Get-Process`가 시작 시각을 돌려주지 않았다 | 병렬 실행 반복에서 같은 경우를 센다 | unverified |
| H3 | `claude-failed`(6건), 멈춤 알림 시간 초과(4건), 파일 시스템 밖의 `corrupt-state`(2건), 그 밖의 release 거절(4건)도 H1에서 나온다 | 같은 실행에서 함께 관찰됨 | H1을 고친 뒤 이 실패들이 남는지 본다 | unverified |

## Fix

- Approach: 정리 단계가 자기가 띄운 자식의 핸들만 끝내게 한다(#412 "다음" 1번). 그 뒤 병렬 실행을 반복해 남는 실패를 본다("다음" 3번).
- Alternatives: 시험마다 번호와 시작 시각을 함께 기록해 확인하는 방법도 있지만, 시작 시각을 읽지 못하는 경우(H2)가 있어 핸들이 더 확실하다.
- Affected files: `plugin/bin/harness-background.test.mjs`
- Out of scope: 실행기의 자동 정리(`docs/proposals/active/windows-process-identity.md` 2단계). 병렬 실행을 반복한 결과로 정한다.
- Design change: 없음

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 정리 단계가 다른 시험의 프로세스에 신호를 보내지 않는다 | 병렬 실행 증거에서 다른 시험 정리 단계의 신호를 센다 | Not verified yet | |
| 두세 벌 동시 실행의 실패가 줄거나 남은 실패의 원인이 설명된다 | #405 방식의 병렬 실행 반복 | Not verified yet | |

- Regression test: 아직 정하지 않았다. 병렬 실행은 실험용이라 CI에 넣지 않는다.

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
