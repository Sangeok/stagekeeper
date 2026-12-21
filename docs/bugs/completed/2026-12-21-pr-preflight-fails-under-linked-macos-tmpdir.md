---
status: "completed"
stage: null
resolution: "fixed"
severity: "high"
created-at: "2026-12-21"
completed-at: "2026-12-21"
found-in: "c9adf055d1409e88990eed6fb0604433eb5a0ed7"
owners: []
related:
  - "docs/proposals/active/pr-metadata-preflight.md"
  - "docs/architecture/verification.md"
primary-area: "tooling/pr-preflight"
observed-environments:
  - "로컬 작업 worktree | npm run pr:preflight -- create, edit | macOS arm64, Node.js 26.4.0, 기본 TMPDIR | 에이전트 세션"
  - "로컬 작업 worktree | npm run check의 test:scripts | macOS arm64, Node.js 26.4.0, 기본 TMPDIR | 에이전트 세션"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/755"
conclusion-summary: "#755 이후 preflight는 실제 경로의 임시 폴더에서 dev 검사기를 실행해 macOS 기본 TMPDIR에서도 동작한다."
follow-up: []
---

# macOS 기본 임시 폴더에서 `pr:preflight`가 `result.json` ENOENT로 멈춘다

## Summary

`npm run pr:preflight`는 `os.tmpdir()` 아래 임시 폴더에 dev 커밋의 `changes.mjs`를 복사해 실행한다. macOS의
기본 `TMPDIR`(`/var/folders/...`)는 `/private/var/...`의 별칭이다. Node는 실행 파일의 `import.meta.url`을 실제 경로로
바꾸므로 `changes.mjs`의 직접 실행 확인이 어긋나 검사기가 아무것도 하지 않고 0으로 끝난다. preflight는 생기지
않은 `result.json`을 읽다가 멈춘다. [#755](https://github.com/Sangeok/stagekeeper/pull/755)가 2026-12-21 `dev`에 병합되어 고쳐졌다.

## Symptom

- Expected: `AGENTS.md`와 `verification.md`는 PR을 열거나 본문을 고칠 때
  `npm run pr:preflight -- create|edit ... --publish`를 쓰라고 한다. 운영체제 조건은 없다.
- Actual: `ENOENT: no such file or directory, open '/var/folders/.../T/stagekeeper-pr-preflight-XXXXXX/result.json'`로
  끝난다(종료 코드 2). `--publish` 없이 검사만 해도 같다.
- Impact: macOS에서 기본 환경으로 실행하는 모든 에이전트와 사람이 preflight로 PR을 열거나 본문을 고칠 수 없다.
  `npm run check`의 `test:scripts`에서도 `scripts/pr/preflight.test.mjs`의 6개 테스트가 같은 오류로 실패한다.
- Severity: `high`. PR 열기라는 핵심 흐름이 막힌다. `TMPDIR="$(realpath "$TMPDIR")"`로 실행하는 우회가 있다.

## Reproduction

- Preconditions: macOS, 기본 `TMPDIR`
- Steps: `npm run pr:preflight -- create --head <branch> --title "<title>" --body-file <file>`
- Result: 위 ENOENT. 같은 명령을 `TMPDIR="$(realpath "$TMPDIR")"`로 실행하면 통과한다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| preflight 실행 | PR #744 작업, 2026-12-18 | 기본 `TMPDIR`에서 ENOENT, 실제 경로 `TMPDIR`로 통과 |
| 테스트 | `npm run check`, 2026-12-18 | `test:scripts` 1130개 중 6개 실패, 모두 `scripts/pr/preflight.test.mjs`의 같은 ENOENT. 실제 경로 `TMPDIR`로 7/7 통과 |
| 임시 폴더 | `scripts/pr/preflight.mjs`의 `staticTestChanges` | `mkdtempSync(path.join(tmpdir(), "stagekeeper-pr-preflight-"))` |
| 직접 실행 확인 | `.github/actions/test-weakening/changes.mjs`의 마지막 줄 | `pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url`일 때만 `main`을 부른다 |
| 링크 재현 | 이 PR의 새 테스트, 수정 전 | 링크로 가리킨 `TMPDIR`에서 `.../pr-preflight-tmp-XXXXXX-link/stagekeeper-pr-preflight-XXXXXX/result.json` ENOENT |

## Cause

- Cause: preflight가 별칭 경로인 `os.tmpdir()`를 그대로 써서 검사기 경로를 만든다. `process.argv[1]`은 별칭 경로이고
  `import.meta.url`은 실제 경로여서 `changes.mjs`가 자신이 직접 실행된 것을 알아보지 못한다.
- Introduced: `bd3d939d`(2026-12-16, preflight 추가)
- Why it was missed: CI는 `test:scripts`를 임시 폴더가 별칭이 아닌 Linux에서 돌린다. macOS CI는 작업 worktree
  테스트 파일만 돌린다. 테스트의 임시 폴더를 `realpathSync(tmpdir())` 아래에 두라는 규칙(#162)은 테스트에만
  적용됐고, preflight는 테스트가 아닌 도구다.

## Fix

- Approach: preflight가 `realpathSync(tmpdir())` 아래에 임시 폴더를 만든다. 저장소 다른 도구와 테스트가 쓰는 방식이다.
- Alternatives: `changes.mjs`의 직접 실행 확인을 실제 경로끼리 비교하도록 바꿀 수도 있다. preflight는 PR의 base
  커밋에 있는 검사기를 복사해 쓰므로, 그 수정은 base가 바뀐 뒤에야 적용되고 그 전 base에서는 계속 실패한다.
  그래서 preflight 쪽을 고친다.
- Affected files: `scripts/pr/preflight.mjs`, `scripts/pr/preflight.test.mjs`
- Out of scope: 다른 도구의 직접 실행 확인
- Design change: 없음

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 링크로 가리킨 임시 폴더에서도 preflight가 dev 검사기를 실행한다 | `scripts/pr/preflight.test.mjs`의 링크 테스트(Linux에서도 재현) | 통과 | 2026-12-21 로컬. 수정 전에는 같은 ENOENT로 실패 |
| macOS 기본 `TMPDIR`에서 `preflight.test.mjs`가 모두 통과한다 | 기본 `TMPDIR`로 `node --test scripts/pr/preflight.test.mjs` | 통과 | 2026-12-21 8/8, 기본 `TMPDIR`의 `npm run check`도 실패 0 |
| macOS 기본 `TMPDIR`에서 실제 PR 본문을 preflight로 검사한다 | 이 PR을 열 때 기본 `TMPDIR`로 `npm run pr:preflight -- create` | 통과 | 2026-12-21 #755를 기본 `TMPDIR`에서 `--publish`로 열었다 |

- Regression test: `scripts/pr/preflight.test.mjs`의 "the dev checker runs when the temp directory is reached through a link"

## Resolution

- Outcome: `fixed`. #755가 `dev`에 병합됐고(병합 커밋 `ea86a21b`) Verification의 세 기준을 모두 확인했다.
- Fix: [#755](https://github.com/Sangeok/stagekeeper/pull/755), 수정 커밋 `dca2c15b`, 병합 커밋 `ea86a21b`
- Remaining risk: 없음. 같은 방식의 직접 실행 확인을 쓰는 다른 도구는 이 기록의 범위 밖이다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
