---
status: "completed"
stage: null
resolution: "fixed"
severity: "low"
created-at: "2026-12-10"
completed-at: "2026-12-10"
found-in: "연습 PR #640 head `e4632f73`(구현 PR #639의 `83a6fa4c` 포함)"
owners: ["user:Sangeok"]
related:
  - "docs/proposals/completed/2026-12-10-ci-screen-capture.md"
  - "docs/ADR/0017-capture-changed-screens-in-ci.md"
  - "https://github.com/Sangeok/stagekeeper/pull/640"
  - "https://github.com/Sangeok/stagekeeper/actions/runs/48252908689"
  - "https://github.com/Sangeok/stagekeeper/pull/649"
  - "https://github.com/Sangeok/stagekeeper/actions/runs/48491773704"
primary-area: "ci/screen-capture"
observed-environments:
  - "CI | GitHub Actions ubuntu-latest | Node 22 | screen-capture의 capture screens job"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/648"
conclusion-summary: "#648이 찍지 못한 쪽의 원인 한 줄과 띄우기 출력을 댓글에 적게 했고, 연습 PR #649에서 head 데모 데이터 단계의 Prisma 오류 원인이 댓글에 나오는 것을 확인했다."
follow-up: []
---

# 화면 촬영 댓글이 앱을 띄우지 못한 원인을 적지 않는다

## Summary

PR 화면 촬영에서 base나 head 앱이 뜨지 못하면, PR 댓글에는 원인 없이 "the app did not start or was not captured"만
적힌다. 띄우기 명령이 출력한 원인은 실행 기록에만 남고, 비교 단계는 그 출력을 읽지 않는다. #648로 고쳤고
연습 PR #649에서 확인했다.

## Symptom

- Expected: proposal의 결과 분류는 "찍지 못함(이유)"이고, 띄우기 실패는 "댓글과 job 요약에 적는다"
  ([proposal](../../proposals/completed/2026-12-10-ci-screen-capture.md)의 Proposed Change).
- Actual: 연습 PR #640에서 head를 일부러 띄우지 못하게 했을 때, 실행 기록에는
  `Launch failed at demo data: practice: the head app cannot start (92)`가 있었지만 댓글에는
  `The head could not be captured: the app did not start or was not captured`만 적혔다.
- Impact: 화면을 바꾼 PR을 연 에이전트나 사람은 댓글로는 원인을 알 수 없어 실행 기록을 찾아 열어야 한다.
  설치 실패, 띄우기 시간 초과, 띄우기 실패가 모두 같은 문구로 보인다.
- Severity: `low`. 병합을 막지 않고, 원인은 실행 기록에 있다.

## Reproduction

