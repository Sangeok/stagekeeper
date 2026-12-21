---
status: "completed"
created-at: "2026-12-06"
completed-at: "2026-12-09"
owners:
  - "repository owner"
related:
  - "docs/architecture/testing/writing.md"
  - "docs/architecture/testing/organization.md"
  - "docs/architecture/verification.md"
  - "docs/architecture/impl-verifier.md"
  - "docs/proposals/active/post-merge-auto-fix.md"
  - "docs/proposals/active/post-merge-auto-fix-trust.md"
  - "AGENTS.md"
  - "https://github.com/nodejs/node/blob/main/AGENTS.md"
  - "https://github.com/rust-lang/rust/blob/main/AGENTS.md"
  - "https://github.com/vercel/next.js/blob/canary/AGENTS.md"
primary-area: "AI 코딩 에이전트가 쓰는 테스트의 작성 기준(test-writing.md, AGENTS.md, verification.md 리뷰 체크리스트)"
observed-environments:
  - "공개 저장소의 기여 문서와 에이전트 지침 원문(2026-12-05, gh api로 기본 브랜치에서 읽음): JS/TS 저장소 9곳, 다른 언어 프로젝트 7곳, 테스트 원칙 문서 4종, 에이전트 지침 파일 약 50곳"
  - "이 저장소 origin/dev f05669d2(2026-12-06)의 문서와 테스트 파일, dev로 병합된 PR 40건(#507~#558)의 본문"
  - "이력 확인(2026-12-09, origin/dev 81fb41b7): dev로 병합된 PR 200건(#367~#614)의 테스트 diff와 본문, fix PR 19건(#505~#605)의 테스트를 부모 커밋 코드에서 실행(로컬 macOS, Node v26.4.0)"
conclusion-summary: "문서상 공백 넷은 사실이었지만 최근 병합 PR 200건과 fix PR 19건에서 그 공백으로 근거 없이 약해진 테스트나 수정 전에도 통과하는 회귀 테스트는 없었고, 약화 금지는 PR #613 제안서로, 나머지 보완은 PR #616으로 넘겼다."
follow-up:
  - "https://github.com/Sangeok/stagekeeper/pull/613"
  - "https://github.com/Sangeok/stagekeeper/pull/616"
---

# AI 에이전트 테스트 작성 기준의 공백 조사

설명 페이지: [2026-12-09-test-writing-criteria-gaps-investigation.html](./2026-12-09-test-writing-criteria-gaps-investigation.html).
이 조사를 그림으로 풀어 쓴 페이지이며, 작성 기준 커밋 `49f903df` 시점(H1·H2 이력 확인 전)의 기록이다.

## Summary

