---
status: "accepted"
date: "2026-12-16"
applies-to: ["scripts/checks/test-writing/", "package.json", ".github/workflows/check.yml", "docs/architecture/testing/writing.md"]
decision-makers: ["repository owner"]
consulted: []
informed: ["contributors and coding agents"]
supersedes: []
superseded-by: null
---

# 새 테스트의 명확한 작성 오류는 차단하고 검토가 필요한 경우는 경고한다

## Context and Problem Statement

기존 단언을 모두 제거하면 약화 검사가 실패한다. 반면 처음부터 본문이 빈 테스트는 추가해도
이 검사를 통과했다. 같은 검사를 단순히 새 테스트까지 넓히면
다른 파일의 보조 함수가 수행한 단언을 놓쳐 유효한 테스트를 막을 수 있다.
신규 테스트에서 어떤 조건이 병합을 막을 만큼 명확한가?

## Scope

저장소가 검사하는 테스트 파일에서 새로 생긴 작성 문제에 적용한다. 기존 테스트의 약화 판정,
테스트를 정리할 때 필요한 근거와 PR 사유 확인은 각각 유지한다. 제품 코드, 검사 대상의
실행 환경, 게이트 수, 자동 수정 권한을 확대하지 않는다.

## Decision Drivers

- PR에서 새로 도입한 문제를 작성자가 로컬에서도 재현할 수 있어야 한다.
- 제목이 실행 시점에 결정돼도 본문이 비어 있는지 확인할 수 있다.
- 선언 한 줄에서 판단할 수 없는 조건은 오탐과 검토 비용을 함께 고려한다.

## Considered Options

1. 기존 약화 검사와 수동 리뷰를 유지한다.
2. 모든 테스트에 직접 단언과 구체적인 예외 조건을 일괄 요구한다.
3. 새로 생긴 작성 오류와 검토 신호를 분리하고 기존 코드 전체를 따로 조회한다.

## Decision Outcome

세 번째 방식을 채택한다. 빈 테스트, 항상 성공하는 상수 단언만 있는 테스트, 집중 실행 설정,
결과를 버린 비동기 단언은 오류로 처리한다. 같은 그룹의 정적 제목 중복, 예외 조건 생략,
단언 누락 의심은 경고로 표시한다. 규칙별 적용 범위와 예외는
[테스트 작성 규칙](../architecture/testing/writing.md)에 둔다.

[자동화 조사](../investigations/completed/2026-12-15-test-writing-automation-investigation.md)의
`c92c3bdd`에서 예외 단언 929개 중 241개가 인수 하나를 사용했다.
이 중에는 거부 뒤의 저장 상태까지 확인하는 사례도 있었다. 비동기 단언의 반환값을
변수에 담은 7개 사례는 모두 뒤에서 기다렸다. 이 때문에 인수 개수나 바로 앞의
`await`만으로 테스트가 잘못됐다고 판단하지 않는다.

변경분에서 새로 생긴 위반을 찾고, 줄 번호 이동으로 이전 경고가 반복되지 않게 한다.
전체 상태는 `npm run verify:test-writing -- --all`로 확인한다.
PR에서는 기준 커밋의 검사 코드를 사용하며, 해당 코드가 아직 없는 최초 도입 시점의 실행 경로는
[검증 문서](../architecture/verification.md)에 기록한다.

### Acceptance

저장소 소유자가 2026-12-16 대화에서 1차 오류 네 가지와 2차 경고 세 가지의 도입을 요청했다.
3차 후보인 유사 본문, 구현 의존성, 고정 시간 대기, 실행 비용 분석은 보류한다.

### Consequences

경고만으로 병합을 차단하지 않는다. 테스트가 실행 중에 무엇을 관찰하는지, 같은 상황에서
다른 검증과 실제로 겹치는지는 리뷰어가 확인한다. 파싱이나 기준 비교에 실패한 경우에는
검사 실패를 알린다. 동적 코드와 보조 함수의 모든 효과를 추적할 수는 없다.

### Confirmation

신규 파일과 기존 파일에 추가한 사례를 모두 확인한다. 같은 위반을 한 번 더 추가했을 때,
줄만 이동했을 때, 정상적으로 반환값을 기다릴 때의 결과를 각각 대조한다.
로컬 명령과 CI 경로에서 같은 입력의 규칙·위치·종료 결과를 확인하고,
[핸드북의 사례](../handbook/testing/automation.html#simulator)를 구현과 대조한다.

## Pros and Cons of the Options

| 방식 | 장점 | 비용과 한계 |
| --- | --- | --- |
| 수동 리뷰 | 문맥을 읽을 수 있다 | 신규 빈 테스트도 사람이 매번 찾아야 한다 |
| 일괄 차단 | 기준이 단순하다 | 보조 함수와 정상 비동기 패턴을 잘못 막을 수 있다 |
| 변경분 판정과 전체 검사 | PR에서 새 문제를 찾고 기존 경고를 따로 검토할 수 있다 | 비교 기준과 정적 분석의 예외 사례를 관리해야 한다 |

## More Information

[ADR 0014](./0014-list-weakened-tests-with-a-commit-status.md)와
[ADR 0016](./0016-judge-loosened-test-lines-with-a-model.md)은 기존 검증을 약하게 만든 변경의 보고 방식을,
[ADR 0021](./0021-preserve-regression-detection-when-consolidating-tests.md)은 통합·삭제 근거를 다룬다.

## Review Checklist

- [x] 두 단계의 적용 범위와 보류 항목을 구분했다.
- [x] 오탐 사례와 판단 근거, 대안을 기록했다.
- [x] 승인 범위와 실제 확인할 동작을 적었다.
