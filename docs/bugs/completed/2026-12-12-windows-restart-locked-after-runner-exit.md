---
status: "completed"
stage: null
resolution: "fixed"
severity: "medium"
created-at: "2026-12-12"
completed-at: "2026-12-12"
found-in: "16e66e0f (Windows CI), 6236832e (격리 재현)"
owners: []
related:
  - "docs/test-reports/completed/2026-12-12-background-and-doc-audit-regression.md"
  - "docs/bugs/completed/2026-12-12-windows-background-test-fails-with-parallel-copies.md"
  - "docs/proposals/active/windows-process-identity.md"
  - "https://github.com/Sangeok/stagekeeper/actions/runs/44882810826/job/136781595445"
primary-area: "plugin/background-runner"
observed-environments:
  - "GitHub Actions windows-2022 | Node 22 | 실행기 비정상 종료 뒤 재시작"
  - "로컬 macOS | Node 26 | 실제 시작 명령과 PID 생존 응답 대역"
fixed-by: ["https://github.com/Sangeok/stagekeeper/pull/666"]
conclusion-summary: "Windows 재시작 도중 다른 프로세스가 종료된 실행기나 자식의 PID를 받아도 같은 세션의 종료 증거로 한 번만 시작한다."
follow-up: []
---

# 종료를 확인한 Windows 실행기를 다시 시작할 때 locked로 거부된다

## Summary

Claude 상주 실행기가 종료된 뒤 다시 시작할 때, 첫 검사와 마지막 검사 사이에 다른 프로세스가
종료된 실행기의 번호를 받으면 마지막 검사가 새 프로세스를 기존 실행기로 오인한다.
[병렬 시험 조사](./2026-12-12-windows-background-test-fails-with-parallel-copies.md)에서 발견했다.
다른 시험이 종료 신호를 보낼 필요 없이 이 검사 순서만으로 재현된다.

## Symptom

- 기존 실행기와 자식이 모두 끝나고 동일한 잠금만 남았다면 다음 시작에서 새 세션을 만들 수 있어야 한다.
  기준은 `plugin/bin/harness-background.test.mjs`의 “clears a runner that died mid-run on the next start and on a stop”이다.
- 재시작이 `locked`로 거부된다. 첫 번째 세션의 잠금이 남고 서버에 두 번째 시작 요청도 가지 않는다.
- 다른 프로세스가 번호를 사용하는 동안 재시작이 막힌다. 병렬 실험에서 확인한 사례는 한 건이며
  운영 환경의 발생 빈도는 확인하지 못했다. 심각도는 medium으로 분류했다.

## Reproduction

1. 격리된 체크아웃에 Claude 상주 실행기의 활성 잠금과 일치하는 정책을 둔다.
   poller와 자식에 서로 다른 PID와 nonce를 기록한다. 미정산 상태나 중지 요청은 두지 않는다.
2. 로컬 서버 대역과 테스트용 Claude를 연결해 실제 `harness-background.mjs --start`를 실행한다.
   최초 잠금 검사에서 기록된 모든 PID의 생존 조회가 `ESRCH`를 반환하게 한다.
3. 인증 확인 중에 한 PID만 사용 중으로 바꾼다. 잠금과 정책 파일은 그대로 둔다.
   이때 PID 대역은 시험이 소유한 프로세스의 생존 조회에만 적용한다.
4. 마지막 검사에서 거부 코드, 서버 시작 요청 수, 잠금의 세션 ID를 확인한다.
   poller 번호가 재사용되는 경우와 자식 번호가 재사용되는 경우를 각각 실행한다.

## Evidence

