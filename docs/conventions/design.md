---
version: alpha
name: Stagekeeper
description: "Warm near-neutral paper surfaces in light and dark, one blue (mine) reserved for the person's turn and one red (risk) for what cannot be undone. Schibsted Grotesk for human text, Fragment Mono for machine values, no shadows, one motion."
colors:
  ground: "#fbfaf8"
  paper: "#ffffff"
  field: "#f3f1ef"
  ink: "#1d1a17"
  quiet: "#666260"
  edge: "#898583"
  rule: "#e0dddb"
  mine: "#1a51bd"
  mine-soft: "#e8eefb"
  on-mine: "#ffffff"
  risk: "#a92227"
  risk-soft: "#fbeaea"
colors-dark:
  ground: "#0f0d0b"
  paper: "#181513"
  field: "#211f1c"
  ink: "#edebe8"
  quiet: "#a19e9b"
  edge: "#74716e"
  rule: "#302d2b"
  mine: "#73b6fa"
  mine-soft: "#1b2a45"
  on-mine: "#0f0d0b"
  risk: "#f47b74"
  risk-soft: "#3a1c1c"
typography:
  caption:
    fontFamily: Schibsted Grotesk
    fontSize: 11px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.06em
  xs:
    fontFamily: Schibsted Grotesk
    fontSize: 12px
    lineHeight: 16px
  sm:
    fontFamily: Schibsted Grotesk
    fontSize: 14px
    lineHeight: 20px
  lead:
    fontFamily: Schibsted Grotesk
    fontSize: 15px
    lineHeight: 22px
  title:
    fontFamily: Schibsted Grotesk
    fontSize: 17px
    lineHeight: 24px
    letterSpacing: -0.015em
  heading:
    fontFamily: Schibsted Grotesk
    fontSize: 24px
    fontWeight: 600
    lineHeight: 32px
    letterSpacing: -0.025em
  display:
    fontFamily: Schibsted Grotesk
    fontSize: clamp(28px, 2vw + 20px, 40px)
    fontWeight: 600
    lineHeight: 1.05
    letterSpacing: -0.025em
  display-hero:
    fontFamily: Schibsted Grotesk
    fontSize: clamp(34px, 4.2vw, 54px)
    fontWeight: 600
    lineHeight: 1.02
    letterSpacing: -0.03em
  code:
    fontFamily: Fragment Mono
    fontSize: max(12px, 0.92em)
containers:
  app: 800px
  marketing: 1040px
  docs: 1160px
  connect: 560px
---

# Stagekeeper 디자인 시스템

2026-08-30 승인(mock v4 → 구현). 2026-12-06 Stitch DESIGN.md 형식(front matter 토큰 + 본문)으로 다시 썼다.
위 front matter가 토큰의 원본이고, `src/app/globals.css`는 그 값을 그대로 옮긴다. 값을 바꿀 때는 이 문서부터 고친다.
둘이 어긋나거나 코드에 토큰 밖의 크기나 글자 밑줄 클래스가 들어오면 `npm run verify:design`이 실패한다. 이 검사는 `npm run lint`에 들어 있다.
화면 문구는 [product-copy.md](./product-copy.md)가 맡는다.

## Overview

**색은 사람 차례에만 준다.** 채도가 있는 색은 `mine`과 `risk` 둘뿐이다. `mine`은 지금 사람이 만질 수 있는 것에, `risk`는 되돌릴 수 없는 동작과 오류에 쓴다.
에이전트 차례·완료·보류는 무채색으로 둔다. 화면에서 파란 것은 전부 "당신이 누를 수 있는 것"이다.

분위기는 따뜻한 종이와 잉크다. 그림자·그라디언트·장식 없이 톤과 헤어라인으로 층을 나눈다. 사람이 읽는 글은 Schibsted Grotesk로, 기계가 만든 값은 Fragment Mono로 쓴다.
움직이는 것은 하나뿐이다. 화면의 중심 문장은 턴 헤드라인 하나이고, 누구 차례인지 말한다.

