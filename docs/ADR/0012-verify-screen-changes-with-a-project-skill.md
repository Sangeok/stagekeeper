---
status: "accepted"
date: "2026-12-08"
applies-to: [".claude/skills/verify-stagekeeper/", ".agents/skills/verify-stagekeeper/", "scripts/verify/", "scripts/checks/verify-skills.mjs", "AGENTS.md", "package.json"]
decision-makers: ["repository maintainer"]
consulted: []
informed: ["contributors", "Claude Code and Codex sessions"]
supersedes: []
superseded-by: null
---

# 화면 변경은 저장소의 verify-stagekeeper 스킬로 앱을 띄워 확인한다

## Context and Problem Statement

ADR-0011(PR #597)은 화면 사진과 영상을 저장소에 넣지 않고 PR 본문에 첨부하기로 했고, 앱을 띄우고 찍는
방법은 따로 정하기로 남겼다. 그때까지 이 저장소에는 로그인한 화면을 로컬에서 띄우는 절차가 없었다. 세션마다
임시 DB, 로그인 쿠키, 브라우저 조작을 새로 맞췄고, 같은 함정을 다시 밟았다. Claude Code와 Codex가 함께
일하고, 개발 기기는 macOS와 Windows이며, 이 Mac에는 Docker도 Postgres도 없다.
두 에이전트가 같은 방법으로 앱을 띄우고, 사용자처럼 조작하고, 전/후 증거를 남기고, 자기가 띄운 것만 정리하려면
무엇을 어디에 두어야 하는가?

## Scope

이 ADR이 적용되는 범위:

- 로그인한 웹 화면을 실제 앱으로 띄워 확인하는 절차(`verify-stagekeeper` 스킬과 기능 지도)
- 그 절차가 쓰는 보조 스크립트(`scripts/verify/`, `npm run app:verify`)와 데모 데이터
- 스킬 파일의 위치와 이름, 그 위치를 지키는 검사(`npm run verify:skills`)

이 ADR이 다루지 않는 범위:

- 사진과 영상을 어디에 두는지. ADR-0011이 다룬다.
- 플러그인 CLI, 서버 API, CI의 확인 방법. [verification.md](../architecture/verification.md)의 기존 명령을 쓴다.
- 모든 화면의 기준 사진과 자동 화면 비교. ADR-0011에서 두지 않기로 했다.

## Decision Drivers

- Claude Code와 Codex가 같은 절차 한 벌을 본다. 절차가 둘로 갈라지면 어긋난다.
- Docker나 Postgres를 설치하지 않은 기기에서도 돈다.
- 개발자의 `DATABASE_URL`과 실제 계정을 건드리지 않는다. fixture 데이터만 쓰고 증거는 저장소 밖에 둔다.
- 자기가 띄운 프로세스만 끈다. 이름으로 프로세스를 끄지 않는다(AGENTS.md 작업 종료 규칙과 같은 원칙).
- 화면 문구의 출처는 [product-copy.md](../conventions/product-copy.md) 하나다(verification.md "문구 잠금").
- 승격 게이트를 늘리지 않는다. `scripts/rehearsals/support/`를 고치면 `pipeline-smoke`를 더 돌려야 한다.

## Considered Options

- 구성: A. 절차 문서와 데모 서버 / B. pstack 방식의 프로젝트 확인 스킬과 기능 지도
- 위치: 별이 많은 저장소처럼 `.agents/skills/`에 원본과 `.claude/skills/` 심볼릭 링크 / `.claude/skills/`에 원본과 `.agents/skills/` 안내 파일
- 이름: `verify` / `verify-stagekeeper`
- 데모 DB: `@prisma/dev`(PGlite) 하위 프로세스 / 실제 Postgres(`TEST_DATABASE_URL`)

## Decision Outcome

Chosen option: "B, `.claude/skills/verify-stagekeeper/` 원본과 `.agents` 안내 파일, `@prisma/dev` 데모 DB",
because 별이 많은 저장소(sentry)와 pstack이 쓰는 확인 스킬 구조를 따르면서, 이 저장소의 작업 종료 규칙,
Claude Code의 기록 동작, 설치 환경, 문구 잠금과 부딪치는 부분만 바꿀 수 있기 때문이다.

1. **구성.** pstack `create-verification-skill`의 규칙대로 직접 썼다. 생성기를 돌려도 결과 대부분을 이 저장소에
   맞게 다시 고쳐야 해서다. `SKILL.md`에 Launch, Doctor, Drive, Evidence, Cleanup, Helpers 절을 두고,
   `features/`에 기능 다섯 개(projects, board, inbox, item-detail, backlog)를 둔다. 기능 파일마다 정확히 네 개의
   `##` 절(Sub-features, How to get to it, Driving it with verify-stagekeeper, Gotchas)을 둔다. 넘기기 전에
   처음부터 끝까지 한 번 실제로 돌렸다(Confirmation).
2. **위치와 이름.** 원본은 `.claude/skills/verify-stagekeeper/`, Codex용 안내 파일은
   `.agents/skills/verify-stagekeeper/SKILL.md`, 보조 스크립트와 테스트는 `scripts/verify/`에 둔다. 스킬 설명에
   "Stagekeeper 앱을 띄우고 조작한다"를 적는다. AGENTS.md "Checking screen changes"가 확인 방법의 수정을
   이 폴더에만 적게 하고 `.claude/skills/verify/`를 만들지 않게 한다. `npm run verify:skills`(`npm run check`의
   일부)는 루트가 아닌 곳의 `.claude/skills/`·`.agents/skills/`와 루트의 `.claude/skills/verify/`에서 실패한다.
3. **데모 DB.** `@prisma/dev` 0.24.17을 직접 devDependency로 고정하고 하위 프로세스에서 저장하지 않는 모드로
   띄운다. 그 하위 프로세스의 `HOME`·`LOCALAPPDATA`·XDG 경로를 실행별 임시 폴더로 바꿔 비정상 종료 뒤에도
   데이터가 남지 않게 한다. 그 안에 `stagekeeper_test_<run>`을 만들고 기존 `validateTestDatabase`를 통과시킨
   뒤 migration과 데모 데이터를 넣는다. 의존성 기록은
   [2026-12-08-add-prisma-dev.md](../dependencies/completed/2026-12-08-add-prisma-dev.md)에 있다.
4. **확인 범위.** macOS + Claude로 전체를 한 번 돌리고, macOS + Codex는 `codex sandbox`(모델 없음)에서
   launch·doctor·cleanup을 돌린다. 보조 스크립트 테스트를 `windows-role-runtime/native-runtime`과
   `macos-runtime-contracts/contracts`에 step으로 넣고 CI 표에 "OS별" 행을 둔다. 자동 수정 workflow가 예전
   commit에서 이 workflow를 돌리므로 파일이 없으면 건너뛴다. 에이전트가 Windows에서 스킬을 따라가는 것은
   확인하지 않았고 스킬에 그렇게 적었다.
5. **문구 규칙.** 기능 지도는 결과 문구를 옮겨 적지 않고 product-copy.md의 절 번호(§)로 가리킨다. 누르는
   버튼과 링크만 역할과 이름(`button "Approve implementation"`)으로 적는다. 따로 검사하지 않고 기능 지도
   README와 이 ADR에 규칙으로 둔다.

구현 중에 확인한 사실로 정한 것:

- **PGlite 세션 하나.** `@prisma/dev` 서버를 다른 프로세스에 두면 동시 연결의 메시지가 섞여 "bind message
  supplies 2 parameters, but prepared statement requires 3"과 다른 행이 돌아오는 오류가 났다(0.24.17과
  0.27.0에서 재현). 연결은 10개로 제한된다. 그래서 `scripts/verify/serial-proxy.mjs`가 백엔드 연결 하나를
  두고 transaction 하나씩 넘긴다. 앱은 정확하지만 동시에 처리하지 않는다.
