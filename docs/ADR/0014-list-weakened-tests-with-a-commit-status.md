---
status: "accepted"
date: "2026-12-09"
applies-to: [".github/workflows/test-changes.yml", ".github/actions/test-weakening/changes.mjs", ".github/pull_request_template.md", "AGENTS.md", "docs/architecture/testing/writing.md"]
decision-makers: ["repository maintainer"]
consulted: []
informed: ["contributors", "Claude Code and Codex sessions"]
supersedes: []
superseded-by: null
---

# 기존 테스트를 약하게 만든 PR은 목록과 이유를 test-changes 커밋 상태로 확인한다

## Context and Problem Statement

`check (required)`는 테스트가 통과하는지만 본다. 코드를 지우면 그 코드의 테스트도 정당하게 사라지므로 테스트
삭제 자체를 막을 수는 없다. 최근 dev 병합 PR 200개 중 25개가 기존 테스트를 지우거나 skip하거나 단언을 줄였고,
그 PR은 대부분 에이전트가 만들고 `npm run pr -- complete`로 병합했다. 무엇이 약해졌는지와 그 이유를 병합 전에
누가, 어떻게 보게 할 것인가? 결정 과정은 [핸드북](../handbook/ci/check-required/test-weakening-plan.html)과
[제안서](../proposals/completed/2026-12-09-pre-merge-test-weakening.md)에 있다.

## Scope

이 ADR이 적용되는 범위:

- 기존 테스트의 삭제·이름 변경, 테스트 파일 삭제, 기존 테스트에 새로 붙은 skip·todo, 단언 수 감소의 목록
- PR 본문 `## 테스트 변경` 절의 파일별 이유와 커밋 상태 `test-changes`
- 판정 코드·`check.yml`·통합 시험 스크립트·테스트 명령이 미리 불러오는 파일의 변경 표시

이 ADR이 다루지 않는 범위:

