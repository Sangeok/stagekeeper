---
status: "completed"
stage: null
resolution: "fixed"
severity: "high"
created-at: "2026-12-22"
completed-at: "2026-12-23"
found-in: "eb534be04f64236e5ac3b6d9644e5657bbc61877"
owners: ["maintainers"]
related:
  - "docs/ADR/0012-verify-screen-changes-with-a-project-skill.md"
  - "docs/ADR/0017-capture-changed-screens-in-ci.md"
  - "https://github.com/Sangeok/stagekeeper/pull/743"
  - "https://github.com/Sangeok/stagekeeper/actions/runs/50258768358"
  - "https://github.com/Sangeok/stagekeeper/actions/runs/50990902883"
  - "https://github.com/Sangeok/stagekeeper/actions/runs/50994367657"
primary-area: "ci/screen-capture"
observed-environments:
  - "ubuntu-latest | screen-capture | Node 22, Chromium headless shell | demo-owner"
fixed-by: ["https://github.com/Sangeok/stagekeeper/pull/767"]
conclusion-summary: "#767 이후 검증용 DB 프록시가 응답을 지연 없이 보내, #743의 장면을 더한 PR의 촬영이 360초 안에 끝나고 판정까지 통과한다."
follow-up: []
---

# 화면 촬영이 head의 장면을 다 찍기 전에 제한 시간에 걸린다

## Summary

장면을 추가한 #743의 `screen-capture`가 두 번 모두 head를 다 찍지 못해 비교가 0건이었다. 검증용 DB 프록시가
응답을 작은 조각으로 나누어 쓰면서 `TCP_NODELAY`를 켜지 않아, Linux에서 SQL 문장마다 약 40ms가 더 걸렸다.
이 지연이 DB 복원과 페이지 이동에 쌓였고, 저장 장면은 매번 15초를 기다리다 실패했다. #767에서 고쳤고 실제 PR의 촬영과 판정으로 확인했다.

## Symptom

- Expected: base와 head의 모든 화면과 장면을 375px·1280px에서 두 번씩 찍고 비교한다
  ([검증 문서](../../architecture/verification.md), [ADR-0017](../../ADR/0017-capture-changed-screens-in-ci.md)).
- Actual: head 촬영이 `timeout 360`에 걸려 exit 124로 끝난다. 로그의 마지막 오류는
  `browser.newContext: Target page, context or browser has been closed`다. 비교 결과와 화면 판정이 없다.
- Impact: 장면이 늘어난 PR은 화면 증거를 얻지 못한다. #743은 다시 실행해도 같은 결과였다. 장면을 늘리지 않은 PR도
  한쪽 촬영에 243~282초가 걸려 여유가 줄고 있었다.
- Severity: `high`. 화면 검증이 막히고, 로그의 오류 문구가 실제 원인을 가리키지 않는다.

## Reproduction

- Preconditions: ubuntu-latest, Node 22, workflow와 같은 고정 시계·오프라인 설정, 고치지 않은 촬영 도구.
- Steps: 아래 두 조합을 `npm run app:verify -- launch`로 띄우고
  `timeout 360 node scripts/verify/screens.mjs capture`를 실행한다.
  - 원래 조합: #743 head `eb534be0`(부모가 당시 base `c9adf055`라 병합 결과와 내용이 같다)
  - 최신 조합: dev `d214c473`에 `eb534be0`을 병합한 결과
