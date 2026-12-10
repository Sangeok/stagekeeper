---
status: "accepted"
date: "2026-12-09"
applies-to: [".github/workflows/screen-capture.yml", "scripts/verify/", "AGENTS.md", ".github/pull_request_template.md", ".claude/skills/verify-stagekeeper/SKILL.md"]
decision-makers: ["repository maintainer"]
consulted: []
informed: ["contributors", "Claude Code and Codex sessions"]
supersedes: []
superseded-by: null
---

# 화면 파일을 바꾼 PR은 CI가 base와 head 화면을 찍어 바뀐 화면을 artifact로 남긴다

## Context and Problem Statement

화면을 바꾸는 PR의 전/후 사진은 에이전트가 [ADR-0012](0012-verify-screen-changes-with-a-project-skill.md)의
`verify-stagekeeper` 스킬로 찍는다. 앱을 바꾸기 전 코드와 바꾼 코드에서 한 번씩, 사용자 PC에서 띄운다.
[ADR-0013](0013-check-screen-evidence-with-a-commit-status.md)의 `screens`는 증거가 있는지만 보고,
[ADR-0011](0011-attach-screen-media-to-pull-requests.md)은 기준 사진을 두지 않는다. 그래서 다른 화면이 같이 바뀐 것은
자동으로 잡지 못한다. 2026-12-09 시험(PR #625)에서 Linux CI가 앱을 띄워 같은 코드를 몇 번 찍어도 같은 사진을
얻었다. 사용자 PC 없이 정적 화면의 전/후 사진을 만들고, 같이 바뀐 화면도 드러낼 수 있는가? 사진 보관 규칙과
병합 조건은 그대로 둔 채로.

## Scope

이 ADR이 적용되는 범위:

- 화면 파일을 바꾼 PR에서 CI가 base와 head 화면을 찍고 비교하는 것
- 그 결과를 남기는 곳(workflow artifact, PR 댓글)과 에이전트가 쓰는 방법
- 촬영 도구(`scripts/verify/`)와 촬영 중의 고정 상태(시계, 외부 접속, 브라우저)

이 ADR이 다루지 않는 범위:

- 사진을 어디에 두는지. ADR-0011이 다룬다.
- 상호작용 상태를 로컬에서 띄워 확인하는 방법. ADR-0012가 다룬다.
- 본문의 증거를 판정하는 `screens`. ADR-0013이 다룬다.
- 어두운 테마, 데모 데이터에 없는 상태, draft와 봇과 fork의 PR, `src/server`만 바꾼 PR

## Decision Drivers

- 정적 화면은 사용자 PC나 에이전트가 앱을 띄우지 않고 찍는다.
- 같은 코드는 같은 사진이 나와야 한다. 거짓 차이가 나면 목록을 믿을 수 없다.
- 사진을 저장소, 브랜치, 외부 서비스에 두지 않는다(ADR-0011).
- 누군가 사진을 보고 고르는 단계를 남긴다. 아무도 보지 않고 병합되는 것이 ADR-0013이 막은 문제다.
- 이 검사가 에이전트의 병합을 막지 않는다. `npm run pr -- complete`는 병합 상태가 `CLEAN`일 때만 병합한다.
- PR 코드는 쓰기 권한 없이 실행한다.
- 디자인 규칙의 두 폭, 375px와 1280px을 찍는다(`docs/conventions/design.md`).

## Considered Options

- 지금처럼 에이전트가 로컬에서 찍는다
- CI가 찍어 사진 브랜치에 올리고 댓글에 사진을 보인다(시험 2차의 형태)
- CI가 찍고, 바뀐 화면이 있으면 `screens`를 통과시킨다
- CI가 base와 head를 찍어 비교하고, 바뀐 화면은 artifact로, 목록은 댓글로 남긴다. 에이전트가 골라 첨부한다

## Decision Outcome

Chosen option: "CI가 base와 head를 찍어 비교하고, 바뀐 화면은 artifact로, 목록은 댓글로 남긴다. 에이전트가 골라
첨부한다", because 사진을 어디에도 보관하지 않고 `screens`도 바꾸지 않으면서, 정적 화면의 촬영을 사용자 PC에서
CI로 옮기는 유일한 안이기 때문이다.

- 대상: `scripts/checks/verify-pr-screens.mjs`의 `screenFiles()`가 고르는 PR이다. `pr-screens`와 같다.
  draft, 봇, fork의 PR은 건너뛴다. 본문 수정(`edited`)에서는 돌지 않는다.
- 두 쪽: merge 커밋의 첫 부모가 base, merge 커밋이 head다. 각자의 `npm run app:verify -- launch`로 차례로 띄우고,
  head 쪽 촬영 도구 하나로 찍는다.
- 고정 상태: 서버에는 `Date`를 고정하고 외부 `fetch`를 거절하는 preload를 `NODE_OPTIONS`로 넣는다. 브라우저에는
  같은 시각의 고정 시계를 쓰고, `127.0.0.1`이 아닌 요청을 끊는다. 도구와 브라우저는 lockfile의 `playwright-core`가
  정하는 Chromium으로 고정한다.
- 찍을 화면: `src/app`의 모든 `page.tsx`를 375px와 1280px의 밝은 테마로 찍는다. 동적 구간은 데모 seed의 값으로 채운다.
- 불안정: 각 쪽에서 두 번 찍어 다르면 "불안정"으로 적고 비교하지 않는다.
- 결과: 같지 않은 화면의 base, head, 차이 사진은 artifact `screen-capture-<PR head SHA>`에 30일 둔다. PR 댓글 하나에
  경로별 결과를 적고 새 결과로 고쳐 쓴다. 댓글 job은 쓰기 전에 PR head가 찍은 커밋인지 확인한다.
- 권한: 촬영 job은 읽기 권한만 갖고 PR 코드를 실행한다. 댓글 job은 댓글 쓰기 권한만 갖고 PR 코드를 실행하지 않는다.
- 병합: 두 job은 결과와 관계없이 성공으로 끝나고, 문제는 댓글에 적는다. job 이름은 판정이 아니라 하는 일을 말한다.
  필수 검사가 아니다.
- 에이전트: 실행이 끝나면 `gh run download`로 사진을 받아 보고, 변경을 보여 주는 것을 `gh pr edit --attach`로
  Screens 칸에 넣는다. CI가 찍지 않는 상태는 지금처럼 스킬로 찍는다.
- CI 표에서는 "공통"이다. 결과, 즉 base와 head 사이에 바뀐 화면 목록이 OS에 따라 달라지지 않는다.

### 기존 결정과의 관계

`accepted` ADR의 본문은 고쳐 쓰지 않는다([ADR README](README.md)). 그래서 ADR-0011과 ADR-0012의 본문은 그대로 두고,
관계를 여기에 적는다.

- ADR-0011의 결정은 그대로다. 기준 사진도 `screens` 브랜치도 두지 않는다. 매 실행이 base를 새로 찍고 끝나면 사진은
  artifact에만 남는다. 그래서 ADR-0011이 따진 문제가 생기지 않는다. 플러그인 배포 크기, 지울 수 없는 이력,
  동시 PR의 사진 충돌, `fetch-depth: 0` checkout이 받는 브랜치가 그것이다.
- ADR-0011의 결과 "다른 화면이 의도하지 않게 같이 바뀐 것은 자동으로 잡지 못한다"는 이 ADR부터 일부 달라진다.
  화면 파일을 바꾼 PR이고, 데모 데이터의 정적 화면을 밝은 테마의 두 폭으로 찍는 범위라면 목록에 드러난다.
- ADR-0011의 재검토 조건은 아직 생기지 않았다. 그 조건은 의도하지 않은 화면 변화가 병합된 일이 되풀이되는 것이다.
  이 ADR은 그 조건 때문이 아니라 전/후 사진을 CI에서 만들기 위해 자동 비교를 연다. 그 결과로 같이 바뀐 화면이
  드러나는 것이다.
- ADR-0012의 Scope는 "모든 화면의 기준 사진과 자동 화면 비교"를 다루지 않는다고 적었다. 기준 사진 없이 PR마다
  하는 자동 비교는 이 ADR이 맡는다. 스킬은 CI가 찍지 않는 상태를 확인하는 데 계속 쓴다.
- ADR-0013은 그대로다. CI 사진은 `screens`를 통과시키지 않는다. 에이전트가 첨부하거나 이유를 적어야 통과한다.

### 별이 많은 저장소에서 가져온 것과 다르게 한 것

| 결정 | 별이 많은 저장소와의 관계 | 근거 또는 이유 |
| --- | --- | --- |
| Linux 한 곳에서 찍는다 | 가져옴 | element-web은 OS 차이를 없애려고 기준 사진을 Docker 안의 Linux에서만 만든다(ADR-0011의 조사, 2026-12-06) |
| PR에서 base와 비교한다 | 가져옴 | ant-design은 PR마다 기준 사진과 비교한다(ADR-0011의 조사) |
| base를 보관하지 않고 같은 실행에서 찍는다 | 다르게 함 | 선례를 찾지 못했다. ant-design은 기준 사진을 외부 저장소에 두고 master push마다 갱신한다. ADR-0011이 보관 장소를 두지 않기로 해서 택했다 |
| merge 커밋의 첫 부모를 base로 | 저장소 자체 방식 | test-changes(ADR-0016)와 같은 기준 |
| 늘 성공하는 job과 하는 일을 말하는 이름 | 저장소 자체 규칙 | `complete`의 `CLEAN` 조건과 `write screens status`(#615) |
| 서버 `Date` 고정과 외부 `fetch` 차단 preload | 다르게 함 | 선례를 확인하지 않았다. 시험(#625)에서 이것 없이는 job마다 2~3개 화면이 달랐다 |
| 각 쪽을 두 번 찍어 불안정 표시 | 다르게 함 | 선례를 확인하지 않았다. 거짓 차이를 "바뀜"과 구별하려고 더했다 |

### Acceptance

maintainer가 2026-12-09 Claude Code 대화에서 시험 두 번(#625)과 꼭 넣을 일곱 가지를 검토하고 도입을 결정했다.
구현은 [proposal](../proposals/completed/2026-12-10-ci-screen-capture.md)을 따른다. 연습 PR #640의 결과를 본 뒤 maintainer가 2026-12-09
구현 PR #639의 병합과 `accepted` 전환을 승인했다.

### Consequences

Positive:

- 정적 화면의 전/후 사진을 만들려고 사용자 PC에서 앱을 두 번 띄우지 않는다.
- 바꾸려던 화면 말고 같이 바뀐 화면도 목록에 드러난다.
- 사진이 저장소, 브랜치, 외부 서비스에 남지 않는다.
- base와 head를 같은 실행의 같은 브라우저로 찍으므로, runner나 브라우저가 바뀌어도 거짓 차이가 생기지 않는다.

Negative / trade-offs:

- 화면 파일을 바꾼 PR의 push마다 Linux job이 5~8분(추정) 돈다.
- 에이전트는 PR을 연 뒤 실행이 끝나기를 기다렸다가 사진을 받아 첨부해야 한다.
- 데모 데이터의 정적 화면, 밝은 테마, 두 폭만 찍는다. 상호작용 상태와 어두운 테마는 여전히 사람이나 에이전트가 본다.
- 고정 시계 아래에서 찍으므로 시각에 따라 달라지는 표시는 늘 같은 시각의 모습이다.
- devDependency 셋과 Chromium 내려받기가 더해진다. 브라우저 판을 올리려면 `playwright-core`를 올려야 한다.
- 댓글 글은 PR 코드가 만든다. 같은 저장소의 PR로 한정해 받아들인다.
- runner가 죽어 job이 실패하면 그 커밋의 병합 상태가 `UNSTABLE`이 되어 `complete`가 멈춘다. job을 다시 돌려야 한다.

### Confirmation

- `scripts/verify/`의 새 시험이 경로 찾기, 비교 분류, 댓글 글, preload를 고정하고 `npm run test:scripts`로 돈다.
- `npm run verify:ci-coverage`가 `screen-capture`의 job과 [verification.md](../architecture/verification.md)의 CI 표를 맞춘다.
- `.github/actions/post-merge-auto-fix/fix.test.mjs`가 workflow가 실행하는 파일을 `CHECK_SCRIPTS`에 두게 한다.
- 연습 PR에서 바뀐 화면만 목록에 나오는지, 다시 돌려도 같은지, 옛 실행이 댓글을 덮지 않는지, 실패해도 job이
  성공하는지 확인한다.
- 리뷰어는 첨부가 변경을 보여 주는지, 목록에 있는 의도하지 않은 변화가 설명되었는지 본다.
- 연습 PR #640(2026-12-09, 병합하지 않고 닫음):
  - 문구를 바꾼 `/p/demo/backlog`만 두 폭에서 바뀜으로 나왔고, 다시 돌려도 같았다.
  - 빠른 두 push에서는 앞 실행이 댓글을 쓰지 않았다.
  - head 앱이 뜨지 못해도 두 job이 성공하고 댓글에 그 사실을 적었다.
  - 받은 사진을 첨부하자 `screens`가 성공했다.
  - 촬영 job은 4분 50초~6분 10초였다.

## Pros and Cons of the Options

### 지금처럼 에이전트가 로컬에서 찍는다

- Good, because 새 workflow와 의존성이 없다.
- Bad, because 화면 PR마다 사용자 PC에서 빌드, 임시 DB, 브라우저가 두 번 돈다.
- Bad, because 에이전트가 고른 화면만 찍으므로 같이 바뀐 화면을 모른다.

### CI가 찍어 사진 브랜치에 올리고 댓글에 사진을 보인다

- Good, because PR을 열면 댓글에서 바로 사진이 보인다. 시험 2차에서 동작을 확인했다.
- Bad, because ADR-0011이 `screens` 브랜치를 두지 않기로 했다. `fetch-depth: 0` checkout이 모든 브랜치를 받으므로
  사진 이력이 CI마다 받힌다. ADR-0011의 재검토 조건도 생기지 않았다.

### CI가 찍고, 바뀐 화면이 있으면 `screens`를 통과시킨다

- Good, because 에이전트가 아무것도 하지 않아도 병합할 수 있다.
- Bad, because 아무도 사진을 보지 않고 병합된다. ADR-0013이 막은 문제가 다시 생긴다.
- Bad, because `pr-screens`가 쓴 뒤 몇 분 뒤에 `screens`를 쓰는 두 번째 작성자가 생긴다.

### CI가 base와 head를 찍어 비교하고, artifact와 댓글로 남긴다

- Good, because 사진을 보관하지 않고, `screens`를 바꾸지 않으며, 정적 화면의 촬영을 CI로 옮긴다.
- Good, because 화면마다 두 번 찍어 거짓 차이를 "불안정"으로 따로 보인다.
- Bad, because 댓글에서 사진이 바로 보이지 않는다. 사진을 보려면 artifact를 받아야 한다.
- Bad, because 에이전트가 실행을 기다려 받아 첨부하는 단계가 남는다.

## More Information

시험(PR #625, 2026-12-09, 병합하지 않고 닫음):

- 1차(`5cb9eb7b`): Linux runner에서 `app:verify launch`가 빌드, 데모 DB, 앱을 띄웠고 `doctor`가 모두 통과했다.
  데모 시각이 실행 시각을 따라, 사진 비교에는 고정 시계가 필요했다.
- 2차(`7534a73`, 앱 변경 없음): 고정 시계를 쓴 6개 job에서 18개 화면이 모두 바이트까지 같았다. 고정 시계가 없는
  3개 job에서는 job마다 2~3개 화면이 달랐다. `/p/demo/history`와 `/p/demo/items/K-4`는 시각 때문이었고,
  `/p/new`는 실제 GitHub API 응답 때문이었다. 외부 `fetch`를 막자 `/p/new`도 늘 같았다.
- 2차(`55a696f`, Backlog 제목 변경): 6개 job 모두 `/p/demo/backlog` 하나만 바뀌었다고 보고했다(298px).
- 시간: 한쪽마다 `npm ci` 7~14초, 띄우기 45~60초, 1280px 한 번 촬영 22~37초. 두 쪽을 찍는 job이 3~4분이었다.
  5~8분 추정은 두 폭과 두 번 촬영을 더한 값이다.

확인한 저장소 사실(2026-12-09):

- `scripts/pr/github-merge.mjs`의 `readiness` 확인은 `mergeStateStatus`가 `CLEAN`이 아니면 병합하지 않는다.
- `src/fsd/pages/connect-device/ui/connect-device-page.tsx`는 `https://github.com/<login>.png`를 브라우저에서
  불러온다. 서버 `fetch` 차단으로는 막히지 않는다.
- `docs/conventions/design.md`: "화면 변경은 375px와 1280px에서 확인한다." 어두운 테마는 시스템 설정을 따르고
  확인 폭 규칙에는 들어가지 않는다.

재검토할 때:

- "불안정"이나 거짓 "바뀜"이 되풀이되면 고정 상태를 다시 본다.
- 어두운 테마에서만 생긴 화면 문제가 병합되면 어두운 테마 촬영을 더한다.
- `src/server`만 바꿔 화면이 달라진 PR이 증거 없이 병합되면, ADR-0013과 함께 대상 경로를 넓힌다.
- job 시간이 `check`보다 길어져 병합을 자주 기다리게 하면 찍는 방법을 줄인다.

## Review Checklist

- [x] 모든 `{placeholder}`를 실제 내용으로 바꿨다.
- [x] 선택한 option과 선택하지 않은 option의 trade-off가 드러난다.
- [x] `status`, `date`, `applies-to`, 승인 기록이 현재 상태와 맞다.
- [x] 이 ADR이 적용되는 범위와 다루지 않는 범위가 명확하다.
- [x] 결정 준수 여부를 확인하는 방법이 적혀 있다.
- [x] `supersedes`, `superseded-by` 값은 파일명이 아니라 ADR 번호만 사용한다.