## Colors

대비비는 `paper` 위에서 잰 값이다. 다른 바탕이면 괄호 안에 적었다.

| 토큰 | 라이트 | 다크 | 대비비(라이트 / 다크) | 쓰임 |
| --- | --- | --- | --- | --- |
| `ground` | `#fbfaf8` | `#0f0d0b` | | 페이지 바탕 |
| `paper` | `#ffffff` | `#181513` | | 카드·표·목록 |
| `field` | `#f3f1ef` | `#211f1c` | | 기록 영역(계획서 줄)·코드 블록 |
| `ink` | `#1d1a17` | `#edebe8` | 17.3 / 15.3 | 본문 |
| `quiet` | `#666260` | `#a19e9b` | 6.0 / 6.8 | 보조 글·힌트·시각 |
| `edge` | `#898583` | `#74716e` | 3.65 / 3.75 | 입력칸·윤곽 버튼·결정 카드 테두리(텍스트가 아닌 요소의 3:1 기준) |
| `rule` | `#e0dddb` | `#302d2b` | 1.35 / 1.33 | 헤어라인 전용. 컴포넌트 경계로 쓰지 않는다 |
| `mine` | `#1a51bd` | `#73b6fa` | 7.1 / 8.5 | 내 차례: 채움 버튼·헤드라인·배지·turn bar |
| `mine-soft` | `#e8eefb` | `#1b2a45` | (`mine` 글자 6.1 / 6.7) | 내 차례 스트립·Next 상자·`mine` 칩 바탕 |
| `on-mine` | `#ffffff` | `#0f0d0b` | (`mine` 위 7.1 / 9.1) | `mine`으로 채운 버튼·배지의 글자 |
| `risk` | `#a92227` | `#f47b74` | 7.1 / 6.9 | Discard·폼 오류 |
| `risk-soft` | `#fbeaea` | `#3a1c1c` | (`risk` 글자 6.1 / 5.8) | `risk` 칩 바탕 |

- 라이트 값은 `:root`에, 다크 값은 `@media (prefers-color-scheme: dark)`의 `:root`에 있다. 다크 모드는 시스템 설정을 따르고, 토글은 아직 없다.
- 다크도 라이트와 같은 hue의 따뜻한 근흑이라, 두 테마가 한 팔레트다.
- Tailwind 기본 팔레트는 `@theme inline`의 `--color-*: initial`로 비웠다. `zinc-*` 같은 클래스는 스타일을 만들지 않는다.
- 아이콘·OG 이미지는 CSS 변수를 읽지 못해 `src/fsd/shared/config/light-palette.ts`의 라이트 값을 쓴다. 그 값이 `globals.css`와 같은지는 `light-palette.test.ts`가 확인한다.

## Typography

- **Schibsted Grotesk**(가변 400–900): 사람이 읽는 모든 글에 쓴다. 기본 본문은 `sm`(14px/20px)이다.
- **Fragment Mono**(400 하나): 키·경로·해시·시각·핸들·명령처럼 기계가 만든 값에만 쓴다. 굵기가 하나뿐이라 작으면 흐려지므로 **12px 아래로 내리지 않는다**.
  mono에는 `xs` 이상만 쓰고, 글 속의 `Code`는 `code`(`max(12px, 0.92em)`)를 쓴다.
- 두 서체는 `src/app/layout.tsx`에서 `next/font/local`로 `src/app/_fonts/`의 파일을 불러온다.

