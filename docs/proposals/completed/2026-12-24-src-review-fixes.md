---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-23"
approved-by: "user"
approved-at: "2026-12-23"
approval-scope: "src 검토에서 확인한 26건의 수정, 아래 D1~D10의 동작 결정, 수정 PR 7개 생성. 각 PR의 dev 병합은 별도로 승인받는다."
completed-at: "2026-12-24"
verification-summary: "26건을 PR 7개로 모두 고쳐 dev에 병합했다. 합쳐진 dev(a97504a1)에서 check·test·test:fsd·test:server·build를 통과했다. 화면 판정은 PR 7개 모두 멈춰, 사용자가 사유를 정한 뒤 병합했다."
closed-at: null
closed-by: null
closed-reason: null
owners: ["maintainers"]
related:
  - "https://github.com/Sangeok/stagekeeper/pull/743"
  - "https://github.com/Sangeok/stagekeeper/pull/777"
---

# src 검토에서 확인한 26건 수정

## Summary

`src` 전체를 읽기 전용으로 검토해 고칠 것 26건을 확인했다. 대부분은 화면이나 서버 동작이 문서·안내와 다른 결함이고,
일부는 중복과 긴 컴포넌트 같은 구조 문제다. 관련된 것끼리 PR 7개로 나누어 고친다. 고칠 때 새로 정해야 하는 동작은
이 문서의 Decisions에 기록한다.

## Goal

- 26건을 모두 고치거나, 재현되지 않은 항목은 이유를 남기고 닫는다.
- 결함마다 수정 전에 실패하고 수정 후 통과하는 테스트를 둔다. 테스트로 만들 수 없는 것은 PR에 확인 방법을 적는다.

## Proposal Size

`proposal-size`: standard

- 5개가 넘는 파일을 바꾸고, 승인 흐름, GitHub 연결, 개인정보처리방침 문구와 플러그인에 함께 배포되는 코드를 포함한다.

## Current State

행 번호는 `87f60e45` 기준이다. "실행"은 스크립트나 브라우저로 결과를 관찰한 것이고, "코드"는 코드와 문서를 대조해
확인한 것이다. "코드" 항목은 수정 전에 실패하는 테스트로 먼저 재현한다.

