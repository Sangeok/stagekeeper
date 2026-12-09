---
status: "completed"
stage: null
resolution: "fixed"
severity: "medium"
created-at: "2026-12-09"
completed-at: "2026-12-09"
found-in: "13f6097378309f1e92208362a84e7bccddf26563"
owners: ["user:Sangeok"]
related:
  - "docs/test-reports/completed/2026-12-09-auto-fix-blind-practice-report.md"
  - "https://github.com/Sangeok/stagekeeper/issues/430#issuecomment-7510593748"
  - "https://github.com/Sangeok/stagekeeper/issues/430#issuecomment-7511422880"
  - "https://github.com/Sangeok/stagekeeper/issues/430#issuecomment-7542639549"
primary-area: "ci/post-merge-auto-fix"
observed-environments:
  - "GitHub Actions | post-merge-auto-fix fix job | ubuntu-latest hosted runner | agent claude-opus-5-5"
fixed-by: ["https://github.com/Sangeok/stagekeeper/pull/614"]
conclusion-summary: "Linux의 fix job이 에이전트 전에 bubblewrap과 socat을 설치하고 AppArmor의 사용자 네임스페이스 제한을 풀고 bwrap으로 PID 네임스페이스를 열어 보게 했다(#614). 병합된 dev 396b88e8에서 돌린 ubuntu 연습 48242837203에서 샌드박스 준비가 성공하고 에이전트가 Bash로 node --test를 돌렸으며 socat 문구가 없었다."
follow-up: []
---

# ubuntu 러너에서 자동 수정 에이전트의 Bash 명령이 모두 실패한다

## Summary

`post-merge-auto-fix`의 `fix` job을 `ubuntu-latest`에서 돌리면 에이전트의 Bash 호출이
모두 "socat not installed"로 실패한다. 에이전트는 실패한 시험을 돌려 보지 못하고 코드만
읽고 고친다. `check` workflow의 실패를 자동으로 고칠 때 이 러너를 쓰므로, 그 수정의 확인이
측정 단계에만 남는다. 원인은 스크럽된 Bash가 쓰는 샌드박스의 의존성이 러너에 없던 것이고, PR #614로 고쳤다.

## Symptom

- Expected: 에이전트가 `--allowedTools Bash`로 `node --test` 등을 실행한다(`docs/architecture/verification.md`의 `fix.mjs` 행, 지시문 `prompt.md`)
- Actual: 에이전트의 notes와 글에 "the Bash sandbox failed to start because socat is not installed, so no commands could run", "every Bash call fails with \"socat not installed\""가 남았다
- Impact: ubuntu에서 도는 자동 수정 전부. 2026-12-08 연습 2건 모두에서 났다. Windows 3건에서는 Bash가 돌았다
- Severity: 흐름은 끝나고 측정은 정상이지만, 에이전트가 자기 수정을 확인하지 못한 채 변경을 낸다

## Reproduction