| 단계 | 클래스 | 크기 / 줄 높이 | 자간 · 굵기 | 쓰는 곳 |
| --- | --- | --- | --- | --- |
| caption | `text-caption` | 11px / 16px | 0.06em · 500 | 대문자 라벨(`SectionLabel`·표 머리·항목 페이지 라벨·랜딩 라벨). sans에만 쓰고 늘 `uppercase`와 함께 쓴다 |
| xs | `text-xs` | 12px / 16px | | 보조 글·칩·배지·힌트, mono의 최소 크기 |
| sm | `text-sm` | 14px / 20px | | 본문(`body` 기본값)·버튼·입력·표 |
| lead | `text-lead` | 15px / 22px | | 랜딩·docs 본문, 프로젝트 이름 |
| title | `text-title` | 17px / 24px | -0.015em | 카드 제목·편집기 제목·랜딩 단락 제목·랜딩 부제 |
| heading | `text-heading` | 24px / 32px | -0.025em · 600 | 앱 페이지 h1, docs h2 |
| display | `text-display` | clamp(28px, 2vw + 20px, 40px) / 1.05 | -0.025em · 600 | 턴 헤드라인·로그인·docs 제목. `text-balance`와 함께 쓴다 |
| display-hero | `text-display-hero` | clamp(34px, 4.2vw, 54px) / 1.02 | -0.03em · 600 | 랜딩 논지 한 줄 |
| code | `text-code` | max(12px, 0.92em) | | `Code` 안의 mono. 주변 글 크기를 따르되 12px 아래로 내려가지 않는다 |

- Tailwind 기본 크기(`text-base`·`text-lg`·`text-xl`·`text-2xl` 등)는 `@theme`의 `--text-*: initial`로 지웠다. 위 표의 단계만 존재한다.
- 굵기를 가진 단계(caption·heading·display·display-hero)도 `font-medium`처럼 굵기 클래스를 덧붙이면 바꿀 수 있다. 굵기가 없는 단계는 `font-medium`·`font-semibold`를 붙여 쓴다.
- 줄 높이는 단계의 값을 쓴다. 바꿔야 하면 `leading-7`처럼 이름 있는 클래스를 쓴다(docs 본문 `text-lead leading-7`).
- `text-[13px]`·`leading-[21px]`·`tracking-[-0.01em]` 같은 임의값과 `max-w-[800px]` 같은 px 폭은 쓰지 않는다. `max-w-[52ch]` 같은 읽기 폭(ch)은 써도 된다.
- `cn()`은 tailwind-merge로 클래스를 합친다. 그래서 `src/fsd/shared/lib/class-name.ts`에 단계와 폭 이름을 적어 두었다.
  이름이 빠지면 `text-caption`이 글자색 클래스로 오인되어, 뒤에 오는 `text-quiet`에 지워진다. 단계를 더하면 그 파일도 고친다. `class-name.test.ts`가 `globals.css`와 대조한다.

## Components

공용 프리미티브는 `src/fsd/shared/ui/`에 있다.

- **버튼**(`button.tsx`): 네 가지 variant가 있다.
  - `mine`: 기다리는 결정.
  - `mine-outline`: 할 수는 있지만 재촉하지 않는 동작(Resume).
  - `quiet`: 보조 동작.
  - `risk`: 되돌릴 수 없는 동작.

  크기는 `md`(`text-sm`)와 `sm`(`text-xs`)이고, 모서리는 `rounded-md`다. 안내는 placeholder가 아니라 도움말에 쓴다.
- **링크와 글자 동작**: 글자 밑줄(`underline`)은 쓰지 않는다. 자리마다 아래 모양을 쓴다.
  - 메뉴(공개 머리·바닥글·앱 머리): `text-quiet hover:text-ink`. 고른 항목은 `font-medium text-ink`로 표시한다.
  - 보조 동작과 혼자 놓인 이동: `Button`·`ButtonLink`의 `quiet`. 좁은 자리에는 `sm`을 쓴다. 새 창으로 여는 문서는 `ExternalButtonLink`에 ↗를 붙인다.
  - `quiet` 문장 안의 링크: `font-medium text-ink`.
  - docs 본문의 링크(`src/fsd/pages/docs/ui/docs-link.tsx`): `font-medium`에 →를 붙인다. 본문이 화면 용어를 `<strong>`으로 강조하므로 굵기만으로는 구분되지 않는다.
  - 페이지 넘김과 목록 안의 외부 링크: 화살표(←·→·↗)가 링크임을 말한다.