[Windows 원본 로그](https://github.com/Sangeok/stagekeeper/actions/runs/44882810826/job/136781595445)의
`evidence windows-2022 x3 1`, 3라운드 3번째 실행을 기준으로 했다. 아래는 2026-11-21 UTC이며
테스트의 상대 시각은 해당 테스트의 시작 시각에 더했다.

| 시각 | 관찰 |
| --- | --- |
| 08:07:31.772 | 시험이 기존 실행기 PID 6636과 자식을 종료하고 모두 사라진 것을 확인했다. |
| 08:07:31.775 전후 | 두 번째 시작 명령이 실행됐다. |
| 08:07:32.289~32.303 | 두 번째 템플릿과 프로젝트 조회에 성공했다. 초기 잠금 검사를 통과한 뒤 도달하는 경로다. |
| 08:07:32.761 | 다른 체크아웃의 PowerShell이 PID 6636을 받았다. 프로세스 목록의 시작 시각과 실행 경로로 확인했다. |
| 08:07:32.788 | 약 27ms 뒤 `start refused: locked`가 남았다. 두 번째 Claude 확인 프로세스가 기록됐고 두 번째 서버 시작 요청은 없었다. |

`16e66e0f`의 `plugin/bin/harness-background.mjs:327-340,355-374`와
`6236832e`의 같은 파일 328~341, 364~385행에서 검사 순서가 같다.

### 재시작 명령 대조 실험

2026-12-12에 macOS에서 `6236832e`의 원본과 두 실험본으로 각각 같은 27개 조건을 실행했다.
실제 CLI, 파일 잠금과 로컬 HTTP 서버를 사용했다. Claude와 Windows PID 생존 응답은 대역이었다.
성공 사례는 새 세션 ID와 서버 시작 요청 수를 확인한 뒤 `--stop`으로 정리했다.
거절 사례는 서버 시작 요청이 0건이고 기존 파일이 유지되는지 확인했다.

| 조건 | 원본 | 적용 범위를 좁힌 실험본 |
| --- | --- | --- |
| 처음에는 모두 종료됐지만 마지막 검사에서 poller 또는 자식 한 개의 PID가 사용 중 | `locked`, 시작 0회 | 두 경우 모두 새 세션 시작 1회 |
| 같은 순서에서 Windows 생성 시각 조회 결과가 없음 | `locked` | 최초 종료 확인과 동일한 파일 상태에 근거해 시작 1회 |
| 두 검사 모두 모든 PID가 없음 | 시작 1회 | 시작 1회 |
| 처음부터 PID가 살아 있거나 생존 조회가 권한 오류로 끝남 | 잠금 보존 | 잠금 보존 |
| 시작 준비 중 주인·poller nonce·자식 nonce·실행 상태·정책·중지 요청 중 하나가 바뀌고 PID가 계속 없음 | 여섯 조건에서 변경된 상태를 지우고 시작 | 여섯 조건에서 잠금 보존 |
| Codex 또는 미정산 잠금 | `held` | `held` |

첫 실험본은 마지막 생존 조회가 `EPERM`인 경우에도 시작했고, poller가 등록되지 않은 경우의 기존
동작도 바꿨다. 두 번째 실험본은 `EPERM`을 불명으로 처리해 잠금을 유지했고, poller가 등록되지
않았다면 기존 경로를 따랐다. Windows 전용 예외를 끈 대조군에서도 마지막 PID가 사용 중이면 거부했다.
두 번째 실험본에서 `node --test plugin/runtime/local-session.test.mjs` 17건이 통과했다.

## Cause

`startChecks`는 이전 잠금이 있었는지 불리언 값만 전달한다. 마지막 검사에서 `staleResident`가
기록된 PID를 다시 조회한다. 이전 실행기의 종료를 이미 확인했어도 그 번호가 다시 살아 있으면
`occupied`가 시작을 거절한다. 이때 같은 잠금을 다시 읽었는지 비교할 정보도 남아 있지 않다.

첫 검사 결과를 불리언으로 전달하는 코드는 `603cb1008`, 마지막 재검사에서 `occupied`를 호출하는
코드는 `8a235429b`에서 확인할 수 있다. 기존 시험은 종료를 기다린 뒤 재시작하지만 두 검사 사이의
번호 재사용 시점은 통제하지 않았다.

### 생성 시각만으로 판단할 때의 한계

원본 실험은 잠금 출력의 뒷부분을 잘라서 poller 등록 시각이 남아 있지 않다.
`16e66e0f`의 같은 파일 384~387, 601~609, 682행에 따르면 등록은 시작 상태를 쓴
08:07:30.526과 실행기 시작 로그를 쓴 08:07:30.950 사이에 일어났다.
새 프로세스 생성까지의 간격은 약 1.811~2.235초다.
`plugin/runtime/local-session.mjs:136-160`의 `replacedProcesses`에 Windows 생성 시각을 주입하면
차이가 2,000ms일 때는 살아 있다고 보며 2,001ms에서는 교체를 감지한다.
현재의 2초 허용 오차를 그대로 적용해 이 사례를 구별할 수 있었는지는 확정할 수 없다.

## Fix

- Windows에서 한 번의 재시작 명령 안에서 확인한 종료 증거만 활용한다.
  현재 호스트의 활성 Claude 상주 실행기 중 버전 1 잠금에 poller가 등록된 경우로 한정한다.
  첫 잠금 보호 구간에서 이전 세션의 poller와 기록된 모든 자식이 `ESRCH`인지 확인한다.
  마지막 보호 구간에서 다시 읽은 잠금 전체와 정책, 중지 요청이 처음과 일치해야 한다.
  번호가 재사용돼도 마지막 조회가 명확하게 성공하거나 `ESRCH`여야 한다. 권한 오류 등은 구분한다.
  [Node 22.23.5의 Windows 생존 조회](https://github.com/nodejs/node/blob/v22.23.5/deps/uv/src/win/process.c#L1250-L1317)는
  프로세스 종료와 운영체제 조회 오류를 구분해 반환한다.
- 주인, nonce, 자식 목록, 실행 상태나 정책이 달라졌다면 이전 관찰을 재사용하지 않는다.
  이미 번호가 재사용된 상태에서 시작한 경우, 처음부터 생존 확인이 불확실한 경우,
  Codex, 미정산 실행 및 poller 미등록 상태에 이 예외를 적용하지 않는다.
- 시간이 오래 걸리는 운영체제 조회와 네트워크 요청은 잠금 보호 구간 밖에 둔다.
  다른 프로세스에 종료 신호를 보내지 않는다.
- 제품의 `inspectResidentStart`는 실제 운영체제와 호스트명을 확인한다.
  `canReclaimResident`는 모든 OS에서 잠금이 바뀌면 회수를 거절한다.
  [Windows 프로세스 식별 제안](../../proposals/active/windows-process-identity.md)의
  생성 시각 기반 자동 회수 확대는 적용하지 않는다.

## Verification

| 완료 기준 | 방법 | 결과 |
| --- | --- | --- |
| 두 검사 사이의 번호 재사용에도 새 세션이 정확히 하나 시작된다 | Windows에서 poller와 자식을 따로 재현하고 서버 요청 수를 센다 | Windows CLI에서 두 경우 모두 새 세션 ID와 그 ID의 시작 요청 한 건을 확인했다 |
| 소유권이 바뀌거나 생존 여부가 불확실하면 새 잠금이 유지된다 | 검사 사이에 세션·nonce·정책·중지 요청을 바꾸고 원본 파일과 비교한다 | macOS CLI와 Windows 응답 대역 통과 |
| 기존 해제·시작 규칙을 유지한다 | Codex, 미정산, poller 미등록, 시작 전부터 살아 있던 프로세스, macOS 회귀 시험 | Windows의 보존·해제 대조군과 macOS의 재시작 시험 7건 통과 |

`plugin/bin/harness-background.test.mjs`에서 권한 확인 도중 주인이 교체되거나 중지 요청이 생긴 경우
수정 전에는 시작했고 수정 후에는 기존 상태를 보존했다. `plugin/runtime/local-session.test.mjs`에서
Windows의 번호 재사용, 권한 오류, 다른 호스트와 nonce 변경을 각각 대조했다.

[Windows 2022의 CLI 시험](https://github.com/Sangeok/stagekeeper/actions/runs/48963192581/job/150596942282)에서
생존 조회 응답만 제어했다. 재시작 7건에서 시작 요청과 잠금 상태를 확인했다.
poller가 등록되지 않았을 때에는 자식 번호가 사용 중이면
잠금을 보존하고 계속 비어 있으면 시작했다. macOS는 등록된 PID가 다시 사용 중이면 거부했다.

## Resolution

[PR #666](https://github.com/Sangeok/stagekeeper/pull/666)이 `dev`에 병합됐다.
한 번의 시작 명령에서 종료를 확인한 뒤 잠금·정책이 같은 경우만 고쳤다.
최초 검사부터 번호가 사용 중인 경우와 [#412](https://github.com/Sangeok/stagekeeper/issues/412)의
다른 병렬 실행 실패는 이 결론의 범위에서 제외한다.

## Review Checklist

- [x] 증상을 제목과 파일 이름에 적었다.
- [x] 원본 실행의 기록과 로컬 실험 범위를 구분했다.
- [x] 원인 코드, 도입 시점, 기존 시험의 한계를 기록했다.
- [x] 완료 기준에 새 세션 생성과 기존 잠금 보존을 모두 포함했다.
- [x] 토큰, 계정 식별자, 비공개 원문을 넣지 않았다.
- [x] 문서 위치와 상태가 일치한다.
