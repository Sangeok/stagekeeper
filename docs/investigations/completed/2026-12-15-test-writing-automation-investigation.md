---
status: "completed"
created-at: "2026-12-15"
completed-at: "2026-12-15"
owners: ["repository owner"]
related:
  - "docs/architecture/testing/README.md"
  - "docs/architecture/testing/writing.md"
  - "docs/handbook/ci/check-required/weakening.html"
  - "docs/investigations/completed/2026-12-15-test-maintenance-investigation.md"
  - "docs/ADR/0014-list-weakened-tests-with-a-commit-status.md"
primary-area: "신규 테스트의 작성 규칙과 PR 검사"
observed-environments:
  - "macOS, Node.js 26.4.0, TypeScript 5.9.3, 격리된 합성 Git 저장소와 메모리 실험"
  - "Stagekeeper 7548c4ab의 추적 테스트 파일 449개, c92c3bdd의 453개"
  - "2026-12-15 공개 GitHub 저장소의 검사 규칙, 실행 명령, PR 워크플로와 작업 기록"
conclusion-summary: "비어 있는 새 테스트와 의미 없는 상수 단언을 구분할 수 있었다. 단언 개수나 제목만 기준으로 삼으면 유효한 검사도 걸린다."
follow-up:
  - "docs/handbook/testing/automation.html"
  - "docs/ADR/0022-check-test-writing-in-ci.md"
---

# 새 테스트의 작성 규칙을 어디까지 자동으로 검사할 수 있는가

## Summary