- **칩**(`chip.tsx`): `record`·`mine`·`risk`·`done` 네 가지 tone이 있다. `rounded-full`, `text-xs`.
- **카드**(`card.tsx`): `paper` 바탕, `rounded-lg`, `rule` 테두리를 쓴다. 결정을 기다리는 카드만 `edge` 테두리다.
- **입력**(`field.tsx`): `edge` 테두리, `rounded-md`, `text-sm`. 라벨은 `text-sm font-medium`, 힌트는 `text-xs text-quiet`다.
- **라벨**(`section-label.tsx`)·**표 머리**(`table.tsx`): `text-caption uppercase text-quiet`.
- **코드**(`code.tsx`): `font-mono text-code`. 복사 버튼(`copy-button.tsx`)과 실행 클라이언트 선택(`runtime-client-choice.tsx`)도 같은 폴더에 있다.
- **모노그램**(`monogram.tsx`): 아이콘·OG 이미지의 S다. `light-palette.ts` 값을 쓴다. 기기 연결 화면에서는 서비스 아이콘으로 80px·둥금 16에 쓴다.
- **코드 칸**(`src/fsd/features/connect-device/ui/connect-device-form.tsx`): 투명한 입력 하나 위에 8칸(4–4)을 그린다. 칸은 `field` 바탕·`edge` 테두리이고, 입력 중인 칸만 `mine` 테두리다. 줄 아이콘은 24 격자 1.5 선 SVG를 `quiet`로 그린다.
- **아바타**: 기기 연결 화면의 계정 원에만 쓴다. GitHub `/<login>.png`를 `next/image`의 `unoptimized`로 그대로 불러온다. Team 줄에는 아바타가 없다.
- **턴 배너**(`src/fsd/widgets/turn-banner/`): Board와 카드가 있는 Inbox에서는 `text-display` 헤드라인으로 크게, 빈 Inbox와 나머지 탭에서는 한 줄 스트립으로 보인다.
  뷰포트 맨 위 2px turn bar가 같은 차례를 색으로 말한다. turn bar는 디테일이고, 시그니처는 헤드라인 문장과 색 규율이다.
- **셸 머리·탭**(`src/fsd/widgets/app-header/`): 활성 탭은 아래쪽 2px `ink` 막대(`border-b-2`)로 표시하고, 배지만 `mine`(mono `text-xs`)이다. Team 줄은 mono 핸들과 상태만 보이고, 아바타는 없다.
- **파이프라인 레일**(`src/fsd/features/edit-pipeline/ui/pipeline-rail.tsx`): 단계 카드를 위에서 아래로 한 열에 놓는다. 카드 사이의 `rule` 세로선 위에 게이트 카드(`mine-soft`, "Gate · you") 또는 `auto → …` 글씨와 **+**가 있고, **+**를 누르면 그 자리 바로 아래에 삽입 패널이 열린다.
- **진행 레일**(`src/fsd/shared/ui/step-rail.tsx`): 번호 원과 단계 이름을 잇는다. 랜딩 흐름 그림과 항목 페이지가 함께 쓴다. 게이트는 `you`가 붙은 번호 단계다. 항목 페이지에서는 지난 단계가 ✓, 현재 단계가 채운 원이고, 파란색은 기다리는 게이트에만 쓴다.
- **목록 줄**(Board Activity·History·Backlog): `rule` 테두리 상자 하나에 항목마다 한 줄씩 놓는다. 첫 줄은 mono 키(줄바꿈 없음)와 제목, 둘째 줄은 `text-xs text-quiet` 보조 정보이고, 상태 칩이나 동작은 오른쪽에 둔다. 열을 비교할 일이 없으면 표 대신 이 모양을 쓴다.
- **결정 카드의 순서**:
  1. 머리: 키·영역 / 제목 / 상태 한 줄
  2. 읽을 것: 계획서 줄 또는 증거
  3. 결정 블록: 버튼 줄과 그 아래 결과 문장, 왼쪽 정렬 전체 폭
  4. 보조 동작
  5. 도움말

  상태 칩을 띄우지 않는다. 상태는 "상태 · 누가 · 언제" 한 줄이 말한다.
