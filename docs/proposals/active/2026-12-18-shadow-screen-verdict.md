---
status: pending
stage: approved
proposal-size: standard
created-at: "2026-12-18"
approved-by: user
approved-at: "2026-12-18"
approval-scope: "격리된 구현·검증. 실제 required 변경, 병합과 배포는 별도 결정."
completed-at: null
verification-summary: null
closed-at: null
closed-by: null
closed-reason: null
owners: []
related:
  - "docs/architecture/verification.md"
  - "docs/bugs/completed/2026-12-23-screen-verdict-stays-pending.md"
  - "docs/ADR/0019-judge-captured-screens-against-the-pr-summary.md"
---

# dev 화면 판정 상태를 먼저 관찰한다

## Goal

화면 변경 PR에서 일반 CI 성공과 실제 시각 판정 성공을 구분한다. 기존 required CI, 화면 첨부 요건, 로컬 `pr complete`와 작업 정리는 변경하지 않는다. 병합 규칙을 켜는 변경은 이 패치에 없다.

## Proposal

- `stagekeeper/screen-verdict`는 열려 있는 dev PR의 **현재 head**에 기록한다. 전체 변경 파일 수와 이름 변경 전·후 경로를 읽고 기존 화면 파일 규칙에 해당하지 않으며 명시적 Screen checks도 없을 때만 비대상으로 통과시킨다. 데이터가 부족하면 통과시키지 않는다.
- 대상이면 dev에서 실행된 판정이 만든 영수증만 읽는다. PR 번호, 저장소, head·base SHA, 본문 해시, 캡처 실행·회차·artifact ID, 판정 실행·회차·판정 해시를 대조한다. 본문 전체를 보수적으로 해시하므로 사소한 수정 뒤에도 다시 판정해야 할 수 있다. 캡처는 회차별 별도 artifact를 만든다. 과거 artifact는 기존 판정에서는 읽을 수 있지만 shadow에서는 재사용하지 않는다.
- 캡처 0장, 시간 초과, 누락·불안정·판정 불가, 증거 만료, 중단, 불완전한 파일 목록은 성공이 아니다. 전체가 동일해 실제로 검사한 화면이 0개인 경우도 대상 PR이면 통과시키지 않는다. 화면·상태를 정확하게 지정하거나 증거를 다시 만들어야 한다. 캡처 도구가 변경된 대상 PR이나 샘플이 없는 경로가 있으면 보수적으로 통과시키지 않는다.
- 남은 문제가 실제 `mismatch` 하나일 때만 shadow 실행 로그에 64자리 확인값이 표시된다. 개인 저장소의 실제 소유자가 **이 PR 댓글**에 한 줄로 `/stagekeeper judge-wrong <확인값> <직접 확인한 사유>`를 새로 작성한 경우만 예외다. 저장소 소유자의 숫자 ID와 사용자 유형을 API로 확인하고 수정 여부·작성 시각을 확인한다. 조직 저장소, 봇, 수정·삭제된 댓글은 인정하지 않는다. 다른 PR·판정·캡처 회차에서 재사용되지 않는다. 로컬 승인 문자열이나 관리자 전체 우회로 대체하지 않는다.
- 변경된 기준은 [원안의 기준 비교 표시](confirm-changed-screen-intent.md)를 유지한다. 승인 시에는 [일회성 재판정](../../architecture/verification.md#one-use-screen-rebaseline)으로 새 캡처를 시작한다. 이미 끝난 판정의 댓글만으로 통과하지 않는다.
- 이벤트는 합격 통보가 아니라 현재 상태를 다시 읽으라는 신호다. 저장소 단위로 직렬화하고 열린 dev PR을 다시 훑어서 합쳐진 이벤트를 놓치지 않게 한다. 이전 판정의 완료 이벤트도 최신 실행을 조회한다. 성공 전 재조회하고 같은 상태의 중복 게시는 생략한다. 서로 다른 열린 dev PR이 head SHA를 공유하면 구분할 수 없으므로 모두 막는다.
- 발행 요청을 만드는 작업은 이벤트에 따라 승인된 main 또는 dev의 워크플로 커밋을 사용한다. PR 코드를 실행하지 않으며 판정 영수증은 크기를 제한해 JSON으로만 읽는다. 화면 판정은 임의 PR 코드가 만든 스크린샷 내용의 진실성까지 보증하지 않는다.

## Verification plan and rollout

1. 기존 판정·로컬 완료 테스트와 새 상태 정책·GitHub 응답 모의 테스트를 실행한다. `#743`의 기존 실행은 새 영수증이 없으므로 녹색으로 소급 변환하지 않는다.
2. 브랜치 보호는 그대로 두고 별도 PR의 shadow 상태만 관찰한다. dev에서는 push·수동 요청에 따른 발행을 확인할 수 있다. 기본 브랜치의 `workflow_run`·`issue_comment`와 새 PR 알림을 통한 발행은 main에도 변경이 반영되어야 검증할 수 있다. dev에만 배치한 시점에는 전체 이벤트 연결이나 전용 앱 전환이 완료됐다고 간주하지 않는다. 기존 승인 없이 main에 올리지 않는다.
3. 호스팅된 실제 PR에서 비대상·정상 대상·증거 없음·실패·취소·동일 SHA 재실행·판정 기준 수정·소유자 승인 수정/삭제를 확인한다. 오래된 이벤트가 늦게 도착해도 최신 상태만 기록되어야 한다. 현재 dev의 화면 캡처·판정은 별도 동작이며 이 패치가 촬영 시간 초과를 고치는 것은 아니다.
4. **그 다음에만** 운영자가 필수 지정 여부를 결정한다. GitHub의 커밋 상태는 SHA 단위로 비동기 반영된다. 기준/댓글 수정과 상태 갱신 사이, API/이벤트 장애, 최종 조회와 POST 사이까지 원자적으로 병합을 막지는 못한다. 일반 Actions 계정 이름이나 상태 이름만으로 다른 writer를 구분할 수도 없다. 해당 간격이 허용되지 않는다면 승인 기준을 커밋에 고정하고, 다른 작업이 같은 이름을 게시할 수 없는 지정된 앱/검증된 독립 워크플로 및 병합 시점 검증을 먼저 마련한다. hosted 증거와 이 조건을 확인하기 전에는 required로 바꾸지 않는다.

## GitHub 호스팅 러너의 전용 앱 발행 계약

캡처와 모델 판정은 기존 작업에서 수행한다. 결과를 검증해 상태를 쓰는 두 작업만 `screen-verdict-publisher` 환경을 참조한다. 환경을 사용하는 작업은 [배포 객체를 만들지 않도록](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idenvironment) `deployment: false`를 지정한다.

| 작업 | 실행 출처 | 발행 범위 |
|---|---|---|
| `screen-verdict-shadow.yml`의 `reconcile` | main의 workflow_run·issue_comment, dev의 push·수동 요청·판정 종료 확인을 마친 통지 | 현재 화면 판정, 새 증거가 확인된 예약의 해제 |
| `screen-judge.yml`의 `controlled-rerun` | dev에서 수동으로 지정한 재촬영 요청 | 요청 기록, 해당 요청의 대기 상태, 발송 예약 |

### PR 이벤트 연결

- PR [#763](https://github.com/Sangeok/stagekeeper/pull/763)의 [실행 50940493104](https://github.com/Sangeok/stagekeeper/actions/runs/50940493104)는 공개 저장소의 `pull_request_target` 제한에 의해 시작되지 못했다. 저장소 정책을 변경하지 않고 직접 PR 이벤트를 발행 작업에서 제거한다.
- 기존 `screen-capture`는 PR 열림·동기화·다시 열림·리뷰 준비 이벤트를 받는다. 나머지 dev 대상 PR 편집·닫힘·초안 전환은 `screen-verdict-request`에 작업 하나로 받는다. 이 작업의 권한은 빈 목록이며 checkout, 시크릿 참조, PR 데이터 읽기, 상태 게시가 없다.
- main의 `screen-verdict-shadow`는 두 워크플로와 기존 `screen-judge`의 `workflow_run`을 재조회 신호로만 사용한다. 알림 실행의 데이터나 artifact를 판정의 권위 있는 증거로 사용하지 않고 현재 열린 dev PR과 기존 캡처·판정 증거를 다시 조회한다. 기본 브랜치의 해당 구성이 아직 이전 버전이면 새로운 신호 연결은 작동하지 않는다.

### 일반 판정 종료 뒤 재조회 통지

- [화면 판정 상태가 대기에 남는 결함](../../bugs/completed/2026-12-23-screen-verdict-stays-pending.md)에서는 일반 판정이 종료된 뒤에도
  자동으로 상태가 갱신되지 않았다. `screen-judge`에서 `judge`의 성공·실패 뒤 별도 `notify-shadow` job을 실행한다.
  신뢰하는 저장소의 dev `notify-shadow` job에만 이 통지용 `actions: write`를 부여하고 일반 토큰으로 dev shadow를 dispatch한다.
  기존 `judge` job의 권한을 유지한다.
  전달하는 것은 실행 ID·회차뿐이다. 판정·PR 입력, checkout, 환경 시크릿, 상태 쓰기는 없다. 실패 시 경고를 남기고
  기존 판정 결론을 유지한다.
- shadow의 dev 수동 dispatch 입력 `judge_run`, `judge_attempt`는 둘 다 생략할 수 있다. 하나라도 제공되면
  시크릿·발행 환경 없이 `actions: read`만 가진 별도 대기 job이 두 입력을 검증한다. 해당 저장소·소유자 ID, 판정 workflow 경로,
  dev의 dispatch·head, 일반 판정 이름, 일치하는 최신 실행 ID·회차를 조회한다. 12회 이내에 그 실행의 종료를 확인하면
  성공·실패·취소 등 종료 결론에 관계없이 발행기의 재조회를 허용한다. 다른 회차, 불완전한 응답, 시간 초과는 재조회를
  허용하지 않는다. 이전 회차가 이미 완료돼도 재실행으로 최신 회차가 바뀌면 그 통지는 거절한다.
- 이 대기는 발행 직렬화 그룹을 차지하지 않는다. `reconcile` job에서만 `controlled-rerun`과 비취소 그룹을 공유한다.
  기존 main의 실행·댓글 이벤트, dev push, 입력 없는 수동 요청은 그대로 즉시 재조회할 수 있다. 통지로 얻은 판정 정보로
  상태를 게시하지 않고 기존 발행기가 현재 PR·증거·승인·재촬영 원장을 다시 조회한다.
- hosted 검증에서는 캡처가 일반 판정을 자동 시작한 경우, 성공과 mismatch가 각각 별도 수동 shadow 요청 없이 상태에 반영되는지
  확인한다. 통지 실패나 판정 job의 건너뜀·취소, GitHub 기본 재실행으로 통지 job이 다시 실행되지 않는 경우는 누락 가능성이 남는다.
  PR 본문·댓글 수정 뒤 상태가 바뀌기까지의 간격도 별도 문제다. 필수 검사로 전환하지 않는다.

### 자격 증명과 실행 경계

- 환경의 허용 목록에는 브랜치 유형의 `main`과 `dev`만 등록한다. [환경 보호 규칙](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)은 실행 ref를 제한한다. 허용 브랜치의 다른 워크플로가 같은 환경을 참조할 수 있으므로 환경 이름, 참조하는 작업, 실행 코드, 외부 Action의 고정 버전 변경을 함께 검토한다. 환경 설정 자체로 특정 워크플로 파일만 강제할 수 있다고 가정하지 않는다.
- 환경 시크릿 `SCREEN_VERDICT_APP_PRIVATE_KEY`는 발행 단계에서만 사용한다. 앱 키를 저장소 공용 시크릿에 복제하지 않는다. 발행 프로세스는 메모리에서 서명하고, 조회·압축 해제 등 자식 프로세스에 키를 넘기지 않는다. PR 코드, 패키지 설치 또는 모델 실행에는 발행 권한이 없다.
- 저장소 `Sangeok/stagekeeper`의 ID는 `1350406315`, 소유 사용자 ID는 `103489700`이다. 발행자는 전용 앱 `stagekeeper-screen-verdict`를 사용한다. 규칙에 지정할 앱 ID `6323071`, 설치 ID `195526281`, 커밋 상태의 봇 사용자 ID `371746115`는 서로 구분한다.
- 실행 이벤트·브랜치·워크플로 경로와 체크아웃 SHA를 확인한다. 서명한 JWT로 앱, 설치, 소유자와 권한을 대조한 후 [설치 토큰](https://docs.github.com/en/rest/apps/apps#create-an-installation-access-token-for-an-app)을 요청한다. 저장소 ID를 한 곳으로 제한하고 메타데이터 읽기와 커밋 상태 쓰기만 요청한다. 토큰에 부여된 권한과 저장소 목록, 만료, 발행 봇을 재확인한다.
- 앱으로 `stagekeeper/screen-verdict`와 `stagekeeper/screen-rerun-intent`만 발행한다. 상태 이름의 대소문자를 구분하지 않고 최신 상태의 발행자 ID와 Bot 여부를 확인한다. 다른 작성자가 올린 최신 상태를 건너뛰고 이전 성공을 재사용하지 않는다. 일반 GitHub 토큰은 조회와 재촬영에만 사용한다.
- 발행을 시도한 뒤에는 성공·실패에 관계없이 [설치 토큰을 폐기](https://docs.github.com/en/rest/apps/installations#revoke-an-installation-access-token)한다. 응답을 잃었거나 폐기를 확인할 수 없으면 오류로 처리한다. 이전 상태가 남을 수 있으므로 새 요청은 원장과 최신 증거를 다시 읽는다.

### 전환 점검

1. 임시 RSA 키와 GitHub API 대역으로 서명, 발급 범위, 결과 발행, 오류 및 폐기를 시험한다. 환경 시크릿 누락과 잘못된 출처는 성공으로 처리하지 않는다.
2. 전환 전에 기존 재촬영 요청이 진행 중인지 확인한다. 새 발행자가 기존 공용 봇의 승인과 원장을 자동으로 승계하지 않도록 한다. 두 브랜치의 워크플로가 혼재하는 동안에는 필수 검사로 지정하지 않는다.
3. 실제 GitHub에서 허용된 두 작업과 금지된 ref의 동작을 확인한다. 임시 키 시험과 시크릿 이름 조회만으로 실제 환경 키 주입을 입증할 수 없다. 첫 실행은 관찰 상태로 유지하며, 응답 유실이나 본문·댓글 변경에 따른 시간차를 검증한 뒤 필수화 여부를 결정한다.

## 통제된 재촬영 요청

기존 화면 판정과 별도로 발행할 수 있는 명령은 아래와 같다. PR에 현재 통과 상태가 있고 같은
`dev` 기준·같은 head·같은 화면 자료인 때만 사용한다. 기존 자동 판정은 입력 없는 `operation`의
기본값으로 그대로 실행한다. 이 변경을 적용한 GitHub 환경에서 실제 명령과 상태 반영을 확인하기
전에는 운영 절차나 필수 검사로 지정하지 않는다.

```sh
gh workflow run screen-judge.yml --ref dev -f operation=controlled-rerun -f pr=<PR> -f head=<head SHA> -f capture_run=<run ID> -f capture_attempt=<current attempt>
```

- 신뢰하는 `dev` 워크플로 실행과 조회한 PR·head·base·판정 기준의 일치, 그리고 현재 캡처 실행·회차를
  확인한다. 원장은 커밋 상태 `stagekeeper/screen-rerun-intent`의 최신 항목이다. 원장에 PR 번호,
  캡처 실행 ID, 다음 회차 하한, 기준 해시, 요청을 시작한 워크플로의 실행 ID를 남긴다. head는 커밋
  상태의 SHA에 고정되며 상태 메타데이터에는 비밀값을 저장하지 않는다.
- 원장 기록을 읽어 확인하고 `stagekeeper/screen-verdict`가 같은 요청의 `pending`으로 조회된 뒤,
  발송 예약을 기록하고 다시 확인한다. 그 전에는 재실행 API를 부르지 않는다. shadow writer와 이
  job은 저장소 안에서 같은 Actions 동시성 그룹을 쓴다. 대기 job이 대체되거나 순서가 바뀌어도
  실제 실행된 job은 기존 원장과 캡처 상태를 다시 읽는다.
- 발송을 예약하기 전에 멈췄으면 같은 요청 워크플로를 다시 실행해 이어갈 수 있다. 예약 후에는
  API가 실패하거나 응답이 유실돼도 동일한 요청을 자동으로 다시 보내지 않는다. 예약을 지울
  근거는 동일 실행의 새 회차에서 나온 실제 판정 영수증뿐이다. PR 기준이 바뀌면 기존 증거를
  승계하지 않는다. 다른 PR이 같은 head를 사용하면 그 상태로 인정하지 않는다.
- 상태 기록은 append-only이며 GitHub는 SHA/상태 이름당 1,000개로 제한한다. 동일한 상태의 중복
  게시를 피하고, 작성자가 포함된 상태 기록을 최신순으로 읽는다. 조회 상한(100개씩 12페이지) 안에
  상태를 확인할 수 없거나 기록·조회가 실패하면 재실행하지 않는다. 발송 직전 동일한 예약 원장과
  pending 상태를 다시 읽어 확인한다. 해제 직전에도 동일한 예약과 검증된 verdict를 확인한다.
  다른 발행자의 최신 상태는 승인·중복 생략·해제의 근거가 될 수 없다.
  GitHub에 파일을 설치한 기본 위치에서
  워크플로 dispatch 입력, `GITHUB_TOKEN`으로 하는 실제 재실행, 상태 반영 타이밍의 끝까지는 별도
  검증이 필요하다. 이 job만 켠다고 GitHub 기본 재실행 버튼이나 다른 writer의 요청을 막지 않는다.
  기본 재실행 경로를 통제하지 못하면 즉시 차단을 보장할 수 없고, 필수화하지 않는다.

## 실환경 확인 결과 (2026-12-23)

병합하지 않는 시험 PR [#770](https://github.com/Sangeok/stagekeeper/pull/770)에서 #766과 #767이 병합된 `dev`로 확인했다. 시각은 UTC다.

| 상황 | 결과 |
|---|---|
| 촬영 전·촬영 중·판정 중 | `pending` |
| 판정 일치 | 판정 종료 29초 뒤 자동으로 `success` |
| 통제된 재촬영 | 08:22:00에 이전 성공을 `pending`으로 바꾼 뒤 08:22:07에 재촬영 시작. 새 판정 뒤 `success` |
| 통과한 PR의 본문 수정 | 약 28초 뒤 `pending` |
| 새 커밋 | 이전 성공을 쓰지 않고 `pending`부터 시작 |
| 판정 불일치 | 자동으로 `failure` |
| 촬영 취소 | `failure` |
| 이전 head의 판정 재시작 | 현재 head와 이전 head의 상태가 바뀌지 않음 |
| 다른 계정이 같은 이름으로 쓴 `success` | 26초 뒤 `error`, 이어서 `failure`로 되돌림 |
| 취소한 촬영의 GitHub 기본 재실행 | 약 35초 뒤 `pending` |

필수 검사로 바꾸기 전에 남은 문제는 두 가지다.

- 불일치로 멈춘 뒤 본문의 기준을 바르게 고치면 `basis-changed`로 계속 멈춘다. 새 커밋을 올려도 풀리지 않는다. 앱의 소유자 승인은
  `mismatch`에만 적용되고, `pr complete`의 `intent-changed`에 해당하는 길이 없다. #770에서 여섯 장면이 모두 일치해도 `failure`였다.
  [승인 경로 제안](confirm-changed-screen-intent.md)이 이 문제를 다룬다. main 승격과 실환경 확인이 끝나야 해결된 것으로 본다.
- 본문 수정과 GitHub 기본 재실행 뒤 이전 상태가 약 30초 남는다. 그 사이의 병합을 막지 못한다.

불일치한 판정의 소유자 승인 댓글, 이미 통과한 촬영의 기본 재실행, 응답 유실은 확인하지 않았다. 현재 필수 목록은 바꾸지 않았다.

### Held evidence is not approval

A stopped judgment with a verifiable capture and exact repository/PR/base/head is archived separately as
`screen-held-<PR>-<head>-attempt-<judge-attempt>/held-evidence.json` under its producing workflow run.
This attempt-specific artifact is not overwritten by the next judge attempt. It contains the unchanged
judgment, the exact receipt, and a digest of the capture report. The held judgment's content digest is not
the receipt's fingerprint of the PR body/base/head. Keep both. Retention is 30 days: if the original held
evidence cannot be recovered and independently verified, it cannot authorize a change of basis.

`all-scoped-assertions-observed` is a description of *this capture only*. It requires all explicit
assertions to be held on their named screen at 375 and 1280 pixels; a changed but undeclared screen,
a missing/duplicate/substituted row or answer, or an unchecked row cannot qualify. Unscoped legacy
assertions or incomplete evidence are `not-proven`. Neither value clears the original STOP, constitutes
owner approval, authorizes dispatch, makes a receipt pass, or changes the GitHub merge status. The
previous run ID on its own is a navigation aid, not an authenticated chain of custody.

The read-only history check compares each trusted dev judge’s exact receipt and judgment with the
original capture ZIP’s `report.json` (head, base, run ID and archive digest). GitHub’s nested PR ref
on a historical run can show the *current* PR commits. Its PR number, repository IDs and base branch
identify the PR; the archived report, immutable capture head and trusted judge identity identify
the historic commits. For the current candidate the nested refs must also match. Missing, expired,
ambiguous or oversized archives are not reconstructed. A separately authenticated one-use authorization,
new capture and independent judgment are still required for an actual rebaseline.

## Rollback

shadow를 중지해도 현재 required 목록·기존 `pr complete`와 원격 브랜치는 그대로다. 새 캡처 artifact 이름을 사용하는 실행은 실행 ID와 회차로 찾는다. 기존 실행의 이름과 댓글·판정 결과는 변경하지 않는다.

GitHub: [이벤트의 실행 조건](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run), [커밋 상태의 단위와 개수 제한](https://docs.github.com/en/rest/commits/statuses#create-a-commit-status).