기존 단언을 모두 지우면 현행 약화 검사가 실패한다. 처음부터 빈 사례를 추가하면 같은 검사를 통과했다.
두 경우를 구분하는 조건을 조사하고, 새 코드에 적용할 규칙을 19개 예시와 저장소의 테스트 코드에 대조했다.
[핸드북 시뮬레이터](../../handbook/testing/automation.html#simulator)에서 실제 동작과 도입안을 비교할 수 있다.
도입안의 차단·경고는 이 조사에서 검토한 선택지이며 현재 CI의 필수 조건에 추가하지 않았다.

## Problem

- **증상과 영향**. PR의 약화 검사가 통과해도 새 테스트가 의도한 동작을 전혀 관찰하지 않을 수 있다.
  반대로 모든 테스트에 직접 단언을 요구하면 보조 함수에서 검증하는 정상 사례도 거부할 수 있다.
- **빈도와 심각도**. 합성 입력으로 차이를 재현했다. 현행 코드에서 관찰한 작성 방식은 아래 표에 제시한다.
  실제 회귀 유출 빈도는 알 수 없으며 잘못된 검증 신호가 리뷰에 주는 영향을 중간으로 평가했다.
- **재현 조건**. 같은 이름의 기존 테스트에서 단언을 모두 없앤 경우와 빈 본문을 새로 추가한 경우의
  판정 차이를 비교한다. 두 파일은 모두 CI가 실행하는 경로에 둔다.

## Scope

[7548c4ab](https://github.com/Sangeok/stagekeeper/tree/7548c4abed78fa212e967331f87cae61bc7c5a62)의
검사기를 기준으로 합성 입력을 조사했다. 추가 후보는
[c92c3bdd](https://github.com/Sangeok/stagekeeper/tree/c92c3bdd1325affb8bc63376b6a6663086ca2cd7)까지 비교했다.
구문 분석에서 집계한 수는 코드에 등장한 호출 위치 수다. 반복문이 등록하는 실제 실행 횟수와 다르다.
제품 결함 판정, 테스트 삭제, 평가 모델 실행, CI 설정 변경은 범위에서 제외했다.

## Evidence

### 현재 검사와 새 사례의 차이

[필수 검사](../../../.github/workflows/check.yml)는 기준 커밋에서 판정 코드를 가져온다.
[검사기](../../../.github/actions/test-weakening/check.mjs)는 추적된 테스트 파일의 조건 없는 skip·todo,
실행 경로 누락과 필터를 확인한다. 단언이 사라졌는지는 수정·이름 변경 파일에서
[이전 단언 수가 양수였던 같은 이름의 사례](../../../.github/actions/test-weakening/assertions.mjs)를 비교한다.

[변경 이유 검사](../../../.github/actions/test-weakening/changes.mjs)는 별도의 커밋 상태를 남긴다.
새 파일은 비교에서 제외하고, [모델 평가 입력](../../../.github/actions/test-weakening/evaluate.mjs)은
기존 파일에서 삭제한 줄이 있는 변경 조각을 대상으로 한다. 추가만 한 빈 사례가 이 두 경로를 모두 통과할 수 있다.

### 공개 프로젝트가 선택한 범위

2026-12-15에 아래 프로젝트에서 검사 설정과 명령을 PR 워크플로까지 따라갔다.
실행 링크는 해당 단계가 실제로 실행된 예다. 모든 PR에서 실행된다거나 저장소의 브랜치 보호가
그 결과를 반드시 요구한다고 추론하지 않았다.

| 프로젝트 | 검사 내용과 Stagekeeper에서 참고한 점 | PR 근거 |
| --- | --- | --- |
| [Node.js](https://github.com/nodejs/node/blob/4ad989044d4c9a7289aae3d1adbe713ccc097f03/test/eslint.config_partial.mjs#L52-L106) | 예외 단언의 인수와 독립된 `assert.rejects()` 호출을 검사한다. 인수 개수와 비동기 결과 처리는 따로 평가했다. | [Linters](https://github.com/nodejs/node/blob/4ad989044d4c9a7289aae3d1adbe713ccc097f03/.github/workflows/linters.yml#L126-L151) · [실행](https://github.com/nodejs/node/actions/runs/49483020522/job/152330923853) |
| [Playwright](https://github.com/microsoft/playwright/blob/126d29c8ea93cd0771269d326f54238ba9858e87/utils/lint_tests.js#L21-L37) | 별도 스크립트가 테스트 목록을 읽고 집중 실행 설정을 금지한다. 로컬과 CI가 같은 검사 명령을 쓸 수 있다. | [PR 검사](https://github.com/microsoft/playwright/blob/126d29c8ea93cd0771269d326f54238ba9858e87/.github/workflows/pr-infra.yml#L8-L25) · [실행](https://github.com/microsoft/playwright/actions/runs/49437391623/job/152177796751) |
| [React](https://github.com/react/react/blob/29a6842177629e8873da8d45a304a55a122c0fb0/.eslintrc.js#L380-L416) | 자체 검증 함수를 쓰는 영역에서 단언 존재 규칙을 끈다. 직접 단언이 없다는 신호의 한계를 보여 준다. | [ESLint](https://github.com/react/react/blob/29a6842177629e8873da8d45a304a55a122c0fb0/.github/workflows/shared_lint.yml#L41-L60) · [실행](https://github.com/react/react/actions/runs/49435332771/job/152170667228) |
| [Grafana](https://github.com/grafana/grafana/blob/0c76478ffca85c9b7ca49c2e1b30776b819b8f03/eslint.config.js#L464-L493) | 일부 테스트에서 검증 함수 이름을 지정한다. 이 저장소에서는 가져온 모듈과 함수까지 확인하는 방식을 검토했다. | [프런트엔드 검사](https://github.com/grafana/grafana/blob/0c76478ffca85c9b7ca49c2e1b30776b819b8f03/.github/workflows/frontend-lint.yml#L41-L96) · [실행](https://github.com/grafana/grafana/actions/runs/49486630674/job/152343076368) |
| [Jest](https://github.com/jestjs/jest/blob/a47fa649a8f20e79f7740d59941e2388cfe89a51/eslint.config.mjs#L434-L457) | 같은 범위의 중복 제목과 잘못된 단언을 검사한다. 여기서는 제목이 같아도 검증 대상이 다를 수 있어 제목 구분을 권한다. | [정적 검사](https://github.com/jestjs/jest/blob/a47fa649a8f20e79f7740d59941e2388cfe89a51/.github/workflows/nodejs.yml#L59-L85) · [실행](https://github.com/jestjs/jest/actions/runs/49227385537/job/151443137103) |
| [Vue](https://github.com/vuejs/core/blob/c38f697f17840716c2ce6cdaba26ed7853b1c1e3/eslint.config.js#L81-L100) | 비활성화와 집중 실행을 오류로 처리한다. 여기서는 필요한 OS 조건부 skip을 구분한다. | [PR 검사](https://github.com/vuejs/core/blob/c38f697f17840716c2ce6cdaba26ed7853b1c1e3/.github/workflows/autofix.yml#L3-L36) · [실행](https://github.com/vuejs/core/actions/runs/49488425520/job/152348818103) |
| [Prettier](https://github.com/prettier/prettier/blob/f283d7f33a8bfc1e1812e3d70a4192d3c33715dc/scripts/format-test-lint.js#L16-L57) | 포맷 검사 디렉터리에 실행 파일이 있는지 확인한다. 파일의 존재와 본문의 품질은 별도로 확인해야 한다. | [Lint](https://github.com/prettier/prettier/blob/f283d7f33a8bfc1e1812e3d70a4192d3c33715dc/.github/workflows/lint.yml#L43-L56) · [실행](https://github.com/prettier/prettier/actions/runs/49486656474/job/152342923811) |

### 저장소에서 세어 본 결과

TypeScript로 각 파일을 파싱하고 `node:test`와 `node:assert/strict`에서 가져온 이름을 추적했다.
제목은 파일과 직접 상위 테스트 그룹이 같을 때 비교했다. `t.test` 17곳은 제목 집계에서 제외했다.

| 관찰 항목 | 7548c4ab | c92c3bdd |
| --- | ---: | ---: |
| 추적한 테스트 파일 | 449 | 453 |
| 정적 제목이 있는 `it`·`test` 호출 | 2,873 | 2,903 |
| 보간식·변수·문자열 결합 등 동적 제목 | 136 | 144 |
| 같은 범위의 중복 정적 제목 | 1쌍 | 1쌍 |
| `assert.throws` 호출 중 인수 1개 | 161 / 495 | 161 / 502 |
| `assert.rejects` 호출 중 인수 1개 | 80 / 405 | 80 / 427 |
| 비동기 단언의 결과를 변수에 저장하고 나중에 기다림 | 7 | 7 |
| `assert.rejects` 결과를 독립된 표현식에서 바로 버림 | 0 | 0 |

- **제목**. [같은 이름의 두 사례](https://github.com/Sangeok/stagekeeper/blob/c92c3bdd1325affb8bc63376b6a6663086ca2cd7/packages/shared/plans/limits.test.mjs#L46-L59)가 각각 `withinLimit`과 `capReason`의 거부를 검사한다. 제목만 보고 하나를 지우면 한쪽 검증을 잃는다.
- **예외**. 인수가 하나인 241곳을 모두 금지하면 [다양한 입력의 거부](https://github.com/Sangeok/stagekeeper/blob/c92c3bdd1325affb8bc63376b6a6663086ca2cd7/packages/shared/configuration/workspaces.test.mjs#L5-L11)와 [거부 뒤 남은 서버 목록까지 대조하는 사례](https://github.com/Sangeok/stagekeeper/blob/c92c3bdd1325affb8bc63376b6a6663086ca2cd7/plugin/bin/harness-codex.test.mjs#L140-L151)도 걸린다. [Node.js 문서](https://nodejs.org/api/assert.html#assertrejectsasyncfn-error-message)에 따르면 두 번째 인수로 설명 문자열만 넣어도 예외 종류를 제한하지 못한다.
- **비동기**. [취소 순서 검사](https://github.com/Sangeok/stagekeeper/blob/c92c3bdd1325affb8bc63376b6a6663086ca2cd7/tests/server/async-control.test.ts#L22-L42)는 거부 검사를 먼저 준비하고 취소한 뒤 기다린다. 호출 앞에 무조건 `await`를 붙이면 취소를 실행하기 전에 대기하게 된다.
- **도구가 세지 못하는 단언**. 기존 `assertionCounts`로 7548c4ab에서 인식한 2,883개 중 4개가 0으로 집계됐다. 3개는 [다른 파일의 검증 함수](https://github.com/Sangeok/stagekeeper/blob/7548c4abed78fa212e967331f87cae61bc7c5a62/tests/build-output/fixtures/action-manifest.ts#L55-L58)를 호출했고, 1개는 [먼저 해제한 비동기 작업의 정상 완료](https://github.com/Sangeok/stagekeeper/blob/7548c4abed78fa212e967331f87cae61bc7c5a62/tests/server/async-control.test.ts#L58-L63)를 기다렸다. 이 집계는 이름과 호출 인식 방식이 위 표와 다르다.

### Unknowns

실험은 정적으로 추적 가능한 호출을 대상으로 했다. 래퍼가 생성한 테스트, 동적으로 바뀌는 함수,
실행 중 어떤 분기가 선택되는지, 실제 회귀 검출력은 구문만으로 확정할 수 없다.
실험 환경은 Node.js 26이었다. 제안한 규칙을 CI의 Node.js 22에서 검증하거나 실제 PR의 오탐률을 측정하지 않았다.

## Hypotheses

| ID | 가설 | 확인할 증거 | 판단 |
| --- | --- | --- | --- |
| H1 | 현행 검사가 새로 추가한 빈 테스트도 막는다 | 기존 사례의 단언을 지웠을 때와 같은 판정인지 비교 | `ruled-out` |
| H2 | 명확한 위반만 좁게 탐지하면 준비한 정상 사례를 통과시킬 수 있다 | 위반 8건과 정상 11건을 함께 확인 | `confirmed` (합성 입력 한정) |
| H3 | 직접 단언이 보이지 않으면 유효한 검증이 없다 | 단언 0개로 집계된 본문과 호출 대상을 확인 | `ruled-out` |
| H4 | 같은 범위의 같은 제목은 검증 중복을 뜻한다 | 두 사례가 호출하는 함수와 실패 조건을 비교 | `ruled-out` |

## Verification

1. 격리된 Git 저장소에 실행 대상 `*.test.mjs`와 정상 단언이 있는 기준 커밋을 준비했다.
   사례마다 기준과 변경을 비교해 `check.mjs`의 종료 코드와 `changes.mjs`의 상태를 따로 읽었다.
   모델은 호출하지 않고 입력이 되는 변경 조각까지만 확인했다.
2. 별도 메모리 실험에서 TypeScript 구문 트리로 빈 본문, 성공하는 상수 단언만 있는 본문,
   `.only`와 `{ only: true }`를 찾았다. 문자열 안의 코드, 가려진 이름, 다른 라이브러리,
   보조 함수, 상태를 바꾸는 반복 호출과 조건부 skip을 정상 대조군에 포함했다.
3. [Node.js의 단언 횟수 검사](https://nodejs.org/api/test.html#contextplancount-options)는
   `t.plan(1)`을 설정한 뒤 배열의 원소마다 `t.assert.ok`를 한 번 호출해 비교했다.

| 확인 항목 | 관련 가설 | 결과와 해석 |
| --- | --- | --- |
| 현행 검사 12가지 합성 입력 | H1 | 신규 파일과 기존 파일에 추가한 빈 사례, 새 상수 단언, 복제한 본문, 새 `it.only`가 약화 검사를 통과했다. 기존 단언을 모두 없앤 경우, 조건 없는 skip·todo, 실행 경로가 없는 파일은 차단됐다. |
| 좁은 구문 검사 | H2 | 준비한 위반 8건을 찾고 정상 11건을 통과시켰다. 7548c4ab의 449개 파일에서 이 네 형태의 후보는 0건이었다. 비동기 단언 결과를 버리는 경우는 위 표에서 별도로 조사했다. |
| 단언 도달 여부 | H3 | `if (false)` 안의 단언도 정적으로 1개로 집계됐다. 단언 횟수를 지정한 실행에서는 빈 배열이 0회로 실패하고 원소 한 개인 배열은 통과했다. |
| 보조 함수와 제목 | H3, H4 | 단언 0개로 집계된 4건에도 관찰 대상이 있었고, 같은 제목 두 개의 대상 함수가 달랐다. |

## Conclusion

실패 여부가 명확한 구문은 차단 후보로, 오류 조건과 보조 함수의 의도를 확인해야 하는 경우는 경고 후보로 구분할 수 있다.
제목 중복은 이름을 구분하라는 신호다. 어떤 회귀를 놓칠지는 [기존 사례의 정리 조사](./2026-12-15-test-maintenance-investigation.md)처럼
검증 대상과 상태 변화를 비교해 판단한다.

## Follow-up Actions

조사 당시에는 도입안과 예외 사례를 검토했다. 후속 구현에서 동적 제목의 본문 검사, 기존 경고의
반복 여부와 CI 버전의 Node.js에서의 판정을 확인하기로 했다. 2026-12-16의 범위 결정은
[ADR 0022](../../ADR/0022-check-test-writing-in-ci.md), 사용 예시는
[자동 검사 안내](../../handbook/testing/automation.html)에 있다.

## Review Checklist

- [x] 조사 기준 커밋과 실행 환경을 기록했다.
- [x] 공개 프로젝트의 실제 규칙과 이 저장소에 적용할 선택지를 구분했다.
- [x] 가설별 근거와 검증 결과, 측정하지 못한 범위와 후속 확인을 연결했다.
