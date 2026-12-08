---
status: "accepted"
date: "2026-12-08"
applies-to: ["pull request bodies", "docs/test-reports", "AGENTS.md", ".github/pull_request_template.md", "scripts/checks/verify-media.mjs"]
decision-makers: ["repository maintainer"]
consulted: []
informed: ["contributors", "Claude Code and Codex sessions"]
supersedes: []
superseded-by: null
---

# 화면 사진과 영상은 저장소에 커밋하지 않고 PR에 첨부한다

## Context and Problem Statement

코드를 바꿀 때 찍는 화면의 전/후 사진과 동작 영상을 어디에 두는지 정한 규칙이 없었다.
[테스트 보고서 README](../test-reports/README.md)는 "정제된 작은 이미지는 `assets/`에 둔다"고 허용했고,
2026-09-18부터 2026-10-26 사이 다섯 커밋(`ce19203b`, `d0c10779`, `f0dd023e`, `b29620f7`,
`a7c33b03`)으로 보고서 증거 PNG 25장(1.6MB)이 dev와 main에 들어갔다. 화면은 자주 바뀌고(2026-12-06 기준
최근 30일 병합 229건 중 18건, 그날 하루 9건) Claude Code와 Codex 세션이 동시에 일한다.
화면 사진과 영상을 어디에 두고, 이미 들어간 이미지는 어떻게 하며, 다시 들어오지 않게 하려면 무엇이 필요한가?

## Scope

이 ADR이 적용되는 범위:

- 코드 변경의 전/후 화면 사진과 동작 영상
- 테스트 보고서의 증거 이미지와 영상
- 저장소에 들어 있던 보고서 PNG 25장
- 이미지와 영상이 다시 커밋되지 않게 하는 검사

이 ADR이 다루지 않는 범위:

- 앱을 띄우고 화면을 찍는 방법. 별도 결정으로 다룬다.
- 앱이 쓰는 이미지(`public/`, `src/app/`의 Next.js 메타데이터 이미지)
- 글 형식 증거(JSON, YAML, SQL). 지금처럼 정제한 값만 `docs/test-reports/assets/`에 둔다.

## Decision Drivers

- 플러그인 사용자에게 필요 없는 파일을 보내지 않는다. `.claude-plugin/marketplace.json`이 저장소 루트에 있어
  플러그인 설치가 main 전체를 받는다(2026-12-06 이 Mac의 설치본 30MB).
- git 이력에 들어간 이진 파일은 지울 수 없다. dev와 main의 강제 push는 ruleset `Keep dev and main`이 막고,
  전체 이력을 받는 checkout(`fetch-depth: 0`)이 workflow에 7곳 있다.
- 동시에 진행되는 PR끼리 충돌하지 않아야 한다. 2026-12-06에 #570과 #560이 같은
  `src/app/(app)/p/[slug]/layout.tsx`를 고쳤고, PNG는 자동으로 합쳐지지 않는다.
- 리뷰어는 PR을 열면 바로 전/후 화면을 볼 수 있어야 한다.
- Claude Code와 Codex, macOS와 Windows에서 같은 방법이어야 한다.

## Considered Options

- 사진과 영상을 PR 본문에 첨부하고 저장소에는 넣지 않는다
- 지금처럼 보고서 이미지를 `docs/test-reports/assets/`에 커밋한다
- 모든 화면의 기준 사진을 dev와 main에 커밋한다
- 모든 화면의 기준 사진을 별도 `screens` 브랜치에 둔다
- 외부 화면 비교 서비스(Argos 등)에 둔다

## Decision Outcome

Chosen option: "사진과 영상을 PR 본문에 첨부하고 저장소에는 넣지 않는다", because 확인한 별이 많은
저장소들이 같은 방식을 쓰고, 플러그인 배포·이력·동시 PR 문제가 모두 생기지 않으며, 규칙이 하나로 단순하기 때문이다.

- 화면을 바꾸는 PR은 본문의 Screens 칸에 전/후 사진이나 짧은 영상을 첨부한다
  (`gh pr create --attach`, `gh pr edit --attach`는 gh 2.99.0 이상, 아니면 브라우저에서 끌어다 놓기).
  찍지 못했으면 이유를 적는다. PR 본문은 `.github/pull_request_template.md`를 따른다.
