---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-09"
approved-by: "user:Sangeok"
approved-at: "2026-12-09"
approval-scope: "도입 결정(2026-12-09 대화). Proposal 1~11절의 구현 착수. 각 PR 병합, 연습 PR 실행, ADR-0017의 accepted 전환은 따로 승인"
completed-at: "2026-12-10"
verification-summary: "연습 PR #640에서 다섯 기준을 모두 확인했다(바꾼 화면만 두 폭에서 바뀜, 재실행 같음, 빠른 두 push는 마지막 head만 댓글, head가 뜨지 못해도 두 job 성공, 첨부 뒤 screens 성공). 구현 #639 병합 뒤 첫 실제 화면 PR #645에서 에이전트가 촬영 실행을 기다려 artifact를 받고 사진 세 장을 Screens 칸에 첨부했고, screens가 성공했다."
closed-at: null
closed-by: null
closed-reason: null
owners: ["user:Sangeok"]
related:
  - "docs/ADR/0017-capture-changed-screens-in-ci.md"
  - "docs/ADR/0011-attach-screen-media-to-pull-requests.md"
  - "docs/ADR/0012-verify-screen-changes-with-a-project-skill.md"
  - "docs/ADR/0013-check-screen-evidence-with-a-commit-status.md"
  - "docs/architecture/verification.md"
  - "docs/conventions/design.md"
  - ".claude/skills/verify-stagekeeper/SKILL.md"
---

# 화면 파일을 바꾼 PR은 CI가 base와 head 화면을 찍어 비교한다

## Summary

화면 파일을 바꾼 PR마다 Linux CI가 base와 head 앱을 띄운다. 두 앱은 고정된 시계로 돌고 외부 접속이 막힌다.
CI는 `src/app`의 모든 화면을 375px와 1280px로 찍어 비교한다. 바뀐 화면의 사진은 workflow artifact에 남기고,
바뀐 경로 목록은 PR 댓글에 적는다. 에이전트는 artifact를 내려받아 변경을 보여 주는 사진을 골라 Screens 칸에 첨부한다.
`screens` 규칙(ADR-0013)과 사진을 저장소에 두지 않는 규칙(ADR-0011)은 그대로다.
결정과 이유는 [ADR-0017](../../ADR/0017-capture-changed-screens-in-ci.md)에 있다.

## Goal

- 정적 화면의 전/후 사진을 사용자 PC나 에이전트가 앱을 띄우지 않고 CI에서 만든다.
- 바꾸려던 화면 말고 같이 바뀐 화면도 목록으로 드러낸다.
- 병합 조건과 사진 보관 규칙은 바꾸지 않는다.
- 작업 유형: 새 workflow와 촬영 도구 추가, 관련 안내 문서 수정.

## Proposal Size

`proposal-size`: standard

선택 근거:

- 새 workflow가 PR 코드를 실행하고 PR에 댓글을 쓴다. 권한 경계를 따져야 한다.
- devDependency 셋(`playwright-core`, `pixelmatch`, `pngjs`)을 더한다.
- 다섯 개가 넘는 파일을 바꾼다.

## Current State

- 화면을 바꾸는 PR에서는 에이전트가 `verify-stagekeeper` 스킬로 앱을 로컬에서 두 번 띄운다. 바꾸기 전 코드에서 한 번,
  바꾼 코드에서 한 번이다(`.claude/skills/verify-stagekeeper/SKILL.md`의 Evidence, "Capture before evidence first").
  빌드, 임시 DB, 브라우저가 사용자 PC에서 돈다.
- `pr-screens`는 본문에 첨부나 이유 줄이 있는지만 본다(ADR-0013). 첨부가 무엇을 보여 주는지, 다른 화면이 같이
  바뀌었는지는 보지 않는다.
- ADR-0011은 모든 화면의 기준 사진을 두지 않기로 했다. 그래서 다른 화면이 같이 바뀐 것은 자동으로 잡지 못한다
  (ADR-0011 Consequences).