| 번호 | 위치 | 문제 | 확인 |
| --- | --- | --- | --- |
| 1 | `src/app/(app)/settings/account/page.tsx` | 계정 삭제 안내의 진행 중 건수에 버린 항목이 들어간다 | 코드 |
| 2 | `features/edit-pipeline/ui/pipeline-rail.tsx` | 키 순서만 달라도 변경된 것으로 보고 Run을 막는다 | 실행 |
| 3 | `features/create-project/model/use-repository-picker.ts` | 창에 돌아오면 목록이 첫 페이지로 줄어 뒤 페이지에서 고른 선택이 풀린다 | 코드 |
| 4 | `features/edit-backlog/ui/backlog-form.tsx`, `features/review-gate/ui/item-owner-actions.tsx`, `features/create-project/ui/new-project-form.tsx` | 요청이 예외로 끝나면 화면 전체가 오류로 바뀌고 입력이 사라진다 | 코드 |
| 5 | `features/review-gate/model/inbox-item.ts`, `widgets/turn-banner/model/turn.ts`, `src/server/pipeline/board-service.ts` | 보류한 항목이 승인 대기로 보이고, 승인해도 진행되지 않는다 | 코드 |
| 6 | `src/server/mcp/deps.ts` | 항목 하나가 거절되면 key 없는 `pipeline_next` 전체가 실패한다 | 코드 |
| 7 | `pages/project-board/api/project-board.server.ts` | 보드가 현재 실행이 아닌 다른 실행의 파이프라인 이름을 보일 수 있다 | 코드 |
| 8 | `src/server/mcp/deps.ts`, `pages/project-backlog/ui/backlog-table.tsx` | 에이전트가 추가한 항목이 다른 이름이나 You로 표시된다 | 코드 |
| 9 | `pages/docs/ui/{automation,overview,approval-gates}-page.tsx` | 공개 문서가 없어진 스위치와 역할을 설명한다 | 코드 |
| 10 | `src/server/admin/members.ts`, `usage-analytics-activation.ts`, `dashboard-analytics.ts` | 만료 24시간 뒤 지워지는 요청 행에 의존해 연결 지표가 줄어든다 | 코드 |
| 11 | `features/edit-pipeline/ui/pipeline-list.tsx` | 새로 가져온 파이프라인을 읽는 동안 "no longer available"로 표시한다 | 코드 |
| 12 | `features/edit-pipeline/ui/pipeline-rail.tsx` | 한 컴포넌트가 편집, 추가 패널, 펼쳐 보기를 모두 맡아 길다 | 코드 |
| 13 | `shared/ui/field.tsx`와 select를 쓰는 화면 | 공용 Select가 없어 같은 스타일을 화면마다 다시 쓴다 | 코드 |
| 14 | `src/app/api/github/request.ts`, `features/create-project/api/repository-picker.server.ts` | GitHub cookie 이름이 두 곳에 있다 | 코드 |
| 15 | `src/server/github/connection-service.ts` | GitHub 조회 실패를 계정 불일치로 안내한다 | 코드 |
| 16 | `features/delete-account/ui/delete-account-form.tsx` | 계정 삭제에 성공해도 이동 전까지 실패 문구가 보인다 | 실행 |
| 17 | `pages/project-backlog/api/project-backlog-page.server.ts`, `propose-button.tsx` | 실행할 수 없는 파이프라인이 미리 선택된다 | 코드 |
| 18 | `entities/pipeline/model/gate-copy.ts` | 두 승인 지점의 안내가 없거나 승인할 위치를 틀리게 알린다 | 실행 |
| 19 | `src/server/pipeline/save-definition.ts` | 실행 순서가 바뀌지 않은 저장도 열린 작업 실행을 닫는다 | 코드 |
| 20 | `packages/shared/github/repo-url.mjs` | `.github`, `_notes`처럼 유효한 저장소 이름을 거절한다 | 실행 |
| 21 | `pages/project-history/ui/model-history.tsx` | 읽기 전용 프로젝트에 쓸 수 없는 Retry가 보인다 | 코드 |
| 22 | `pages/docs/model/docs-facts.ts` | 공개 문서에 "Discover work #2"가 중복되고 옛 이름이 남아 있다 | 코드 |
| 23 | `pages/legal/model/privacy-sections.ts` | 로그인 cookie가 최대 8시간이라고 하지만 사용하면 연장된다 | 실행 |
| 24 | `src/server/github/store.server.ts` | 저장소 목록 변경 webhook이 작성 중인 초안을 지운다 | 코드 |
| 25 | `src/server/pipeline/board-service.ts`, `input-validation.ts` | 배정만 있는 파이프라인을 기존 작업에서 시작하면 DB 오류가 난다 | 코드 |
| 26 | `features/create-project/model/repository-entry-state.ts` | 직접 입력으로 바꿔도 앞서 고른 저장소의 브랜치가 남는다 | 코드 |

짧은 경로는 `src/fsd/` 아래를 가리킨다.

## Decisions

새로 정한 동작이다. 나머지 항목은 기존 문서와 코드가 약속한 동작으로 되돌린다.