- 테스트 보고서의 이미지도 보고서를 추가하는 PR에 첨부하고, Evidence Registry에는 첨부 URL과 PR 번호를 적는다.
- 찍은 원본은 저장소 밖에 둔다. fixture 데이터만 찍고 실제 계정, 토큰, 개인정보는 찍지 않는다.
- 저장소의 PNG 25장을 지우고, 보고서의 링크 25개를 각 이미지를 추가한 커밋의 GitHub permalink로 고정한다.
  보고서 README의 기존 규칙("완료 문서가 옮겨지거나 지워진 파일을 가리키면 그 커밋의 GitHub permalink로
  고정한다")을 따른 것이다. 저장소가 공개라 이미지는 계속 보인다.
- `npm run verify:media`(`npm run check`의 일부)가 이미지와 영상(png, jpg, jpeg, gif, webp, avif, mp4,
  webm, mov)이 저장소에 들어오면 실패한다. `public/`과 `src/app/`의 Next.js 메타데이터 이미지만 예외다.
- 모든 화면의 기준 사진과 `screens` 브랜치는 만들지 않는다. 의도하지 않은 화면 변화가 실제 문제가 되면 다시 검토한다.

### 별이 많은 저장소에서 가져온 것과 다르게 한 것

| 결정 | 별이 많은 저장소와의 관계 | 근거 또는 이유 |
| --- | --- | --- |
| 전/후 화면을 PR 본문에 첨부 | 가져옴 | n8n, open-webui, immich, supabase, lobe-chat, AFFiNE, AppFlowy, cal.com, mattermost의 PR 템플릿 |
| 확인하며 찍은 증거 사진을 저장소에 두지 않음 | 가져옴 | 10개 저장소에 커밋된 이미지를 분류한 결과 앱 이미지, 사용자 문서 그림, 자동 화면 테스트의 기준 사진, 테스트 입력 파일뿐이었다 |
| 찍은 원본은 저장소 밖에 둠 | 가져옴 | home-assistant/frontend의 촬영 절차 "Save captures outside the repository" |
| 테스트 보고서의 이미지도 PR에 첨부 | 다르게 함 | 보고서 증거를 따로 두는 선례는 찾지 못했다. 위 분류에서 증거 사진을 커밋하는 곳이 없었고, 규칙을 하나로 만들기 위해 택했다 |
| 기존 PNG를 지우고 permalink로 고정 | 저장소 자체 규칙 | 보고서 README의 permalink 규칙 |
| `npm run check`의 이미지·영상 검사 | 다르게 함 | 같은 검사를 둔 선례는 찾지 못했다. 규칙을 잊어도 병합 전에 걸리게 하려고 더했다 |
| 모든 화면의 기준 사진을 두지 않음 | 다르게 함 | element-web, primer, ant-design, MUI, Docusaurus, Flutter는 기준 사진을 둔다. 이 저장소는 화면 변경이 잦고 세션이 동시에 일하며 플러그인이 main 전체를 받아, 비용에 비해 지금 얻는 것이 작다고 판단했다 |

### Acceptance

저장소 maintainer가 2026-12-06부터 2026-12-08까지 Claude Code 대화에서 항목마다 결정하고 2026-12-08 진행을
지시했다. 이 ADR을 추가하는 PR(#597)에 같은 내용을 적었고, maintainer가 2026-12-08 병합을 승인해 `accepted`로 바꿨다.

### Consequences

Positive:

- 플러그인 설치본과 이후 업데이트에서 PNG 1.6MB가 빠지고, 이진 파일로 이력이 커지지 않는다.
- 동시에 진행되는 PR끼리 사진 파일이 충돌하지 않는다.
- 리뷰어는 PR을 열면 전/후 화면을 본다.

Negative / trade-offs:

- 보고서의 이미지가 GitHub 첨부와 permalink에 의존한다. 저장소만 받아 오프라인에서 열면 이미지가 보이지 않고,
  GitHub 밖으로 옮기면 따라오지 않는다.
- 지운 PNG 25장은 git 이력에 남는다. 이력을 다시 쓰지 않는다.
- 명령줄 첨부는 gh 2.99.0 이상이 필요하다. 첨부 한도는 이미지 10MB, Free 플랜 영상 10MB다.
- 모든 화면의 기준 사진이 없어서, 다른 화면이 의도하지 않게 같이 바뀐 것은 자동으로 잡지 못한다.

### Confirmation

- `npm run verify:media`가 CI의 `check/common`에서 `npm run check`의 일부로 돈다.
- PR 템플릿의 Screens 칸과 AGENTS.md의 Screenshots and recordings 절이 PR 본문을 안내한다.
- 리뷰어가 화면을 바꾼 PR의 Screens 칸에 전/후가 있거나 찍지 못한 이유가 있는지 본다.

## Pros and Cons of the Options

### 사진과 영상을 PR 본문에 첨부

- Good, because 저장소, 이력, 플러그인 배포에 들어가지 않는다.
- Good, because 리뷰어가 PR에서 바로 보고, 영상은 첨부 URL 한 줄로 재생된다.
- Bad, because 저장소 밖 GitHub 첨부에 의존하고, 파일마다 10MB 한도가 있다.

### 보고서 이미지를 `docs/test-reports/assets/`에 커밋

- Good, because 보고서와 이미지가 같은 곳에 있고 오프라인에서도 보인다.
- Neutral, because 보고서마다 폴더가 달라 충돌하지 않고 한 번 쓰면 바뀌지 않는다.
- Bad, because 플러그인 사용자에게 배포되고, 이력에서 지울 수 없으며, 확인한 저장소 중 이렇게 하는 곳이 없다.

### 모든 화면의 기준 사진을 dev와 main에 커밋

- Good, because 의도하지 않은 화면 변화를 자동으로 잡고, PR의 Files changed에서 사진을 비교할 수 있다.
- Bad, because 플러그인 사용자에게 배포되고(약 72장, 수 MB), 화면이 바뀔 때마다 이력이 커지며, 동시 PR이 사진을 다시 만들어야 한다.

### 모든 화면의 기준 사진을 별도 `screens` 브랜치에 둠

- Good, because 플러그인 사용자는 main만 받으므로 배포되지 않는다.
- Bad, because 별이 많은 저장소에서 선례를 찾지 못했다(가장 가까운 예가 DroidKaigi/conference-app-2024, 약 490⭐).
- Bad, because `fetch-depth: 0` checkout은 모든 브랜치를 받으므로, 이력을 쌓으면 CI가 매번 그 이력도 받는다.

### 외부 화면 비교 서비스

- Good, because MUI와 Docusaurus가 쓰는 검증된 방식이고 승인 화면을 제공한다.
- Bad, because 화면을 외부 서비스로 보내야 하고 계정과 요금을 정해야 한다.

## More Information

2026-12-06에 `gh api`로 각 저장소의 파일을 직접 읽어 확인했다. 별 수는 그날 기준이다.

| 저장소 (⭐) | 확인한 것 | 파일 |
| --- | --- | --- |
| n8n-io/n8n (213k), open-webui/open-webui (160k), immich-app/immich (121k), supabase/supabase (116k), lobehub/lobehub (86.5k, 옛 lobe-chat), toeverything/AFFiNE (82.6k), AppFlowy-IO/AppFlowy (80.1k) | PR 템플릿이 화면 변경의 사진이나 영상을 요구 | 각 저장소의 PR 템플릿 |
| calcom/cal.diy (50.7k, 옛 cal.com) | PR 템플릿의 "Visual Demo"가 전/후 영상이나 이미지를 요구 | `.github/PULL_REQUEST_TEMPLATE.md` |
| mattermost/mattermost (39.8k) | PR 템플릿에 UI 변경용 "Screenshots" 칸 | `.github/PULL_REQUEST_TEMPLATE.md` |
| home-assistant/frontend (5.8k) | 에이전트 촬영 절차가 촬영본을 저장소 밖에 두고 데모 데이터만 쓰게 함 | `.agents/skills/ha-frontend-browser-checks/SKILL.md` |
| element-hq/element-web (13.7k) | 자동 화면 테스트의 기준 PNG를 커밋하고, OS 차이를 없애려고 Docker 안 Linux에서만 만든다 | `apps/web/playwright.config.ts`, `packages/playwright-common/playwright-screenshots.sh` |
| primer/react (3.9k) | 기준 사진을 커밋해 7,760개, 115.7MB까지 커졌다 | `.playwright/snapshots` |
| ant-design/ant-design (100.5k) | 기준 사진을 Alibaba OSS에 두고 master push마다 갱신, PR에서 비교 | `visual-regression-persist-start.yml`, `visual-regression-diff-build.yml` |
| mui/material-ui (99.5k), meta/docusaurus (66.9k) | 기준 사진을 Argos에 둔다 | `package.json`의 `test:argos`, `.github/workflows/argos.yml` |
| flutter/flutter (181.6k) | 기준 사진을 Flutter Gold(Skia Gold)에 두고 사람이 승인 | `docs/contributing/testing/Writing-a-golden-file-test-for-package-flutter.md` |
| DroidKaigi/conference-app-2024 (490) | PR 비교 사진을 이력 없는 `companion_<브랜치>` 브랜치에 덮어쓰고 한 달 뒤 지움 | 브랜치 목록과 workflow |

- 커밋된 이미지를 분류한 10개 저장소: n8n, open-webui, immich, lobe-chat, AFFiNE, cal.com, mattermost,
  home-assistant/frontend, pstack, element-web.
- GitHub 문서: PR 첨부는 `github.com/user-attachments/...` 주소로 저장소 밖에 저장되고, 공개 저장소의 첨부는
  로그인 없이 보인다. 한도는 이미지 10MB, Free 플랜 영상 10MB이며 영상은 H.264를 권한다.
- 지운 PNG를 추가한 커밋: `ce19203b`(2026-09-18), `d0c10779`(2026-09-30), `f0dd023e`(2026-10-05),
  `b29620f7`, `a7c33b03`(2026-10-26). 추가한 뒤 수정된 적이 없다.
- 재검토 조건: 의도하지 않은 화면 변화가 병합된 일이 반복되면 모든 화면의 기준 사진을 다시 검토한다.
  GitHub 밖으로 옮길 계획이 생기면 첨부 이미지의 보존 방법을 다시 정한다.

## Review Checklist

- [x] 모든 `{placeholder}`를 실제 내용으로 바꿨다.
- [x] 선택한 option과 선택하지 않은 option의 trade-off가 드러난다.
- [x] `status`, `date`, `applies-to`, 승인 기록이 현재 상태와 맞다.
- [x] 이 ADR이 적용되는 범위와 다루지 않는 범위가 명확하다.
- [x] 결정 준수 여부를 확인하는 방법이 적혀 있다.
- [x] `supersedes`, `superseded-by` 값은 파일명이 아니라 ADR 번호만 사용한다.