GitHub 스타가 많은 저장소들이 테스트 작성 기준을 어떻게 적어 두는지 원문으로 확인하고,
이 저장소의 [당시 테스트 작성 규칙](https://github.com/Sangeok/stagekeeper/blob/49f903df0de7a2ed0edbb017e27a9da47b297b3e/docs/architecture/test-writing.md)과 대조했다. 동작 계약,
"되돌리면 실패해야 한다", 성질에 맞는 실행 환경, 고정 `sleep` 금지, 미실행 보고는
외부와 같거나 더 엄격하다.

공백은 에이전트가 테스트를 통과시키려고 테스트를 약화하는 행동과, 실패를 구현 전에
관찰하는 순서다. 두 규칙은 외부 여러 곳이 명시하고, 이 저장소에서도 병합 후 자동 수정
경로에만 이미 있다.

2026-12-09에 이력을 확인했다. 최근 병합 PR 200건에서 근거 없이 약해진 테스트는 없었고(H1),
최근 `fix` PR 19건 중 새 테스트가 수정 전 코드에서 모두 통과한 PR도 없었다(H2). 공백은
문서상 사실이지만 이 기간에는 피해로 이어지지 않았다. 보완 비용이 낮아 후속 2~5는
PR #616에서 문서를 고쳤고, 약화 금지(후속 1)는 병합 전 약화 방지 제안서(PR #613)가 맡는다.

## Problem

- 증상: `test-writing.md`는 무엇을 검증할지는 자세히 정한다. 그러나 실패하는 기존
  테스트를 통과시키려고 단언을 지우거나 느슨하게 하거나 건너뛰는 행동을 금지하는 문장이
  없다. 버그 수정의 수정 전 실패 확인도 "가능하면"에 머문다.
- 영향: 테스트 대부분을 에이전트가 쓰고 사람 리뷰어는 한 명이다. 약화된 테스트는 CI를
  통과하므로 리뷰에서만 걸러진다.
- 빈도: 최근 병합 PR 200건(#367~#614)에서 근거 없는 약화는 0건이었다(H1). 병합 후 자동
  수정 연습에서는 테스트의 기한을 600밀리초에서 30초로 늘린 수정이 나왔고, 그것이 옳은지는
  사람이 판단하도록 남겼다(`post-merge-auto-fix-trust.md` 666~672행).
- 심각도: `medium`. 운영 장애가 아니라 테스트가 결함을 놓치는 위험이다.
- 재현 조건: 해당 없음. 버그 조사가 아니라 규칙 비교 조사다.
- 환경 메모: 개인 소유 공개 저장소, `node:test`, CI에 DOM 테스트 환경이 없다.

## Scope

- In scope: `test-writing.md`, `test-organization.md`, `AGENTS.md`의 테스트 지시,
  `verification.md`의 리뷰 체크리스트, 외부 저장소가 글로 적어 둔 테스트 기준.
- Out of scope: 규칙 문서의 실제 수정(Follow-up Actions), 외부 저장소의 실제 준수율,
  기존 테스트의 정리나 삭제, 병합 후 자동 수정 경로의 판정 로직 변경.

## Evidence

### 조사 방법

외부 조사는 네 묶음으로 나눴다. JS/TS 저장소(React, Next.js, Node.js, TypeScript,
VS Code, Vite·Vitest, Angular, Storybook, Deno), 다른 언어 프로젝트(Kubernetes, Go,
Rust, Django, Rails, CPython, Chromium), 테스트 원칙 문서(Software Engineering at
Google, goldbergyoni/javascript-testing-best-practices, Testing Library와 Kent C. Dodds,
Fowler의 Practical Test Pyramid), 인기 저장소의 에이전트 지침 파일(AGENTS.md,
CLAUDE.md, copilot-instructions 등)이다. 원문은 각 저장소의 기본 브랜치에서 읽었다.
아래 표의 인용은 2026-12-05~06에 원문과 다시 대조한 것이며, 줄 번호는 그 시점 기준이다.
요약 도구를 거쳐 받은 agents.md, GitHub Docs, GitHub Blog의 문장은 근거로 쓰지 않았다.
조사 노트와 비교 보고서는 저장소 밖에 보관한다.

### Known Facts: 이 저장소

1. `test-writing.md` 30행은 추가하는 테스트가 "이 변경을 되돌리면 실패하거나, 이 변경이
   새로 허용·거부하는 경계의 대조군"이어야 한다고 정한다(2026-11-21, `d59e6e16`).
2. 같은 문서 33행은 "버그 수정은 가능하면 수정 전 실패와 수정 후 성공을 확인한다"고만
   적는다. 실패를 구현 전에 관찰하는 순서와, 실패 이유가 결함이어야 한다는 조건은 없다.
3. 같은 문서 99~101행은 skip에 환경 조건과 이유를 남기고 재시도로 반복 실패를 숨기지
   말라고 한다. 기존 테스트의 단언을 지우거나 느슨하게 하거나 비활성화해 통과시키는 것을
   금지하는 문장은 없다. 134행은 기존 사례의 이동·통합·삭제를 배치와 실행 계약과 함께
   검토하라는 내용으로, 통과시키기 위한 변경을 다루지 않는다.
4. 같은 문서 122~131행의 "리뷰 확인" 질문 다섯 개는 `verification.md` 1247행의 리뷰
   체크리스트에 없다. 체크리스트의 테스트 항목은 배치(1255행)와 실행 포함(1256행) 둘이다.
   `AGENTS.md` 35~36행은 두 테스트 문서를 가리키기만 한다.
5. `test-writing.md` 102행은 결과에 실행 명령과 통과·실패·skip·미실행을 기록하라고 하고,
   "PR이나 작업 결과에 위 실행 근거를 남길 수 있다"고 적는다. 기록 위치를 정한 규칙은 없다.
   `.github/`에는 PR 템플릿이 없다. dev로 병합된 PR 40건(#507~#558) 가운데 35건은
   검증·시험·확인 성격의 절이 있고, 5건(#523, #541, #547, #551, #554)은 절 제목이 없다.
   절 이름은 "검증", "Verification", "Checks run locally", "검증 결과"처럼 PR마다 다르다.
6. 제품의 구현 검증 역할은 이미 실패 이유를 따진다. `impl-verifier.md` 72~73행:
   "Promised tests must fail on an assertion. A load or compile failure is recorded and
   does not count". 이 저장소 자체의 테스트 규칙에는 같은 조건이 없다.
7. 병합 후 자동 수정 경로에는 약화 금지 규칙과 기계 검사가 있다.
   - 에이전트 지시(`post-merge-auto-fix.md` 405~407행): "단언을 지우거나 느슨하게 하지
     않는다. 시험을 건너뛰게 하지 않는다. 시간 한도 같은 제품의 정책 값을 바꾸지 않는다."
   - `fix.mjs` 96~97행과 128~130행이 지운 단언 줄 수, 더한 단언 줄 수, skip 표시 추가
     여부를 세어 PR 본문에 적는다. 438·564·975행은 고치기 전에 실행되던 테스트가 고친
     뒤 빠지면 `tests-dropped`로 멈춘다.
   - 한계도 기록돼 있다(`post-merge-auto-fix-trust.md` 666~667행): 본문을 비우거나,
     단언을 약하게 바꾸거나, 기한을 크게 늘린 수정은 "실행됐고 통과했다"와 구별되지 않는다.
   - 이 규칙과 검사는 자동 수정 PR에만 적용되고, 일반 작업의 테스트에는 적용되지 않는다.
8. 테스트 파일의 skip 표시는 73줄이고 모두 플랫폼이나 환경 변수 조건이다. 조건 없는
   `skip: true`, `it.skip(`, `todo`는 없다(`fix.test.mjs`의 fixture 문자열 제외).
   지금의 skip은 불안정 테스트 격리가 아니라 환경 게이트다.
9. `verification.md` 1225~1227행은 `src/app/sitemap.test.ts`, `robots.test.ts`,
   `src/app/page.test.ts`, `src/proxy.test.ts`를 현재 테스트처럼 설명한다. 이 파일들은
   2026-10-21 `ed73b529`에서 삭제됐고, 지금 규칙(`test-organization.md` 24~26행)에서는
   금지된 위치다.
10. CI의 `check` 워크플로는 Node 22를 쓴다(`check.yml` 38·99·132행). 로컬 Node
    26.4.0에는 `--test-randomize`와 `--test-random-seed`가 있다.

### Known Facts: 외부 저장소

| 주제 | 출처 | 원문 |
| --- | --- | --- |
| 테스트 약화 금지 | [nodejs/node AGENTS.md](https://github.com/nodejs/node/blob/main/AGENTS.md) 24·41행 | "Human judgment must verify that existing tests are not removed or modified inappropriately", 금지 목록의 "Remove or modify existing tests without human judgment." |
| 테스트 약화 금지 | [python/devguide ai-tools.rst](https://github.com/python/devguide/blob/main/getting-started/ai-tools.rst) 62행 | "It is not acceptable to alter or bypass existing tests, or remove desired functionality, in order to make a failing test pass." |
| 테스트 약화 금지 | [pnpm/pnpm AGENTS.md](https://github.com/pnpm/pnpm/blob/main/AGENTS.md) 84행 | "do not silently skip it or treat it as acceptable." |
| 테스트 약화 금지 | [dotnet/runtime copilot-instructions.md](https://github.com/dotnet/runtime/blob/main/.github/copilot-instructions.md) 45행 | "Do not finish work with any tests commented out or disabled that were not previously commented out or disabled." |
| 테스트 약화 금지 | [vercel/next.js test/AGENTS.md](https://github.com/vercel/next.js/blob/canary/test/AGENTS.md) 41행 | "Do not pin `cacheComponents: false` or skip the enabled variant just to make an otherwise compatible test pass." |
| 실패를 먼저 관찰 | [rust-lang/rust AGENTS.md](https://github.com/rust-lang/rust/blob/main/AGENTS.md) 131~136행 | "Run it and observe the expected failure before any implementation edit; do not combine test and implementation", "a `--bless` run does not count." |
| 실패를 먼저 관찰 | [storybookjs/storybook code-review rules.md](https://github.com/storybookjs/storybook/blob/next/.agents/skills/code-review/rules.md) 82행 | "Prefer a focused test that fails on the unchanged base for the reported reason and passes on head. A setup failure on base is not a reproduction." |
| 실패를 먼저 관찰 | [django/django triaging-tickets.txt](https://github.com/django/django/blob/main/docs/internals/contributing/triaging-tickets.txt) 543행 | "Confirm that the test fails if the change is reverted." |
| 실패를 먼저 관찰 | [oven-sh/bun CLAUDE.md](https://github.com/oven-sh/bun/blob/main/CLAUDE.md) 108행 | "Your test is NOT VALID if it passes with `USE_SYSTEM_BUN=1`." |
| 검증 근거 보고 | [vercel/next.js AGENTS.md](https://github.com/vercel/next.js/blob/canary/AGENTS.md) 285~287행 | "agents must **always add a `### Verification` section**", "Commands that were run and passed, and any manual verification steps." |
| skip·격리 추적 | [kubernetes/community flaky-tests.md](https://github.com/kubernetes/community/blob/main/contributors/devel/sig-testing/flaky-tests.md) 13·77~83행 | "zero-flake" 정책, "Test jobs must not automatically retry on test failures.", 격리할 때 담당 SIG에 배정된 이슈와 테스트 이름의 `[Flaky]` |
| skip·격리 추적 | [golang/go testenv.go](https://github.com/golang/go/blob/master/src/internal/testenv/testenv.go) 437행 | `func SkipFlaky(t testing.TB, issue int)` |
| 전역 상태 복원 | [microsoft/vscode writing-tests.instructions.md](https://github.com/microsoft/vscode/blob/main/.github/instructions/writing-tests.instructions.md) 45·52행 | "Always call `sinon.restore()` in `teardown`", "Don't stub globals ... make dependencies injectable instead" |
| 공허한 단언 | [vitest-dev/vitest writing-tests-with-ai.md](https://github.com/vitest-dev/vitest/blob/main/docs/guide/learn/writing-tests-with-ai.md) 66행 | `expect(user).toBeDefined() // this passes for almost anything` |
| 커버리지용 테스트 금지 | [kubernetes/kubernetes AGENTS.md](https://github.com/kubernetes/kubernetes/blob/master/AGENTS.md) 19행 | "Do not add trivial unit tests just for the sake of code coverage." |
| 구현 대응 테스트 지양 | [vercel/next.js AGENTS.md](https://github.com/vercel/next.js/blob/canary/AGENTS.md) 168·173행 | "Prefer integration tests over unit tests.", "Avoid unit tests that map directly to the implementation" |

조사한 저장소 중 전역 커버리지 문턱을 강제하는 곳은 없었다. Google은 구현을 따라 쓴
테스트(change-detector test)를 다시 쓰거나 지우라고 하고, Fowler는 상위 테스트만 잡는
오류가 있으면 하위 테스트를 쓰라고 한다. 둘 다 이 저장소의 규칙 1·2와 같은 방향이다.

### 외부와 같거나 앞서는 점

- 버그 수정만이 아니라 새 테스트 전부에 "되돌리면 실패하거나 대조군"을 요구한다. 외부는
  대부분 버그 수정에만 요구한다.
- 성질별 실행 환경 표, 실제 PostgreSQL, double이 증명하지 못하는 범위를 결과에서 구분하는
  규칙은 외부 문서보다 구체적이다.
- 고정 `sleep` 금지, 커버리지를 보조 지표로만 쓰는 태도, 미실행을 통과로 넓히지 않는
  보고 규칙은 외부 합의와 같다.
- `src/`와 `src/app/` 바로 아래의 테스트 금지(`verify:fsd`)와 운영 코드의 테스트 참조
  금지(`verify:shared`)는 기계로 강제된다.

### 가져오지 않을 외부 관행

- Vitest 저장소의 "never mock anything": 테스트 프레임워크 자기 저장소의 규칙이다. 이
  저장소는 DB·HTTP·시계 경계에서 대체가 필요하다.
- Node의 "테스트에 설명 주석을 단다": `AGENTS.md`의 Code comments 규칙과 충돌한다.
  dotnet/runtime의 "Do not emit 'Act', 'Arrange' or 'Assert' comments"가 이 저장소와 같다.
- 커버리지 문턱(Chromium의 60/75/90%, Airflow의 "변경한 줄 100%"): 커버리지를 채우는
  테스트를 부른다. Kubernetes가 금지하는 바로 그것이다.
- Google의 80/15/5 비율, Kubernetes의 e2e 운영 정책, Rust의 `--bless` 스냅샷 절차:
  해당 프로젝트의 규모나 도구에 묶인 규칙이다.

### Unknowns

- U1: 자동 수정 밖의 일반 작업에서 에이전트가 기존 테스트를 약화·삭제·skip한 변경이 계약
  변경 근거 없이 병합된 적이 있는지.
- U2: 버그 수정 PR의 회귀 테스트가 수정 전 코드에서 실제로 실패하는지.
- U3: 리뷰 체크리스트에 질문을 더하면 리뷰 누락이 줄어드는지. 측정 수단이 없다.
- U4: CI의 Node 22에서 `--test-randomize`를 쓸 수 있는지, 실행 순서나 전역 상태에
  의존하는 테스트가 있는지.
- U5: 자동 수정 경로의 약화 검사(지운 단언 줄 수, skip 표시, 빠진 테스트)를 모든 PR에
  쓰면 정당한 계약 변경을 얼마나 오탐하는지.

2026-12-09: U1은 H1, U2는 H2의 이력 확인으로 답했다. U5는 PR #613의 측정이 일부 답한다.
최근 PR 200건에서 단언 0개, 조건 없는 skip, 실행 명령에 잡히지 않는 테스트 파일의 오탐이
0이었다. U3과 U4는 남는다.

## Hypotheses

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | 일반 작업에는 테스트 약화 금지 규칙이 없어, 에이전트가 실패 테스트를 약화해 통과시킨 변경이 근거 없이 병합될 수 있다 | Known Facts 3·7, 외부 다섯 곳의 명시 규칙, 자동 수정 연습의 기한 연장 수정 | 최근 병합 PR의 테스트 diff에서 지운 단언, skip 추가, 기한 연장을 세고 각 PR 본문에 계약 변경 근거가 있는지 본다 | `ruled-out` |
| H2 | 수정 전 실패 확인이 "가능하면"이라, 수정 없이도 통과하는 회귀 테스트가 생긴다 | Known Facts 2·6, 외부 네 곳의 순서·이유 규칙. PR #556은 결함이 있어도 통과하던 테스트 두 곳을 보완했다(그 테스트들이 어떤 순서로 쓰였는지는 확인하지 않았다) | `fix:` 커밋 표본에서 테스트만 수정 전 코드에 적용해 실패하는지 본다 | `ruled-out` |
| H3 | 검증 근거를 남기는 위치가 규칙으로 정해져 있지 않아 PR마다 다르다 | Known Facts 5 | 병합 PR 40건의 본문을 분류한다 | `confirmed` |
| H4 | `test-writing.md`의 리뷰 질문이 리뷰 체크리스트에 없어 리뷰에서 빠질 수 있다 | Known Facts 4 | 체크리스트와 대조했다. 실제 누락은 측정하지 못한다(U3) | `likely` |
| H5 | skip에 추적 이슈를 요구하지 않아 격리된 테스트가 잊힌다 | 외부: Kubernetes, Go | 테스트 파일의 skip 표시를 조건별로 센다 | `ruled-out` |
| H6 | 전역·환경 변수 변경이 복원되지 않아 순서에 의존하는 실패가 숨어 있다 | 외부: VS Code, Rails, Django, CPython | Node 22 지원을 확인한 뒤 여러 시드로 무작위 순서 실행을 돌리고, 테스트의 `process.env` 대입과 복원을 대조한다 | `unverified` |

H5는 지금 조건 없는 skip이 하나도 없어 배제했다. 불안정 테스트를 skip으로 격리하는 일이
생기면 다시 본다.

H1은 최근 병합 PR 200건에서 근거 없는 약화가 0건이라 배제했다. 다만 기대값을 같은 줄에서
느슨하게 바꾸는 완화는 세지 않았다. 그 모양은 PR #613의 LLM 평가(1-6)가 맡는다. H2는 판정할 수
있는 `fix` PR 16건 모두에 수정 전 코드에서 실패하는 테스트가 있어 배제했다. 판단은 PR 단위다.
테스트 하나하나가 회귀 테스트인지 대조군인지는 나누지 않았다.

## Verification

| 확인 항목 | 관련 가설 | 방법 또는 데이터 | 판단 기준 | 결과 | 해석 |
| --- | --- | --- | --- | --- | --- |
| 규칙 문장의 존재 | H1, H2, H4 | `test-writing.md`, `test-organization.md`, `AGENTS.md`, `verification.md`를 문장 단위로 대조 | 해당 문장이 있으면 가설 배제 | 약화 금지, 실패 관찰 순서, 리뷰 질문 연결 모두 없음(2026-12-06) | 문서상 공백은 사실이다 |
| 자동 수정 경로의 규칙과 검사 | H1 | `post-merge-auto-fix.md` 405~407행, `fix.mjs`, `post-merge-auto-fix-trust.md` 666~667행 | 같은 규칙이 저장소 안에 있는지 | 있음. 적용 범위는 자동 수정 PR뿐 | 일반 작업에 같은 규칙을 두는 근거가 저장소 안에 이미 있다 |
| 병합 PR 본문 | H3 | `gh pr list --state merged --base dev --limit 40`의 본문 절 제목 | 검증 절이 일관되게 있으면 배제 | 35건 있음, 5건 없음, 절 이름 제각각 | 관행으로 대체로 남지만 규칙은 아니다 |
| skip 사용 실태 | H5 | 테스트 파일에서 skip·todo 표시 검색 | 조건 없는 skip이 있으면 지지 | 73줄 모두 플랫폼·환경 조건, 조건 없는 skip 0 | 지금은 추적 이슈가 필요한 skip이 없다 |
| 테스트 약화 이력 | H1 | dev로 병합된 PR 200건(#367~#614)의 첫 부모와 병합 커밋을 비교했다. 테스트별 단언 수는 `fix.mjs`의 `assertionCounts`로, skip은 `SKIP_MARKER`로 셌다. 기한·반복 숫자가 커진 줄을 세고, 같은 파일에 비슷한 새 이름이 없는 삭제를 골라 PR 본문을 읽었다 | 근거 없는 약화가 한 건 이상이면 지지 | 28건이 모양에 걸렸다. skip 4건은 검출기 시험의 문자열이었다. 기한 증가는 0건, 단언 0개가 된 테스트도 0건이다. 단언이 줄어든 6건과 테스트를 지운 23건은 다섯 갈래다. 기능 제거·교체(#558, #565, #571, #531, #369, #479), 이동(#380), 결함 주입으로 확인한 통합(#467), 계수 착시(#544는 보조 함수를 `f.waitFor`로 옮겨 세지 못함), 같은 파일의 재작성이다. 모두 본문이나 제목에 이유가 있다. 근거 없는 약화는 0건이다 | 측정한 세 모양에서는 공백이 피해로 이어지지 않았다. 같은 줄 완화는 세지 않았다 |
| 회귀 테스트의 수정 전 실패 | H2 | 최근 `fix` PR 19건(#505~#605, 자동 수정 PR 제외)의 테스트 코드만 병합 커밋의 첫 부모 트리에 덮어써 `node --import tsx --test`로 실행했다. 실패하면 병합 커밋에서 같은 파일이 통과하는지 확인했다. `tests/server/integration`과 `tests/build-output`은 제외했다 | 수정 전 코드에서 통과하는 회귀 테스트가 있으면 지지 | 단언으로 실패한 PR이 12건이다. 제품 동작 오류로 실패한 PR이 4건이다(#519는 로그 호출이 없어 TypeError, #520은 출력 대기에서 멈춤, #550은 corrupt-state 오류, #605는 가짜 API가 예상 밖 호출을 거부). 새 export를 불러오지 못해 판정할 수 없는 PR이 3건(#578, #582, #589), 새 테스트가 모두 통과한 PR은 0건이다 | 판정할 수 있는 PR은 모두 수정 전에 실패하는 테스트가 있었다. "가능하면"이 실제 거짓 통과로 이어진 사례는 찾지 못했다 |
| 실행 순서 의존 | H6 | Node 22 문서 확인 뒤 `--test-randomize`로 여러 시드 실행 | 시드에 따라 결과가 달라지면 지지 | Not verified yet | |

## Conclusion

- Current conclusion: 문서상 공백(H1·H2·H4)과 검증 근거 위치의 불일치(H3)는 사실이었다. 그러나
  이력에서는 그 공백이 실제 피해로 이어진 사례를 찾지 못했다(H1·H2 `ruled-out`). 같은 규칙이
  외부 여러 곳과 자동 수정 경로에 이미 있고 보완 비용이 낮아, 문서는 고쳤다.
- Remaining uncertainty: H6과 U4(실행 순서 의존, CI Node 22의 무작위 순서 지원), U3(리뷰
  체크리스트의 효과는 측정 수단이 없음). H1에서 세지 않은 같은 줄 완화와 U5의 나머지는
  PR #613이 맡는다.

## Follow-up Actions

1~5는 문서만 고치는 작업이다. 2026-12-09의 처리 결과를 각 항목에 적었다.

1. `test-writing.md`에 기존 테스트 약화 금지 규칙을 더한다. 자동 수정 지시
   (`post-merge-auto-fix.md` 405~407행)를 일반 작업으로 넓히고, 기대를 바꾸는 경우에는
   계약 변경의 근거를 결과에 남기게 한다.
   → 이 조사에서는 고치지 않았다. 병합 전 약화 방지 제안서(PR #613)의 1-1이
   `test-writing.md` 7절 "테스트를 약하게 만들지 않는다"로 같은 일을 맡는다.
2. `test-writing.md` 33행을 강화한다. 버그 수정의 테스트는 구현을 바꾸기 전에 실행해
   실패를 관찰하고, 실패 이유가 단언이어야 한다(`impl-verifier.md` 72~73행과 같은 기준).
   → PR #616. 구현을 먼저 했다면 제품 변경을 되돌린 상태에서 실행하게 했다.
3. `AGENTS.md`에 PR 본문의 검증 절을 요구한다. 실행한 명령과 결과, 실행하지 않은 검사와
   이유를 적게 한다.
   → 그사이 `AGENTS.md`가 PR 본문을 `.github/pull_request_template.md`대로 쓰게 했고, 그
   템플릿에 `## Verification` 절이 생겼다. PR #616은 그 절에 적을 내용을 템플릿에 안내하고,
   `test-writing.md` 6절이 실행 근거의 위치를 그 절로 가리키게 했다.
4. `verification.md` 리뷰 체크리스트에 `test-writing.md`의 리뷰 질문을 연결한다. → PR #616.
5. `verification.md` 1225~1227행의 삭제된 테스트 설명을 정리한다. → PR #616. 그 문장은
   2026-12-09 기준 1247~1250행에 있었다. 테스트 4개는 다른 곳으로 옮겨지지 않았으므로, 지금은
   실행 서버 인수에서만 확인한다고 고쳤다.
6. 보류: skip 추적 이슈 요구(H5 배제), 실행 순서 무작위화(H6 확인 뒤). 자동 수정의 약화
   검사를 모든 PR로 넓히는 일은 PR #613이 맡는다.

## Review Checklist

- [x] 모든 `TODO`를 처리했고, 빈 값은 "없음" 또는 "아직 불명확"처럼 이유가 드러나게 남겼다.
- [x] `status`는 `active` 또는 `completed`만 사용했다.
- [x] 문서 위치와 `status`가 일치한다. `active/`는 `active`, `completed/`는 `completed`다.
- [x] `owners`, `related`, `primary-area`, `observed-environments`를 현재 조사에 맞게 채웠다.
- [x] 증상, 사용자 영향, 발생 빈도, 심각도, 재현 조건, 환경 메모가 구분되어 있다.
- [x] 코드로 확인된 사실과 아직 확인해야 하는 사실이 분리되어 있다.
- [x] 주요 가설마다 ID, 근거, 확인 방법이 있고, 현재 판단은 README의 가설 판단값을 사용했다.
- [x] Verification 표에 관련 가설 ID, 확인 방법, 판단 기준, 결과, 해석을 기록했다.
- [x] 후속 조치가 필요하면 proposal, ADR, dependency 문서 또는 issue/PR로 연결했다. PR #613, PR #616.
- [x] 완료 문서라면 `completed-at`, `conclusion-summary`, `follow-up`이 실제 조사 결과와 일치한다.