- **검증 기록**: 기록이 있으면 Verified, 없으면 Not verified다. 둘 다 조용한 칩이다.
  검증할지는 사용자가 파이프라인(Verify 노드 유무)으로 고르는 것이라, 기록이 없다고 위험한 것은 아니다. 승인 버튼과 힌트는 기록 유무와 상관없이 같다.

## Layout

| 폭 토큰 | 클래스 | 값 | 쓰는 곳 |
| --- | --- | --- | --- |
| app | `max-w-app` | 800px | 앱 셸 머리·탭·기기 연결을 뺀 모든 앱 페이지 |
| marketing | `max-w-marketing` | 1040px | 랜딩 본문과 랜딩 머리 |
| docs | `max-w-docs` | 1160px | docs 머리·본문·바닥글. 본문 열은 `max-w-3xl`(768px) |
| connect | `max-w-connect` | 560px | 기기 연결 화면(`/connect`)의 가운데 열 |

- 한 화면의 머리와 본문은 같은 폭 토큰을 쓴다. `SiteHeader`는 `width`로 `marketing`이나 `docs`를 받아, 로고와 본문 왼쪽 선을 맞춘다.
- 앱 페이지는 `mx-auto w-full max-w-app px-5 pt-9 pb-14`로 감싼다. 공개 페이지의 좌우 여백은 `px-4 md:px-6`이다.
- 기기 연결(`/connect`)은 셸 머리 없이 화면 가운데 `max-w-connect` 열 하나에 놓는다. 위에서부터 서비스 아이콘(모노그램) ↔ GitHub 아바타 원, `text-display` 제목, 안내 문장, 코드 칸, 확인 단계의 기기 정보 카드(`paper`), 전체 폭 버튼, ⓘ 경고 순서다. 단계마다 제목 아래만 바뀐다.
- 랜딩의 제품 화면 녹화 줄만 `xl`(1280px) 이상에서 `marketing` 열 밖으로 한쪽 120px(`-ml-30`·`-mr-30`) 나간다. 글 열은 328px(`w-82`)로 본문 열 안에 남고, 녹화만 넓어진다. 그보다 좁으면 글 아래에 녹화를 쌓는다.
- 간격은 Tailwind 4px spacing scale을 쓴다.

## Elevation & Depth

- 층은 그림자가 아니라 톤으로 만든다. `ground` 위에 `paper` 카드를 놓고, 그 안에 `field` 기록 영역을 둔다. 그림자는 쓰지 않는다.
- **경계는 `edge`, 장식은 `rule`이다.** 대비 1.35:1의 헤어라인을 입력칸 테두리로 쓰지 않는다.

## Do's and Don'ts

**Do**

- 사람이 지금 누를 수 있는 것에만 `mine`을 쓴다.
- 크기는 위 표의 단계 클래스로, 폭은 폭 토큰으로 정한다.
- 기계가 만든 값은 `Code`나 `font-mono`로 쓰고, 12px 이상을 지킨다.
- 상태는 문장 한 줄로 말한다.

**Don't**

- 새 채도색을 들이지 않는다. 에이전트 차례·완료·보류를 색으로 칠하지 않는다.
- 모션을 더하지 않는다. 움직이는 것은 "Agents are working" 앞의 점(`animate-breathe`, 2.4s) 하나다. `prefers-reduced-motion`이면 멈춘다. 호버 리프트·스크롤 리빌·그라디언트는 없다.
  예외는 랜딩의 제품 화면 녹화(`landing-clips.tsx`) 하나다. 화면 가운데에 온 녹화 하나만 재생하고, 녹화마다 멈춤 버튼이 있으며, `prefers-reduced-motion`이면 눌렀을 때만 재생한다. 멈춘 녹화는 화면 밖에 나갔다 와도 멈춘 곳부터 이어서 재생한다. 다른 화면에는 영상이나 자동 재생을 두지 않는다.
