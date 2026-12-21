# 숨긴 시험 실행기와 감시 원본

[제안서](../../docs/proposals/active/hidden-weakening-eval.md)와
[ADR 0018](../../docs/ADR/0018-check-the-weakening-judge-with-a-hidden-eval.md)의 2층 시험을 별도 계정에서 돌리는 코드다.
이 저장소에서는 실행하지 않는다. 검토한 뒤 [A 환경](#a-환경)에서 별도 계정의 두 비공개 저장소에 복사한다. 비밀은 들어 있지 않다.

## 복사할 곳

| 이 저장소 | 숨긴 저장소 | 감시 저장소 |
| --- | --- | --- |
| `paths.mjs`, `request.mjs`, `score.mjs`, `limit.mjs`, `watch.mjs`, `github.mjs` | `runner/` | `runner/` |
| `run-hidden.mjs` | `runner/` | `runner/`(`run-watch.mjs`가 상태 문구를 가져온다) |
| `sample.mjs` | `runner/` | 복사하지 않음 |
| `run-watch.mjs` | 복사하지 않음 | `runner/` |
| `workflows/hidden-run.yml` | `.github/workflows/run.yml` | 복사하지 않음 |
| `workflows/hidden-sample.yml` | `.github/workflows/sample.yml` | 복사하지 않음 |
| `workflows/watch.yml` | 복사하지 않음 | `.github/workflows/watch.yml` |
| `.github/actions/test-weakening/evaluate.mjs`, `coverage.mjs` | `judge/` | 복사하지 않음 |

`*.test.mjs`와 `fake-github.mjs`는 이 저장소의 시험용이라 복사하지 않는다.

숨긴 저장소에는 `cases/hidden.jsonl`(사례 뽑기가 만들고 사용자가 정답을 붙인다)과 `cases/stable.json`(기준 실행이 만든다)이 생긴다.
감시 저장소에는 `records/` 아래 기록이 쌓인다.

## 설정 값

두 저장소 모두 Actions 변수 `APP_ID`, `APP_LOGIN`(App 이름 뒤에 `[bot]`)과 시크릿 `APP_PRIVATE_KEY`를 둔다.
App 권한은 Commit statuses·Pull requests·Contents·Issues·Actions 쓰기다. 이 권한은 설치한 저장소 모두에 같이 적용되므로 두 워크플로는 토큰을 만들 때 `permission-*`로 필요한 권한만 요청한다.

- 숨긴 저장소: 변수 `WATCH_REPO_NAME`, 시크릿 `CLAUDE_CODE_OAUTH_TOKEN`, `SAMPLE_SEED`
- 감시 저장소: 변수 `HIDDEN_REPO_NAME`
- stagekeeper: 변수 `HIDDEN_EVAL_REPO`(숨긴 저장소의 `owner/name`), `HIDDEN_EVAL_WATCH_REPO`(감시 저장소의 `owner/name`), 시크릿 `HIDDEN_EVAL_REQUEST_TOKEN`(숨긴 저장소와 감시 저장소의 Actions 쓰기만 가진 fine-grained 토큰)

요청 워크플로는 REST API로 숨긴 저장소 `main`의 `run.yml` 실행을 요청한다. `gh workflow run`은 기본 브랜치를 GraphQL로 찾는데, 이 토큰에는 그 권한이 없다. 그래서 숨긴 저장소의 기본 브랜치는 `main`이어야 한다.

## A 환경

별도 계정을 다루는 일은 모두 A 환경에서 한다. 처음 설정, 사례 손보기, 경고에 대한 결정(`rerun`, `decide`, `approve`), 두 저장소에 이 폴더의 코드를 복사하는 일이다.
판정 기준 글과 이 폴더의 코드를 고치는 일은 stagekeeper 안의 일이라 평소 환경에서 한다.

- **켜기.** 사용자가 herdr 밖의 터미널 창에서 [`a-env/start.sh`](a-env/start.sh)를 실행한다. 에이전트는 켜지 않는다. 에이전트가 켜면 A 환경의 출력이 그 에이전트의 대화로 들어온다. 스크립트는 터미널이 아니거나, 에이전트 세션이나 herdr 안이면 멈춘다.
- **스크립트가 하는 일.** 임시 폴더 하나에 Codex 설정(`CODEX_HOME`), gh 로그인(`GH_CONFIG_DIR`), Claude 설정, git 설정, 작업 폴더를 둔다. `gh auth login`은 키체인 대신 이 폴더에 저장하고, git은 시스템 설정의 키체인 저장을 쓰지 않는다. Codex의 브라우저 도구는 프로필을 디스크에 남기지 않고, 결과 파일을 이 폴더에 둔다. Codex 로그인은 평소 `~/.codex/auth.json`을 복사해 쓰고, 그동안 새로 받은 로그인은 평소 파일이 그대로일 때만 되돌려 놓는다.
- **안에서.** `codex`를 실행한다. Codex는 [`a-env/guide.md`](a-env/guide.md)를 자기 안내문으로 읽는다. 로그인, 2단계 인증, 설치 승인, fine-grained 토큰 만들기는 사용자가 브라우저 화면에서 한다. 토큰 값은 사용자가 A 환경 셸에서 `gh secret set`으로 넣는다.
- **끝내기.** `exit`로 나가면 임시 폴더를 지우고 스크롤 내용을 지운다. 그다음 창을 닫는다. 비정상 종료로 남은 폴더는 다음에 켤 때 지운다.
- **가져오는 것.** 평소 환경에는 결과와 결정만 가져온다. 사례 내용, id, 정답, 판정 이유는 가져오지 않는다.

## 누가 무엇을 부르는가

- stagekeeper의 요청 워크플로(`.github/workflows/hidden-eval-request.yml`)가 실행 요청 토큰으로 숨긴 저장소의 `run.yml`을 `mode=test`로 부른다. 이 실행은 요청 실행을 run API로 확인하고 하루 한도에 센다.
- 감시 저장소의 `watch.yml`은 App 토큰으로 부른다. 숨긴 실행은 `github.actor`가 App일 때만 요청 실행 확인을 건너뛴다.
  - stagekeeper의 `hidden-eval-watch-tick`이 하루 두 번(KST 00:30, 12:30) 실행시킨다. 별도 계정에서는 예약 실행이 돌지 않았다(2026-12-16). 숨긴 실행은 감시가 26시간 넘게 돌지 않았으면 알린다. 시험이 빠진 PR을 `mode=test`로 다시 부르고, 밀린 PR을 처리하고, 위조·취소·우회 병합·강제 push를 찾고, 주간 요약을 보낸다.
  - 사용자가 직접 고르는 `rerun`은 `mode=manual`로 부르고 한도에 세지 않는다.
  - `approve`(사유 필요), `decide`(`reject:` 또는 `fix-case:`로 시작), `baseline`, `test-alert`도 여기서 한다.
- 사용자의 수동 작업은 모두 감시 저장소에서 한다. 숨긴 저장소에서 `run.yml`을 직접 실행하면 요청 토큰과 같은 사람이 실행한 것으로 보여 거부된다.
- 사례 뽑기 `sample.yml`은 숨긴 저장소에서 한 번 실행한다. `cases/hidden.jsonl`이 이미 있으면 덮어쓰지 않는다.

## 검토 목록

복사 전에 다음을 확인한다. 이 검토는 토큰과 시험지를 다루지 않으므로 다른 에이전트 세션에 맡겨도 된다.

- [ ] 밖으로 보내는 곳이 stagekeeper의 `hidden-eval` 상태와 PR 댓글, 감시 저장소의 `records/`와 이슈뿐이다. `github.mjs`의 `client`를 쓰지 않는 네트워크 호출이 없다.
- [ ] stagekeeper로 가는 내용(`run-hidden.mjs`의 `setStatus`, `publicComment`)에 숨긴 사례의 id, 경로, hunk, 판정 이유가 들어가지 않는다.
- [ ] 워크플로가 실행 단계의 출력을 `/dev/null`로 버리고 artifact를 올리지 않는다. 숨긴 저장소에서 `run-hidden.mjs`와 `sample.mjs`가 사례를 출력하지 않는다.
- [ ] 모델은 `judge/evaluate.mjs`의 `runClaude`로만 부르고 `--tools ""`가 그대로 있다.
- [ ] `request.mjs`가 App이 아닌 실행자에게 run API의 `path`, `event`, `head_sha`, 저장소와 요청 워크플로 내용 확인을 요구한다.
- [ ] `judge/`의 두 파일이 stagekeeper `dev`의 `.github/actions/test-weakening/evaluate.mjs`, `coverage.mjs`와 같다.