| ID | 항목 | 결정 |
| --- | --- | --- |
| D1 | 3 | 창에 돌아오면 로그인 상태만 확인하고 목록과 선택을 유지한다. GitHub에서 바꾼 권한은 **Reload repository list**로 반영한다. 프로젝트 생성 때 서버가 접근 권한을 다시 확인하는 동작은 유지한다. |
| D2 | 23 | 로그인 동작은 유지하고 문구를 "8시간 동안 사용하지 않으면 만료"로 바꾼다. 개인정보처리방침의 시행일만 새로 정하고 이용약관의 시행일은 유지한다. |
| D3 | 5 | 보류 중에는 승인 대기로 표시하지 않고 서버도 승인을 거절한다. 보류를 풀면 다시 승인할 수 있다. |
| D4 | 6 | 전체 조회는 거절된 항목만 빼고 나머지를 돌려준다. key를 지정한 조회는 지금처럼 오류를 돌려준다. 설치된 watcher가 모르는 새 `wait.on` 값은 추가하지 않는다. |
| D5 | 4 | 입력을 유지하고, 저장되었을 수 있으니 목록을 확인하라고 안내한다. 자동으로 다시 보내지 않는다. |
| D6 | 8 | 소유자가 추가한 것만 You로 표시하고, 에이전트가 추가한 것은 그 에이전트 이름으로 저장하고 표시한다. |
| D7 | 20 | `.`과 `_`로 시작하는 저장소 이름을 허용한다. `.`, `..`, `-`로 시작하는 이름, `.`으로 끝나는 이름은 계속 거절한다. |
| D8 | 17 | 미리 고른 파이프라인을 실행할 수 없으면 목록에 있는 것을 고른다. 목록이 비면 버튼을 끄고 이유를 보인다. |
| D9 | 26 | 직접 입력으로 바꾸면 브랜치를 기본값으로 되돌린다. 사용자가 직접 쓴 브랜치는 유지한다. |
| D10 | 25 | 배정만 있는 파이프라인을 기존 작업에서 시작하면 이유를 알려 주고 거절한다. |

D1은 창에 돌아올 때 목록을 다시 부르는 것을 확인하는 기존 테스트(`tests/server/fixtures/src-clean-code-acceptance.ts`)의
기대값을 바꾼다. 바꾼 이유는 그 PR의 `## Test changes`에 적는다.

## Scope

포함 범위:

- 위 26건과 그 테스트, 함께 바뀌는 `docs/architecture/`와 `docs/conventions/product-copy.md`의 설명

제외 범위:

- **Load more** 실패 시 목록이 비는 동작: 기존 제안서가 실패 시 이전 Private 행을 남기지 않도록 정했다.
- 개인정보처리방침의 Polar 문장: 결제 공개 시점의 결정이 필요하다.
- 여러 요청 Hook을 하나로 합치는 공통화, 승인 버튼의 예외 처리 추가: 현재 동작이 문서화된 의도다.
- DB schema 변경, `main` 승격과 플러그인 배포

## Proposal

| 묶음 | 항목 | 시작 조건 |
| --- | --- | --- |
| 1 승인·실행 흐름 | 5, 6, 19, 25 | 없음 |
| 2 백로그·보드 | 4, 7, 8, 17 | 묶음 1 병합. `board-service.ts`와 `deps.ts`를 함께 고친다 |
| 3 파이프라인 편집 | 2, 11, 12, 18 | #743 병합. 같은 파일을 고치고 추가 패널도 #743이 분리한다 |
| 4 새 프로젝트·GitHub | 3, 14, 15, 20, 24, 26 | 없음 |
| 5 계정·어드민·기록 | 1, 10, 16, 21 | 없음 |
| 6 공개 문서·방침 | 9, 22, 23 | 없음 |
| 7 공용 Select | 13 | 묶음 2, 3 병합. 같은 화면을 다시 고친다 |

#743이 늦어지면 묶음 3과 7을 마지막으로 미룬다. 항목 4의 새 프로젝트 화면은 묶음 4와 같은 파일을 고치므로,
두 묶음 중 나중에 시작하는 쪽이 먼저 병합된 `dev`에서 시작한다.

### 구조 정리 항목의 기준

