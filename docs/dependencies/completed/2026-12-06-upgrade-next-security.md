# Next.js 16.4.6 → 16.5.0 보안 업그레이드

완료일: 2026-12-06. 기준: `dev` `49f903d`.

## 목적

Next.js의 업그레이드 알림(`experimental.agentUpgrade: "security"`)이 설치된 판을 npm 보안 권고의
영향 범위로 보고하고 `16.5.0`을 대상으로 지정했다. 같은 메이저 안에서 `16.5.0`으로 올린다.

## 권고와 이 저장소의 상태

알림이 본 설치본은 control checkout의 `node_modules`에 남아 있던 `next@16.4.2`다. `package.json`과
lockfile은 [2026-11-17 업그레이드](./2026-11-17-upgrade-next-security.md)부터 `16.4.6`이었다.

2026-12-06에 npm bulk advisory API(`/-/npm/v1/security/advisories/bulk`)가 `next`에 보고한 권고는
아래 7건이며 영향 범위는 모두 `16.4.4` 이하다. `16.4.6`과 `16.5.0`에는 보고된 권고가 없다.

| 권고 | 영향 범위 |
| --- | --- |
| [GHSA-mfr8-8qww-v76h](https://github.com/advisories/GHSA-mfr8-8qww-v76h) | `>=16.3.0 <=16.4.4` |
| [GHSA-vc7v-qv4w-wrv8](https://github.com/advisories/GHSA-vc7v-qv4w-wrv8) | `>=16.2.0 <=16.4.4` |
| [GHSA-7qx7-33qx-rqx2](https://github.com/advisories/GHSA-7qx7-33qx-rqx2) | `>=16.0.0 <=16.4.4` |
| [GHSA-f3mh-rxg3-f5g2](https://github.com/advisories/GHSA-f3mh-rxg3-f5g2) | `>=16.0.0 <=16.4.4` |
| [GHSA-pc58-hwjq-p385](https://github.com/advisories/GHSA-pc58-hwjq-p385) | `>=16.0.0 <=16.4.4` |
| [GHSA-rhh4-g77r-r9qj](https://github.com/advisories/GHSA-rhh4-g77r-r9qj) | `>=16.0.0 <=16.4.4` |
| [GHSA-vvgp-ww4w-46vf](https://github.com/advisories/GHSA-vvgp-ww4w-46vf) | `>=16.4.0 <=16.4.4` |

따라서 이 변경은 이미 권고 범위 밖이던 선언 판을 알림이 지정한 판으로 올리는 것이다. `16.4.2`가
설치된 checkout은 `npm ci`로 lockfile과 맞춘다.

## 변경

| 패키지 | 이전 | 이후 |
| --- | --- | --- |
| `next` | `16.4.6` | `16.5.0` (정확한 판 고정 유지) |
| `eslint-config-next` (dev) | `16.4.6` | `16.5.0` |

`npm install --save-exact next@16.5.0 eslint-config-next@16.5.0`으로 바꿨다. lockfile에서 판이 바뀐
패키지는 `next`, `@next/env`, `@next/eslint-plugin-next`, `@next/swc-*`, `eslint-config-next`와
`next@16.5.0`이 요구하는 `@swc/helpers` 0.5.24, `sharp` 0.35.6(`@img/sharp-*`, 그 안의 `semver`)이다.
`next@16.5.0`의 새 의존성 `@next/safe-image-optimization` 0.0.5와 그 플랫폼 패키지가 추가됐다.

`next.config.mjs`의 `experimental.agentUpgrade: "security"`는 이미 있어 그대로 둔다. 16.5.0도 이
옵션을 지원한다(`security`, `latest`, `experimental-future`, `false`).

`docs/architecture/verification.md`의 Windows 역할 빌드 호환 경로 설명은 Next 판 표기만
16.5.0으로 바꿨다.

## 검증

로컬(macOS arm64, Node 26.4.0, npm 11.17.0, 이 변경의 worktree, 실제 `npm install`):

| 명령 | 결과 |
| --- | --- |
| `next --version` | `Next.js v16.5.0` |
| `npm run db:generate` | Prisma Client 7.10.1 생성 |
| `npm run check`(plugin-lib 검사, lint와 `verify:fsd`·`verify:server`·`verify:shared`, `docs:check`, `verify:ci-coverage`, `next typegen`, `tsc --noEmit`, `test:scripts`) | 통과. `test:scripts` 705개 중 697 pass, 0 fail, 8 skip |
| `npm test` | 768개 중 721 pass, 0 fail, 47 skip |
| `npm run test:fsd` | 375개 모두 pass |
| `npm run test:server` | 489개와 157개 모두 pass |
| `npm run build` | Next.js 16.5.0 (Turbopack) production build, TypeScript, 정적 페이지 36개 통과 |
| `npm run test:build-output` | 15개 모두 pass |
| `next start` 뒤 `/`, `/login`, `/docs/security`, `/docs/approval-gates` | 모두 200 |

Windows 역할 빌드(`STAGEKEEPER_ROLE_SNAPSHOT=1`, webpack)는 macOS에서 실행되지 않는 경로라 로컬에서
확인하지 않았다. 그 호환 처리가 의존하는 `next/dist/build`의 `webpack-config.js`,
`webpack/loaders/next-swc-loader.js`, `swc/options.js`를 16.4.2 설치본과 비교했다. `next-swc-loader`의
`jsConfig.compilerOptions.paths` 구조는 같고, 바뀐 곳은 instrumentation inject loader 추가,
`externalBrowserRuntime` 플러그인 추가, 쓰지 않는 rewrite 인자 제거다. 실제 빌드는 PR의
`windows-role-runtime`·`check` CI에서 확인한다. PostgreSQL 통합 시험도 CI에서 확인한다.

`npm audit`에 남은 `zod`(GHSA-mrhx-c7xc-m3w5)와 `typescript-eslint` → `minimatch` 체인은 이 변경과
무관하며 별도 작업으로 다룬다.

## 운영 반영

운영 반영은 `dev`→`main` 승격이 필요하다. 이 변경은 `plugin/` 파일을 바꾸지 않으므로
플러그인 판 상승이 필요 없다.

## 롤백

`package.json`, `package-lock.json`을 이 변경 이전으로 되돌리고 `npm ci` 뒤 같은 검증을 실행한다.