- **Codex sandbox.** 네트워크를 켜도 sandbox 안에서는 `ps`와 다른 프로세스로의 신호가 막힌다
  (Operation not permitted). 그래서 두 하위 프로세스가 run token이 있어야 응답하는 loopback 제어 포트를 열고,
  doctor와 cleanup은 그 포트로 상태를 묻고 정지를 요청한다. 포트가 답하지 않으면 명령줄의 실행 표시를
  확인한 뒤에만 신호를 보낸다. 확인하지 못하면 기록을 남기고 실패한다.
- **Claude의 Playwright MCP**는 세션 checkout 안(`.playwright-mcp/`, git 무시)에만 파일을 쓴다. 스킬은 찍은
  파일을 바로 증거 폴더로 옮기게 한다.

### 별이 많은 저장소에서 가져온 것과 다르게 한 것

| 결정 | 관계 | 근거 또는 이유 |
| --- | --- | --- |
| Launch·Doctor·Drive·Evidence·Cleanup·Helpers 절과 `features/` 기능 지도 | 가져옴 | pstack `create-verification-skill`(MIT). getsentry/sentry의 `.agents/skills/verify-sentry/`가 같은 구조(`SKILL.md`, `features/`, `scripts/`) |
| `verify-<앱이름>` 이름 | 가져옴 | 스킬 폴더를 확인한 15개 저장소 중 `verify`를 그대로 쓰는 곳이 없었다. sentry `verify-sentry`, PostHog `run-posthog`, home-assistant `ha-frontend-browser-checks`, lobe-chat `debug-frontend-with-browser`. pstack 규칙도 `verify-<app>` |
| 두 에이전트가 같은 내용 한 벌을 봄 | 가져옴 | next.js, supabase, sentry, lobe-chat, cal.com, home-assistant가 `.agents/skills/` 원본과 `.claude/skills` 링크로 한 벌을 둔다 |
| 증거는 저장소 밖, 행동과 결과 상태를 함께, 부수효과는 다른 경로로 다시 읽기 | 가져옴 | pstack의 증거 규칙, home-assistant/frontend "Save captures outside the repository" |
| 원본을 `.claude/skills/`에 두고 `.agents`에는 안내 파일 | 다르게 함 | Claude Code는 확인 방법을 바로잡으면 `.claude/skills/verify/SKILL.md`에 적고(설치본 2.1.339 규칙, Claude Code 문서), `/run`도 `.claude/skills/*/SKILL.md`에서만 앱을 띄우는 스킬을 찾는다. Codex는 스킬 파일을 스스로 고치지 않는다 |
| 심볼릭 링크 대신 안내 파일 | 다르게 함 | 커밋된 링크가 있으면 `npm run pr -- complete`가 worktree 정리를 멈춘다(저장소 시험 도구로 확인, verification.md 작업 종료 규칙). Windows에서는 링크가 글 파일로 checkout되어 스킬을 읽지 못한다(n8n 문서) |
| AGENTS.md 지시와 `npm run verify:skills`로 `.claude/skills/verify/`·하위 폴더 스킬을 막음 | 다르게 함 | 이름을 `verify`로 두지 않았으므로 Claude의 기록 동작이 따로 `verify`를 만들 수 있다. CLAUDE.md가 AGENTS.md를 불러오고 그 지시가 기본 동작보다 우선한다. `plugin/` 아래에 생기면 사용자에게 배포된다 |
| 보조 스크립트를 스킬 폴더 밖 `scripts/verify/`에 | 다르게 함 | sentry는 스킬 폴더 안에 둔다. 이 저장소는 `npm run check`(`scripts/**/*.test.mjs`)와 OS별 CI가 그 테스트를 돌리게 하려고 밖에 둔다 |
| `@prisma/dev`(PGlite) 데모 DB | 다르게 함 | sentry와 PostHog는 Docker의 실제 Postgres를 쓴다. 이 저장소의 개발 기기는 Docker를 전제하지 않는다. 동시 transaction의 정확성은 CI의 실제 Postgres 통합 시험이 맡는다 |
| 결과 문구는 product-copy.md 절 번호로 | 다르게 함 | pstack 예시는 결과 문구를 그대로 적는다. 이 저장소는 문구 출처를 하나로 두고 두 번 어긋난 기록이 있어 시험으로 잠가 두었다 |
| 데모 데이터와 로그인을 스크립트가 만듦 | 다르게 함 | 이 앱은 GitHub OAuth로만 로그인한다. 테스트 계정 대신 실행마다 새 `AUTH_SECRET`으로 fixture 사용자의 세션 쿠키를 만든다 |