- Preconditions: 화면 파일을 바꾼 같은 저장소의 PR
- Steps: head에서 `npm run app:verify -- launch`가 실패하게 만든 커밋을 올린다(#640은 데모 데이터 단계에서 오류를 던졌다).
- Result: `write screen capture comment` job이 원인 없는 문구를 적는다(실행 48252908689).

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 연습 실행 | 실행 48252908689의 `Capture the head`와 `Write the comment for the current head` 단계 | 띄우기 출력의 원인 줄과 댓글의 일반 문구 |
| 비교 코드 | `scripts/verify/screens.mjs:171-172` | `manifest.json`이 없으면 일반 문구를 쓴다 |
| workflow | `.github/workflows/screen-capture.yml:68-69`, `:80-81` | 띄우기가 실패하면 `&&` 때문에 촬영 명령이 돌지 않아 `manifest.json`이 생기지 않는다 |
| 띄우기 로그 | `.github/workflows/screen-capture.yml:71`, `:83` | 띄우기 로그 파일이 든 실행 폴더는 바로 뒤의 cleanup이 지운다 |
| 대체 문구 | `.github/workflows/screen-capture.yml:138` | 비교 단계가 보고서를 쓰지 못하면 촬영 job의 결과 없이 "could not be captured"만 적는다 |

## Cause

- Cause: 띄우기 명령은 실패 원인을 표준 출력에만 쓰는데, workflow는 그 출력을 남기지 않는다. 비교 명령은 촬영 명령이 쓴
  `manifest.json`의 `error`만 읽으므로, 촬영 명령까지 가지 못한 실패(설치, 띄우기, 시간 초과)는 모두 같은 일반 문구가 된다.
- Introduced: `83a6fa4c`(PR #639, dev `304e2871`)
- Why it was missed: 시험(`scripts/verify/screens.test.mjs`)은 촬영 명령이 `manifest.json`에 오류를 남기는 경우만 다뤘다.
  #640의 확인 기준은 "head 앱이 뜨지 못해도 두 job이 성공하고 댓글에 그 사실을 적는다"였고, 원인이 적히는지는 보지 않았다.

## Fix

- Approach:
  - 촬영 단계가 각 쪽 폴더(`shots/base`, `shots/head`)에 설치 단계 결과(`install-outcome`), 띄우기 출력(`launch.log`),
    띄우기 종료 코드(`launch-exit`)를 남긴다.
  - `compare`는 `manifest.json`이 없을 때 이 파일로 이유를 고른다: 설치 실패, `Launch failed at …` 줄, 띄우기 시간 초과(124),
    띄운 뒤 촬영 중단, 종료 코드 순서다. 띄우기가 실패했으면 출력 끝 6,000자를 댓글의 접힌 블록에 넣는다.
  - 띄우기와 촬영의 시간 제한을 8분과 6분으로 줄여, 둘을 합쳐도 단계 제한 15분 안에서 끝나게 한다.
    #645 실행에서 띄우기는 약 47초, 촬영은 약 85초였다.
  - 비교 단계가 보고서를 쓰지 못했을 때의 대체 문구에 촬영 job의 결과를 적는다.
- Alternatives:
  - 원인 한 줄만 댓글에 적는 방법: database, migrations, build, app 단계의 첫 줄은 단계만 알려 주고 원인은 뒤따르는
    로그 줄에 있어 고르지 않았다.
  - 띄우기 출력을 artifact에만 넣는 방법: 댓글만 보고는 원인을 알 수 없어 고르지 않았다.
- Affected files: `.github/workflows/screen-capture.yml`, `scripts/verify/screens.mjs`, `scripts/verify/screens.test.mjs`,
  `docs/handbook/ci/screen-capture/index.html`, `docs/architecture/verification.md`
- Out of scope: 띄우기 명령이 여러 줄 오류 메시지의 첫 줄만 남겨 데모 데이터 단계의 Prisma 오류 원인이 실행 기록에서도
  사라지는 결함은 같은 PR에서 고치고 PR 설명과 시험(`scripts/verify/processes.test.mjs`)으로 남긴다.
- Design change: 없음. proposal이 정한 동작을 맞춘다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| `manifest.json`이 없을 때 설치 실패, 띄우기 실패 줄, 시간 초과, 촬영 중단이 각각 다른 이유로 댓글에 적힌다 | `npm run test:scripts`의 `screens.test.mjs` | Pass | 고치기 전 코드에서 단언으로 실패했고(이유가 모두 일반 문구), 고친 뒤 통과했다(#648 `238aeff5`) |
| 띄우기가 실패하면 출력 끝부분이 댓글의 접힌 블록에 들어간다 | `screens.test.mjs` | Pass | 끝 6,000자 유지와 출력 속 물결보다 긴 감싸기 표시를 고치기 전 코드에서 단언으로 실패하게 한 뒤 통과시켰다 |
| 실제 실행에서 head 띄우기 실패의 원인이 댓글에 적힌다 | 연습 PR에서 head가 데모 데이터 단계의 Prisma 오류로 실패하게 만든다 | Pass | 연습 PR #649(병합하지 않고 닫음), 실행 48491773704. 댓글에 `Launch failed at demo data: Invalid 'tx.user.create()' invocation in`이 적혔고, 접힌 블록에 Prisma 오류 끝의 ``Unknown argument `practiceField` ``까지 들어갔다. Prisma 출력에 물결 13개짜리 밑줄이 있어 감싸기 표시는 물결 14개가 됐다. base는 36장을 정상으로 찍었고, 두 job은 성공했다. 촬영 단계 env의 `INSTALLED`는 `success`로 넘어왔다 |

- Regression test: `scripts/verify/screens.test.mjs`의 "a side that was not captured gets the reason its install and launch records give", "only the last 6000 characters of a long launch output are kept", "the comment shows the launch output of a side that did not start in a block whose fence outlasts the output"

## Resolution

- Outcome: `fixed`. Verification의 세 기준을 모두 확인했다.
- Fix: #648(dev `ae5fb34a`). 커밋 `238aeff5`가 workflow, `compare`, 띄우기 오류 문구를 고쳤다.
- Remaining risk:
  - 실제 실행으로 확인한 것은 head의 띄우기 실패뿐이다. base는 dev라서 연습 PR로 깨뜨릴 수 없다.
  - 설치 실패, 띄우기 시간 초과, 촬영 중단은 시험(`screens.test.mjs`)과 bash 흉내 실행으로만 확인했다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
