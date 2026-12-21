---
status: "accepted"
date: "2026-12-15"
applies-to: ["docs/architecture/testing/", "AGENTS.md"]
decision-makers: ["repository owner"]
consulted: []
informed: ["contributors and coding agents"]
supersedes: []
superseded-by: null
---

# 기존 테스트를 정리할 때는 폐기된 계약과 남은 검증을 구분한다

## Context and Problem Statement

테스트가 삭제되거나 단언이 줄었다는 사실은 [기존 검사](./0014-list-weakened-tests-with-a-commit-status.md)에서
드러난다. 그러나 파일별 이유를 적어도 그 이유가 사실인지는 사람이 판단해야 한다.
기능 폐기와 검증 중복을 어떤 증거로 구분할 것인가?

## Scope

저장소의 테스트를 작성하거나 평가·통합·삭제할 때 적용한다. 테스트 배치, 자동 약화 판정,
병합 조건, CI 실행 범위는 그대로 유지한다.

## Decision Drivers

- 계약이 살아 있는 동안에는 회귀를 발견할 수 있어야 한다.
- 사라진 기능의 동작을 다른 테스트로 계속 증명할 필요는 없다.
- 여러 사례를 함께 정리할 때 각각의 대체 근거가 서로를 가리킬 수 있다.

## Considered Options

1. 정리 뒤 전체 통과와 커버리지로 판단한다.
2. 모든 삭제에 같은 결함 주입 증거를 요구한다.
3. 사유에 따라 증거를 구분하고 최종적으로 남는 검사들을 함께 검토한다.

## Decision Outcome

세 번째 방식을 채택한다. 기능을 폐기했다면 결정과 실제 제거 범위, 여전히 지원하는 호환 경로를 확인한다.
중복을 줄인다면 원래 잡던 결함을 정리 후에도 잡는지 확인한다. 두 사례가 서로를 대신한다는 설명으로
둘 다 제거하는 일을 막기 위해 마지막에 남는 검사들을 기준으로 판단한다.

[테스트 공통 기준](../architecture/testing/README.md)을 한 곳에 두고
[작성](../architecture/testing/writing.md)과 [정리](../architecture/testing/maintenance.md) 절차를 분리한다.
이렇게 하면 새 테스트의 필요성과 기존 테스트의 가치를 같은 기준으로 검토하면서
삭제에만 필요한 증거를 구체적으로 설명할 수 있다.

### Acceptance

저장소 소유자가 2026-12-15 대화에서 공통 기준과 문서 분리, 정리 판단에 필요한 두 가지 검증 원칙을 검토하고
문서에 적용하도록 요청했다. 개별 테스트를 삭제하거나 CI를 완화하는 결정은 포함하지 않는다.

### Consequences

중복 정리에는 결함을 재현하는 비용이 든다. 재현할 수 없으면 확인이 필요한 사항을 기록하고 삭제를 보류한다.
실패 이유와 검증 결과는 기존 PR 양식에 남기므로 새 보고서나 CI 상태를 추가하지 않는다.

### Confirmation

리뷰어는 PR의 `## Test changes`와 `## Verification`에서 폐기된 계약의 범위 또는
남은 검사와 그 실패 근거를 확인한다. 자동 검사가 통과해도 해당 근거를 대조한다.

## Pros and Cons of the Options

| 선택지 | 장점 | 한계 |
| --- | --- | --- |
| 통과와 커버리지 | 비용이 낮고 비교하기 쉽다 | 같은 줄을 실행해도 핵심 단언이 사라질 수 있다 |
| 일괄 결함 주입 | 검증 방식이 일관된다 | 폐기한 계약에도 이미 사라진 동작을 재현하게 한다 |
| 사유별 검증 | 남길 동작과 검출할 결함을 직접 확인한다 | 결함 선택과 실행 환경에 대한 리뷰가 필요하다 |

## More Information

[조사 기록](../investigations/completed/2026-12-15-test-maintenance-investigation.md)은
같은 빌드 결과에서 검사 범위가 겹친 사례와 똑같은 호출이 상태를 바꾼 사례를 대조한다.
기존 [테스트 배치 결정](./0002-test-code-organization.md)과
[단언 완화 판정](./0016-judge-loosened-test-lines-with-a-model.md)은 계속 적용한다.

## Review Checklist

- [x] 적용 범위와 유지할 정책을 구분했다.
- [x] 선택지별 장점과 비용, 채택 배경을 적었다.
- [x] 승인 범위와 리뷰어가 대조할 근거를 명시했다.