- 단언 0개, 조건 없는 skip, PR에서 돌지 않는 테스트. `check/weakening`이 막는다([테스트 작성 규칙 7절](../architecture/testing/writing.md#7-테스트를-약하게-만들지-않는다)).
- 같은 줄의 단언 완화와 기한·반복 증가. 제안서 3단계의 평가자가 다룬다.
- 이유가 사실인지. 사용자가 병합 보고에서 본다.
- 봇이 연 PR. 자동 수정 PR은 원래 테스트로 판정하고(ADR 0010) 사람이 병합한다.

## Decision Drivers

- 지운 테스트가 정당한지는 기계가 정할 수 없다. 목록과 이유가 사람에게 보여야 한다.
- 이유는 PR을 연 쪽이 쓰므로 기록일 뿐이다. 실제 확인은 병합 허락 전에 사용자가 목록을 보는 것이다.
- 본문을 고치면 다시 판정되고, 새 커밋 없이 병합할 수 있어야 한다(ADR 0013과 같음).
- PR이 판정 코드를 고쳐 자기 검사를 무력화할 수 없어야 한다.

## Considered Options

- `check.yml`의 job으로 목록을 만들고 이유가 없으면 job을 실패시킨다
- 목록만 job 요약에 남기고 실패시키지 않는다
- 별도 workflow가 목록과 본문을 보고 커밋 상태 `test-changes`를 쓴다

## Decision Outcome

Chosen option: "별도 workflow가 목록과 본문을 보고 커밋 상태 `test-changes`를 쓴다", because 본문만 고쳐 다시
판정할 수 있고, 이유가 빠진 PR이 에이전트 병합 경로로 들어가지 않으며, 저장소가 PR 본문 확인에 이미 쓰는
방식(ADR 0013)과 같기 때문이다.

- 대상: merge 커밋을 첫 부모와 비교해 바뀐 테스트 파일(`*.test.*`)의 테스트 이름과 단언 수를 TypeScript AST로 센다.
  사라지거나 이름이 바뀐 테스트, 삭제된 파일의 테스트, 새로 skip·todo가 된 테스트, 단언 수가 줄어든 테스트가 있는
  파일이 목록에 오른다. 새로 추가된 파일은 보지 않는다.
- 통과: 목록의 파일마다 HTML 주석을 뺀 본문의 `## 테스트 변경` 절에 `- <경로>: <이유>` 줄이 있다. 목록이 비면
  본문과 관계없이 통과한다.
- 표시: `.github/actions/test-weakening/`, `check.yml`, `test-changes.yml`, `scripts/test-server-integration.mjs`,
  `check.yml`이 실행하는 npm 스크립트가 `--import`·`--require`로 불러오는 파일의 변경을 요약과 상태 설명에 적는다.
- 실행: `.github/workflows/test-changes.yml`이 PR을 열 때, 커밋을 올릴 때, 본문을 고칠 때, 다시 열 때, draft를 풀 때
  돈다. draft, 봇, fork의 PR은 건너뛴다. merge 커밋의 첫 부모에서 판정 코드를 꺼내 실행하고, PR 코드는 실행하지
  않는다. 첫 부모에 판정 코드가 없으면 건너뛰고 success를 쓴다.
- 결과: PR 커밋에 `test-changes`를 success나 failure로, 돌리지 못하면 error로 쓴다. 표는 job 요약에 남긴다.
- 병합: 필수 검사에는 넣지 않는다. `npm run pr -- complete`는 병합 상태가 `CLEAN`일 때만 병합하므로 성공이 아니면
  에이전트 병합이 멈춘다. 에이전트는 상태가 성공이어도 병합 허락을 구하기 전에 표를 사용자에게 보여 준다(AGENTS.md).

### 별이 많은 저장소에서 가져온 것과 다르게 한 것

| 결정 | 별이 많은 저장소와의 관계 | 근거 또는 이유 |
| --- | --- | --- |
| 사라진 테스트를 목록으로 비교 | 가져옴 | Apache TVM, testomatio/check-tests가 PR의 skip·삭제 목록을 비교한다 |
| 정당한 삭제를 자동으로 통과시키지 않음 | 다르게 함 | 지운 코드의 테스트를 통과시키는 규칙은 25개 PR을 21개로만 줄이고 우회 길을 만든다 |
| 이유를 본문에 쓰게 하고 커밋 상태로 판정 | ADR 0013을 따름 | job 실패는 본문을 고쳐도 같은 커밋에 예전 실패가 남을 수 있다 |
| 판정 코드를 첫 부모에서 실행 | 다르게 함 | `pull_request`는 PR의 workflow와 코드를 실행하므로, PR이 판정 코드를 고치면 자기 검사가 바뀐다 |

### Consequences

Positive:

- 기존 테스트를 약하게 만든 PR은 파일별 이유 없이 에이전트 경로로 병합되지 않는다.
- 사용자는 병합 허락 전에 무엇이 약해졌는지 표 하나로 본다.

Negative / trade-offs:

- 최근 200개 PR 기준으로 25개 PR에 이유 95줄이 필요했다.
- 이유가 사실인지는 보지 않는다. 에이전트가 쓴 이유도 통과한다.
- 사람이 GitHub 화면에서 병합하면 막히지 않는다.
- 본문을 고칠 때마다 `npm ci --ignore-scripts`가 돌아 1분 안팎이 걸린다.
- `check.yml`에서 검사를 지우는 PR은 막지 못하고 표시만 남는다.

### Confirmation

- `.github/actions/test-weakening/changes.test.mjs`가 목록, 본문 읽기, 판정, 표시 대상을 고정하고 `npm run test:scripts`로 돈다.
- `npm run verify:ci-coverage`가 `test-changes/changes` job과 verification.md의 CI 표를 대조한다.
- 연습 PR #624(2026-12-09): 이유 없이 테스트 하나를 지우자 `test-changes`가 failure였고, 본문에 이유를 쓰자 같은 커밋에서 success로 바뀌었다.

## Pros and Cons of the Options

### `check.yml` job 실패

- Good, because 필수 검사라 사람의 화면 병합도 막는다.
- Bad, because 본문을 고친 뒤 손으로 다시 돌려야 하고, `cancel-in-progress`가 있는 `check.yml`에 `edited` 트리거를 넣으면 실행 중인 검사가 취소된다.

### 목록만 남김

- Good, because 아무 PR도 막지 않는다.
- Bad, because 에이전트가 병합하면 아무도 읽지 않는다.

### 커밋 상태 `test-changes`

- Good, because 같은 이름의 최신 상태만 반영되어 본문 수정이 이전 판정을 덮어쓴다.
- Bad, because `statuses: write` 권한이 필요하다. 판정 코드는 첫 부모의 것을 쓰고 토큰은 상태를 쓰는 step에만 넘긴다.
