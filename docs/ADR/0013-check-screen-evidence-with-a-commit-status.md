---
status: "accepted"
date: "2026-12-09"
applies-to: [".github/workflows/pr-screens.yml", "scripts/checks/verify-pr-screens.mjs", ".github/pull_request_template.md", "AGENTS.md", ".claude/skills/verify-stagekeeper/SKILL.md"]
decision-makers: ["repository maintainer"]
consulted: []
informed: ["contributors", "Claude Code and Codex sessions"]
supersedes: []
superseded-by: null
---

# 화면 파일을 바꾼 PR의 화면 증거는 screens 커밋 상태로 확인한다

## Context and Problem Statement

[ADR-0011](0011-attach-screen-media-to-pull-requests.md)은 화면을 바꾸는 PR이 본문의 Screens 칸에 전/후 사진이나
짧은 영상을 첨부하고, 찍지 못했으면 이유를 적게 했다. 지켜졌는지는 리뷰어가 보기로 했다. 그런데 이 저장소의 PR은
대부분 에이전트가 만들고 `npm run pr -- complete`로 병합하므로, 아무도 Screens 칸을 보지 않아도 병합된다.
템플릿이 dev에 들어간 뒤(#597, 2026-12-08) 열린 PR 7개 중 4개(#601, #603, #604, #608)는 Screens 칸 없이 본문을 썼다.
이 4개는 화면 파일을 바꾸지 않았지만, 화면을 바꾸는 PR도 같은 식으로 쓰면 걸러지지 않는다.
화면을 바꿀 수 있는 PR을 어떻게 가려내고, 그 PR의 증거를 병합 전에 어떻게 확인할 것인가?

## Scope

이 ADR이 적용되는 범위:

- `src/fsd`나 `src/app`(`src/app/api` 제외)의 시험이 아닌 파일을 바꾼 PR의 본문 확인
- 확인 결과를 병합 조건에 반영하는 방법(커밋 상태 `screens`)
- PR 본문에 첨부를 넣는 안내(PR 템플릿, AGENTS.md, verify-stagekeeper 스킬)

이 ADR이 다루지 않는 범위:

- 사진과 영상을 어디에 두는지. ADR-0011이 다룬다.
- 앱을 띄워 찍는 방법. [ADR-0012](0012-verify-screen-changes-with-a-project-skill.md)가 다룬다.
- 첨부가 실제 변경을 보여 주는지, 이유가 사실인지. 리뷰어가 본다.
- `src/server`, `packages/app-core`, `src/proxy.ts`만 바꿔 화면 내용이 달라지는 PR. 작성자가 판단한다.
- 저장소 보호 규칙(ruleset)의 필수 검사 추가.

## Decision Drivers

- 화면을 바꾼 PR이 증거나 이유 없이 에이전트의 병합 경로(`npm run pr -- complete`)로 병합되지 않는다.
- 화면을 바꾸지 않는 PR에는 일을 더하지 않는다.
- 본문을 고치면 다시 판정되고, 고친 뒤에는 새 커밋 없이 병합할 수 있다.
- 대상과 통과 조건을 시험으로 고정한다.
- 화면을 찍을 수 없는 PR도 사실대로 쓰고 통과할 수 있다(ADR-0011, AGENTS.md).

## Considered Options

- 리뷰어 확인을 유지한다
- 모든 PR의 Screens 칸이 비었는지만 본다
- 화면 경로를 workflow `paths`로 거르고, 증거가 없으면 job을 실패시킨다
- 판정 스크립트가 바뀐 파일과 본문을 보고, 결과를 커밋 상태 `screens`로 남긴다

## Decision Outcome

Chosen option: "판정 스크립트가 바뀐 파일과 본문을 보고, 결과를 커밋 상태 `screens`로 남긴다", because 화면 파일을
바꾼 PR만 대상으로 삼으면서, 본문을 고친 뒤 예전 실패가 병합을 막지 않는 방법은 이것뿐이고, 규칙을 시험으로
고정할 수 있기 때문이다.

- 대상: PR이 바꾼 파일(이름을 바꾼 파일은 바꾸기 전 이름도) 중 `src/fsd`나 `src/app`(`src/app/api` 제외)의 파일이
  하나라도 있는 PR. `*.test.*`, `*.fixture.*`, `src/fsd/shared/lib/testing/`은 세지 않는다. 확장자는 보지 않는다.
- 통과: HTML 주석을 뺀 본문 어디에든 첨부(`github.com/user-attachments/assets/` 주소나 이미지·영상 파일 주소)가
  있거나, `No screen change: <이유>` 또는 `Not captured: <이유>` 줄이 있다. 이유 없는 `No screen change.`는
  통과하지 않는다. 대상이 아닌 PR은 본문과 관계없이 통과한다.
- 실행: `.github/workflows/pr-screens.yml`이 PR을 열 때, 커밋을 올릴 때, 본문을 고칠 때, 다시 열 때, draft를 풀 때
  돈다. draft, 봇이 연 PR, fork의 PR은 건너뛴다. 실행할 때의 본문과 파일 목록을 API로 끝까지 읽어
  `scripts/checks/verify-pr-screens.mjs`에 넘긴다.
- 결과: PR 커밋에 커밋 상태 `screens`를 success나 failure로 쓰고, 검사를 돌리지 못하면 error로 쓴다. job 자체는
  실패시키지 않고, 실행을 줄 세우거나 취소하지 않는다.
- 병합: 필수 검사에는 넣지 않는다. `npm run pr -- complete`는 GitHub 병합 상태가 `CLEAN`일 때만 병합하므로
  (`scripts/pr/github-merge.mjs`), `screens`가 성공이 아니면 에이전트의 병합이 멈춘다. GitHub 화면에서 사람이
  병합하는 것은 막지 않는다.
- 안내: PR 템플릿, AGENTS.md, verify-stagekeeper 스킬이 Screens 칸에 `![before](./before.png)`처럼 쓰고 같은 파일을
  `--attach`로 넘기게 하고, 두 이유 줄의 형식을 적는다.
- ADR-0011의 결정은 그대로 두고 확인 방법을 더한다.

### 별이 많은 저장소에서 가져온 것과 다르게 한 것

| 결정 | 별이 많은 저장소와의 관계 | 근거 또는 이유 |
| --- | --- | --- |
| 화면을 바꿀 수 있는 경로를 바꾼 PR만 검사 | 가져옴 | omarchy(경로를 일부러 넓게 잡음), fleet(`frontend/`의 화면 파일, 시험·stories 제외), Dolibarr(화면 파일 확장자) |
| 첨부나 이유 한 줄이면 통과 | 가져옴 | omarchy의 `No visible change: <reason>`, fleet의 `Screenshot: N/A, refactor only`, Dolibarr 제목의 `No visual change` |
| 본문을 고치면 다시 실행, 봇과 draft PR 제외 | 가져옴 | omarchy `visual-evidence.yml` |
| `.tsx`·`.css`만이 아니라 모든 확장자 | 다르게 함 | 이 저장소는 화면 문구를 `.ts`에서도 만든다. `.ts`만 바꾼 #573, #575가 화면 문구를 바꿨다 |
| `Not captured: <이유>`도 통과 | 다르게 함 | 선례에서는 찾지 못했다. ADR-0011과 AGENTS.md가 찍지 못한 이유를 적게 하므로, 그 경우가 사실대로 통과할 길이 필요하다 |
| workflow `paths` 대신 판정 스크립트가 대상을 정함 | 다르게 함 | 시험 전용 파일 제외와 바꾸기 전 이름까지 시험된 코드 한 곳에서 정한다. GitHub 문서상 `paths`로 건너뛴 workflow의 검사는 대기로 남아, 필수 검사가 되면 병합을 막는다 |
| job 실패 대신 커밋 상태 `screens` | 다르게 함 | 별이 많은 저장소에서는 찾지 못했다. fleet에서 병합된 PR #61098, #60900, #60865는 같은 커밋에서 실패한 검사가 본문 수정 뒤 성공해도 PR 전체 상태가 FAILURE로 남았다. 커밋 상태는 같은 이름의 최신 값만 반영된다. 별이 적은 openshift-psap/forge, TombEngine/TombEngine, EngageMedia-video/cinematacms가 PR 본문 검사를 커밋 상태로 낸다 |
| 실행을 줄 세우지 않고 실행할 때의 본문을 읽음 | 다르게 함 | forge는 같은 PR의 실행을 줄 세운다. 줄 세우기에서 기다리던 실행은 새 실행이 오면 취소되는데, fleet PR #61029는 취소된 검사 하나만으로 PR 전체 상태가 FAILURE였다 |

### Acceptance

이 ADR을 추가하는 PR(#609)에 같은 내용을 적었고, maintainer가 2026-12-09 병합을 승인해 `accepted`로 바꿨다.

### Consequences

Positive:

- 화면 파일을 바꾼 PR은 증거나 이유 없이 에이전트 경로로 병합되지 않는다.
- 본문만 고치면 다시 판정되고, 새 커밋 없이 병합할 수 있다.
- 에이전트가 PR을 열기 전에 같은 스크립트로 본문을 미리 확인할 수 있다.

Negative / trade-offs:

- 경로로는 화면이 바뀔 수 있다는 것까지만 안다. 화면과 무관한 리팩터링도 이유 한 줄을 써야 한다.
- `src/server`, `packages/app-core`, `src/proxy.ts`만 바꿔 화면이 달라지는 PR은 잡지 못한다.
- 첨부가 무엇을 보여 주는지는 보지 않는다. 엉뚱한 사진이나 사실이 아닌 이유도 통과한다.
- 사람이 GitHub 화면에서 병합하면 막히지 않는다.
- 한 실행이 본문을 읽고 상태를 쓰기까지 1초 안팎 사이에 다른 편집이 끼면 예전 판정이 마지막에 남을 수 있다.
  본문을 다시 고치거나 job을 다시 돌리면 덮어쓴다.
- 커밋 상태를 쓰는 단계 자체가 실패하면 그 job의 실패가 같은 커밋에 남는다.

### Confirmation

- `scripts/checks/verify-pr-screens.test.mjs`가 대상 경로와 통과·실패하는 본문을 고정하고, `npm run test:scripts`로 돈다.
- `npm run verify:ci-coverage`가 `pr-screens/screens` job과 [verification.md](../architecture/verification.md)의 CI 표를 대조한다.
- `.github/actions/post-merge-auto-fix/fix.test.mjs`가 workflow가 실행하는 판정 스크립트를 자동 수정 금지 목록(`CHECK_SCRIPTS`)에 두게 한다.
- 리뷰어는 첨부가 변경을 보여 주는지, 이유가 사실인지 본다.

## Pros and Cons of the Options

### 리뷰어 확인을 유지

- Good, because 새 workflow가 없다.
- Bad, because 에이전트가 `npm run pr -- complete`로 병합하면 아무도 보지 않는다. 템플릿 뒤에 열린 PR 7개 중 4개가 Screens 칸을 쓰지 않았다.

### 모든 PR의 Screens 칸이 비었는지만 확인

- Good, because 경로 규칙이 필요 없다.
- Bad, because 최근 병합된 60개 중 화면 파일을 바꾼 PR은 12개였고, 나머지 48개에도 한 줄을 요구한다.
- Bad, because `gh pr create --attach`와 `gh pr edit --attach`는 본문에 참조가 없으면 첨부를 본문 끝에 붙인다. 칸 안만 보면 첨부한 PR도 실패한다.

### workflow `paths` 필터와 job 실패

- Good, because 별이 많은 저장소(omarchy, fleet)가 쓰는 형태다.
- Bad, because 본문을 고쳐 다시 성공해도 같은 커밋의 예전 실패가 PR 상태에 남아, `npm run pr -- complete`가 새 커밋 전까지 멈춘다.
- Bad, because 대상 규칙이 workflow 문법 안에 있어 시험할 수 없다.

### 판정 스크립트와 커밋 상태

- Good, because 같은 이름의 최신 커밋 상태만 반영되어, 본문 수정이 이전 판정을 덮어쓴다.
- Good, because 규칙이 시험된 스크립트 하나에 있고 로컬에서도 돌릴 수 있다.
- Bad, because `statuses: write` 권한이 더 필요하다.
- Bad, because 별이 많은 저장소의 선례가 없다.

## More Information

확인한 사실(2026-12-08):

- 최근 병합된 dev PR 60개에 대상 규칙을 대면 12개가 대상이고, 제목으로 본 화면 PR 중 빠진 것이 없다. 서버 코드만 바꾼
  #594, #551은 제목으로 보면 웹 화면을 바꾸지 않았다. PR 목록 API가 PR마다 파일을 100개까지만 주므로, 파일이 그보다
  많은 PR(#565 181개, #558 206개)은 파일 API를 끝까지 읽어 확인했다.
- gh 2.106.1의 `gh pr create --help`와 `gh pr edit --help`: 첨부는 본문 끝에 붙고, 본문에 `![alt](./login.png)` 같은
  참조가 있으면 그 자리가 업로드 주소로 바뀐다.
- GitHub GraphQL의 `MergeStateStatus`: `CLEAN: Mergeable and passing commit status.`,
  `UNSTABLE: Mergeable with non-passing commit status.`
- 이 저장소 PR #608의 커밋에는 Vercel 커밋 상태가 pending과 success 두 개 있고, PR 상태에는 success 하나만 잡힌다.
- 최근 150개 PR의 작성자는 Sangeok 143개, `stagekeeper-auto-fix` 앱 2개, github-actions 5개다. 두 봇은 제외 조건으로 빠진다.

| 저장소 (별, 2026-12-08) | 확인한 것 | 파일 |
| --- | --- | --- |
| omacom/omarchy (48.3k) | 화면 경로를 바꾼 PR에 Screenshots 칸의 첨부나 `No visible change: <reason>`를 요구한다. 본문을 고치면 다시 돌고, 봇과 draft PR은 건너뛰며, 필수 검사가 아니다 | `.github/workflows/visual-evidence.yml` |
| react-navigation/react-navigation (24.5k), callstack/react-native-paper (14.5k) | 모든 PR 본문에 사진·영상 링크가 없으면 댓글로 알린다 | `.github/workflows/check-pull-request.yml`, `.github/workflows/pull-request-checks.yml` |
| Dolibarr/dolibarr (7.9k) | 화면 파일 확장자나 제목의 UXUI로 대상을 정하고 첨부를 요구한다. 제목에 `No visual change`가 있으면 건너뛴다 | `.github/workflows/ci-on-pull-checkdesc.yml` |
| fleetdm/fleet (7.3k) | `frontend/`의 화면 파일(시험·stories 제외)을 바꾼 PR에 첨부나 N/A 이유를 요구한다 | `.github/workflows/check-pr-template.yml` |
| TombEngine/TombEngine (355), EngageMedia-video/cinematacms (27), openshift-psap/forge (19) | PR 본문 검사 결과를 커밋 상태로 쓰고, 본문을 고치면 다시 쓴다. forge는 검사 자체가 실패하지 않고 신호는 커밋 상태에 있다고 적었다 | `.github/workflows/cross-repo-dependency.yml`, `.github/workflows/ai-declaration.yml`, `.github/workflows/require-issue.yml` |

재검토할 때:

- `src/server`나 `packages/app-core`의 변경으로 화면이 바뀌었는데 증거 없이 병합된 일이 생기면 대상 경로를 넓힌다.
- 사람이 GitHub 화면에서 증거 없이 병합하는 일이 되풀이되면 `screens`를 저장소 필수 검사로 넣는다(ruleset 변경, 별도 승인).
