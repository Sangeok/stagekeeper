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
- 이벤트는 합격 통보가 아니라 현재 상태를 다시 읽으라는 신호다. 저장소 단위로 직렬화하고 열린 dev PR을 다시 훑어서 합쳐진 이벤트를 놓치지 않게 한다. 이전 판정의 완료 이벤트도 최신 실행을 조회한다. 성공 전 재조회하고 같은 상태의 중복 게시는 생략한다. 서로 다른 열린 dev PR이 head SHA를 공유하면 구분할 수 없으므로 모두 막는다.
- 특권이 있는 writer는 신뢰하는 dev checkout만 실행하고 PR 코드나 아카이브를 실행·추출하지 않는다. 판정 영수증은 크기를 제한해 JSON으로만 읽는다. 해당 상태는 화면에 관한 관찰 신호이지 임의 PR 코드가 만든 스크린샷 내용의 진실성을 보증하는 서명이 아니다.

## Verification plan and rollout

1. 기존 판정·로컬 완료 테스트와 새 상태 정책·GitHub 응답 모의 테스트를 실행한다. `#743`의 기존 실행은 새 영수증이 없으므로 녹색으로 소급 변환하지 않는다.
2. 브랜치 보호는 그대로 두고 별도 PR의 shadow 상태만 관찰한다. 기본 브랜치에 등록되어야 실행되는 `workflow_run`·`issue_comment`·수동 dispatch가 있으므로, dev에만 배치한 시점에는 이벤트가 모두 연결됐다고 간주하지 않는다. 기존 승인 없이 main에 올리지 않는다.
3. 호스팅된 실제 PR에서 비대상·정상 대상·증거 없음·실패·취소·동일 SHA 재실행·판정 기준 수정·소유자 승인 수정/삭제를 확인한다. 오래된 이벤트가 늦게 도착해도 최신 상태만 기록되어야 한다. 현재 dev의 화면 캡처·판정은 별도 동작이며 이 패치가 촬영 시간 초과를 고치는 것은 아니다.
4. **그 다음에만** 운영자가 필수 지정 여부를 결정한다. GitHub의 커밋 상태는 SHA 단위로 비동기 반영된다. 기준/댓글 수정과 상태 갱신 사이, API/이벤트 장애, 최종 조회와 POST 사이까지 원자적으로 병합을 막지는 못한다. 일반 Actions 계정 이름이나 상태 이름만으로 다른 writer를 구분할 수도 없다. 해당 간격이 허용되지 않는다면 승인 기준을 커밋에 고정하고, 다른 작업이 같은 이름을 게시할 수 없는 지정된 앱/검증된 독립 워크플로 및 병합 시점 검증을 먼저 마련한다. hosted 증거와 이 조건을 확인하기 전에는 required로 바꾸지 않는다.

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
  상태를 확인할 수 없거나 기록·조회가 실패하면 재실행하지 않는다. Actions의 공용 bot 이름은 개별
  workflow에 대한 인증이 아니므로 같은 상태를 쓰는 다른 workflow가 없다는 검증은 여전히 필요하다.
  GitHub에 파일을 설치한 기본 위치에서
  워크플로 dispatch 입력, `GITHUB_TOKEN`으로 하는 실제 재실행, 상태 반영 타이밍의 끝까지는 별도
  검증이 필요하다. 이 job만 켠다고 GitHub 기본 재실행 버튼이나 다른 writer의 요청을 막지 않는다.
  기본 재실행 경로를 통제하지 못하면 즉시 차단을 보장할 수 없고, 필수화하지 않는다.

## Rollback

shadow를 중지해도 현재 required 목록·기존 `pr complete`와 원격 브랜치는 그대로다. 새 캡처 artifact 이름을 사용하는 실행은 실행 ID와 회차로 찾는다. 기존 실행의 이름과 댓글·판정 결과는 변경하지 않는다.

GitHub: [이벤트의 실행 조건](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run), [커밋 상태의 단위와 개수 제한](https://docs.github.com/en/rest/commits/statuses#create-a-commit-status).
