---
status: "accepted"
date: "2026-12-09"
applies-to: ["evals/", "docs/architecture/README.md", "docs/handbook/evals/"]
decision-makers: ["repository maintainer"]
consulted: []
informed: ["contributors", "Claude Code and Codex sessions"]
supersedes: []
superseded-by: null
---

# 평가지(eval)는 루트 evals/에 대상별 폴더로 모은다

## Context and Problem Statement

저장소에는 모델의 판단이 맞는지 재는 평가지가 늘고 있다. 플러그인 init 스킬의 eval은 `plugin/evals/`에 있고,
`test-changes`의 평가자(제안서 [pre-merge-test-weakening](../proposals/completed/2026-12-09-pre-merge-test-weakening.md) 3단계)에도
정답 사례가 필요하다. 평가지를 각 대상 옆에 두면 무엇이 있는지, 모델을 바꿀 때 무엇을 돌려야 하는지 한 곳에서 볼 수
없다. 평가지를 어디에 어떤 구조로 둘 것인가?

## Scope

이 ADR이 적용되는 범위:

- 모델이나 모델에 주는 지시문이 바르게 판단하는지 재는 평가지: 사례, 정답, 통과 기준, 기준 점수, 실행 스크립트
- 루트 `evals/`의 폴더 구조와 `npm run evals`
- [아키텍처 규칙 6](../architecture/README.md#반드시-지키는-규칙)의 예외

이 ADR이 다루지 않는 범위:

- 평가 대상 자체. 평가자의 판정 코드와 지시문은 실행 위치에 남는다. `test-changes`의 지시문은 CI가 base 커밋에서
  꺼내 읽으므로 `.github/actions/test-weakening/evaluator-prompt.md`에 있다.
- 일반 테스트. 대상 옆에 두는 규칙(ADR 0002)이 그대로다.
- 평가지를 모델에게서 숨기는 방법. 나중에 따로 정한다.

## Decision Drivers

- 앞으로 생길 평가지를 한 폴더에서 보고 관리한다.
- 지시문이나 모델을 바꿀 때 어떤 평가지를 다시 돌려야 하는지 기계가 알려 줄 수 있어야 한다.
- 모델 판단은 같은 입력에도 흔들리므로 통과 기준과 기준 점수가 평가지마다 기록되어야 한다.
- 비용이 다른 평가지(1분짜리와 회당 수 달러짜리)를 구분해 돌릴 수 있어야 한다.

## Considered Options

- 평가 대상 옆에 둔다(`.github/actions/test-weakening/evals/`, `plugin/evals/`)
- 루트 `evals/`에 대상별 폴더로 모은다
- `scripts/` 아래에 둔다

## Decision Outcome

Chosen option: "루트 `evals/`에 대상별 폴더로 모은다", because 평가지를 한 곳에서 보고, 같은 형식의 설정 파일로
목록·실행·감시를 할 수 있기 때문이다. 별이 많은 에이전트 저장소도 같은 방식이다: google-gemini/gemini-cli와
cline/cline은 루트 `evals/`, continuedev/continue는 루트 `eval/`에 둔다. gemini-cli는 eval마다 신뢰 등급을 두고,
cline은 비용별 층과 기준 점수(`baselines/`)를 저장소에 둔다.

- 구조: `evals/<이름>/`에 `eval.json`(대상, 실행 명령, 층, 신뢰 등급, 반복 횟수, 감시 경로), 사례 파일, `baseline.json`,
  실행 스크립트를 둔다. 실행 결과 `evals/*/results/`는 커밋하지 않는다.
- 실행: `npm run evals -- <이름>`, `--all`. 목록과 사용법은 [evals/README.md](../../evals/README.md)에 있다.
- 기준 점수: 지시문이나 모델을 바꿔 그 변경을 받아들일 때만 `baseline.json`을 갱신한다.
- 감시: `test-changes`가 base 커밋의 `evals/*/eval.json`을 읽고, 감시 경로가 바뀐 PR의 요약에 돌려야 할 평가지를
  적는다. 막지는 않는다.
- 공용 코드: 평가지 둘 이상이 함께 쓰게 될 때 `evals/shared/`를 만든다.
- 예외: 따로 배포하는 독립 도구가 생기면 그 도구의 평가지는 도구 안에 둔다(gemini-cli의 `tools/caretaker-agent/evals`).
- 플러그인 init 스킬의 사례는 `evals/plugin/`에 있다. `claude plugin eval`은 플러그인 폴더의 `evals/`에서 사례를
  찾으므로 `agent-eval`이 플러그인 사본을 만들 때 그 사본의 `evals/`로 복사한다. 이 평가지는 셸 래퍼와 구독 토큰이 있는
  CI에서만 돌고, `npm run evals -- plugin`은 dispatch 명령만 알려 준다.

### Acceptance

2026-12-09 저장소 maintainer가 대화에서 결정했다. 저장소 규칙은 확장성을 위해 바꿔도 된다고 정했다.

### Consequences

Positive:

- 평가지 목록, 실행 방법, 기준 점수가 한 폴더에 있다.
- 평가 대상을 바꾼 PR에 다시 돌릴 평가지가 표시된다.

Negative / trade-offs:

- 평가 대상과 평가지가 다른 폴더에 있어 함께 고칠 때 두 곳을 연다. 감시 경로 알림으로 놓침을 줄인다.
- 기술 종류별 최상위 폴더를 만들지 않는 규칙 6에 예외가 하나 생긴다.

### Confirmation

- `.github/actions/test-weakening/changes.test.mjs`가 `eval.json`의 감시 경로 읽기와 알림을 고정한다.
- 새 평가지를 리뷰할 때 `eval.json`과 `baseline.json`이 있는지 본다.

## Pros and Cons of the Options

### 평가 대상 옆

- Good, because 대상과 평가지를 함께 고치기 쉽다.
- Bad, because 평가지가 저장소 곳곳에 흩어져 모델을 바꿀 때 무엇을 돌릴지 찾기 어렵다.

### 루트 `evals/`

- Good, because 한 폴더에서 목록·실행·기준 점수를 관리한다.
- Bad, because 규칙 6의 예외가 필요하다.

### `scripts/` 아래

- Good, because 최상위 폴더가 늘지 않는다.
- Bad, because `scripts/`는 저장소 운영 명령의 자리이고(ADR 0004), 평가지는 사례와 정답이 중심인 데이터다.

## More Information

- ADR 0004는 `scripts/` 안의 배치를 정하며 이 결정과 겹치지 않는다.
- 첫 평가지는 `evals/test-weakening/`이다. 결정 과정은 [핸드북의 평가지 페이지](../handbook/evals/index.html)에 있다.