- Result: 두 조합 모두 exit 124와 같은 `browser.newContext` 오류로 끝났다
  ([실행 50990902883](https://github.com/Sangeok/stagekeeper/actions/runs/50990902883)). macOS에서는 재현되지 않고
  원래 조합이 161초에 끝난다.

## Evidence

수정 전후 모두 같은 workflow, 같은 두 조합이다. 바꾼 것은 프록시의 `noDelay`뿐이다. 단계별 시간은 측정용 복사본이
제한 시간 없이 끝까지 찍은 값이다.

| 항목 | 원래 조합 전 | 원래 조합 후 | 최신 조합 전 | 최신 조합 후 |
| --- | --- | --- | --- | --- |
| 원본 도구, `timeout 360` | exit 124 | exit 0, 172초 | exit 124 | exit 0, 200초 |
| 찍은 화면·폭 조합 / unstable | 미완료 | 62 / 0 | 미완료 | 66 / 0 |
| 측정용 완주 시간 | 390.0초 | 175.1초 | 472.4초 | 199.2초 |
| 페이지 이동 합계 | 163.6초 | 83.8초 | 186.0초 | 96.5초 |
| DB 복원 합계 | 56.2초 | 4.5초 | 109.9초 | 10.7초 |
| 저장 장면 | 4/4 실패, 약 29.5초씩 | 4/4 성공, 약 7.5초씩 | 4/4 실패 | 4/4 성공, 약 7.8초씩 |

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 원래 실패 | 실행 50258768358, attempt 1·2 | base는 찍었고 head는 약 6분 뒤 exit 124 |
| 문장별 시간 | 실행 50990902883의 artifact | 복원 INSERT 1148개가 43~52ms(중앙값 45ms)로 일정하다. macOS 중앙값은 4ms |
| 저장 장면의 흐름 | 같은 artifact | Save 뒤 요청이 잦아들기까지 6.7초가 걸리고, 그 뒤 `Pipeline saved`를 15초 기다리다 실패한다 |
| 수정 후 | 실행 50994367657 | 위 표의 후 값. 저장 뒤 0.9~1.0초에 요청이 끝나고 알림을 찾는다 |

## Cause

- Cause: `scripts/verify/serial-proxy.mjs`는 백엔드 응답을 PostgreSQL 메시지 단위로 나누어 client socket에 쓴다.
  두 socket 모두 Nagle 알고리즘이 켜져 있어, 앞 조각의 ACK가 오기 전에는 다음 조각을 보내지 않는다. Linux의 받는 쪽은
  ACK를 약 40ms 미루므로 문장마다 그만큼 멈춘다. 결과는 두 가지다.
  - 페이지의 DB 조회와 장면 뒤의 DB 복원이 모두 느려져 전체 촬영이 360초를 넘는다.
  - 장면 도구는 단계마다 요청이 잦아들기를 기다린다. 저장 뒤 요청이 6.7초 이어지는 동안 4초짜리 알림이 사라져,
    다음 단계가 알림을 찾지 못한다. 이 실패가 네 번 반복되어 약 60초를 더 쓴다.
- Introduced: `03880947`(2026-12-08), 프록시를 처음 추가한 커밋.
- Why it was missed: 프록시 테스트는 응답의 정확성과 종료만 확인하고 걸린 시간을 보지 않았다. macOS에서는 지연이
  나타나지 않는다. CI에서는 촬영이 제한 시간 안에 끝나는 동안 느린 것이 드러나지 않았다.

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | 프록시 socket의 전송 지연 | 문장당 시간이 일정하고 Linux에서만 나타남 | `noDelay`만 바꿔 같은 workflow 실행 | confirmed |
| H2 | 브라우저가 스스로 종료됨 | 마지막 로그가 `newContext` 오류 | 제한 시간 없이 완주한 실행에 disconnect가 없음 | rejected |
| H3 | 장면의 이름이나 폭별 선택자가 틀림 | 저장 장면이 실패 | macOS와 수정 후 CI에서 모든 폭이 성공 | rejected |
| H4 | context나 연결이 쌓여 점점 느려짐 | 늦은 시점에 끊김 | 폭·회차별 시간이 96~97초로 일정 | rejected |

## Fix

- Approach: 프록시의 client·backend socket에 `noDelay`를 켠다. 제한 시간, 반복 횟수, 폭, 장면, 안정성 검사는 바꾸지 않는다.
- Alternatives: 제한 시간 연장은 지연과 저장 장면의 실패를 남긴다. 병렬 촬영은 DB와 브라우저를 나누어야 하고 원인을
  고치지 않는다. 메시지를 모아 한 번에 쓰는 방법은 버퍼 관리가 필요하고 `noDelay`만으로 지연이 없어졌다.
- Affected files: `scripts/verify/serial-proxy.mjs`, `scripts/verify/serial-proxy.test.mjs`
- Out of scope: 단계 뒤에 요청이 4초 넘게 이어지면 짧은 알림을 놓칠 수 있는 장면 도구의 순서. 지금은 약 1초라 여유가 있다.
- Design change: 없음

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 수정 전 회귀 테스트가 단언에서 실패한다 | Linux에서 수정 전 프록시로 실행 | 실패: 50개 조회에 2051ms | 실행 50994367657 |
| 수정 후 회귀 테스트가 통과한다 | 같은 job에서 수정 후 프록시로 실행 | 통과 | 실행 50994367657 |
| #743의 두 조합이 360초 안에 모두 찍힌다 | 고치지 않은 촬영 도구 | 62개와 66개, unstable 0 | 실행 50994367657 |
| 실제 `screen-capture`와 화면 판정이 #743의 세 장면에서 끝난다 | 병합하지 않는 시험 PR [#768](https://github.com/Sangeok/stagekeeper/pull/768) | 통과: 기존 60장 동일, 새 장면 6장, unstable 0, 판정 6/6 Match | 촬영 50996973518, 판정 50998973952 |
| 수정이 `dev`에 병합된 뒤 PR의 촬영이 정상이다 | 병합하지 않는 시험 PR [#770](https://github.com/Sangeok/stagekeeper/pull/770) | 통과: 완료된 촬영 네 번 모두 60장 동일, 6장 추가, unstable 0 | 촬영 51007500092(1·2회차), 51015704348, 51199800694(2회차) |

- Regression test: `scripts/verify/serial-proxy.test.mjs`가 여러 메시지로 답하는 조회 50개를 차례로 보내 1초 안에
  끝나는지 본다. 결함은 Linux에서만 나타나므로 macOS에서는 수정 전에도 통과한다.

## Resolution

- Outcome: `fixed`. #767이 `dev`에 병합됐고 Verification의 기준을 모두 확인했다.
- Fix: [#767](https://github.com/Sangeok/stagekeeper/pull/767), 병합 커밋 `09e433e1`
- Remaining risk: 저장 뒤 요청이 4초 넘게 이어지면 장면이 짧은 알림을 놓칠 수 있다. 수정 후 측정값은 약 1초다.