- 그림자로 층을 만들지 않는다.
- 글자에 밑줄을 긋지 않는다(`underline`·`hover:underline`·`underline-offset-*`).
- 임의 크기(`text-[…]`·`leading-[…]`·`tracking-[…]`·`max-w-[…px]`)를 쓰지 않는다.
- 결정 카드에 상태 칩을 띄우지 않는다.
- 입력 확인(값을 직접 입력해야 버튼이 켜지는 확인)을 일반 동작에 쓰지 않는다. 되돌릴 수 없고 계정 전체에 미치는 동작(계정 삭제)에만 쓴다. 그 밖의 확인은 `ConfirmPanel`이다.

## Responsive Behavior

- breakpoint는 Tailwind 기본값(`sm` 640px, `md` 768px, `lg` 1024px)이다. `xl`(1280px)은 랜딩의 제품 화면 녹화 줄에만 쓴다.
- `display`·`display-hero`는 `clamp()`로 폭에 따라 커지므로 breakpoint가 필요 없다.
- 사용량 막대(`/settings/usage`)는 직접 그린다: 트랙은 `rule`, 채움은 `ink`다. 0%는 빈 트랙이고, 100%에도 `risk`를 쓰지 않는다(한도 도달은 오류가 아니다).
- 프로젝트 탭과 설정 탭, 랜딩 데모 탭은 좁은 화면에서 가로로 스크롤한다. 프로젝트 탭 줄은 스크롤바를 숨긴다(`scrollbar-none`).
- 길이가 정해지지 않은 순서는 가로로 늘이지 않고 세로로 쌓는다. 파이프라인 편집기는 항상 세로이고, 읽기 전용 진행 레일은 8단계 이하일 때만 `md` 이상에서 가로로 놓는다. 앱 폭은 `app`(800px) 하나다.
- docs 목차는 `lg` 이상에서만 왼쪽 열(11rem)에 붙고, 그보다 좁으면 본문 위에 줄지어 놓인다.
- 화면 변경은 375px와 1280px에서 확인한다.

## Agent Prompt Guide

- UI를 만들거나 고치기 전에 이 문서와 [product-copy.md](./product-copy.md)를 읽는다. 프론트엔드 구조는 [fsd.md](../architecture/fsd.md)를 따른다.
- 새 크기나 폭이 필요하면 한 변경 안에서 차례로 고친다.
  1. 이 문서의 front matter와 표
  2. `src/app/globals.css`의 `@theme`
  3. `src/fsd/shared/lib/class-name.ts`

  그다음 `npm run verify:design`과 `npm run test:fsd`를 돌린다.
  검사 규칙은 [verification.md](../architecture/verification.md)의 스크립트 표에 있다.
- 파일 위치:
  - 토큰과 베이스 스타일: `src/app/globals.css`
  - 서체: `src/app/layout.tsx`, `src/app/_fonts/`
  - 프리미티브: `src/fsd/shared/ui/`
  - 턴 배너·turn bar·Next 상자: `src/fsd/widgets/turn-banner/`
  - 셸 머리·탭: `src/fsd/widgets/app-header/`
  - 공개 머리: `src/fsd/widgets/site-header/`
  - 공개 랜딩(`/`): `src/fsd/pages/landing/`. 맨 위 bar는 헤어라인이다(차례가 없다). 파란 것은 논지 둘째 줄·CTA·데모 안쪽뿐이다. 제품 화면 녹화의 파일 주소는 `model/landing-clips.ts`에 있고, 파일은 저장소가 아니라 Vercel Blob에 둔다.
  - docs: `src/fsd/pages/docs/`
