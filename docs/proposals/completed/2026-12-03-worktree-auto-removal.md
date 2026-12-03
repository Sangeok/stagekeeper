---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-02"
approved-by: "user"
approved-at: "2026-12-02"
approval-scope: "제안서 전체의 구현·시험·문서와 로컬 검증, 커밋·push·dev 대상 PR 생성. 이동하는 순간 시작한 프로세스의 위험 수용과 REPLACE의 링크 직접 해제 금지 결정 변경을 포함한다. PR 병합, main 승격, ADOPT 실제 인수는 제외한다."
completed-at: "2026-12-03"
verification-summary: "PR #531(dev ac36bd6e)의 check CI가 통과했다(run 47001482219). Windows Server 2022 4묶음에서 성공 필수 cleanup 시험 12개와 이동 거부 자체 점검, macOS 15에서 R01과 자동 삭제가 판 고정 없이 통과했다. 로컬 macOS의 check는 실패 0, test:architecture는 실패 0이다. 병합 뒤 dev의 check·macos-runtime-contracts·windows-role-runtime(83f177aa)이 통과했고, 새 control source의 첫 cleanup이 표지 프로세스 자격으로 작업 폴더와 브랜치를 지웠다. 일반 권한 Windows 개발 PC 확인은 ADOPT에 남는다."
closed-at: null
closed-by: null
closed-reason: null
owners: []
related:
  - "docs/proposals/active/pr-worktree-closeout.md"
  - "docs/proposals/active/pr-worktree-closeout-phase-adopt.md"
  - "docs/proposals/active/pr-worktree-closeout-phase-qualify.md"
  - "docs/proposals/completed/2026-11-19-pr-closeout-windows-build-links.md"
  - "docs/test-reports/active/pr-worktree-qualify.md"
  - "docs/architecture/verification.md"
---

# 맥 자동 정리 조건 완화와 Windows 이동 기반 자동 정리

## Summary

PR 완료 관리기(`npm run pr --`)의 자동 정리는 지금 맥 한 대의 환경(OS 25.2.0, arm64, Node v26.4.0, `lsof` 4.91, Apple Git 2.50.1)에서만 켜지고, Windows에서는 꺼져 있다.
이 제안은 맥의 버전 고정을 실행할 때의 자체 점검으로 바꾸고, Windows에서는 작업 폴더를 옆 이름으로 옮겨 보는 것으로 사용 여부를 판정해 자동 정리를 켠다.
두 OS 모두 삭제 직전에 Next 빌드 링크 2개를 도구가 직접 끊어 Git 판에 기대지 않는다.
사용 중인 작업 폴더를 지우지 않는다는 원칙과 작업 기록 형식은 바꾸지 않는다.

## Goal

- 맥에서 OS·Node·Git을 업데이트하거나 다른 맥을 써도 자동 정리가 계속 동작한다.
- Windows에서도 `complete` 한 번으로 병합과 작업 폴더·로컬 브랜치 정리가 끝나고, 사용 중이면 보존한다.
- 쓰지 않게 된 Windows 관측 후보 코드와 그 반례 시험을 지운다.
- 작업 유형: 개발 도구(`scripts/pr`)의 삭제 조건 변경, 코드 삭제, 시험·CI·규칙 문서 개정.

## Proposal Size

`proposal-size`: standard

선택 근거:

- 작업 폴더와 브랜치를 지우는 조건, 즉 자료 보존 계약을 바꾼다.
- 코드 삭제가 있고, 코드·시험·CI·문서를 합쳐 5개를 넘는 파일을 바꾼다.

## Current State

### 맥

- `matchesMacCloseoutHostV1()`(`scripts/pr/macos-closeout-profile.mjs:3-6`)는 darwin, OS 25.2.0, arm64, Node v26.4.0, 일반 사용자일 때만 참이다. 거짓이면 `inspectWorktreeUsage`는 관측 없이 `unqualified`를 돌려준다(`scripts/pr/process-usage/process-usage.mjs:14-28`).
- `macObservation`은 `lsof` 판이 4.91이 아니면 거부한다(`scripts/pr/process-usage/process-usage-probe.mjs:99`).
- 두 빌드 링크(`.next/node_modules/pg-<hex>`, `.next/node_modules/@prisma/client-<hex>`)는 위 조건과 Apple Git-155가 모두 맞을 때만 삭제 검사를 통과한다(`scripts/pr/git-workspace.mjs:278`). 아니면 `linked-path`로 보존된다. AGENTS는 코드 변경을 마치기 전에 빌드를 요구하므로, 코드 작업 폴더에는 대개 이 링크가 있다.
- 그래서 Node나 macOS만 업데이트해도 모든 작업이 `cleanup-pending`으로 남는다. 자동 정리 성공 시험(R01)도 같은 조건이어서 CI 맥에서는 건너뛴다(`scripts/pr/process-usage/process-usage-qualification.test.mjs:279-280`).
- 실제 관측은 현재 계정 프로세스의 현재 폴더(`lsof -d cwd`)를 보고, `ps` 목록을 앞뒤로 찍어 빠진 프로세스가 없는지 대조한다. 이 부분은 바꾸지 않는다.

