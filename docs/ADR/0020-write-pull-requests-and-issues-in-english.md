---
status: "proposed"
date: "2026-12-14"
applies-to: ["AGENTS.md", ".github/pull_request_template.md", ".github/workflows/pr-language.yml", ".github/workflows/issue-language.yml", "scripts/checks/verify-written-language.mjs", ".github/actions/test-weakening/changes.mjs"]
decision-makers: ["repository maintainer"]
consulted: []
informed: ["contributors", "Claude Code and Codex sessions"]
supersedes: []
superseded-by: null
---

# PR과 이슈는 영어로 쓰고, PR은 커밋 상태로, 이슈와 댓글은 라벨로 확인한다

## Context and Problem Statement

이 저장소의 PR과 이슈는 대부분 에이전트가 쓴다. 어느 언어로 쓸지 정한 규칙이 없어 세션마다 달랐다.
2026-11-15부터 2026-12-14까지 연 PR 308개 중 119개는 영어 제목에 한국어 본문, 42개는 제목과 본문 모두 한국어,
12개는 제목이나 본문 안에서 두 언어가 섞였다. 나머지 135개는 영어지만 그중 24개에는 PR 템플릿의 한국어 제목
`## 테스트 변경`이나 `없음`이 남았다. 소유자 계정으로 단 이슈 댓글은 56개 중 32개에 한글이 있었다.
maintainer는 PR과 이슈를 영어로만 쓰기로 했다. 이 규칙을 어디에 두고, 지켜졌는지 어떻게 확인할 것인가?

## Scope

이 ADR이 적용되는 범위:

- PR과 이슈의 제목, 본문, 댓글과 커밋 메시지의 언어
- PR 템플릿의 제목과 안내 문구
- 확인 방법: PR의 커밋 상태 `language`, 이슈와 PR의 라벨 `language:needs-english`

이 ADR이 다루지 않는 범위:

- `docs/` 문서의 언어. 지금처럼 문서마다의 규칙을 따른다.
- 사용자와 에이전트의 대화. 사용자의 언어로 한다.
- 제품 화면의 문구. `docs/conventions/product-copy.md`가 다룬다.
- 규칙 전에 쓴 PR, 이슈, 댓글. 번역하지 않는다.
- 영어 문장의 품질.

## Decision Drivers

- 글로만 둔 규칙은 빠진다. 화면 증거 규칙은 템플릿에 넣은 뒤에도 PR 7개 중 4개가 그 칸을 쓰지 않았다([ADR-0013](0013-check-screen-evidence-with-a-commit-status.md)).
- Claude Code와 Codex, 여러 컴퓨터에서 같은 규칙이 적용돼야 한다.
- 본문을 고치면 다시 판정되고, 새 커밋 없이 병합할 수 있어야 한다.
- 이미 열린 PR과 예전 댓글이 새 규칙 때문에 막히지 않아야 한다.
- 저장소가 공개다. 다른 사람이 쓴 글에 라벨을 붙이지 않고, 이슈의 글이 명령으로 실행되지 않아야 한다.

## Considered Options

- `AGENTS.md`와 템플릿에 규칙만 둔다
- 클라이언트마다 훅을 두어 `gh` 명령을 올리기 전에 막는다
- 워크플로가 글을 영어로 번역해 고쳐 쓴다
- 규칙을 두고, PR은 커밋 상태로, 이슈와 댓글은 라벨로 확인한다

## Decision Outcome

Chosen option: "규칙을 두고, PR은 커밋 상태로, 이슈와 댓글은 라벨로 확인한다", because PR은 에이전트의 병합 경로에서
멈출 수 있고, 병합 단계가 없는 이슈와 댓글도 라벨로 남은 글을 찾을 수 있으며, 클라이언트와 컴퓨터에 관계없이 한 곳에서
확인하기 때문이다.

- 규칙: `AGENTS.md`의 "Language of pull requests and issues" 절. 꼭 필요한 한국어 인용은 코드 구간이나 코드 블록에 넣고 뜻을
  영어로 적는다. 병합 허락을 구할 때는 바뀐 것, 영향, 확인하지 못한 것을 사용자의 언어로 설명한다.
- 판정: `scripts/checks/verify-written-language.mjs` 하나가 HTML 주석, 코드 블록, 코드 구간, 링크 주소를 뺀 글에서 한글을 찾는다.
  올리기 전에 로컬에서도 돌린다.
