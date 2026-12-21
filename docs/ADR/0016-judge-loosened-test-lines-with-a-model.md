---
status: "accepted"
date: "2026-12-09"
applies-to: [".github/workflows/test-changes.yml", ".github/actions/test-weakening/evaluate.mjs", ".github/actions/test-weakening/evaluator-prompt.md", "evals/test-weakening/", "docs/architecture/testing/writing.md"]
decision-makers: ["repository maintainer"]
consulted: []
informed: ["contributors", "Claude Code and Codex sessions"]
supersedes: []
superseded-by: null
---

# 같은 줄에서 느슨해진 테스트는 모델이 판정해 test-changes에 더한다

## Context and Problem Statement

ADR 0014의 `test-changes`는 테스트 삭제, 새 skip, 단언 수 감소를 센다. `assert.equal(x, 3)`을 `assert.ok(x)`로
바꾸거나 제한 시간을 늘리는 변경은 단언 수가 그대로라 잡히지 않는다. 이런 변경은 모양이 다양해 규칙으로 세기
어렵다. 같은 줄의 완화와 기한 증가를 병합 전에 어떻게 드러낼 것인가?

## Scope

이 ADR이 적용되는 범위:

- 기존 테스트 파일의 바뀐 부분(hunk) 중 지우거나 바꾼 줄이 있는 것
- 판정 넷(더 엄격해짐 `stricter`, 같음 `same`, 느슨해짐 `looser`, 기한 늘어남 `longer`)과 `test-changes` 상태

이 ADR이 다루지 않는 범위:

- 새로 추가한 테스트 파일, 테스트가 아닌 파일
- 이유가 사실인지. 사용자가 병합 보고에서 본다.
- 봇과 fork의 PR(ADR 0014와 같음)

## Decision Drivers

- 같은 줄의 완화는 규칙으로 세기 어렵고, 단언 수 비교로는 보이지 않는다.
- 모델이 판정해도 PR 코드는 실행하지 않아야 하고, PR이 판정 기준을 바꿀 수 없어야 한다.
- 본문만 고칠 때 모델을 다시 부르지 않아야 한다.
- 모델이 꺼져 있는 상태가 눈에 보여야 한다.

## Considered Options

- 지시만 두고 검사하지 않는다([테스트 작성 규칙 7절](../architecture/testing/writing.md#7-테스트를-약하게-만들지-않는다))
- 단언 모양을 규칙으로 비교한다
- CI에서 모델이 hunk마다 판정한다

## Decision Outcome

Chosen option: "CI에서 모델이 hunk마다 판정한다", because 규칙 비교는 모양이 다양한 완화를 놓치고, 과거 PR에서
모델이 규칙이 못 잡은 완화를 찾았기 때문이다.

- 판정: base 커밋의 `evaluate.mjs`가 merge 커밋의 첫 부모와 비교한 hunk를 `claude-sonnet-5-5`에 보낸다. 지시문은
  `evaluator-prompt.md`이고 `--system-prompt-file`로 넘긴다. 도구·MCP·설정 파일을 끄고, PR의 `CLAUDE.md`를 읽지
  않도록 빈 임시 폴더에서 실행한다. diff는 데이터로만 넘긴다.
- 실패: `looser`나 `longer`인 hunk의 파일이 `## 테스트 변경` 절에 없으면 `test-changes`가 failure다.
- 평가 못함: 8,000자가 넘는 hunk, 여섯 묶음을 넘는 hunk, 답이 없거나 읽을 수 없는 hunk는 요약에 적고 실패시키지 않는다.
- 호출 실패: 모델 호출 자체가 실패하면(인증, 연결, 한도) 다른 이유로 실패하지 않는 한 `test-changes`를 error로 둔다.
  job을 다시 돌리면 다시 평가한다.
- 진행 중: 실행은 시작하자마자 `test-changes`를 pending으로 쓴다. 새 커밋에 상태가 없는 동안 병합 상태가 `CLEAN`이 되지
  않게 한다.
- 재사용: 평가 결과를 `test-evaluation-<PR head>-<base>` artifact로 30일 둔다. 본문 수정 등으로 다시 돈 실행은 그
  artifact로 판정한다. 같은 커밋을 앞선 실행이 아직 평가 중이면 그 실행이 끝나기를 기다렸다가(최대 10분) 그 artifact를 쓰고,
  본문은 기다린 뒤에 읽는다. 앞선 실행이 남긴 결과를 늦게 쓴 pending이 덮는 경합을 없애기 위해서다.
- 토큰: `E2E_CLAUDE_OAUTH_TOKEN`을 평가 step에만 넘긴다. `agent-eval`, `pipeline-smoke`, 자동 수정과 같은 구독이다.
- 평가지: `evals/test-weakening/`(ADR 0015)의 사례 40개를 2회 돌려 매회 모든 사례의 판정(느슨·기한 여부)이 맞아야
  지시문이나 모델 변경을 받아들인다.

### Acceptance

2026-12-09 저장소 maintainer가 제안서 3단계로 승인했다(사전 평가와 구독 토큰 사용 포함).

### Consequences

Positive:

- `assert.equal`을 `assert.ok`로 바꾸거나 제한 시간을 늘린 PR이 이유 없이 에이전트 경로로 병합되지 않는다.

Negative / trade-offs:

- 기존 테스트를 바꾼 커밋마다 구독 사용량이 든다. 사전 평가에서 40개 사례를 두 번 도는 데 약 20초였다.
- 모델 판정은 흔들린다. 사전 평가에서 판정은 매번 같았지만, 네 판정이 정확히 일치한 수는 한 번 39/40이었다.
- 평가 대상 파일이 바뀐 PR은 판정 결과보다 평가지 결과를 먼저 봐야 한다. 알림만 하고 막지 않는다.

### Confirmation

- `.github/actions/test-weakening/evaluate.test.mjs`와 `changes.test.mjs`가 나누기, 답 읽기, 호출 실패, 판정을 고정한다.
- `npm run evals -- test-weakening`과 `evals/test-weakening/baseline.json`이 판정 품질을 기록한다.
- 임시 base 연습 PR #632(2026-12-09): 이유 없는 `equal`→`ok` 변경이 failure, 이유를 쓰자 같은 커밋에서 재사용으로 success,
  평가 중 본문 수정은 앞선 실행을 기다린 뒤 success였다.

## Pros and Cons of the Options

### 지시만

- Good, because 비용이 없다.
- Bad, because 에이전트가 지시를 어겨도 아무도 모른다.

### 규칙 비교

- Good, because 결정적이고 무료다.
- Bad, because 단언 모양, 정규식, 오차, 제한 시간 위치가 다양해 놓침이 많고, 고칠수록 규칙이 길어진다.

### 모델 판정

- Good, because 모양이 다른 완화도 같은 기준으로 판정한다.
- Bad, because 구독 사용량과 판정 흔들림이 있다.

## More Information

- 사전 평가: 과거 PR 77개의 553 hunk에서 1-4·1-5가 못 잡은 완화 3건(#403 제한 시간 증가, #493 equal→includes,
  #529 skip 제거와 좁아진 비교)을 찾았고, 두 번 돌려도 같았다. 세부는 [제안서](../proposals/completed/2026-12-09-pre-merge-test-weakening.md)의
  Verification Results에 있다.
- 근거: anthropics/claude-code-security-review(diff만 보고 판정), claude-code-action 보안 안내(최소 권한, 프롬프트 주입 대비).