### Windows

- 자동 정리는 [BLK-PWC-01](../active/pr-worktree-closeout.md#blk-pwc-01-windows-자동-정리-자격-미확보)로 꺼져 있다. 프로세스 메모리에서 현재 폴더를 읽는 후보는 권한 거부로, 폴더 기반 후보는 현재 폴더 누락 반례로 탈락했다([실행 보고서](../../test-reports/active/pr-worktree-qualify.md)).
- 운영 경로는 관측 없이 `unqualified`를 받고, 병합 뒤 `cleanup-pending` → 사람이 직접 삭제 → `acknowledge-removal` → `cleanup`으로 끝난다.
- 운영 경로에서 불리지 않는 후보 코드가 남아 있다. `inspectWorktreeUsage`는 맥 조건이 아니면 probe를 부르지 않으므로 `windowsObservation`(`process-usage-probe.mjs:115`)과 `platform/windows-process-usage.ps1`·`.cs`·`PHNT-LICENSE`, `process-usage-protocol.mjs`의 `parseWindowsObservation`은 시험에서만 실행된다. 폴더 후보의 반례 시험 `windows-directory-usage.test.mjs`와 `testing/windows-directory-probe.ps1`·`.cs`도 CI의 Windows 4번 묶음에서 돈다.

### 2026-12-02 실험

임시 브랜치에서 GitHub 호스트 실행기로 두 실험을 했다. 실험 브랜치는 정리했고, 요약은 [이름 바꾸기 결과](../../test-reports/assets/2026-12-02-worktree-auto-removal/windows-rename-probe.json)와 [빌드 링크 결과](../../test-reports/assets/2026-12-02-worktree-auto-removal/junction-removal-probe.json)에 보존했다.

실행 환경: Windows Server 2022(빌드 20348, x64), Windows Server 2025(빌드 26100, x64), Windows 11(빌드 26200, arm64), 모두 Node v22.23.5, Git 2.56.1.windows.1. 빌드 링크 실험은 macOS 15(Darwin 24.6.0, arm64, Git 2.56.1)도 포함했다.

[이름 바꾸기 실험](https://github.com/Sangeok/stagekeeper/actions/runs/46828267215). 사례마다 3회, 세 Windows 결과가 같다.

| 사례 | 이름 바꾸기 | 자료 |
| --- | --- | --- |
| 아무도 쓰지 않는 폴더 | 성공 3/3 | 보존 |
| 프로세스의 현재 폴더가 작업 폴더 | 거부 3/3 (`EBUSY`) | 보존 |
| 프로세스의 현재 폴더가 하위·그 아래 폴더 | 거부 3/3 (`EPERM`) | 보존 |
| 현재 폴더는 밖, 안의 파일만 열어 둠(Node, .NET) | 거부 3/3 (`EPERM`) | 보존 |
| 작업 폴더에 DELETE 핸들이 있는 동안 시작한 프로세스 | 성공 3/3 | 옮긴 곳에 보존 |
| `git worktree move`: 쓰지 않음 / 현재 폴더가 작업 폴더·하위 폴더 | 성공 / 거부(exit 128, "Permission denied") | 보존 |

[빌드 링크 실험](https://github.com/Sangeok/stagekeeper/actions/runs/46830510234). 링크 2개와 대상 패키지를 실제 구조로 만들었다. 사례마다 3회.

| 사례 | Windows 3종 | macOS 15 |
| --- | --- | --- |
| 링크가 있는 채로 `git worktree remove` | exit 0, Git 등록은 사라지지만 `.next` 아래 정션과 폴더가 남음 9/9 | 완전 삭제 3/3 |
| `git worktree move` → 링크를 `unlink`로 끊기 → `git worktree remove` | 완전 삭제 9/9, 브랜치 삭제 9/9 | 완전 삭제 3/3, 브랜치 삭제 3/3 |
| 같은 순서에서 `rmdir`로 끊기 | 성공 9/9 | 실패(`ENOTDIR`) |
| 작업 폴더 밖을 가리키는 링크가 있는 채로 `git worktree remove` | 바깥 자료 보존, 폴더 잔존 | 바깥 자료 보존 |

### 참고: OpenClaw

이 관리기가 순서를 이식한 OpenClaw(`scripts/pr-lib/common.sh`, 고정 판 `c7ccc5e8`)는 맥에서 `lsof -nP -d cwd`로 현재 폴더만 보고, 판 고정 없이 자동 정리한다. Windows는 지원하지 않는다.

## Scope

포함 범위:

- 맥 자동 정리 조건을 자체 점검으로 바꾼다. 관측 방식(현재 계정, 현재 폴더, `ps` 대조)은 유지한다.
- Windows에서 이동 기반 사용 판정과 자동 정리를 켠다.
- 두 빌드 링크를 모든 호스트에서 삭제 직전에 도구가 끊는다.
- 쓰지 않게 된 Windows 관측 후보 코드·반례 시험·CI step을 지운다.
- 위 동작의 시험, CI step, AGENTS·`verification.md`·상위 SDD·ADOPT 계획의 해당 문단.

제외 범위:

- 맥 관측 범위를 열린 파일까지 넓히는 일. Windows는 OS 때문에 열린 파일에도 보존하며, 이 차이는 받아들인다.
- 격리 기간을 두고 나중에 지우는 방식. 이동이 성공하면 같은 호출에서 지운다.
- Linux 지원, 명령 이름 변경(`rename-pr-command-to-task.md`), ADOPT의 실제 인수 실행, PR 병합, main 승격.
- 작업 기록(`task-state.mjs`)의 형식 변경.

## Proposal

### 1. 사용 판정

| | 맥 | Windows | 그 밖 |
| --- | --- | --- | --- |
| 켜는 조건 | 일반 사용자(실제·유효 UID 같음)이고 자체 점검 통과 | 자체 점검 통과 | 없음(지금처럼 `unsupported-platform`) |
| 자체 점검 | 임시 폴더를 현재 폴더로 하는 표지 프로세스를 띄운 채 실제 관측을 하고, 같은 `lsof`·`ps` 결과에 표지 프로세스와 그 현재 폴더(실제 경로 기준)가 있는지 확인 | 작업 폴더의 부모 폴더에 임시 폴더를 만들고, 그 폴더를 현재 폴더로 하는 자식 프로세스가 있을 때 이름 바꾸기가 거부되고 자식 종료 뒤에는 성공하는지 확인 | - |
| 사용 판정 | 지금과 같은 관측. clear일 때만 삭제 | 삭제 단계의 `git worktree move`. 거부되면 사용 중 | - |
| 판정 불가 | `unknown` → 보존 | 자체 점검 실패 → 보존, 이동 시도 없음 | 보존 |

- 맥에서 지우는 것: OS·CPU·Node 조건(`macos-closeout-profile.mjs`)과 `lsof` 4.91 검사. 출력 해석이 실패하면 지금처럼 `unknown`으로 보존한다.
- 맥 자체 점검을 별도 관측으로 하지 않고 실제 관측 한 번에 넣는다. 그래야 비용이 늘지 않고, 그 관측이 프로세스를 실제로 잡아냈다는 증거가 된다. 맥의 임시 폴더는 `/var`가 `/private/var`의 별칭이므로 실제 경로로 바꿔 비교한다.
- Windows 자체 점검은 작업 폴더와 같은 드라이브에서 한다. 이번 실험에 없던 파일시스템(Dev Drive의 ReFS, 네트워크 드라이브 등)에서 이름 바꾸기가 막히지 않으면 자체 점검에서 걸러진다.
- Windows 관측 결과는 자체 점검이 통과하면 `capability: qualified`, `status: unknown`, `performed: false`이고, `profile`이 이동 판정임을 나타낸다. 삭제 단계는 이 `profile`을 보고 맥의 clear 조건 대신 이동으로 판정한다.
- `seal`의 사용 중 거부는 맥에서만 효과가 있다. Windows는 봉인 때 판정하지 않고, 병합 뒤 삭제 단계에서 판정한다.
- `sweep`(`merged-sweep.mjs`의 `requireClearUsage`)도 Windows에서는 자체 점검 통과만 확인하고, 실제 판정은 그 뒤 `settle`이 부르는 삭제 단계의 이동이 한다. 그래야 보존된 Windows 작업을 다음 `create`·`sweep`이 다시 시도할 수 있다.

### 2. 삭제 순서

맥:

1. 지금의 검사(HEAD, 파일 지문, 사용 관측 clear)
2. 삭제 의도를 기록한다(`worktree.state: "intent"`).
3. 두 빌드 링크를 `unlink`로 끊는다.
4. `git worktree remove -- <path>`, 부재 확인
5. 로컬 브랜치 삭제(지금과 같음)

Windows:

1. 지금의 검사(HEAD, 파일 지문), 자체 점검 통과
2. 삭제 의도를 기록한다.
3. `git worktree move -- <path> <path>.stagekeeper-removing-<요청 ID 앞 8자리>`
   - 실패하면 원인과 상관없이 원래 경로의 신원이 그대로인지 확인하고, `worktree.state`를 `present`로 되돌린 뒤 `cleanup-pending`으로 보존한다. 사유는 Git이 권한 거부("Permission denied")로 실패하면 `worktree-in-use`, 그 밖의 실패면 `usage-unverified`다.
4. 옮긴 폴더의 장치·inode가 기록된 작업 폴더와 같은지 확인한다.
5. 두 빌드 링크를 `unlink`로 끊는다. 옮긴 뒤라 정션 대상이 사라져 있어도 끊는다.
6. `git -c core.longpaths=true worktree remove -- <옮긴 경로>`, 부재 확인. `node_modules` 아래 깊은 경로가 260자를 넘어도 Git for Windows가 지울 수 있게 한다.
7. 로컬 브랜치 삭제

삭제 명령(`git worktree remove`)에는 다른 Git 호출의 20초 상한(`git-workspace.mjs:88`) 대신 별도 상한을 둔다. 이 저장소의 `node_modules`는 파일 33,205개·폴더 3,110개(2026-12-02, 맥 control checkout)이고, Windows에서 이만큼 지우는 시간은 재지 않았다. 상한은 구현 때 Windows CI에서 같은 규모의 시험 폴더로 잰 값에 여유를 두어 정하되 10분을 넘기지 않는다. 2026-12-02 측정([결과](../../test-reports/assets/2026-12-02-worktree-auto-removal/removal-scale-probe.json), [실행](https://github.com/Sangeok/stagekeeper/actions/runs/46838530710))에서 같은 규모의 삭제는 Windows Server 2022 11.7초, Server 2025 12.3초, Windows 11 11.0초, macOS 15 3.1초였다. 개발 PC의 백신 검사를 감안해 상한을 300초로 정했다. 상한에 걸려 Git이 중간에 멈추면 작업은 삭제 의도 상태로 남고, 다음 시도는 `partial-removal`이나 `identity-changed` 같은 사유로 멈춰 사람이 확인한다.

Git은 지금처럼 표준 입력 없이 실행한다(`git-workspace.mjs:106`). Git for Windows는 터미널이 연결돼 있으면 이름 바꾸기에 실패했을 때 다시 시도할지 묻고 기다린다.

관측 기록(`observation`)의 형식은 그대로 쓴다. 자체 점검으로 바꾼 뒤 `revision`은 `null`이다(형식상 커밋 OID 또는 `null`만 허용). Windows에서 이동이 성공하면 `clear`·`performed`·`coverageComplete`·`settled`, 거부되면 `busy`로 기록한다. 보존 사유 이름은 두 OS 모두 `worktree-in-use`(사용 중), `unqualified-profile`(자체 점검 실패), `usage-unverified`(판정 불가)로 같다.

### 3. 작업 기록과 복구

- 작업 기록 형식은 바꾸지 않는다. 옮긴 경로는 저장하지 않고 원래 경로와 `worktree.requestId`로 계산한다.
- `cleanup`과 `recover`는 `worktree.state`가 `intent`이고 원래 경로가 없으면, 계산한 옮긴 경로를 확인한다. 등록된 채 있으면 5단계부터 이어 가고, 원래 경로·옮긴 경로·Git 등록이 모두 없으면 `removed`로 기록한다. 그 밖의 모양은 지금처럼 `partial-removal`로 멈춘다.
- 삭제를 시작한 뒤(`worktree.state: "intent"`)의 재시도는 봉인 지문과 비교하지 않는다. 지문(`scan-worktree-files.mjs`)은 각 항목의 수정·변경 시각과 작업 폴더의 절대 경로를 포함하므로, 링크를 끊거나 폴더를 옮긴 뒤에는 내용이 같아도 달라진다. 대신 작업 폴더의 장치·inode가 기록과 같고, HEAD가 봉인 HEAD와 같으며, 파일 검사의 보존 규칙(`git status`가 비어 있음, 캐시 밖 파일과 그 밖의 링크 거부)을 통과하는지 확인한다. 파일 검사는 지금 신원을 경로까지 비교하므로(`git-workspace.mjs:252`), 옮긴 경로에서는 장치·inode만 비교하게 한다. 봉인 이후 처음 삭제를 시작할 때는 지금처럼 지문을 비교한다.
- 이 판 이전의 관리 소스가 옮긴 상태의 작업을 읽으면 `worktreeState`가 `partial-removal`로 멈춘다(원래 경로 없음, admin 있음). 자료를 지우거나 `removed`로 기록하지 않는다. 같은 원장을 쓰는 관리 소스는 같은 판으로 유지한다는 기존 규칙을 따른다.

### 4. 빌드 링크

- `inspectFiles`의 removal 검사에서 두 링크의 구조 조건(경로 형식, 같은 작업 폴더의 `node_modules/<pkg>`를 가리킴, ignored 일반 디렉터리, 같은 장치, 추적 파일 없음)은 그대로 두고, 호스트·Git 판 조건만 지운다. 그 밖의 링크와 정션은 지금처럼 거부한다.
- 도구는 파일 검사에서 확인한 두 링크만 끊는다. 끊기 직전에 같은 상대 경로·장치·inode의 링크인지 다시 확인한다. 맥에서 `rmdir`은 실패하므로 두 OS 모두 `unlink`를 쓴다.
- AGENTS의 "Do not pre-delete caches or links"는 사람과 에이전트가 미리 지우지 말라는 규칙으로 남긴다. 도구가 삭제 단계에서 끊는 것은 [REPLACE 계획](./2026-11-18-pr-worktree-closeout-phase-replace.md)이 "직접 unlink나 rmdir fallback을 추가하지 않는다"로 정한 결정을 바꾼다. 그 결정은 Git이 링크를 따라가 대상 밖 자료를 바꿀 위험 때문이었는데, 링크를 먼저 끊으면 Git은 링크를 만나지 않는다. 끊는 동작은 `verification.md`가 수동 제거에 지시한 `rmdir <링크>`(`/s` 없이)와 같은 효과다.

### 5. 지우는 코드

- `scripts/pr/macos-closeout-profile.mjs`. 이 파일을 쓰는 곳은 `git-workspace.mjs:7,278`, `process-usage/process-usage.mjs:1,14`, `preservation.test.mjs:10-12`이고, 각각 4절·1절·시험 수정에서 함께 바꾼다.
- `scripts/pr/process-usage/platform/` 전체(`windows-process-usage.ps1`, `windows-process-usage.cs`, `PHNT-LICENSE`)
- `process-usage-probe.mjs`의 `windowsObservation`, `process-usage-protocol.mjs`의 `parseWindowsObservation`
- `scripts/pr/process-usage/windows-directory-usage.test.mjs`, `scripts/pr/process-usage/testing/windows-directory-probe.ps1`·`.cs`
- 위 파일만 쓰던 시험 사례

### 6. CI

`check/task-worktrees`에서 Windows 4번 묶음의 "Windows directory observation counterexamples" step을 지운다. 맥의 "macOS native usage qualification" step은 자체 점검 기준으로 바뀐 자격 시험을 돌린다. Windows의 이동 기반 판정과 링크 끊기는 실제 프로세스·Git·파일로 시험하고, 기존 파일별 step 가운데 하나에 넣거나 새 파일이면 새 step으로 둔다. `verification.md`의 CI 범위 표 두 행과, step 배정을 검사하는 `cli-integration.test.mjs`를 같은 변경에서 고친다.

### 7. 문서

- `AGENTS.md`: 맥 profile 문구(288-292행), "Windows ... retain ... as `cleanup-pending`"(294-296행), `sweep`의 "usage observation is qualified and clear"(298-303행)를 자체 점검과 이동 판정으로 바꾼다. 외부 제거 인수(`acknowledge-removal`)는 사람이 직접 지운 경우의 경로로 남긴다.
- `docs/architecture/verification.md`: CI 표(343-344행), 자동 제거 조건(440-443행), 빌드 링크(467-476행), `sweep` 조건(512행)과 Windows 문구(527행), 로컬 positive gate(611-612행)
- `docs/handbook/ci/check-required/task-worktrees.html`: "Windows directory observation counterexamples"(71-72행)와 "macOS native usage qualification"(87-88행) 설명
- `pr-worktree-closeout.md`: 개정 기록과 BLK-PWC-01 해소 근거. REQ-PWC-015(미검증·사용 중·판정 불가면 보존)는 그대로 유지한다.
- `pr-worktree-closeout-phase-adopt.md`: 3단계(99행)의 맥 profile 문구, 5단계(106행)·BLK-PWC-03(114행)·"Windows 실 PR 인수의 전제"(117행)의 Windows 기대 결과(수동 인수 → 자동 정리 또는 사용 중 보존)

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `scripts/pr/process-usage/process-usage.mjs`, `process-usage-probe.mjs`, `process-usage-protocol.mjs`, `process-usage-contract.mjs` | update | OS별 켜는 조건과 자체 점검, 맥 판 고정 삭제, Windows 후보 삭제 | high: 자동 삭제가 켜지는 범위가 넓어진다 |
| Windows 자체 점검과 이동 도우미(새 파일 또는 위 파일) | add | 같은 드라이브의 임시 폴더, 자식 프로세스, 이름 바꾸기 | medium |
| `scripts/pr/index.mjs` | update | 삭제 순서, Windows 이동, 링크 끊기, intent 복구 | high: 삭제 경로 |
| `scripts/pr/git-workspace.mjs` | update | 링크 허용 조건, 옮긴 경로의 상태 확인 | medium |
| `scripts/pr/macos-closeout-profile.mjs`, `process-usage/platform/*`, `windows-directory-usage.test.mjs`, `process-usage/testing/windows-directory-probe.*` | delete | 운영 경로에서 쓰지 않음 | low |
| `scripts/pr/*.test.mjs`, `scripts/pr/process-usage/*.test.mjs` | update | Windows 보존 고정 시험을 자동 정리로, 맥 profile 시험을 자체 점검으로, 링크·이동·복구 사례 추가 | low |
| `.github/workflows/check.yml` | update | task-worktrees step | low |
| `AGENTS.md`, `docs/architecture/verification.md`, `docs/handbook/ci/check-required/task-worktrees.html` | update | 운영 규칙, CI 표, CI 설명 | low |
| `docs/proposals/active/pr-worktree-closeout.md`, `pr-worktree-closeout-phase-adopt.md` | update | 계약 개정 기록과 인수 기대 결과 | low |
| `docs/test-reports/assets/2026-12-02-worktree-auto-removal/` | add | 실험 결과 요약 | none |

## Safety Analysis

- **맥의 삭제 근거는 그대로다.** 관측 방식과 clear 조건(qualified, performed, clear, complete coverage, settled)은 바뀌지 않는다. 바뀌는 것은 어느 맥에서 관측을 믿을지이며, 그 판단을 고정된 판 목록 대신 실행 시점의 자체 점검이 한다. 자체 점검이나 해석이 실패하면 지금처럼 보존한다.
- **Windows의 사용 판정은 OS가 강제한다.** 현재 폴더가 작업 폴더나 하위 폴더인 프로세스, 안의 파일을 연 프로세스가 있으면 이동이 거부됐다. 이동은 한 번에 일어나므로 일부만 지워지는 일이 없다. 거부되면 아무것도 바꾸지 않고 보존한다.
- **남는 틈은 맥과 같은 종류다.** 이동하는 순간에 시작한 프로세스는 막히지 않았다(실험 5번째 사례). 맥도 관측과 `git worktree remove` 사이에 파일 재검사와 기록 저장이 있어(`index.mjs:198-209`) 그 사이에 들어온 프로세스는 놓친다. Windows의 틈은 이동하는 순간 하나다.
- **BLK-PWC-01의 해소 조건과 대응한다.** 해소 조건은 "현재 반례를 해소하는 새로운 수단의 가시성 근거, 필수 native 사례, 권한/profile 검증, 별도 자동 정리 범위 승인"이다. 이동 판정은 새 수단이고, 위 실험과 이 변경의 CI 시험이 native 사례이며, 자체 점검이 profile 검증이고, 이 문서의 승인이 범위 승인이다. 이동 순간의 틈은 위 항목처럼 맥과 같은 수준으로 받아들이는 위험이다.
- **링크 끊기는 같은 작업 폴더 안에서 끝난다.** 끊는 대상은 구조 조건을 통과한 ignored 링크 2개뿐이고, 링크가 가리키는 패키지는 같은 작업 폴더 안에 있다. 실험에서 Git은 네 환경 모두 바깥을 가리키는 링크도 따라가지 않았고, Windows의 실제 문제는 폴더가 남는 것이었다.
- **판정 불가는 지금처럼 보존한다.** REQ-PWC-015와 INV-PWC-006은 바뀌지 않는다. 사용 종료 선언이나 외부 제거 확인으로 clear를 만들지 않는다.
- **기록 형식이 같다.** 옛 판 관리 소스는 옮긴 상태의 작업에서 `partial-removal`로 멈춘다.

확인한 항목:

- [x] 테스트와 스크립트 참조: Windows 후보 파일은 `process-usage-probe.mjs`·`process-usage-protocol.mjs`와 시험, `check.yml`, `verification.md`에서만 참조된다. 구현 때 `rg`로 다시 확인한다.
- [x] 런타임 side effect: 자체 점검은 임시 폴더와 자식 프로세스를 만들고 같은 호출 안에서 정리한다. 정리에 실패하면 판정은 `unknown`이다.
- [x] 출시된 plugin·서버와 함께 쓰는 상태: `scripts/pr`은 출시 대상이 아니다. 같은 원장을 읽는 옛 판 관리 소스는 위처럼 멈춘다.

## Approval

승인 메모:

- Safety Analysis의 "남는 틈"(이동하는 순간 시작한 프로세스)을 맥의 관측~삭제 틈과 같은 수준의 위험으로 받아들인다.
- Windows 삭제 명령의 시간 상한은 구현 때 Windows CI에서 잰 값으로 정한다.

## Execution Plan

1. 지금 동작을 고정한 시험(Windows 보존, 맥 profile, 링크 거부)을 새 기대로 바꾸고, 이동·링크 끊기·intent 복구 사례를 먼저 추가한다.
2. 맥 자체 점검과 판 고정 삭제
3. Windows 자체 점검, 이동 판정, 삭제 순서와 복구
4. 링크 허용 조건과 링크 끊기
5. Windows 후보 코드·반례 시험 삭제, `check.yml`·CI 표·`cli-integration.test.mjs` 수정
6. AGENTS·`verification.md`·상위 SDD·ADOPT 계획 수정
7. 로컬 검증, `dev` 대상 PR, CI의 Windows·맥 결과 확인

## Verification Plan

실행할 검증:

```bash
node --test scripts/pr/*.test.mjs scripts/pr/process-usage/*.test.mjs
STAGEKEEPER_USAGE_QUALIFICATION=macos node --test scripts/pr/process-usage/process-usage-qualification.test.mjs
npm run verify:fsd
npm run verify:server
npm run verify:shared
npm run test:architecture
npm run check
npm run lint
```

검증 기준:

- 로컬 맥과 CI의 `check/task-worktrees`(Windows 4묶음, macOS)에서 아래 사례가 모두 통과한다.
  - 맥: 자체 점검 통과 시 쓰지 않는 작업 폴더를 빌드 링크와 함께 자동 삭제, 사용 중이면 보존, 자체 점검 실패면 보존
  - Windows: 쓰지 않는 작업 폴더를 빌드 정션과 함께 자동 삭제(폴더 잔존 없음), 현재 폴더·하위 폴더·열린 파일이면 보존하고 작업 폴더 불변, 자체 점검 실패면 이동 시도 없이 보존
  - 링크를 끊은 뒤·이동한 뒤 중단된 작업을 `cleanup`·`recover`가 지문 불일치(`files-changed`) 없이 이어서 끝냄
  - Windows에서 260자를 넘는 깊은 경로가 있는 작업 폴더도 남김없이 삭제
  - Windows에서 이 저장소의 `node_modules` 규모(파일 약 3만 3천 개)인 시험 폴더를 삭제 상한 안에 지움
  - 다른 링크, 형제 작업 폴더를 가리키는 링크는 지금처럼 거부
- 자동 정리 성공 사례가 CI 맥에서 건너뛰지 않고 실행된다.
- 변경 전부터 있던 실패는 dev 기준 실행 결과와 비교해 따로 적는다.

## Verification Results

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| `npm run verify:fsd`, `verify:server`, `verify:shared` | PASS | 2026-12-03 로컬 macOS(Darwin 25.2.0 arm64, Node v26.4.0). `verify:shared`는 `npm run db:generate` 뒤 실행 |
| `npm run check` | PASS | 689개 중 681 통과, 실패 0, 건너뜀 8. 린트·문서·CI 범위·typegen·tsc 포함 |
| `npm run test:architecture` | PASS | 571개 중 564 통과, 실패 0, 건너뜀 7 |
| `STAGEKEEPER_USAGE_QUALIFICATION=macos node --test scripts/pr/process-usage/process-usage-qualification.test.mjs` | PASS | 18/18. R01이 판 고정 없이 실행됨 |
| `STAGEKEEPER_CLOSEOUT_NATIVE_REQUIRED=1 node --test scripts/pr/cleanup.test.mjs` | PASS | 12/12. 자동 삭제, 사용 중 보존과 해제 뒤 재시도, 300자 넘는 경로, 링크 해제·이동 뒤 재개 |
| 재개 시험의 회귀 확인 | PASS | 재시도에서 지문 비교를 되돌리면 `files-changed`로 실패함을 확인 |
| PR 최종 head `1778308d`의 CI `check`([run 47001482219](https://github.com/Sangeok/stagekeeper/actions/runs/47001482219)) | PASS | dev 재병합 뒤 같은 시험 구성으로 다시 통과 |
| CI `check` 전체([run 46998485903](https://github.com/Sangeok/stagekeeper/actions/runs/46998485903)) | PASS | PR #531. Windows 2묶음에서 성공 필수 cleanup 시험 12개(자동 삭제, 사용 중 보존 뒤 재시도, 300자 넘는 경로, 재개)가 실행됐고, 1묶음에서 Windows 이동 거부 자체 점검이 실제 OS로 통과했다. macOS 15(Darwin 24.6.0, Node v22.23.5)에서 R01과 자동 삭제가 판 고정 없이 통과했다 |

| 병합 뒤 dev CI | PASS | `check`·`macos-runtime-contracts`가 `ac36bd6e`에서 통과했다. `windows-role-runtime`은 `ac36bd6e` 실행이 뒤이은 병합으로 취소됐고, 이 변경을 포함한 `83f177aa`에서 통과했다([run 47003922024](https://github.com/Sangeok/stagekeeper/actions/runs/47003922024)) |
| 병합 뒤 첫 cleanup(작업 `a40f3a75`) | PASS | 옛 control source로 실행한 `complete`는 병합 뒤 `unqualified-profile`로 보류됐다. control을 `ac36bd6e`로 올린 뒤 `cleanup` 한 번이 `darwin-lsof-cwd-canary-v1` 자격·clear로 작업 폴더와 로컬 브랜치를 지웠다 |

여러 시험 파일을 동시에 돌리면 맥 관측이 프로세스 변화로 20초 한도에 걸려 판정 불가가 될 수 있다. 그래서 CI의 cleanup step은 `STAGEKEEPER_CLOSEOUT_NATIVE_REQUIRED=1`로 자동 삭제 성공을 필수로 요구하고, 그 밖의 동시 실행에서는 판정 불가를 보존으로 허용한다.

## Risks and Rollback

잔여 리스크:

- 실험과 CI는 GitHub 호스트 실행기(관리자 계정)에서만 했다. 일반 사용자 권한의 Windows 개발 PC 확인은 ADOPT의 Windows 인수 단계에서 한다.
- 이동하는 순간에 시작한 프로세스는 막지 못한다. 맥의 관측~삭제 틈과 같은 종류로 받아들인다. 그 프로세스가 옮긴 폴더 안의 파일을 잡고 있어 Git 삭제가 중간에 실패하면 작업은 `partial-removal` 같은 사유로 멈추고 사람이 확인한다.
- Windows 삭제 시간은 GitHub 호스트 실행기에서만 쟀다(11~12초). 백신 실시간 검사가 켜진 개발 PC에서는 더 걸릴 수 있어 상한을 300초로 두었다.
- Windows는 안의 파일을 열어 둔 프로세스가 있어도 보존한다. 다음 `create`·`sweep`·`cleanup`이 다시 시도한다.

롤백 방법:

- 구현 PR을 revert한다. 자동 정리가 다시 지금 조건으로 좁아지고 Windows는 수동 인수로 돌아간다.
- revert 전에 이동 뒤 멈춘 작업(`<path>.stagekeeper-removing-*`)이 있으면, 이 판으로 `cleanup`을 끝내거나 `git worktree move`로 원래 경로에 되돌린 뒤 revert한다.

## Completion or Closure Notes

완료 기록(`status: "completed"`일 때 작성):

- completed-at: 2026-12-03
- verification-summary: front matter와 같다.
- implementation PR/commit: [#531](https://github.com/Sangeok/stagekeeper/pull/531), 병합 커밋 `ac36bd6e`. 제안 `660ace91`, 구현 `c38203ad`, 이후 시험·문서 보정과 dev 병합 커밋
- changed files summary: `scripts/pr`의 사용 확인(`process-usage/canary*.mjs`, `move-check.mjs`, `process-usage*.mjs`), 정리 흐름(`index.mjs`, `git-workspace.mjs`)과 시험, `check.yml`, AGENTS, `verification.md`, CI 핸드북, 상위 SDD·ADOPT 계획, 자동 수정 시험의 예시 변수. Windows 관측 후보(`platform/*`, 반례 시험과 도우미)와 `macos-closeout-profile.mjs` 삭제
- remaining follow-up: ADOPT 5단계의 일반 권한 Windows 개발 PC 인수, 다음 macOS 작업의 `complete` 한 번 정리 결과를 ADOPT 보고서에 기록. 지운 반례 시험의 [post-merge] 이슈 #458은 원인과 조치를 적고 닫았다

닫힘 기록(`status: "closed"`일 때 작성):

- 해당 없음

## Review Checklist

- [x] 모든 `{placeholder}`를 처리했고, pending 문서의 완료/닫힘 전용 `TBD` 외에는 현재 상태에 맞게 갱신했다.
- [x] `status`는 `pending`, `completed`, `closed`만 사용했다.
- [x] 문서 위치와 `status`가 일치한다.
- [x] `stage`는 pending 문서에서만 사용했다.
- [x] `stage: "approved"`라면 `approved-by`, `approved-at`, `approval-scope`가 모두 채워져 있다.
- [x] `proposal-size`는 standard 강제 조건에 맞게 standard다.
- [x] 승인 기록은 front matter를 단일 기준으로 사용한다.
- [x] 변경 범위와 제외 범위가 명확하다.
- [x] 영향 파일별 작업과 판단 근거가 적혀 있다.
- [x] 안전성 분석에서 삭제 조건과 런타임 side effect를 확인했다.
- [x] 검증 명령과 성공 기준이 적혀 있다.
- [x] 검증 실패가 있다면 기존 실패와 신규 실패를 구분했다. 로컬 동시 실행의 맥 관측 시간 초과는 환경 요인으로 기록했고, 남은 실패는 없다.
- [x] 잔여 리스크를 명시했다.
