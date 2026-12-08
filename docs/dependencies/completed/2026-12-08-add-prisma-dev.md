# @prisma/dev 직접 개발 의존성 추가

## 목적

`verify-stagekeeper` 스킬의 `npm run app:verify -- launch`가 화면 확인용 임시 DB를 띄운다
([ADR-0012](../../ADR/0012-verify-screen-changes-with-a-project-skill.md)). `scripts/verify/database-server.mjs`가
`@prisma/dev`의 `startPrismaDevServer`를 직접 import하므로, 간접 의존성에 기대지 않고 판을 고정한다.

## 현재 사용 위치

- `scripts/verify/database-server.mjs`: 하위 프로세스에서 `startPrismaDevServer({ persistenceMode: "stateless" })`.
- 추가 전에도 `prisma@7.10.1`의 의존성으로 같은 0.24.17이 설치되어 있었다.

## 변경 범위

- `package.json` `devDependencies`에 `"@prisma/dev": "0.24.17"`(정확한 판).
- `package-lock.json`은 루트 `devDependencies` 한 줄만 바뀌었다. 설치되는 패키지와 판은 같다.
- 라이선스 ISC.

명령줄 `prisma dev` 대신 패키지를 직접 쓰는 이유: 명령줄 방식은 처음 실행할 때 부속 프로그램을 인터넷에서
받아("Fetching latest updates for this subcommand…") 판이 바뀔 수 있고, 네트워크가 막힌 sandbox에서 실패한다.

## development 환경 영향

- `npm ci`가 설치하는 파일은 그대로다(`npm ls @prisma/dev`: 루트 `@prisma/dev@0.24.17`, `prisma@7.10.1` 아래는 deduped).
- `prisma`를 올릴 때 그 판이 요구하는 `@prisma/dev`와 이 고정 판이 다르면 두 판이 설치된다. `prisma`를 올리는 변경에서
  이 판도 함께 맞추고 `npm run app:verify -- launch`와 `node --test "scripts/verify/*.test.mjs"`로 확인한다.

## production 환경 영향

없다. 앱 코드(`src/`)는 `@prisma/dev`를 import하지 않고, 운영 DB 연결과 Prisma client 생성은 그대로다.

## 검증

| 명령 | 결과 |
| --- | --- |
| `npm ls @prisma/dev` | `@prisma/dev@0.24.17`, `prisma@7.10.1` 아래 deduped |
| `node --test "scripts/verify/*.test.mjs"` | 3개 통과. 동시 연결 14개·읽기 160건·transaction 6개와 도중 끊긴 연결에서 결과와 남은 행이 맞음 |
| `npm run app:verify -- launch --reuse-build` → `doctor` → `cleanup` | macOS에서 통과. `codex sandbox`(network access)에서도 통과 |

## 알려진 한계

- PGlite는 DB 세션이 하나다. 다른 프로세스에서 여러 연결로 쓰면 메시지가 섞여 잘못된 결과가 나왔다(0.24.17, 0.27.0에서
  재현). `scripts/verify/serial-proxy.mjs`가 연결 하나로 transaction을 하나씩 넘겨 막는다.
- 서버는 연결 10개까지 받는다. proxy가 백엔드 연결을 하나만 쓰므로 앱 쪽 연결 수에는 영향이 없다.

## 롤백

`package.json`의 `devDependencies`에서 `@prisma/dev`를 빼고 `npm install`로 lockfile을 갱신한다. `scripts/verify/`를 함께
지우지 않으면 `prisma`의 간접 의존성으로 계속 동작하지만 판이 고정되지 않는다.