- 12와 14는 화면과 동작을 바꾸지 않는다. 이 두 항목 때문에 화면의 전후 사진이 달라지면 안 된다.
- 13은 드롭다운의 모양만 통일한다. 이 항목 때문에 생기는 화면 차이는 드롭다운 모양뿐이어야 한다.
- 같은 PR에 있는 다른 항목이 바꾸는 화면에는 이 기준을 적용하지 않는다.
- 해당 PR은 이 기준과 확인한 방법을 PR 본문에 적는다.

화면 판정은 이 제안서를 연결한 모든 PR에 Goal과 Verification Plan의 문장을 적용한다. 일부 항목에만 맞는 기준은
다른 묶음의 PR까지 멈추게 하므로 여기에 둔다.

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `src/server/pipeline`, `src/server/mcp` | update | 5, 6, 8, 19, 25 | medium: 승인과 에이전트 실행에 쓰인다 |
| `src/server/github`, `src/app/api/github` | update | 14, 15, 24 | medium: 연결과 초안 보존에 쓰인다 |
| `src/server/admin` | update | 10 | low: 읽기 전용 집계 |
| `src/fsd`, `src/app/(app)` | update | 1~5, 7~9, 11~18, 21~23, 26 | low~medium: 화면별 증거로 확인한다 |
| `packages/shared/github`, `plugin/lib` | update | 20 | medium: 설치된 플러그인에는 새 버전을 배포해야 반영된다 |
| `docs/architecture`, `docs/conventions/product-copy.md` | update | 바뀐 동작의 설명 | low |

## Safety Analysis

- [x] 앱 진입점과 라우팅 경계: route를 추가하거나 옮기지 않는다.
- [x] 정적 `import` / `export from`: 묶음마다 `verify:fsd`, `verify:server`, `verify:shared`로 확인한다.
- [x] 테스트와 스크립트 참조: D1이 기존 테스트의 기대값을 바꾼다.
- [x] 런타임 side effect: D5는 요청을 다시 보내지 않는다. 이미 저장된 요청이 두 번 실행되지 않는다.
- [x] API와 sessionStorage: 응답 형식과 저장 key를 바꾸지 않는다.
- [x] 출시된 plugin과 함께 쓰는 상태: D4는 이미 있는 응답 형식만 쓴다. D7은 새 서버와 옛 플러그인을 함께 쓸 때
  `/harness:init`이 해당 이름을 계속 거절하며, 플러그인을 갱신하면 해소된다.

## Approval

승인 메모:

- 각 PR의 병합은 검사와 화면 판정이 끝난 뒤 PR마다 승인받는다.

## Execution Plan

1. 이 제안서를 `dev`에 올린다.
2. 묶음마다 최신 `dev`에서 작업 브랜치를 만든다.
3. 결함을 실패하는 테스트로 재현한 뒤 고친다. 재현되지 않으면 고치지 않고 Verification Results에 남긴다.
4. 이번에 고치지 못한 결함만 `docs/bugs/active/`에 기록한다. PR 안에서 고친 결함은 PR 설명과 테스트로 남긴다.
5. 전체 검사를 실행하고, 화면이 바뀌면 전후 사진과 함께 PR을 올린다.
6. 모든 묶음이 끝나면 결과를 기록하고 이 문서를 `completed/`로 옮긴다.

## Verification Plan

```bash
npm run check
npm test
npm run test:fsd
npm run test:server
npm run build
```

검증 기준:

- 항목마다 추가한 테스트가 수정 전에는 단언에서 실패하고 수정 후 통과한다.
- 화면이 바뀐 PR은 `screen-capture`에서 설명하지 않은 차이가 없고 화면 판정이 통과한다.
- 실패가 나오면 같은 명령을 `origin/dev`에서도 실행해 기존 실패와 새 실패를 구분한다.

## Verification Results

26건을 모두 고쳤다. 재현되지 않아 닫은 항목은 없다.

