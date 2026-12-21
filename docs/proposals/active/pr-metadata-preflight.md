---
status: "pending"
stage: "approved"
proposal-size: "standard"
created-at: "2026-12-16"
approved-by: "Repository owner"
approved-at: "2026-12-16"
approval-scope: "Add a local preflight to standard Stagekeeper PR creation and body-only edits; preserve existing hosted checks and merge behavior."
completed-at: null
verification-summary: null
closed-at: null
closed-by: null
closed-reason: null
owners: []
related:
  - "https://github.com/Sangeok/stagekeeper/pull/728"
---

# PR을 쓰기 전에 본문과 변경 근거를 검사한다

## Summary

같은 저장소의 `dev` 대상 PR을 열거나 본문을 고치기 전에 기존 언어·화면·정적 테스트 변경 조건을 함께 확인한다.
[#728](https://github.com/Sangeok/stagekeeper/pull/728)에서처럼 장면 파일을 바꿨지만 화면 증거가 없거나, 이름을 바꾼 테스트의 이유가 빠진 경우를 먼저 알려 준다.
기존 CI나 병합 판정은 바꾸지 않는다.

## Goal

- 첫 PR 게시 또는 본문 수정에서 교정 가능한 실패를 확인한다.
- 검사한 본문만 게시 단계에 넘긴다.

## Proposal Size

`standard`: CLI와 테스트, 사용 안내 파일을 함께 바꾸고 PR 생성·본문 수정 경로에 선택적인 쓰기 단계가 있다.

## Current State

개별 검사는 이미 있으나, 표준 `gh pr create`와 `gh pr edit` 사용에서는 그 검사와 게시하는 본문이 묶여 있지 않다.
CI의 테스트 변경 검사는 종료 코드와 별도로 판정 JSON을 읽는다.

## Scope

같은 저장소의 `harness/<topic>`에서 `dev`로 여는 일반 PR과 그 본문만 고치는 경우가 대상이다.
봇, fork, 모델 평가, 게시물 첨부 업로드, GitHub 설정·상태·병합 동작 변경은 범위 밖이다.

## Proposal

`npm run pr:preflight`는 GitHub의 base·head SHA와 PR 제목을 읽고, 새 PR의 화면 경로에는 두 커밋의 3점 비교를, 기존 PR의 화면 경로에는 GitHub 파일 목록을 사용한다.
기존 언어·화면 검사 함수와 base 커밋의 `changes.mjs`를 사용한다. 테스트 변경은 base와 로컬 merge tree를 비교한다. 모델 결과가 없으므로 테스트 변경 검사는 정적 범위라고 표시한다.
검사가 모두 성공하고 `--publish`가 있을 때만, 읽었던 ref 및 PR 정보가 그대로인지 다시 확인하고 같은 본문을 `gh`에 넘긴다. 게시한 내용은 GitHub에서 다시 확인하고 확인 실패 시 다시 쓰지 않는다.
로컬 이미지 파일이 아직 업로드되지 않았다면 기존 브라우저 또는 `gh --attach` 경로로 올린 뒤 호스팅된 본문을 확인한다.

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `scripts/pr/preflight.mjs`, `scripts/pr/preflight.test.mjs` | 추가 | 현재 GitHub snapshot과 정적 게이트를 묶는 CLI 및 검증 | medium |
| `package.json`, `AGENTS.md`, `README.md`, PR 템플릿, 저장소 검증 문서 | 변경 | 표준 게시 절차와 기존 첨부 절차를 안내 | low |

## Safety Analysis

- Git 객체를 비교하지만 브랜치, checkout 또는 index를 바꾸지 않는다. snapshot이 바뀌거나 준비되지 않았으면 쓰기를 거부한다.
- 기본 실행은 GitHub 게시물을 바꾸지 않는다. 게시 인자는 명령별 고정 목록이고, 편집은 본문에 한정한다.
- GitHub Actions와 `pr complete`는 변경하지 않는다.

## Approval

- 추가 조건은 범위에 기재한 기존 병합·게이트 동작 유지다.

## Execution Plan

1. 기존 검사를 이용하는 CLI와 오프라인 회귀 테스트를 추가한다.
2. 진입점과 첨부 경로의 안내를 정리한다.
3. 로컬 테스트를 확인하고 `dev` 대상 별도 PR에 결과를 남긴다.

## Verification Plan

`node --test scripts/pr/preflight.test.mjs`에서 실제 임시 Git 저장소와 대체 GitHub 포트를 사용한다.
이름이 바뀐 테스트와 옮겨진 장면의 누락 조건, 수정된 본문, stale PR, 같은 본문의 게시를 검증한다.

## Verification Results

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| `node --test scripts/pr/preflight.test.mjs` | 로컬 결과는 구현 PR에 기록 | GitHub 쓰기와 실제 모델 호출은 하지 않는다. |

## Risks and Rollback

GitHub ref와 게시물 확인은 쓰기와 원자적으로 묶이지 않는다. 확인 뒤 동시 변경은 기존 hosted 검사가 담당한다.
CI 트리와 사용자의 Git 버전·설정이 다를 수 있다. 문제가 생기면 CLI 및 표준 사용 안내를 함께 되돌린다.

## Completion or Closure Notes

아직 완료 처리하지 않는다. `dev` 병합 후 로컬과 hosted 검증 범위를 구분해 남긴다.