### Acceptance

저장소 maintainer가 2026-12-06부터 2026-12-08까지 Claude Code 대화에서 13-1부터 13-5까지 항목마다 결정하고
2026-12-08 진행을 지시했다. 이 ADR을 추가하는 PR(#599)에 같은 내용을 적었고, maintainer가 2026-12-08 병합을 승인해
`accepted`로 바꿨다.

### Consequences

Positive:

- 두 에이전트가 같은 명령(`npm run app:verify -- launch|doctor|cleanup`)과 같은 기능 지도로 화면을 확인한다.
- 설치할 것이 없다. `--reuse-build`로 띄우면 이 Mac에서 4~15초 걸렸다.
- 개발자의 DB, 홈 폴더, 다른 프로세스를 건드리지 않고, 정리 뒤에도 증거가 남는다.
- 기능 지도의 Gotchas가 같은 함정을 다시 밟지 않게 한다.

Negative / trade-offs:

- 데모 DB는 한 번에 transaction 하나만 처리한다. 동시성 문제는 이 방법으로 보이지 않는다.
- 기능 지도는 화면이 바뀌면 낡는다. 화면을 바꾸는 PR이 해당 기능 파일도 고쳐야 한다.
- 결과 문구를 절 번호로만 가리켜서, 읽는 사람이 product-copy.md를 함께 열어야 한다.
- Codex는 이 명령을 네트워크를 켠 sandbox나 sandbox 밖에서 돌려야 한다.
- `.claude/skills/verify/` 금지는 AGENTS.md 지시에 기대고, 커밋되기 전에는 검사가 잡지 못한다.
- 에이전트가 Windows에서 스킬을 따라가는 것은 아직 확인하지 않았다.

### Confirmation

- `npm run verify:skills`가 `check/common`에서 `npm run check`의 일부로 돈다.
- `node --test "scripts/verify/*.test.mjs"`가 `check/common`(`test:scripts`), `windows-role-runtime/native-runtime`,
  `macos-runtime-contracts/contracts`에서 돈다(CI 표 "앱 검증 보조 스크립트" 행).
- 2026-12-08 macOS에서 Claude Code와 Playwright MCP로 기능 지도 다섯 개를 적힌 대로 따라갔다. K-2 승인, K-1 재개,
  K-4 인수 재실행, 백로그 추가·보드 올리기·제거를 화면과 DB에서 다시 읽어 확인했고, 정리 뒤 증거가 남았다.
  기능 지도 README의 "Last driven" 칸에 적는다.
- 같은 날 `codex sandbox`(workspace-write, network access)에서 launch, doctor, cleanup이 각자 다른 sandbox 호출로
  통과했고, 네트워크가 없을 때 launch가 안내와 함께 멈추고 cleanup이 기록을 남기는 것도 확인했다.

## Pros and Cons of the Options

### A. 절차 문서와 데모 서버

- Good, because 만들고 유지할 것이 적다.
- Bad, because 어느 화면을 어떻게 가고 무엇이 증거인지 매번 에이전트가 판단하고, 같은 함정을 반복한다.

### B. pstack 방식의 확인 스킬과 기능 지도

- Good, because 기능마다 가는 길, 조작 손잡이, 결과, 함정이 글로 남고 두 에이전트가 같은 것을 따른다.
- Bad, because 기능 지도를 화면 변경과 함께 고쳐야 한다(최근 30일 병합 229건 중 화면 변경 18건).

### `.agents/skills/` 원본과 `.claude/skills` 심볼릭 링크

- Good, because 별이 많은 저장소 다수가 쓰는 방식이고 파일이 정말 한 벌이다.
- Bad, because 커밋된 링크가 worktree 정리를 멈추고, Windows에서 링크가 글 파일이 된다.

### `.claude/skills/` 원본과 `.agents` 안내 파일

- Good, because Claude Code가 고친 내용이 원본에 바로 들어가고, 링크 없이 Windows와 정리 규칙을 통과한다.
- Bad, because Codex는 안내 파일을 거쳐 한 번 더 읽는다.

### 이름 `verify`

- Good, because Claude Code의 기록 동작과 내장 `/verify` 대체가 이름만으로 맞물린다.
- Bad, because 이 스킬이 저장소 전체의 확인 방법이 되어 플러그인·서버 변경에도 웹 화면 절차가 쓰이고, 다른 기기의 개인 스킬 `verify`와 부딪칠 수 있다.

### `@prisma/dev` 데모 DB

- Good, because 설치할 것이 없고 5초 안에 migration 41개가 적용되며, 실행별 임시 폴더를 지우면 남는 것이 없다.
- Bad, because 세션 하나라 동시 처리가 실제 Postgres와 다르고, 직렬 proxy가 필요했다.

### 실제 Postgres(`TEST_DATABASE_URL`)

- Good, because 운영과 같은 DB이고 sentry와 PostHog가 이렇게 한다.
- Bad, because 기기마다 Postgres나 Docker를 설치하고 DB 생성·삭제를 관리해야 한다. 이 Mac에는 둘 다 없다.

## More Information

2026-12-06부터 2026-12-08까지 `gh api`, 설치된 실행 파일, 공식 문서로 확인했다. 별 수는 확인한 날 기준이다.

| 출처 | 확인한 것 |
| --- | --- |
| [backnotprop/pstack](https://github.com/backnotprop/pstack) (MIT, 6.3k⭐) `skills/create-verification-skill/` | Launch·Doctor·Drive·Evidence·Cleanup·Helpers 절, 기능 파일의 네 절, 처음 한 번 끝까지 실행하는 규칙. 이 스킬은 그 구성과 규칙을 따라 이 저장소에 맞게 새로 썼다 |
| [getsentry/sentry](https://github.com/getsentry/sentry) (46k⭐) `.agents/skills/verify-sentry/` | `SKILL.md`, `features/`, `scripts/`. Docker의 Postgres를 쓴다 |
| PostHog/posthog `run-posthog`, `verifying-changes` · home-assistant/frontend `ha-frontend-browser-checks` · lobehub/lobehub `debug-frontend-with-browser` | 스킬 이름에 앱 이름이나 용도를 붙인다 |
| [Claude Code 문서](https://code.claude.com/docs/en/skills) | 프로젝트 스킬은 `.claude/skills/`. `/verify`가 기록한 방법은 `.claude/skills/verify/SKILL.md`에 쓰고 루트의 그 파일이 내장 `/verify`를 대체한다. 하위 폴더 수정은 그 폴더의 `.claude/skills/verify/`에 쓴다 |
| [Codex 문서](https://developers.openai.com/codex/skills) | 저장소 스킬은 `.agents/skills/` |
| `@prisma/dev` 0.24.17, 0.27.0 | stateless 모드, `HOME`/`LOCALAPPDATA` 기준 데이터 폴더, 연결 10개 제한, 다른 프로세스에서의 동시 연결 오류 |
| `codex sandbox` 0.174.0 | 네트워크 없이 `127.0.0.1` listen 거부(EPERM), 네트워크를 켜도 `ps`·`kill` 거부 |