- PR: `pr-language.yml`이 제목과 본문을 판정해 커밋 상태 `language`를 쓴다. 실행 시점, 건너뛰는 PR, 병합에 주는 효과는
  `screens`(ADR-0013)와 같다.
- 이슈와 댓글: `issue-language.yml`이 저장소 소유자 계정이 쓴 글만 판정한다. 한글이 남아 있으면 `language:needs-english` 라벨을
  붙이고, 없으면 뗀다. 에이전트는 글을 올린 뒤 라벨을 확인하고, 새 작업을 시작할 때 남은 라벨을 사용자에게 알린다.
- 시작 시각: `ENGLISH_SINCE`(2026-12-15 00:00 KST)보다 먼저 만든 PR, 이슈, 댓글은 판정하지 않는다.
- 템플릿 제목: `## 테스트 변경`을 `## Test changes`로 바꾼다. `test-changes`는 base 커밋의 판정 코드로 PR을 보므로, 두 제목을 모두
  읽는다. 옛 제목을 쓴 PR이 모두 닫히면 옛 제목을 읽는 코드를 지운다.

### Acceptance

maintainer가 2026-12-14 대화에서 이 방식으로 진행하도록 승인했다. 이 ADR을 추가하는 PR의 병합을 승인하면 `accepted`로 바꾼다.

### Consequences

Positive:

- 새 PR은 제목과 본문이 영어여야 에이전트 경로로 병합된다.
- 이슈와 댓글에 남은 한국어를 라벨 하나로 찾는다.
- 병합 커밋에는 PR 제목이 들어가므로 커밋 기록의 언어도 함께 맞춰진다.

Negative / trade-offs:

- 검사는 글이 올라간 뒤에 돈다. 고치기 전까지 한국어가 보이고, 수정 기록에도 남는다.
- 이슈와 댓글에서는 라벨만 붙고 아무것도 멈추지 않는다.
- 사람이 GitHub 화면에서 PR을 병합하면 막히지 않는다.
- 이슈 이벤트의 workflow는 `main`의 파일로 돌아, 승격 뒤에야 작동한다.
- 봇이 연 이슈의 본문에 사람이나 에이전트가 덧붙인 한국어는 글쓴이가 봇이라 판정하지 않는다.
- 한국어를 코드 블록에 넣으면 통과한다. 인용만 넣었는지는 보지 않는다.
- 사용자가 GitHub에서 PR만 읽으면 영어를 읽어야 한다. 병합 허락 때의 한국어 설명이 이를 대신한다.

### Confirmation

- `scripts/checks/verify-written-language.test.mjs`가 통과·실패하는 글, 시작 시각, 계정 거르기, PR 템플릿에 한글이 없는 것을 고정한다.
- `.github/actions/test-weakening/changes.test.mjs`가 두 제목을 모두 읽는 것을 고정한다.
- `npm run verify:ci-coverage`가 두 job과 [verification.md](../architecture/verification.md)의 CI 표를 대조한다.
- 승격 뒤 처음 올라온 이슈나 댓글에서 라벨이 붙고 떨어지는지 확인한다.

## Pros and Cons of the Options

### 규칙만

- Good, because 새 workflow가 없다.
- Bad, because 지켜지지 않아도 드러나지 않는다.

### 클라이언트 훅

- Good, because 글이 올라가기 전에 막는다.
- Bad, because Claude Code와 Codex, 컴퓨터마다 따로 설치하고 맞춰야 한다.
- Bad, because `gh` 밖의 경로(API, 웹)로 쓴 글은 보지 못한다.

### 자동 번역

- Good, because 에이전트가 고칠 일이 없다.
- Bad, because 모델 호출이 필요하고, 쓴 사람이 확인하지 않은 내용으로 글이 바뀐다.

### 커밋 상태와 라벨

- Good, because 이미 쓰는 방식(ADR-0013, ADR-0014)이라 병합 코드를 고치지 않는다.
- Bad, because workflow 두 개가 늘어난다.

## More Information

- 검사 규칙을 2026-11-15 뒤의 PR 308개에 대 보면(옛 템플릿 문구는 빼고 셈) 영어 PR 135개 중 2개(#444, #504)만 걸린다. 둘 다
  한국어 문서 제목을 따옴표로 인용했다.
- 같은 기간 병합 커밋이 아닌 커밋 메시지 515개 중 512개가 영어였다.