- Preconditions: `post-merge-auto-fix`를 `runner=ubuntu-latest`, `source=agent`로 실행
- Steps: 연습 이슈 #430에 `commit=7edad1f62a6fbcaa460bcc49fd22dba85d49cb28`, `runs=39600919714`, `job=check (test)`, `reproduction=skip`으로 실행
- Result: 실행 `48015320110`, `48017630688`의 시도 기록에서 Bash 실패가 보인다

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 시도 기록 | [실행 48015320110](https://github.com/Sangeok/stagekeeper/issues/430#issuecomment-7510593748) | notes와 글에 socat 문구. 명령은 기록됐지만 실행되지 않았다 |
| 시도 기록 | [실행 48017630688](https://github.com/Sangeok/stagekeeper/issues/430#issuecomment-7511422880) | 같음 |
| 시도 기록 | [실행 48002785456](https://github.com/Sangeok/stagekeeper/issues/430#issuecomment-7508435409) | windows-2022에서는 Bash가 `node --test`를 돌렸다 |
| job 로그 | 실행 `48015320110`의 `fix ubuntu-latest` | GitHub 차단과 되돌림은 정상이었다. 로그에는 socat 문구가 없다(에이전트 출력은 대화 기록에만 있다) |

## Cause

- Cause: 확인됨. 에이전트 단계에 주는 `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`이 Linux에서 Bash 하위 프로세스를 격리된 PID 네임스페이스에서 실행하고(https://code.claude.com/docs/en/env-vars.md 의 subprocess environment scrub 절), 그 격리가 샌드박스의 의존성 `bubblewrap`과 `socat`(https://code.claude.com/docs/en/sandboxing.md)을 쓴다. `ubuntu-latest`에는 둘이 없다. Windows는 샌드박스 없이 실행하고, macOS는 운영체제의 샌드박스를 써서 나지 않는다
- Introduced: 스크럽 변수를 넣은 에이전트 단계가 처음부터 그렇다. 이 연습 전에 ubuntu에서 에이전트를 돌린 기록이 없다
- Why it was missed: 지금까지의 모델 연습(#430)은 모두 macOS와 Windows 러너였다. 워크플로의 시험은 에이전트를 실제로 돌리지 않는다

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | 스크럽이 Linux에서 Bash를 샌드박스로 격리하고, 샌드박스가 요구하는 `socat`(그리고 `bubblewrap`)이 `ubuntu-latest`에 없다 | 오류 문구가 socat을 이름으로 든다. 저장소에는 샌드박스 설정이 없다 | 둘을 설치하고 네임스페이스 제한을 푼 뒤 같은 연습을 돌린다 | confirmed: 설치 뒤 수정 브랜치(`48194290108`)와 dev(`48242837203`)에서 Bash가 돌았다 |
| H2 | PR #606의 hosts 차단이 샌드박스 시작을 막는다 | 차단과 같은 시기에 처음 관찰됐다 | 차단 없이 ubuntu에서 같은 명령을 돌린다 | rejected: 차단을 그대로 둔 채 의존성만 더해 Bash가 돌았다 |

## Fix

- Approach: `fix` job의 Linux 경로에서 에이전트 전에 `bubblewrap`과 `socat`을 설치하고, Ubuntu 24.04의 비특권 사용자 네임스페이스 제한(AppArmor)을 풀고, `bwrap`으로 PID 네임스페이스를 한 번 열어 보는 단계(`Prepare the Linux sandbox for the agent`)를 둔다. 열리지 않으면 job이 모델을 부르기 전에 멈춘다. 스크럽은 자격 증명 보호라 끄지 않는다
- Alternatives: ubuntu에서 자동 수정을 하지 않는 것. `check` 실패를 다룰 수 없게 되어 고르지 않는다
- Affected files: `.github/workflows/post-merge-auto-fix.yml`, `.github/actions/post-merge-auto-fix/fix.test.mjs`
- Out of scope: 첫 실패에서 시작하는 `record.mjs` 변경
- Design change: 없음

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| ubuntu에서 에이전트의 Bash가 실행된다 | 연습 이슈 #430에서 ubuntu 실행 한 건, 시도 기록의 명령 결과 확인 | 통과 | 병합 뒤 dev `396b88e8`의 실행 [48242837203](https://github.com/Sangeok/stagekeeper/actions/runs/48242837203): 샌드박스 준비 단계 성공, `/usr/bin/socat` 설치, 에이전트가 `grep`, `sed`, `git log`, `node --test`를 실행해 결과(11/11 통과 3번)를 적었고 socat 문구 없음([#430 댓글](https://github.com/Sangeok/stagekeeper/issues/430#issuecomment-7542639549)). 수정 브랜치의 실행 `48194290108`: 샌드박스 준비 단계 성공, 에이전트가 `grep`, `sed`, `node`를 실행했고 socat 문구 없음 ([#430 댓글](https://github.com/Sangeok/stagekeeper/issues/430#issuecomment-7535803346)). 끝 `stillFailing`은 그 커밋의 다른 시험(`stops as stuck…`, PR #264의 실패)이 1번 실패해서다 |
| GitHub 차단은 그대로 확인된다 | 같은 실행의 `closed to the agent` 줄 | 통과 | 실행 `48242837203`과 `48194290108`의 `fix ubuntu-latest` 로그에 `closed to the agent`와 `opened in /etc/hosts` 줄 |

- Regression test: workflow 시험이 Linux 경로에 해당 단계가 있는지 확인한다. 에이전트의 실제 동작은 연습 실행으로만 확인할 수 있다

## Resolution

- Outcome: `fixed`. 수정이 `dev`에 병합됐고 Verification의 두 기준을 병합된 코드의 연습으로 확인했다.
- Fix: [PR #614](https://github.com/Sangeok/stagekeeper/pull/614)(병합 `e7f8253f`). `main` `5b96b571`에 승격됐다.
- Remaining risk: 확인은 사람이 시작한 연습이다. 실패 기록에서 자동으로 시작된 실행은 같은 workflow와 같은 `fix` job을 쓰고 `try`와 `commit` 입력만 달라, 샌드박스 단계에는 영향이 없다. 러너 이미지가 바뀌어 네임스페이스가 열리지 않으면 이 단계가 모델을 부르기 전에 job을 멈춘다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