| 묶음 | 항목 | PR | `dev` 병합 커밋 | 화면 판정을 넘긴 사유 |
| --- | --- | --- | --- | --- |
| 1 승인·실행 흐름 | 5, 6, 19, 25 | [#778](https://github.com/Sangeok/stagekeeper/pull/778) | `63b334bf` | `not-capturable` |
| 2 백로그·보드 | 4, 7, 8, 17 | [#797](https://github.com/Sangeok/stagekeeper/pull/797) | `58b2c229` | `not-capturable` |
| 3 파이프라인 편집 | 2, 11, 12, 18 | [#786](https://github.com/Sangeok/stagekeeper/pull/786) | `e9e3721c` | `judge-wrong` |
| 4 새 프로젝트·GitHub | 3, 14, 15, 20, 24, 26 | [#785](https://github.com/Sangeok/stagekeeper/pull/785) | `a97504a1` | `intent-changed` |
| 5 계정·어드민·기록 | 1, 10, 16, 21 | [#782](https://github.com/Sangeok/stagekeeper/pull/782) | `fc25a01e` | `intent-changed` |
| 6 공개 문서·방침 | 9, 22, 23 | [#783](https://github.com/Sangeok/stagekeeper/pull/783) | `afc586ec` | `judge-wrong` |
| 7 공용 Select | 13 | [#792](https://github.com/Sangeok/stagekeeper/pull/792) | `5dd2c75c` | `judge-wrong` |

사유는 PR마다 사용자가 정했고 PR 댓글에 남겼다.

2026-12-24, 일곱 묶음이 모두 들어간 `dev`(`a97504a1`)를 macOS에서 확인했다.

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| `npm run check` | 통과 | 1198개 통과, 8개 건너뜀 |
| `npm test` | 통과 | 1082개 통과, 69개 건너뜀 |
| `npm run test:fsd` | 통과 | 542개 |
| `npm run test:server` | 통과 | 644개 + 213개 |
| `npm run build` | 통과 | — |
| DB 통합 시험 | CI에서 통과 | 로컬에는 Postgres가 없다. 각 PR의 `check`가 실행했다 |
| 브라우저 시험 | 새 실패 없음 | 파이프라인 편집기의 스크롤 정렬 1건과 이름 변경·연결 배너·파이프라인 화면의 17건은 수정 전에도 실패한다 |

확인하지 않은 것:

- 실제 GitHub App 연결과 실제 webhook
- 어두운 테마
- 배정만 있는 파이프라인(25)의 수정 전 요청을 처음부터 끝까지 재현하는 것. 코드와 단위 테스트로 확인했다

## Risks and Rollback

잔여 리스크:

- 10은 이미 지워진 요청 행을 복구하지 못한다. 토큰에 남은 기록으로 셀 수 있는 연결만 돌아온다.
- 20은 플러그인 새 버전이 배포될 때까지 설치된 플러그인에 반영되지 않는다.
- 8은 이미 feature-scout로 저장된 항목의 이름을 바꾸지 않는다.
- 23의 개인정보처리방침 시행일은 2026-12-23이다. 운영 배포일을 시행일로 삼으려면 `main` 승격 전에 고친다.

롤백 방법:

- 묶음별 PR을 revert한다. DB schema를 바꾸지 않으므로 데이터 복구 작업은 없다.

## Completion or Closure Notes

- completed-at: 2026-12-24
- verification-summary: front matter와 같다.
- implementation PR/commit: 위 Verification Results의 표
- 진행 중 달라진 것: 구조 정리 항목의 기준을 Goal과 Verification Plan에서 별도 절로 옮겼다([#787](https://github.com/Sangeok/stagekeeper/pull/787)).
  이 기준이 다른 묶음의 화면 판정까지 멈추게 했기 때문이다.
- remaining follow-up: 운영 화면과 서버에는 다음 `main` 승격 때, 20의 플러그인 쪽에는 다음 플러그인 배포 때 반영된다.

닫힘 기록: 해당 없음
