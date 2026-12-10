# 화면 촬영 도구 셋의 개발 의존성 추가

## 목적

`screen-capture` workflow가 화면 파일을 바꾼 PR의 base와 head 화면을 찍어 비교한다
([ADR-0017](../../ADR/0017-capture-changed-screens-in-ci.md),
[proposal](../../proposals/completed/2026-12-10-ci-screen-capture.md)). 찍고 비교하는 `scripts/verify/screens.mjs`가 쓰는 세 패키지를
정확한 판으로 고정한다.

## 현재 사용 위치

- `playwright-core`: `scripts/verify/screens.mjs`의 `capture`가 Chromium을 띄워 찍는다. 실행할 때만 동적으로 불러온다.
- `pixelmatch`, `pngjs`: 같은 파일의 비교와 차이 사진, `scripts/verify/screens.test.mjs`의 시험용 사진. 비교할 때만 불러오므로, 설치 전에 도는 `targets`와 `skip`은 두 패키지 없이 돈다.
- 추가 전에는 셋 다 설치되어 있지 않았다. 2026-12-09 시험(#625)은 `npm install`로 판을 고정하지 않고 받았다.

## 변경 범위

- `package.json` `devDependencies`에 `"playwright-core": "1.65.2"`, `"pixelmatch": "8.0.0"`, `"pngjs": "7.0.0"`(정확한 판).
- `package-lock.json`에는 세 패키지 항목만 더해졌다. `pixelmatch`의 의존성은 `pngjs` 하나이고 같은 판을 쓴다.
- 라이선스: `playwright-core` Apache-2.0, `pixelmatch` ISC, `pngjs` MIT.
- 브라우저: `playwright-core`는 브라우저를 스스로 내려받지 않는다. workflow가
  `npx playwright-core install --with-deps --only-shell chromium`으로 이 판이 정하는 Chromium headless shell을 받는다.
  runner 이미지의 Chrome은 쓰지 않는다.

## development 환경 영향

- `npm ci`가 세 패키지를 더 설치한다. postinstall 스크립트는 없다.
- 로컬에서 `capture`를 쓰려면 먼저 `npx playwright-core install --only-shell chromium`이 필요하다. 다른 Playwright 설치의
  브라우저 캐시를 건드리지 않으려면 `PLAYWRIGHT_BROWSERS_PATH`를 따로 준다.
- `playwright-core`를 올리면 Chromium 판도 함께 바뀐다. base와 head를 같은 실행의 같은 브라우저로 찍으므로 비교 결과가
  바뀌지는 않지만, 올리는 PR에서 `screen-capture` 실행이 성공하는지 확인한다.

## production 환경 영향

없다. 앱 코드(`src/`)와 `plugin/`은 세 패키지를 import하지 않는다.

## 검증

| 명령 | 결과 |
| --- | --- |
| `node --test scripts/verify/screens.test.mjs` | 11개 통과 |
| 고정 시계로 `npm run app:verify -- launch` 뒤 `screens.mjs capture` 두 번과 `compare`(macOS, 2026-12-09) | 18개 경로 × 두 폭 = 36개 화면이 모두 같음, 불안정 0. 한쪽 촬영 약 50초 |

## 알려진 한계

- headless shell은 일반 Chrome과 렌더링이 조금 다를 수 있다. base와 head를 같은 브라우저로 찍으므로 비교에는 영향이 없다.

## 롤백

`package.json`의 `devDependencies`에서 세 패키지를 빼고 `npm install`로 lockfile을 갱신한다. `scripts/verify/screens.mjs`와
`screen-capture` workflow도 함께 지워야 한다.