- 디자인 규칙은 화면 변경을 375px와 1280px에서 확인하게 한다(`docs/conventions/design.md`의 "화면 변경은
  375px와 1280px에서 확인한다").
- `npm run pr -- complete`는 병합 상태가 `CLEAN`일 때만 병합한다(`scripts/pr/github-merge.mjs`의 `readiness` 확인).
  필수가 아닌 검사라도 실패하면 `UNSTABLE`이 되어 에이전트의 병합이 멈춘다.

2026-12-09 시험(PR #625, 병합하지 않고 닫음)에서 확인한 것:

| 확인한 것 | 결과 |
| --- | --- |
| Linux runner에서 앱 띄우기 | `npm run app:verify -- launch`로 빌드, 데모 DB, 앱이 떴다. `doctor`가 모두 통과했다 |
| 경로 찾기 | `src/app`의 `page.tsx` 18개를 모두 찾았다. 동적 값은 `slug=demo`, `key=K-4` 둘이면 충분했다 |
| 같은 코드를 다시 찍기 | 고정 시계와 외부 fetch 차단을 쓴 6개 job에서 18개 화면이 모두 바이트까지 같았다 |
| 고정 시계가 없을 때 | job마다 2~3개 화면이 달랐다. `/p/demo/history`와 `/p/demo/items/K-4`는 시각 때문이었고, `/p/new`는 실제 GitHub API 응답 때문이었다 |
| 화면 하나를 바꿨을 때 | Backlog 제목 한 줄을 바꾸자 6개 job 모두 `/p/demo/backlog` 하나만 바뀌었다고 보고했다(298px) |
| 시간 | 한쪽마다 `npm ci` 7~14초, 띄우기 45~60초, 1280px 한 번 촬영 22~37초. base와 head를 찍는 job 하나가 3~4분이었다 |

시험은 이 proposal에서 받아들이지 않는 지름길도 썼다. 사진을 별도 브랜치에 push했고, 쓰기 job이 PR 코드를
실행했으며, 도구 판을 고정하지 않았고, runner에 깔린 `/usr/bin/google-chrome`을 썼다.

## Scope

포함 범위:

- 화면 파일을 바꾼 PR의 base와 head 화면 촬영, 비교, artifact, PR 댓글
- 촬영 도구(`scripts/verify/`)와 그 시험
- 에이전트가 CI 사진을 쓰는 방법의 안내(AGENTS.md, PR 템플릿, verify-stagekeeper 스킬)
- CI 표, 자동 수정 금지 목록, 의존성 기록

제외 범위:

- 어두운 테마. 앱은 시스템 설정을 따라 어두운 테마를 쓰지만(`design.md`), 디자인 규칙이 확인을 요구하는 것은
  두 폭뿐이다. 밝은 테마만 찍는다.
- 상호작용 상태(열린 대화상자, 입력 중, 진행 중 화면)와 데모 데이터에 없는 상태. 지금처럼 에이전트가 스킬로 찍는다.
- draft, 봇, fork의 PR. `pr-screens`와 같이 건너뛴다.
- `src/server`, `packages/app-core`만 바꾼 PR. 대상은 `pr-screens`와 같다. ADR-0013의 재검토 조건(그런 PR이
  증거 없이 화면을 바꾼 채 병합된 일)은 아직 생기지 않았다.
- CI 사진으로 `screens`를 통과시키는 것. 에이전트가 사진을 보고 고르는 단계를 남긴다(ADR-0013).
- 기준 사진 보관, 사진 브랜치, 외부 비교 서비스(ADR-0011).
- 비교 결과로 병합을 막는 것.
- Windows와 macOS에서 찍는 것. 결과가 OS에 따라 달라지지 않으므로 Linux 한 곳에서 찍는다.

## Proposal

### 1. 실행 조건

- 새 workflow `.github/workflows/screen-capture.yml`이 `pull_request`의 `opened`, `synchronize`, `reopened`,
  `ready_for_review`에서 돈다. `edited`에서는 돌지 않는다. 본문을 고쳐도 화면은 바뀌지 않기 때문이다.
- draft, 봇, fork의 PR은 job 조건으로 건너뛴다. 조건식은 `pr-screens.yml`과 같다.
- 첫 단계가 PR의 바뀐 파일 목록(바꾸기 전 이름 포함)을 API로 읽는다. 그 목록을
  `scripts/checks/verify-pr-screens.mjs`의 `screenFiles()`에 넣어 대상을 정한다. 대상이 아니면 앱을 띄우지 않고 끝낸다.
- 실행을 줄 세우거나 취소하지 않는다(`concurrency` 없음). 빠르게 push하면 실행 여러 개가 같이 돌고,
  늦게 끝난 옛 실행은 6절의 head 확인으로 걸러진다.

### 2. 두 쪽 준비

- 기본 checkout인 merge 커밋을 `fetch-depth: 2`로 받는다. 그 첫 부모를 base로, merge 커밋을 head로 삼는다.
  test-changes(ADR-0016)와 같은 기준이다.
- base는 `git worktree add`로 따로 꺼낸다. 양쪽에서 각자 `npm ci`를 하고, 각자의 `npm run app:verify -- launch`로
  띄운다. 앱 실행 방법은 그 커밋의 것을 쓴다.
- 촬영과 비교 도구는 head 쪽 것 하나로 양쪽을 찍는다. 이 도구를 처음 더하는 PR에서도 base를 찍을 수 있다.
- 한쪽을 다 찍고 정리(`cleanup`)한 뒤 다른 쪽을 띄운다. 두 앱이 동시에 뜨지 않는다.

### 3. 고정 상태

- 서버 시계: `NODE_OPTIONS=--require <head>/scripts/verify/fixed-clock.cjs`로 `Date`를 정한 시각에 고정한다.
  seed와 앱 서버가 모두 같은 시각을 본다.
- 서버의 외부 접속: 같은 preload가 `127.0.0.1`, `localhost`, `[::1]`이 아닌 주소로 가는 `fetch`를 거절한다.
  `/p/new`는 실제 GitHub API를 부르지 않고, 늘 같은 실패 화면을 보인다.
- 브라우저 시계: Playwright `clock.setFixedTime`으로 서버와 같은 시각에 고정한다.
- 브라우저의 외부 접속: `127.0.0.1`이 아닌 요청은 `context.route`로 끊는다. `/connect`가 브라우저에서 불러오는
  `https://github.com/<login>.png`(`connect-device-page.tsx`)는 서버 `fetch` 차단으로 막히지 않기 때문이다.
- 브라우저 설정: `reducedMotion: "reduce"`, locale `en-US`, 시간대 UTC. 촬영 전에 `networkidle`과
  `document.fonts.ready`를 기다리고, 애니메이션을 끈 채 전체 페이지를 찍는다.
- 로그인: launch가 만든 storage state의 세션 쿠키를 만료 시각 없이 넣는다. 고정 시계 때문에 원래 만료 시각이
  실제 시각보다 앞설 수 있어서다.

### 4. 찍을 화면

- `src/app` 아래 `page.tsx`를 모두 찾는다. `(group)`과 `@slot` 구간은 주소에서 빼고, `src/app/api`는 건너뛴다.
- 동적 구간은 데모 데이터의 값으로 채운다(`[slug]` → `demo`, `[key]` → `K-4`). 값은 `scripts/verify/demo.mjs` 한 곳에 두고 seed도 그 값을 쓴다. 값이 없는 새 동적 구간은
  찍지 않고 댓글에 "샘플 값 없음"으로 적는다.
- `(app)` 아래 경로는 데모 계정으로 로그인한 상태로, 나머지(`/`, `/login`, `/docs/...`)는 로그인하지 않은
  상태로 찍는다.
- 폭은 375px와 1280px 둘이다. 밝은 테마만 찍는다.
- 경로는 base와 head 양쪽에서 찾는다. 한쪽에만 있는 경로는 "새 화면"이나 "없어진 화면"이 된다.

### 5. 비교와 불안정 표시

- 각 쪽의 앱이 떠 있는 동안 모든 화면을 두 번 찍는다. 두 사진이 아래 기준으로 다르면 그 화면은 "불안정"이고, base와 비교하지 않는다.
  두 번 찍은 사진과 base·head는 같은 기준으로 비교한다. macOS에서 `/connect`의 두 사진이 바이트는 달랐지만 다른 픽셀은 0이었다.
- base와 head는 먼저 바이트로 비교한다. 바이트가 다르면 `pixelmatch`(threshold 0.1)로 다른 픽셀을 센다.
  크기가 다르면 큰 쪽에 맞춰 비교한다. 다른 픽셀이 0이면 "같음", 1 이상이면 "바뀜"이다.
- 결과는 같음, 바뀜, 새 화면, 없어진 화면, 불안정, 찍지 못함(이유) 가운데 하나다.

### 6. 결과: artifact와 댓글

- 같음이 아닌 화면만 artifact `screen-capture-<PR head SHA>`에 담는다. 화면마다 base, head, 차이 사진과
  `report.json`, `comment.md`가 들어간다. 30일 동안 둔다(test-changes의 평가 artifact와 같다).
- 댓글은 PR마다 하나다. 표시 `<!-- screen-capture -->`로 찾아 고쳐 쓴다. 담는 내용:
  - base와 head SHA, 실행 링크
  - 경로와 폭마다 결과(바뀐 픽셀 수 포함). 같은 화면은 개수만 적는다.
  - artifact를 내려받는 명령
- 댓글에 사진은 넣지 않는다. 사진을 넣으려면 어딘가에 올려야 하는데, ADR-0011이 그런 보관 장소를 두지 않기로 했다.
- 댓글 job은 쓰기 직전에 PR의 현재 head를 API로 읽는다. 찍은 head와 다르면 쓰지 않는다. 늦게 끝난 옛 실행이
  새 결과를 덮지 않게 하려는 것이다.
- 화면 파일을 바꾸지 않은 커밋에서는 앱을 띄우지 않는다. 이전 커밋이 남긴 댓글이 있을 때만 "이 커밋은 화면 파일을
  바꾸지 않아 찍지 않았다"로 고친다.

### 7. 권한과 job 나누기

- `capture` job(표시 이름 `capture screens`): `contents: read`와 `pull-requests: read`만 갖는다.
  PR 코드를 실행하고 artifact를 올린다. 비밀 값은 쓰지 않는다. checkout은 `persist-credentials: false`로 한다.
- `comment` job(표시 이름 `write screen capture comment`): `capture`가 끝난 뒤 돈다. `pull-requests: write`만
  갖는다. checkout을 하지 않아 PR 코드를 실행하지 않는다. artifact를 받아 `gh api`로 댓글만 쓴다.
- 댓글 글은 PR 코드가 만든 `comment.md`다. 같은 저장소의 PR만 돌고, 그 작성자는 이미 저장소에 쓸 수 있다.
  그래서 받아들인다.

### 8. 병합을 막지 않기

- 두 job은 결과와 관계없이 성공으로 끝난다. 촬영 실패, 띄우기 실패, 비교 실패는 댓글과 job 요약에 적는다.
  단계마다 제한 시간과 `continue-on-error`를 둔다.
- job 이름은 판정이 아니라 하는 일을 말한다. `write screens status`(#615)와 같은 규칙이다.
- `check.yml`이 아니어서 `check (required)`의 `needs`에 넣지 않고, ruleset의 필수 검사에도 넣지 않는다.
- runner가 죽어 job이 실패하면 그 커밋은 `UNSTABLE`이 된다. job을 다시 돌리면 풀린다. 이것은 잔여 리스크로 남긴다.

### 9. 에이전트가 쓰는 방법과 안내 문서

- PR을 연 뒤, 화면 파일을 바꿨다면 촬영 실행이 끝나기를 기다린다.
  `gh run list --workflow screen-capture.yml --commit <head SHA>`로 실행을 찾는다.
  `gh run download <id> --name screen-capture-<head SHA> --dir <증거 폴더>`로 받는다.
- 사진을 보고, 변경을 보여 주는 것을 `gh pr edit --attach`로 Screens 칸에 넣는다. 의도하지 않은 바뀐 화면이
  목록에 있으면 그 이유를 찾아 고치거나 본문에 적는다.
- 상호작용 상태나 데모 데이터에 없는 상태는 지금처럼 스킬로 찍는다. 스킬의 "Capture before evidence first"는
  "CI가 찍지 않는 상태만 바꾸기 전에 찍는다"로 바꾼다.
- 고칠 문서:
  - AGENTS.md "Screenshots and recordings" 절
  - `.github/pull_request_template.md`의 Screens 안내
  - `.claude/skills/verify-stagekeeper/SKILL.md`의 Evidence 절. Codex는 `.agents/skills/verify-stagekeeper/`의
    안내 파일로 같은 파일을 읽는다.
  - `docs/architecture/verification.md`의 PR 검사 설명과 `scripts/verify/` 명령 표

### 10. 고정할 도구 판

- `playwright-core`, `pixelmatch`, `pngjs`를 정확한 판으로 devDependency에 더한다. `package-lock.json`에 고정되고,
  `docs/dependencies/`에 기록한다.
- 브라우저는 고정한 `playwright-core`가 정하는 Chromium을 받아 쓴다. runner 이미지의 Chrome은 쓰지 않는다.
  base와 head를 같은 실행에서 같은 브라우저로 찍으므로, 브라우저 판이 거짓 차이를 만들지는 않는다. 고정하는 이유는
  runner 이미지가 바뀌어도 도구가 같은 브라우저 빌드와 짝을 이루게 하고, 판 변경이 lockfile에 남게 하려는 것이다.
- 런타임 의존성은 늘지 않는다. `plugin/` 출하물에도 들어가지 않는다.

### 11. CI 표와 자동 수정 금지 목록

- `docs/architecture/verification.md`의 CI 표에 `screen-capture/capture`와 `screen-capture/comment` 행을 더한다.
  분류는 "공통"이다. 결과(base와 head 사이에 바뀐 화면 목록)가 OS에 따라 달라지지 않는다.
  `pr-screens` 행은 PR 본문만 보는 검사여서 선례로 들지 않는다.
- `.github/actions/post-merge-auto-fix/fix.mjs`의 `CHECK_SCRIPTS`에 workflow가 실행하는 새 파일을 더한다.
  `fix.test.mjs`는 workflow가 실행하는 `.github` 밖 파일이 이 목록과 정확히 같기를 요구한다.
  `npm run app:verify`를 거쳐 실행되는 `scripts/verify/` 파일도 목록에 들어갈 수 있고, 그러면 자동 수정이
  그 파일을 고치지 못한다. 구현에서 시험이 요구하는 목록을 그대로 따른다.

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `docs/proposals/completed/2026-12-10-ci-screen-capture.md` | add, move | 이 문서. 완료 뒤 `completed/`로 옮겼다 | none |
| `docs/ADR/0017-capture-changed-screens-in-ci.md`, `docs/ADR/README.md` | add, update | 결정과 기존 ADR과의 관계 기록 | none |
| `.github/workflows/screen-capture.yml` | add | 1~8절 | medium: PR 코드 실행과 댓글 쓰기 권한을 나눠야 한다 |
| `scripts/verify/screens.mjs`, `scripts/verify/fixed-clock.cjs`와 시험 | add | 3~6절. 화면 확인용 앱 실행 책임(`verify/`)에 둔다 | low: 촬영 중에만 쓰인다 |
| `scripts/verify/demo.mjs`, `scripts/verify/seed.ts`, `scripts/verify/stagekeeper.ts` | add, update | 데모 계정과 샘플 항목 값을 `demo.mjs` 한 곳에 두고 seed, launch, 촬영 도구가 같이 쓴다 | low |
| `package.json`, `package-lock.json` | update | 10절의 devDependency 셋 | low |
| `docs/dependencies/` | add | 의존성 추가 기록 | none |
| `.github/actions/post-merge-auto-fix/fix.mjs` | update | 11절 | low |
| `docs/architecture/verification.md` | update | CI 표, 명령 표, PR 검사 설명 | low: `verify:ci-coverage`가 표와 workflow를 맞춘다 |
| `AGENTS.md`, `.github/pull_request_template.md`, `.claude/skills/verify-stagekeeper/SKILL.md` | update | 9절 | low |

## Safety Analysis

확인한 항목:

- [x] 앱 진입점과 라우팅 경계: 앱 코드는 바꾸지 않는다. 경로는 읽기만 한다.
- [x] 테스트와 스크립트 참조: 새 도구는 `scripts/verify/`에 두고, 시험은 그 옆에 두어 `npm run test:scripts`로 돈다.
  workflow가 실행하는 파일은 `CHECK_SCRIPTS`에 넣는다.
- [x] 런타임 side effect: 시계와 fetch를 바꾸는 preload는 촬영 job의 `NODE_OPTIONS`로만 들어간다.
  앱, 로컬 스킬, 배포에는 들어가지 않는다.
- [x] 외부 SDK와 비밀 값: 촬영 job은 비밀 값을 쓰지 않고, 서버와 브라우저 양쪽에서 외부 접속을 막는다.
  데모 데이터만 찍는다(AGENTS.md).
- [x] 권한: PR 코드를 실행하는 job에는 쓰기 권한이 없다. 쓰기 권한이 있는 job은 PR 코드를 실행하지 않는다.
- [x] 병합 경로: 두 job은 늘 성공하고 필수 검사가 아니다. `screens`의 판정은 바뀌지 않는다.
- [x] 출시된 plugin과 서버: 바꾸지 않는다.
- [x] 사진 보관: artifact에만 두고 30일 뒤 사라진다. 저장소, 브랜치, 외부 서비스에 두지 않는다(ADR-0011).

## Approval

승인 메모:

- 2026-12-09 대화에서 maintainer가 도입을 결정했다. 결정 전에 시험 두 번(#625)과 꼭 넣을 일곱 가지를 검토했다.
- 구현 PR은 병합 전에 연습 PR(병합하지 않음)로 확인한다. 연습 실행과 각 PR 병합은 따로 승인받는다.
- ADR-0017은 연습 실행에서 확인되고 구현 PR 병합이 승인되면 `accepted`로 바꾼다.

## Execution Plan

1. 이 proposal과 ADR-0017(`proposed`)을 PR로 낸다.
2. 구현 PR을 낸다. 의존성 기록과 devDependency, 촬영 도구와 시험, workflow, `CHECK_SCRIPTS`, CI 표, 안내 문서를
   한 PR에 넣는다.
3. 연습 PR을 연다. 구현 브랜치 위에서 화면 문구 한 줄을 바꾸고, 병합하지 않는다. 아래 기준을 확인하고 닫는다.
4. 구현 PR을 병합하고, ADR-0017을 `accepted`로 바꾼다.
5. 첫 실제 화면 PR에서 에이전트가 CI 사진을 받아 첨부하는 흐름을 확인한다. 그 뒤 이 문서를 `completed/`로 옮긴다.

## Verification Plan

실행할 검증:

```bash
npm run check
npm run test:scripts
npm run verify:ci-coverage
npm run docs:check
npm run verify:skills
```

새 시험이 고정할 것:

- 경로 찾기: `(group)`과 `@slot` 제거, `src/app/api` 제외, 동적 구간 치환, 샘플 값 없는 구간 보고
- 비교 분류: 같음, 바뀜(픽셀 수), 크기 다름, 새 화면, 없어진 화면, 불안정
- 댓글 글: 결과별 줄, 같은 화면 개수, 내려받기 명령
- preload: 고정 시각의 `Date`, `Date.now`, `new Date()`와 외부 `fetch` 거절, 로컬 `fetch` 통과

연습 PR 기준:

- 바꾼 화면 하나만 375px와 1280px 둘 다에서 "바뀜"으로 나온다.
- 같은 커밋을 다시 돌리면 같은 결과가 나온다.
- 빠르게 두 번 push하면 마지막 head의 결과만 댓글에 남는다.
- base 띄우기가 실패하도록 만든 커밋에서도 두 job이 성공하고, 댓글에 실패가 적힌다.
- artifact를 `gh run download`로 받아 `gh pr edit --attach`로 첨부하면 `screens`가 성공한다.
- job 하나에 걸린 시간을 잰다. 추정은 5~8분이다(시험의 한쪽 시간에 두 폭, 두 번 촬영을 더한 값).

## Verification Results

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| `node --test scripts/verify/screens.test.mjs` | Pass | 11개 |
| `node --test .github/actions/post-merge-auto-fix/fix.test.mjs` | Pass | 103개. `CHECK_SCRIPTS`에 `scripts/verify/fixed-clock.cjs`, `scripts/verify/screens.mjs`, `scripts/verify/stagekeeper.ts`를 더했다 |
| `npm run verify:ci-coverage` | Pass | 32 jobs, 24 rows |
| 고정 시계로 launch 뒤 `capture` 두 번과 `compare`(macOS, 2026-12-09) | Pass | 36개 화면(18개 경로 × 두 폭) 모두 같음, 불안정 0. 한쪽 촬영 약 50초 |
| 구현 PR #639 첫 실행(head `83a6fa4`) | Pass, 결함 1건 수정 | 화면 파일이 없는 PR인데, 파일 수를 세는 단계가 설치 전에 `pixelmatch`를 불러오다 실패했다. 수가 비어 촬영까지 진행했다. 양쪽 36개씩 불안정 0, 36개 모두 같음, 촬영 job 5분 53초, 댓글 작성. 이미지 패키지를 비교할 때만 불러오게 고쳤고, 패키지 없이 `targets`와 `skip`이 도는지 보는 시험을 더했다(고치기 전 실패 확인) |
| 고친 뒤 로컬 재촬영(macOS) | Pass | 36개 불안정 0. 이전 실행의 사진과 비교하면 `/p/demo/backlog`의 기본 `<select>` 화살표가 23 px 달랐다. 같은 실행 안의 두 번 촬영으로는 실행 사이의 차이를 잡지 못한다. CI(Linux)에서 따로 띄운 base와 head는 36개 모두 같았다 |
| 연습 PR #640(병합하지 않고 닫음) | Pass | 바꾼 `/p/demo/backlog`만 375px(1236 px), 1280px(1263 px)에서 바뀜으로 나왔고 나머지 34개는 같았다. 다시 돌려도 같은 결과와 같은 크기의 artifact가 나왔다. 빠르게 두 번 push하면 앞 실행의 댓글 job이 head가 옮겨진 것을 보고 쓰지 않았다. head 앱이 뜨지 못한 커밋에서도 두 job이 성공했고 댓글에 그 사실이 적혔다. base는 dev라 깨뜨릴 수 없어 head 쪽으로 확인했다. artifact를 `gh run download`로 받아 `gh pr edit --attach`로 붙이자 `screens`가 성공했다. 촬영 job은 전체 촬영 4분 50초~6분 10초, head가 뜨지 못한 실행은 3분 52초 걸렸다. Linux에서는 실행이 달라도 `<select>` 화살표가 같았다. 댓글은 띄우기 실패의 원인 대신 "the app did not start or was not captured"만 적고, 원인은 실행 기록에 있다 |
| 첫 실제 화면 PR #645(병합 `43593581`, 2026-12-10) | Pass | History 제목 아래에 설명 한 줄을 넣은 PR이다. 이 흐름을 지시받지 않은 새 Claude 세션이 PR을 연 뒤 촬영 실행 48456063891을 기다렸다. 댓글은 `/p/demo/history`만 1280px(26532 px)와 375px(45379 px, 높이 900에서 956)에서 바뀜, 나머지 34개는 같음이었다. 세션은 `gh run download`로 받은 사진을 열어 보고 `gh pr edit --attach`로 세 장을 붙였고, 사진이 없어 실패하던 `screens`가 성공했다. 그 세션은 작업 중 이 proposal과 에이전트 메모리를 읽었으므로 흐름을 전혀 모르는 상태의 확인은 아니다. 저장소 밖 폴더에서 실행한 첫 `gh pr edit`는 저장소를 찾지 못해 실패했고, `-R`을 붙여 다시 실행했다 |

## Risks and Rollback

잔여 리스크:

- 화면 파일을 바꾼 PR의 push마다 Linux job이 5~8분 돈다. 공개 저장소라 시간 요금은 없다. Free 플랜의 동시 job
  20개 가운데 하나를 쓴다.
- runner가 죽어 job이 실패하면 그 커밋은 `UNSTABLE`이 되어 `complete`가 멈춘다. job을 다시 돌려야 한다.
- 데모 데이터의 상태만 찍는다. 다른 데이터에서만 보이는 화면 차이는 잡지 못한다.
- 고정 시계 아래의 앱은 실제와 시간 흐름이 다르다. 시각에 따라 달라지는 화면(경과 시간, 만료)은 늘 같은 시각의
  모습으로 찍힌다.
- 댓글 글은 PR 코드가 만든다. 같은 저장소의 PR로 한정해 받아들인다.

롤백 방법:

- `gh workflow disable screen-capture.yml`로 바로 끄거나, 구현 PR을 되돌린다. `screens`와 로컬 스킬은 그대로
  남으므로 되돌려도 지금 방식으로 돌아갈 뿐이다.

## Completion or Closure Notes

완료 기록:

- completed-at: 2026-12-10
- verification-summary: 위 Verification Results와 front matter의 요약.
- implementation PR/commit: 제안서와 ADR [PR #633](https://github.com/Sangeok/stagekeeper/pull/633)(병합 `debba4ce`),
  구현 [PR #639](https://github.com/Sangeok/stagekeeper/pull/639)(병합 `304e2871`), 연습
  [PR #640](https://github.com/Sangeok/stagekeeper/pull/640)(병합하지 않고 닫음), ADR-0017 accepted
  [PR #641](https://github.com/Sangeok/stagekeeper/pull/641)(병합 `4383f353`), 첫 실제 화면 PR
  [PR #645](https://github.com/Sangeok/stagekeeper/pull/645)(병합 `43593581`). 구현은 2026-12-10 `4383f353` 승격으로 main에 들어갔다.
- changed files summary: Affected Files 표의 파일. 이 문서는 `completed/`로 옮기고, 이 문서를 가리키는 ADR-0017과
  의존성 기록의 링크를 고쳤다.
- 계획과 달라진 것: base 띄우기 실패 기준은 base가 dev라 깨뜨릴 수 없어 head 쪽으로 확인했다. 첫 실제 화면 PR은
  maintainer 요청으로 새 세션에 작은 화면 작업을 맡겨 만들었고, 그 PR을 병합했다.
- 남은 일: 없음. 잔여 리스크는 Risks and Rollback 그대로다. 띄우기에 실패하면 댓글에는 원인 없이 "the app did not
  start or was not captured"만 적히고, 원인은 실행 기록에 있다.

## Review Checklist

- [x] 모든 `{placeholder}`를 처리했고, pending 문서의 완료/닫힘 전용 `TBD` 외에는 현재 상태에 맞게 갱신했다.
- [x] `status`는 `pending`, `completed`, `closed`만 사용했다.
- [x] 문서 위치와 `status`가 일치한다. `active/`는 `pending`, `completed/`는 `completed` 또는 `closed`다.
- [x] `stage`는 pending 문서에서만 사용했고, `completed` 또는 `closed` 문서에서는 `stage: null`로 갱신했다.
- [x] `stage: "approved"`라면 `approved-by`, `approved-at`, `approval-scope`가 모두 채워져 있다.
- [x] `proposal-size`는 `small` 또는 `standard`만 사용했고, standard 강제 조건에 해당하는 작업을 small로 낮추지 않았다.
- [x] 승인 기록은 front matter를 단일 기준으로 사용하고, 본문 `Approval` 섹션에는 승인 조건과 참고 메모만 적었다.
- [x] 변경 범위와 제외 범위가 명확하다.
- [x] 영향 파일별 작업과 판단 근거가 적혀 있다.
- [x] 안전성 분석에서 라우팅, import, 자산, 타입, 런타임 side effect를 필요한 만큼 확인했다.
- [x] 검증 명령과 성공 기준이 적혀 있다.
- [x] 검증 실패가 있다면 기존 실패와 신규 실패를 구분했다.
- [x] 잔여 리스크를 명시했다. 없으면 "없음"이라고 적었다.
- [x] 완료 문서라면 `completed-at`, `verification-summary`, Completion or Closure Notes가 실제 수행 결과로 갱신되어 있다.
- [ ] 닫힌 문서라면 `closed-at`, `closed-by`, `closed-reason`, Completion or Closure Notes가 닫힘 결정과 일치한다.
