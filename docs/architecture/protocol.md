# 프로토콜 — 도구 계약과 보드 규약

## 현행 계약

에이전트가 서비스에 말을 거는 방법(MCP 도구)과 보드 항목이 지켜야 하는 기록 규약을
한곳에 둔다. 왜 이래야 하는지는 [invariants.md](./invariants.md)에 있다.

## 작업 노드 실행 계약

Discover work와 Assign work의 실행·선택 근거 계약은 [pipeline-execution.md](./pipeline-execution.md)를 따른다.
`pipeline_next`의 head dispatch도 `{runId, entryId, slotId}`를 전달하며 runner와 `agent_next`는 그대로 보존한다.
`assignment_context({runId})`의 runId는 현재 work-assigner의 agent_next receipt ID다.
자동 `board_propose`에는 `assignmentRunId`와 `selectionDecision`이 필요하다.
선택 기록의 필드는 `contextKey`, `policy`, `criterion`, `evidence:[{key,quote}]`,
`comparisons:[{key,reason}]`, `readiness`, `assignmentReason`, `uncertainties:[]`다.
후보나 출처가 바뀌면 문맥을 다시 읽고 판단해야 한다. 한 배정 실행에서 한 작업만 등록한다.
프로젝트 승인 게이트는 Pipeline의 Run 패널에서 소유자가 승인한다. 승인 서버의 gate_approve는
보드 작업의 게이트 계약을 유지한다. 새 실행자는 work-discoverer와 work-assigner이며 PM은 새 head에서 실행하지 않는다.

## 토큰과 자격

토큰은 사용자 토큰 `hu_` 한 종류다(`packages/shared/tokens/format.mjs`의 `TOKEN_KINDS`). 결정과 근거는
`docs/proposals/completed/2026-12-06-single-token-device-connect.md`의 1~3단계다. 토큰은 사람에게만 묶이고 프로젝트는 요청마다
`harness.json`의 slug로 고른다. 퇴역한 `hs_`(프로젝트 토큰)·`ho_`(소유자 토큰) 접두는 모든 MCP·REST 경로에서
형식 오류와 같은 401이다. `ProjectToken`·`OwnerToken` 테이블은 3단계 마이그레이션 `20261206150000_drop_legacy_tokens`에서 지웠다.

| 자격 | 발급 | 받는 곳 | 거부하는 곳 |
| --- | --- | --- | --- |
| 루트 `hu_`(연결된 기기 하나) | 기기 연결(아래 "기기 연결" 절). 웹의 직접 발급은 없다 | 에이전트 MCP, 승인 서버, 모든 REST 경로 | 승인 허용이 꺼져 있거나 Free이면 `gate_approve` |
| 실행기 위임 자격(`hu_`, `UserToken.parentTokenId` 있음) | `POST /api/runner/credential`(아래 "실행기 위임 자격" 절) | 에이전트 MCP, 프로젝트 범위 REST | `gate_approve`, `POST /api/projects`, 위임 자격 재발급 |

두 MCP 엔드포인트와 REST 경로는 같은 판정(`tokens/user-credential.ts`의 `activeUserCredential`)으로 자격을 읽는다.
위임 자격은 부모도 미폐기·미만료여야 통하고, 요청의 `tokenId`(사용 기록·실행기 lease·실행 소유권·원장 `actorRef`)는
부모 토큰 id다. 승인 허용(`UserToken.sessionApprovals`)은 루트 토큰에만 의미가 있다(아래 승인 서버 절).

## 기기 연결 — `POST /api/connect`·`POST /api/connect/receive`·`GET /api/device`

루트 `hu_`를 얻는 유일한 길이다. 결정과 근거는 `docs/proposals/completed/2026-12-06-single-token-device-connect.md`의 2단계(결정 10~17)다.
소유자는 토큰을 보거나 복사하지 않는다. 터미널의 코드를 웹에 입력하고 허용하면, 플러그인이 받기 전용 비밀로 토큰을
정확히 한 번 받아 기기에 저장한다.

1. init 스킬이 `harness-connect.mjs --check`로 저장된 연결을 확인한다. 없거나 폐기됐으면 `--start`가
   `POST /api/connect`로 요청을 만든다.
2. 터미널에 `<server>/connect`와 코드(예: `KXRT-4821`)를 보여 주고 브라우저를 연다. 주소에는 코드를 넣지 않는다(결정 15).
   공격자가 자기 기기에서 시작한 요청의 링크를 보내도, 소유자가 자기 터미널의 코드를 직접 입력하지 않으면 연결되지 않는다.
3. 웹 `/connect`는 로그인이 필요하다. 로그인이 `/connect`에서 시작됐으면 로그인 뒤 `/connect`로 돌아온다. 소유자가 코드를
   입력하면 기기 이름·OS·요청 시각을 보고 Allow 또는 Deny를 고른다.
4. `--wait`가 `POST /api/connect/receive`를 폴링하다가 `connected`를 받으면 토큰을 저장하고, 스킬이 클라이언트 재시작을 안내한다.

요청 행(`DeviceConnectRequest`, 마이그레이션 `20261206090000_device_connect`):

- 코드는 `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`에서 뽑은 8자다. 표시는 `XXXX-XXXX`, 저장은 하이픈 없이 한다. 입력은 대문자로
  바꾸고 알파벳 밖의 글자를 지운 뒤 비교하므로 소문자·공백·하이픈을 받는다. 코드가 겹치면 새로 뽑고, 모두 다섯 번까지 시도한다.
- 받기 비밀은 32바이트 base64url이다. 응답에만 싣고 저장은 sha256(`hashToken`)만 한다.
- 기기 이름은 제어·서식 문자를 지우고 앞뒤 공백을 뺀 1~64자, OS는 `macos`·`windows`·`linux`·`other`다. 둘은 발급할
  토큰의 `label`·`deviceOs`가 된다(`UserToken.deviceOs`는 연결 전에 발급된 토큰이면 null).
- 상태는 `pending` → `allowed`|`denied` → (`allowed`만) `received`다. 만료(생성 10분 뒤)는 저장하지 않고 읽을 때 판정한다.
  결정은 만료 전 `pending` 행에만 조건부 갱신으로 한 번 일어나고, 결정한 사용자를 `userId`에 남긴다. 만료가 24시간 지난
  행은 다음 요청 생성 때 지운다. 사용자를 지우면 그가 결정한 요청도 지워지고, 발급된 토큰이 지워지면 `tokenId`가 비워진다.
- 받기에서 `allowed`이면 한 transaction이 `UserToken`(`label` = 기기 이름, `deviceOs`, 승인 허용 기본값 켜짐, 만료 없음,
  `usageTrackingStartedAt` = 받은 시각)을 만들고 행을 `allowed`에서 `received`로 조건부 갱신한다. 경합에서 진 쪽은 `used`다.
  평문 토큰은 그 응답 하나에만 있다.

| 경로 | 인증 | 응답 |
| --- | --- | --- |
| `POST /api/connect` | 없음. 본문 `{ name, os }` | 201 `{ code, secret, expiresAt, interval: 2 }`(받기 비밀을 실으므로 `Cache-Control: no-store`). 400 본문·이름·OS 오류. 429 같은 클라이언트 키(`x-forwarded-for`의 첫 주소, 없으면 `x-real-ip`의 sha256)가 10분에 10건을 넘김 — `{ error, code: "RATE_LIMITED", retryAfterSec }`와 `Retry-After` |
| `POST /api/connect/receive` | 본문 `{ secret }` | 200 `{ state: "pending" \| "denied" \| "expired" \| "used" }` 또는 `{ state: "connected", token, device: { name, os } }`. 400 비밀 없음. 404 모르는 비밀(제한 없음 — 256비트 비밀은 추측할 수 없다). 429 `{ code: "SLOW_DOWN", retryAfterSec }`와 `Retry-After` — 같은 요청을 2초 안에 다시 폴링. 모든 응답에 `Cache-Control: no-store` |
| `GET /api/device` | `Authorization: Bearer <hu_>`(위임 자격이면 부모 토큰) | 200 `{ device: { name, os } }`(`deviceOs`가 없으면 `other`). 401 토큰 누락·형식 오류·미등록·폐기·만료. 404 `Device not found.`. 429 계정 10분 한도. 인증 직후 사용 기록을 남긴다 |

웹 `/connect`의 서버 Action(`features/connect-device`)은 코드 확인(`findConnectRequest`)과 Allow·Deny(`decideConnectRequest`)다.
둘 다 로그인 사용자의 연결 코드 제한(`limitConnectCode`, 범위 `connect-code`, 사용자당 10분 10회)을 먼저 소비하므로 틀린 코드도
횟수에 든다. 실패 사유는 `no-match`(맞는 대기 요청 없음, 이미 결정됨 포함)와 `expired`이고, 화면 문장은 `product-copy.md` §9를
따른다. 허용한 사용자가 발급될 토큰의 주인이다. 응답을 잃은 결정은 자동으로 다시 보내지 않는다.

플러그인 `plugin/bin/harness-connect.mjs`(런처 작업 `connect`: Windows `bin/harness.ps1 connect`, macOS 번들 `bin/harness connect`):

- 표준 출력은 상태를 담은 JSON 한 줄이다. 토큰은 표준 출력·표준 오류·명령줄 인자 어디에도 싣지 않는다. 서버의 오류 문장에
  `hu_`·`Bearer`나 방금 보낸 비밀이 있으면 HTTP 상태 문구로 바꾼다.
- `--check [--server <url>]`: 토큰이 없으면 `disconnected`·`missing`(종료 3). `GET /api/device`가 200이면
  `connected { device, server, source }`(0, `source`는 `store` 또는 `env`), 401이면 `disconnected`·`revoked`(3), 그 밖은 1이다.
  macOS·Linux에서 셸 설정 파일에 평문 `HARNESS_TOKEN=` 줄이 남아 있으면 연결 여부와 상관없이
  `plaintextLines`(파일과 줄 번호, 값은 싣지 않음)를 덧붙인다. 1단계에서 손으로 넣은 줄을 찾아 init 스킬이 브라우저 연결과
  그 줄 삭제를 권한다.
- `--start [--server <url>] [--no-browser]`: 요청을 만들고 대기 파일 `~/.stagekeeper/pending.json`(600)에 서버·비밀·코드·만료·간격을
  적은 뒤 브라우저를 열고 `waiting { url, code, expiresAt }`(0)을 낸다.
- `--wait [--timeout <초>]`: 대기 파일의 서버로 폴링한다. 기본 90초라 Claude Code의 기본 명령 시간(2분) 안에 끝난다. 만료
  시각이 지나면 한 번 더 묻고 서버 상태를 알린다. `connected`면 저장하고 대기 파일을 지운 뒤 `connected { device, profile,
  manualLine, plaintextLines, restart }`(0). 시간이 다 되면 `waiting`(2)이고 요청은 남는다. `denied`·`expired`·`used`·
  `unknown`(404)·`not-started`(대기 파일 없음)는 대기 파일을 지우고 4. 서버·네트워크 실패는 1이고 요청은 남아 다시 `--wait`할 수 있다.
- 결과를 잃은 뒤 다시 `--wait`하면 `used`다. 받은 뒤 저장이 실패해도 마찬가지로 그 토큰은 잃고 Connected devices에 행이 하나
  남는다. 소유자가 그 행을 해제하고 init을 다시 실행한다.

저장(`plugin/runtime/device-store.mjs`, 결정 12):

- macOS·Linux: `~/.stagekeeper/`(700) 아래 `env`(600)에 `export HARNESS_TOKEN='…'`와 `export HARNESS_SERVER='…'` 두 줄을 임시
  파일과 rename으로 쓴다. 셸 설정 파일에는 `[ -f "$HOME/.stagekeeper/env" ] && . "$HOME/.stagekeeper/env"` 한 줄만 넣는다.
  zsh는 `~/.zshrc`다. bash는 macOS에서 `~/.bash_profile`인데, 그 파일이 없고 `.bash_login`이나 `.profile`이 있으면 넣지 않는다.
  Linux bash는 `~/.bashrc`다. 그 밖의 셸은 고치지 않고 넣을 줄을 `manualLine`으로 돌려준다. 같은 줄이 이미 있고 그 뒤에
  평문 대입이 없으면 다시 넣지 않는다.
- `.zshrc`·`.zprofile`·`.zshenv`·`.bashrc`·`.bash_profile`·`.profile`에 남은 평문 `HARNESS_TOKEN=` 줄은 고치지 않고 파일과
  줄 번호로 알린다(`plaintextLines`). 불러오는 줄은 그 뒤에 들어가 새 값이 이긴다.
- Windows: 사용자 환경 변수 `HARNESS_TOKEN`·`HARNESS_SERVER`를 PowerShell `[Environment]::SetEnvironmentVariable(…, 'User')`로
  쓴다. 값은 표준 입력으로 넘기고 명령줄 인자에 싣지 않는다.
- 한 기기는 연결 하나를 저장한다. 다른 서버에 연결하면 그 연결로 바뀐다. 연결 전에 연 셸은 다시 열 때까지 옛
  `HARNESS_SERVER`를 가지고, 그 값이 저장된 서버보다 앞서므로 그 셸에서 띄운 클라이언트와 스크립트는 옛 서버를 쓴다.

해석(`plugin/runtime/connection.mjs`의 `resolveConnection`. init·watch·background·session·mcp-client·harness-connect가 쓴다):

- 서버는 `--server` → `HARNESS_SERVER` → 저장된 서버 → (Claude init만) 기존 `.mcp.json`의 `harness` 항목 → 기본값
  `https://stagekeeper.dev` 순이다. 기본값은 2026-09-22 제안서의 C11(서버 주소 기본값 금지)에 대한 승인된 예외다(결정 16).
  생성기는 지금처럼 저장소 파일에 서버 주소를 쓰지 않는다.
- 저장된 토큰은 해석된 서버가 저장된 서버와 같을 때(`serverUrl`로 정규화해 비교)만 쓴다. 토큰을 발급하지 않은 서버로는
  보내지 않는다. 그 밖에는 `HARNESS_TOKEN`을 쓰되, 그 값이 저장된 토큰과 같으면 저장된 연결로 보고 쓰지 않는다. 저장된
  토큰이 먼저이므로 프로세스 환경에 남은 폐기 토큰이 새로 저장한 토큰을 가리지 않는다.
- 상주 실행기의 위임 자식(`HARNESS_BINDING_TOKEN_HASH`가 있음)은 저장소를 읽지 않고 `HARNESS_TOKEN`의 위임 자격만 쓴다.
- Claude Code MCP 등록의 `${HARNESS_TOKEN}` 참조는 클라이언트 재시작 뒤 새 프로세스 환경에서 값을 받는다. Codex MCP 등록은
  환경 변수를 읽지 않는다. 등록의 `http_headers_helper`가 연결할 때마다 저장소에서 토큰을 읽고, 저장된 서버가 등록 주소와
  같을 때만 `Authorization` 헤더를 낸다(아래 클라이언트 등록 규칙). 그래서 기기 연결 전에 시작된 Codex 관리형 데몬도 다음
  세션부터 저장된 연결을 쓰고, 환경 변수로만 준 토큰은 Codex MCP에 쓰이지 않는다. 플러그인 스크립트는 재시작 전에도
  저장소에서 새 토큰을 읽는다.

남는 위험(결정 17): OS 격리나 OS 자격 저장소를 쓰지 않는다. 같은 사용자의 프로세스는 저장 파일, 레지스트리
(`HKCU\Environment`), 그 값을 받은 프로세스의 환경(macOS `ps -E`, Linux `/proc/<pid>/environ`)에서 실제 `hu_`를 읽을 수 있다.
상주 실행기는 자식 환경에 실제 토큰을 넣지 않는 데까지만 보장한다. 승인 허용이 새 기기에서 켜진 채 시작하므로, 사람이 없는
환경을 연결하면 그 기기가 승인할 수 있다. 그런 기기는 웹에서 스위치를 끈다.

## 템플릿 다운로드 — `GET /api/templates`

이 절의 legacy 본문과 함께 [버전 설치 계약](./template-releases.md)을 적용한다.
versioned 응답은 templateRelease와 templateContract를 포함하고 새 플러그인은
명시적인 templateProtocol을 보낸다.

`/harness:init`은 `Authorization: Bearer <토큰>`과 `lang` 쿼리(생략 시 `en`)로 템플릿을 요청한다.
서버는 토큰 인증 → **프로젝트 확정** → 프로젝트 접근 확인 → 단기 요청 제한 → 언어별 템플릿 조회 순으로 처리한다.
인증이나 접근 확인에 실패하면 템플릿을 조회하지 않는다.

**`hu_`만 받는다.** 토큰은 사람에게만 묶이므로 `?project=<slug>`가 **필수**이고, 서버는
호출마다 그 슬러그가 호출자 소유인지 확인한다(`ownerUserId` 일치). 퇴역한 `hs_`·`ho_`는 형식 오류와 같은 401이다.

| 상태 | 의미 |
| --- | --- |
| `200` | `{ templates, entitlement: { plan, agents } }`. 에이전트는 스텁, 보고 에이전트·런북은 플랜에 맞춰 제공 |
| `401` | 토큰 누락·형식 오류(퇴역한 `hs_`·`ho_` 포함)·미등록·폐기, 부모가 폐기·만료된 위임 자격. **`?project=`가 없으면 여기다** — `project required: send harness.json project.slug as project on every request. If the slug is missing, recover it with /harness:init; if it is already set, update the harness plugin or include project in the MCP call.` |
| `403` | 인증은 성공했지만 프로젝트가 해제되었거나 선택되지 않았거나 소유권이 불완전함. 응답의 `error`에 사유 보존. **`hu_`가 남의 슬러그를 가리키면 `not the owner of this project`** — 없는 슬러그도 같은 문장이다 |
| `404` | 요청한 언어의 템플릿이 없음 |
| `429` | 계정 또는 프로젝트의 10분 요청 한도 도달. `{ error, code: "RATE_LIMITED", retryAfterSec }`와 `Retry-After` 정수 초 |

401/403/404는 `{ error: string }`이고, 429는 위 제한 metadata를 포함한다. 만료 토큰도 폐기 토큰과 같은 401이다. MCP 도구의 `isError` 응답과 별개의 HTTP 계약이다.

## 프로젝트 정체 — `GET /api/project`

`/harness:init`이 `harness.json` 초안의 `project` 블록을 채울 때 `Authorization: Bearer <사용자 토큰>`으로
요청한다. 서버는 토큰 인증 → 프로젝트 접근 확인 → 단기 요청 제한 → 정체 조회 순으로 처리한다. 인증이나 접근 확인에
실패하면 프로젝트를 조회하지 않는다.

`hu_`는 `?project=<slug>`로 "이 프로젝트를 확인해 달라"를 묻는다. 쿼리 인자 없이 "이 토큰은 어느 프로젝트냐"를
묻던 `hs_` 경로는 없어졌다. 첫 연결에는 `harness.json`이 없어 슬러그도 없다 — 그 경로는 `git remote` 기반
등록(`POST /api/projects`)이 채운다.

**예전에 여기 있던 보안 속성은 의도적으로 제거됐다.** `projectId`가 토큰에서만 나오던 동안에는
다른 프로젝트를 가리킬 **입력 자체가 없었다**. 이제 입력이 있고, 그 자리를 호출마다의 `ownerUserId`
일치 검사가 대신한다 — 구조적 불가능에서 검사로 내려온 것이다(`gate_approve`도 같은 판정을 쓴다).

| 상태 | 의미 |
| --- | --- |
| `200` | `{ project: { owner, repo, branch, name, slug } }`. `slug`는 `harness.json`의 `project.slug`가 되어 이후 `hu_` 호출이 프로젝트를 지목하는 데 쓴다. **`language`는 담지 않는다** — 그 값을 `harness.json`으로 옮기면 템플릿 요청이 없는 언어를 물어 404가 된다 |
| `401` | 토큰 누락·형식 오류(퇴역한 `hs_`·`ho_` 포함)·미등록·폐기, 부모가 폐기·만료된 위임 자격. **`?project=`가 없으면 여기다**(`project required: …`) |
| `403` | 인증은 성공했지만 프로젝트가 해제되었거나 선택되지 않았거나 소유권이 불완전함. 응답의 `error`에 사유 보존 |

언어에 매이지 않으므로 `404`가 없다. 구버전 서버에는 이 경로 자체가 없어 플러그인이 404를 받고,
그때는 사용자에게 `owner`·`repo`·`branch`를 물어 진행한다. 위 4xx 응답은 `{ error: string }`이다.

## 프로젝트 사용 상태

`project_get`은 기존 repository owner 키를 보존하고 `available: true` 또는 `available: false, reason`을
추가한다. ownerUserId/repoOwner/선택·sync 시각은 공개 body에 노출하지 않는다. 소유권 무결성 오류라면
프로젝트 상세 없이 error만 응답한다. selected-out에서 나머지 13개 agent 도구는 domain query 전에 거부한다.

공통 사유: `This project is not selected for use. Open Stagekeeper → Projects and choose “Use this project”.`
토큰 인증은 유지하며 다른 도구나 templates/runbook 접근으로 우회할 수 없다.
연결 해제는 별도 상태다. 유효한 hu_로 자기 프로젝트를 지정해도 `project_get`을 포함한 agent 15개와
승인 서버 `gate_approve`가 domain 호출 전에 `{ error }`만 반환한다. 정확한 사유는
`This repository is disconnected. Open Stagekeeper → Projects and choose Reconnect repository.`다.
인증 → 호출자 프로젝트 범위 → 접근 상태 → domain 순서를 유지한다. 연결 해제는 토큰을 폐기하지 않는다. 폐기·만료된
토큰은 일반 401이며 해제 사유나 repository 정보를 노출하지 않는다. hu_의 소유 범위 조회에서 해제된 행을 숨기지 않는다.
`project_sync` 성공은 Workspace/language/lastSyncedAt을 같은 transaction에 저장한다. 거부·실패는 모두 불변이다.
`POST /api/runbook`은 같은 access와 단기 요청 제한 이후 12자리 소문자 hex version을 검사한다. 실패 상태는 401/403/400/429,
성공 body는 `{ ok: true }`다. 이 요청은 lastSyncedAt을 변경하지 않는다. 이 경로에는 쿼리 문자열이 없으므로
`hu_`는 프로젝트를 **본문**으로 준다(`{ version, project }`) — 없으면 401(`project required: …`)이다.

## 저장소 등록·연결 전이

`POST /api/projects`는 hu_ 인증과 동일 소유자 repository의 대소문자 비교를 transaction 안에서 수행한다.
실행기 위임 자격은 403 `A runner credential cannot register a project.`로 거부한다.
연결된 기존 repo는 저장된 실제 slug를 반환하고 새 행이나 토큰을 만들지 않는다. 해제된 기존 repo는
409 `{ error: <해제 사유>, reconnectPath: "/p/<실제 slug>" }`로 웹 재연결을 안내한다. cap·무결성 등
다른 도메인 실패는 `{ error }`만 반환한다. 등록은 인증 후 계정 단기 한도만 집계하고, 429는 제한 metadata와 Retry-After를 포함한다. 중복 repo가 2개 이상이면 임의로 하나를 골라 URL을 노출하지 않는다.
새 등록 한도는 연결된 개수다. 다운그레이드로 초과한 연결 기록은 보존한다.

disconnect/reconnect는 bearer REST/MCP가 아니라 requireUser로 인증한 웹 Server Action 두 개다.
입력은 targetProjectId와 expectedVersion이며 userId는 세션에서만 얻는다. 최신 버전의 반복은 no-op,
오래된 버전은 no-op 전에 stale이다. 서버 스위치가 꺼져도 기존 해제 상태의 접근 차단은 유지한다.
웹 상세 7개 GET과 History는 소유자의 보존 기록 조회 경로다. 전체 계약은
[repository-disconnection.md](./repository-disconnection.md)를 따른다.

플러그인 0.3.6은 응답의 실제 사유와 소유자 reconnectPath를 보존한다. 401/403/409를 offline이나 404
호환 경로로 우회하지 않는다. templates 거부는 파일 생성 전에 중단하고, 이미 허용된 파일 생성 뒤
runbook 거부는 생성 파일을 보존하되 후속 MCP 등록·sync·성공 보고를 중단하도록 경고한다.

## MCP 도구 계약 — 에이전트 서버

서버 이름 `harness`. Claude Code에서 보이는 이름은 `mcp__harness__<tool>`. 도구명은 밑줄(점 금지 — 클라이언트 정규화 회피).

**프로젝트는 토큰이 아니라 인자에서 온다.** 아래 15개 도구 전부가 입력 `project`(슬러그)를 받고, 이 값은 매 호출
**필수**다 — 없으면 `project required: send harness.json project.slug as project on every request. If the slug is missing, recover it with /harness:init; if it is already set, update the harness plugin or include project in the MCP call.`,
호출자 소유가 아니면 `not the owner of this project`로 거부한다(없는 슬러그도 같은 문장이다).
판정은 `src/server/mcp/tools.ts`의 `scope()` 한 곳이다. 두 MCP 엔드포인트는 같은 검증기(`verifyUserToken`)로 `hu_`를 받는다.

클라이언트의 프로젝트 출처는 현재 checkout의 `harness.json.project.slug`다. init 생성기는 템플릿 쿼리와
런북 보고 본문에 이를 전달하며, `hu_`에 slug가 없으면 네트워크·파일 쓰기 전에 중단한다. init 스킬의
`project_get`·`project_sync`도 같은 값을 보낸다. 런북의 메인 루프가 파일에서 읽고 에이전트 briefing에
전달한다. 파일 도구가 없는 PM도 첫 `agent_next`부터 이를 사용할 수 있어야 한다. 모든 에이전트는
첫 호출·재개·outcome·보고에 같은 `project`를 넣는다. slug를 생략하는 호환 경로는 없다.
승인 서버 `gate_approve`도 같은 `project`를 받는다(아래 승인 서버 절).

MCP의 공통 `project` 필드 설명은 매 호출 필수라는 점과 설정 출처를 명시한다. 스키마의 `optional`은
누락을 SDK 스키마 오류 대신 `project required` 안내로 돌려주며 요구사항을 완화하지 않는다.

이 경계의 회귀 검사는 `src/server/rest/harness-init.test.ts`다. 실제 CLI를 로컬 HTTP 서버와 연결하고
`makeTemplatesFor`·`makeRecordRunbook`의 실제 인증·스코프 코드를 실행한다. DB IO만 대체하며
`npm run test:server:colocated`를 통해 CI에서 검사한다. 토큰 하나로 두 checkout을 연결하는 경우, 플랜별 첫 생성·재실행,
slug 누락, 퇴역한 `hs_`·`ho_` 거부, dry-run 무쓰기, 타 프로젝트 거부를 포함한다. private 템플릿 검사는
`HARNESS_RELEASE_SOURCE=<private checkout> HARNESS_RELEASE_COMMIT=<full SHA> npm run test:template-release`로
실제 원본의 파싱·렌더와 양 client·모든 plan의 HTTP 설치를 검증한다. 기존 private repo의
`test:templates` suite는 그 repo 자체의 경로·lock v1 계약을 정비한 후 별도로 실행한다.

플러그인과 템플릿은 별도 배포 단위다. versioned 서버는 명시적인 import와 CAS 활성화를
사용하며 기존 seed는 DB writer 장벽 이후 거부한다. init은 lock v2의 client별 ready가
확정될 때만 후속 MCP 등록·sync로 진행한다. 자세한 보존·복구·배포 경계는
[template-releases.md](./template-releases.md)를 따른다.

실제 보호 요청은 계정 1,200회·프로젝트 300회/10분으로 제한한다. 각 subject의 첫 허용 요청이
구간을 시작한다. 15개 agent 도구·승인 서버 `gate_approve`·다섯 REST 경로에 인증/소유 범위/공통
접근·승인 허용·플랜 판정 뒤 한 번 적용한다. 등록과 실행기 위임 자격 발급은 계정만 센다. SDK schema 거부·초기화·목록·
접근 거부는 제외하고 이후 도메인 실패는 센다. selected-out의 허용된 `project_get`도 센다.
DB의 account → project 잠금 아래 함께 증가하며 거부 시 생성/reset/증가를 모두 rollback한다.
REST 429는 `{error, code:"RATE_LIMITED", retryAfterSec}`와 `Retry-After`를 반환하고 MCP는 같은
JSON을 `isError:true`의 text content에 담는다. init은 자동 재시도하지 않는다. runbook 보고 429는
이미 생성한 파일을 보존하고 대기 안내와 exit 1을 반환한다. 기존 runbook 401/403은 exit 0을 유지한다.

제품 사용량은 별도로 소유 계정 전체의 **새 AgentRun**을 첫 커밋부터 5시간 동안 센다.
Free 20회·Pro 100회·Max 무제한이며 Max도 저장 counter를 유지한다. User 잠금과 생성 transaction
안에서 DB UTC 시각을 읽고 counter·anchor·run을 함께 저장한다. 기존 run 재개·완료는 소진 후에도
가능하다. rollback은 집계되지 않고 커밋 뒤 실패·종료·삭제는 환급하지 않는다. 만료된 구간은 읽기에서
0%로 해석하고 다음 신규 run에서 다시 시작한다. `/settings/usage`는 plan과 퍼센트, 현재 구간의
종료 시각을 같은 snapshot으로 읽는다. 초기화 시각은 사용 구간이 있을 때만 표시한다.
`/billing`은 계정 사용량을 조회하지 않는다.
`USAGE_LIMIT_REACHED`에는 `resetAt`을 전달하며 30일 History 조회 정책은 그대로 유지한다.

hu_는 선택적 `expiresAt`이 null이면 무기한이고 `at >= expiresAt`이면 인증 거부한다. 실행기 위임 자격은 24시간 뒤 만료되고,
부모 토큰의 폐기·만료도 거부 사유다.
credential 조회 뒤 한 번 캡처한 `at`을 유효성 판정과 awaited lastUsed recorder에 함께 쓴다.
MCP `AuthInfo.expiresAt`의 초 단위 재검사는 사용하지 않는다. 다음 HTTP 요청은 다시 인증한다.
이름 변경은 label만 수정한다.

| 도구 | 입력 | 효과 | 누가 | Phase |
| --- | --- | --- | --- | --- |
| `project_get` | `{project?}` | 프로젝트·roster·워크스페이스 | 전부 | 1 |
| `project_sync` | `{workspaces[], language?, project?}` (= `harness.json`의 `workspaces`·`language`) | 워크스페이스 upsert(roster 갱신) · `Project.language` 갱신(`agent_next`가 단계를 찾는 언어) | init 스킬 | 1 · 4 |
| `backlog_list` | `{includeRemoved?, project?}` | 백로그 항목 + 최신 보드 status | pm·dev·doc-auditor·feature-scout | 1 |
| `backlog_add` | `{runId, title, area, source, type, project?}` | 서버가 ITEM-NN 발급. 열린 feature-scout run만, run당 누적 3건·플랜의 live 상한. 반환 `{key}` | feature-scout | 1 |
| `backlog_get` | `{key, project?}` | 항목 1건(`source` 전문) | dev·impl-verifier·qa-verifier | 1 |
| `board_list` | `{open?, project?}` | 항목별 **최신** 보드 행 | pm·dev·main-loop·plan-verifier | 1 |
| `board_get` | `{key, project?, qaSubmission?}` | 최신 보드 행 + 전이 이벤트 + 보고. 이벤트에 `channel` 포함(사람 행: web \| session, 나머지 null). `qaSubmission:{agentRunId, entry:{runId, entryId, slotId:"qa"}}`가 있으면 제출·종료 상태 `{qaSubmission:{state}}`만 읽는다. [QA 조회 계약](./qa-verifier.md#보고서-재전송과-제출-상태) | dev·plan-verifier·impl-verifier·qa-verifier·main-loop | 1 |
| `board_propose` | `{key, agent, reason, project?}` | `proposed` 행 생성. **거부**: 미결 ≥ 2, agent가 roster 밖, reason > 150자, 이미 미결인 key, 최신 행이 `on_hold`인 key | pm | 1 |
| `board_transition` | `{key, to, result?, project?}` | 에이전트는 planning·in_review·implementing에서 on_hold만 요청한다(§ `transitions.mjs`). in_review의 보류는 메인 루프가 계획 검증 정지 규칙을 적용할 때만 쓴다. `result` ≤ 150, 누적. `in_review`는 `plan_submit`으로 전이하며 `done`은 구현 구간 완료 증거를 확인한 pipeline이 기록한다 | dev · main loop | 1 |
| `plan_submit` | `{key, path, commit, type?, project?}` | 계획서 위치 기록 — **`planning`·`in_review`에서만**. 검증 라운드가 계획서를 고치면 재호출해 승인 대상 커밋을 갱신한다. **게이트②가 승인하는 것은 이 커밋이다** — 소유자 편집도 커밋·재제출로 기록에 올린다 | dev·main-loop | 1 |
| `report_submit` | `{key, actor, path, commit, runId?, qa?, project?}` | 행위자 기록 위치 — **`in_review`·`implementing`·`done`에서만**(검증 라운드·구현 보고·인수 기록). `main-loop`의 보고는 `in_review`와 `done`에서만 받는다 — `validation_record`가 항목을 넘긴 뒤 `implementing`에서는 거부한다. `done`에서 `main-loop`의 보고가 **인수 기록**이다 — 서버가 그 시각을 `BoardItem.acceptedAt`에 적는다. `qa`는 현재 열린 QA 역할의 구조화 보고이며 같은 보고의 재전송은 원본을 반환한다 | dev·impl-verifier·qa-verifier·main-loop | 1 |
| `acceptance_fail` | `{key, checks, note, path?, commit?, project?}` | 최신 done·미인수·열린 accept 노드에 실패 조건 1–5(각각 한 번)와 150자 이하 note를 기록한다. path/commit은 함께 선택 입력. Failure는 Report와 별개이며 같은 상태 이벤트 `acceptance-failed`를 남긴다. 중복 실패는 거부하고 cursor·acceptedAt·backlog는 보존한다 | main-loop | 1 |
| `validation_record` | `{key, text, verifierRunId?, project?}` | `validation` — **`in_review`일 때만**. 되돌리기 시 서버가 지움. **마지막 `plan_submit` 뒤에 `plan-verifier`의 `verify` ok 원장이 없으면 거부**(`no plan-verifier pass recorded after the last plan_submit — …`) | main-loop | 1 |
| `agent_next` | `{agent, key?, outcome?, note?, entry?, agentRunId?, stepId?, receipt?, project?}` | 에이전트 템플릿의 **다음 단계 하나**(`{step, instruction, finish, receipt:{runId,revision,stepId}, done:false}` / `{done:true}`). 단계 본문은 이 도구로만 나간다 — 파일(`.claude/agents/*.md`)은 스텁이다. 모든 단계 응답의 `finish`에는 결과를 `agent_next`로 보내고 `done:true`까지 따른 뒤에 보고하라는 서버의 한 문장([제품 문구](../conventions/product-copy.md) 13절)이 들어간다. 결과를 보내지 않고 돌아간 역할의 단계는 보드에 남지 않기 때문이다. `instruction`은 run의 템플릿 릴리스에 고정된 내용이라 서버가 덧붙이지 않는다. **새 run은 `requires`가 맞는 첫 단계로 열린다**(실패 분기 전용 단계는 진입 후보가 아니다) — 그래서 보드 상태로 갈리는 에이전트도 스스로 분기하는 단계를 둘 필요가 없다. 열리는 단계가 하나도 없으면 run을 만들지 않고 거부한다. 보드 상태가 단계의 `requires`와 다르면 **거부**하며 그 단계를 여는 상태를 말한다(``not open: step `implement` opens when the item is `implementing` (now `proposed`)``). `key`가 있으면 그 항목에 배정된 에이전트만 부를 수 있다(``item FEAT-1 belongs to `api-dev`, not `web-dev```). 플랜 밖 에이전트·선택되지 않은 프로젝트도 거부. **`outcome: "handoff"`는 커밋 핸드오프다** — 원장(`AgentRunStep`)에 남기고 같은 단계를 돌려준다(전진·분기·거부 카운트 없음). 재개는 outcome 없는 호출 | 전부 | 4 |
| `pipeline_next` | `{key?, runbook?, project?}` | `key` 있음: 그 항목의 다음 일 하나(`PipelineNext`). 없음: `{head, items}` — `head`는 후보가 없으면 feature-scout, 있으면 pm 디스패치 차례인지(`{action:"dispatch", agent:"pm"|"feature-scout", hint}` 또는 `{action:"none", reason}`), `items`는 열린 항목 각각의 답. 답은 `dispatch` · `wait`(`gate`·`handoff`·`cap`·`acceptance`·`impl-verify`·`qa`·`hold`) · `accept` · `done` 종류다. 보류(`on_hold`) 항목의 key 답은 노드와 상관없이 `{action:"wait", on:"hold", reason}`이고 `reason`은 `on hold — only the owner resumes it, on the web`이다. key 없는 개요의 `items`에는 보류 항목이 실리지 않는다. 연결된 공유 레시피가 회수된 것처럼 한 항목의 다음 단계를 거부하면 개요는 그 항목만 빼고 나머지와 `head`를 돌려준다. 거부 이유는 그 키로 부르면 나온다. 읽기 도구이지만 `doc-audit`·`scout` 완료는 보드 쓰기를 지나지 않으므로 이 호출이 지연 전진을 한다. `runbook`(12자리 소문자 hex)이 있으면 key 없는 개요의 `runbook` 필드는 그 판이 현재 템플릿과 다를 때만 실린다. 없거나 모양이 틀리면 마지막 init이 보고한 판(`Project.runbookVersion`)으로 판정한다. 넘겨받은 판은 저장하지 않는다 | main-loop · harness-watch | 2 |
| `command_next` / `command_ack` / `command_done` | — / `{id}` / `{id, summary}` | 명령 원장 멱등 소비 | routine (Phase 3) | 3 |
| `release_list` / `release_close` | — / `{id, outcome, evidence}` | 배포 확인 원장 | release-verify (Phase 3) | 3 |

검증자가 결과를 반환하면 메인 루프는 같은 키로 `pipeline_next`를 다시 읽는다. 검토 중인 계획의 응답에는 `planVerification.planCommit`과 상태가 있다. `review`에서 독립 검토를 시작하고, `resume`에서는 기존 검증자의 `verifierRunId`와 현재 단계를 확인해 같은 세션에서 남은 `agent_next` 영수증을 끝낸다. `recorded`에서는 독립 검증자의 최종 보고가 깨끗하고 계획 커밋과 실행 ID가 일치할 때만 그 ID로 `validation_record`를 호출한다. 서버는 쓰기 트랜잭션에서 해당 실행의 종료와 현재 제출에 대한 증거를 다시 확인한다. 기존 `key`·`text` 호출에는 마지막 계획 제출 뒤의 `verify/ok` 조건이 적용된다.

**에이전트 서버에 등록되지 않은 것:** 게이트 승인(그래프의 어느 게이트든 — 승인 서버 `harness_owner`의 `gate_approve`에만 있다), 그래프 편집(웹 전용), 되돌리기, 보류(사람), 폐기, 재개, 재열기(`done→…`), 백로그 편집·삭제, 명령 생성, 토큰 발급. 게이트 승인을 뺀 나머지는 승인 서버에도 없다 — 웹 전용이다.

## 로컬 세션 감시 — `/harness:watch`

실행 주체는 사용자가 연 Claude Code 메인 대화다. 플러그인 CLI는 시작할 때 `project_get`으로
owner/repo(대소문자 정규화)·설정 slug·available:true를 확인하고, 이후 key 없는
`pipeline_next`만 폴링한다. 총 46자 hu_만 허용하며 퇴역한 hs_·ho_는 `invalid-token`으로 거부한다. project.slug가
없으면 `missing-project`로 시작하지 않고, slug를 모든 요청에 전달한다. 서버와 토큰은 위 "기기 연결" 절의
해석 순서를 따르고(기본 서버 `https://stagekeeper.dev`), dotenv fallback·redirect 추적은 없다. 서버 도구 집합·인증·사용 기록은 감시 구현에서 바꾸지 않는다. 관리형 감시는
plugin 0.5.13부터 아래 "실행기 lease" 절의 REST 경로로 lease·생존·정지를 보고하며, 그 경로만
`Runner` 행과 `Project.runnerPausedAt`을 쓴다.

checkout CLAUDE.md의 init 관리 runbook start/end marker 사이에서만 12자리 소문자 hex 판을
읽는다. 같은 선언/인자 값의 반복은 허용하고 다른 판·손상된 선언·marker 누락/역순/중복은
네트워크와 상태 쓰기 전에 거부한다. 판 없는 legacy는 runbook을 생략하고 서버 stale 경고를
보존한다. 생성 파일을 해시하거나 private 템플릿·init을 수정하지 않는다.

폴링은 모델을 부르지 않지만 overview 조립·인증과 기존 지연 전진을 실행할 수 있다. 실패/취소
응답도 서버 쓰기 완료 가능성이 있으므로 rollback이나 zero-write를 주장하지 않는다.
work/idle 통지 이후 세션은 저장된 정책과 현재 소유권을 확인하며 work에는 fresh overview를
다시 읽는다. propose:no는 head만 제외하고 항목의 feature-scout 슬롯은 유지한다. 각 새 행동과
재무장 전에 소유권을 확인하고 fresh hint/format/entry 및 AgentRun receipt를 그대로 사용한다.
한 항목의 gate/handoff/cap/acceptance/impl-verify/qa 대기가 다른 ready 항목을 가리지 않는다. 감시가 gate를 자동으로 열거나
push하지 않으며 commit:no의 acceptance/report는 소유자의 실제 commit·명시적 재개를 기다린다.

상태는 realpath로 확인한 공통 Git 디렉터리의 harness/에 있다. mkdir guard로 짧은 동기 파일
구간을 직렬화하고 정책을 먼저·잠금을 commit 지점으로 원자 교체한다.
foreground와 resident 조회도 같은 guard 안에서 두 파일을 함께 읽는다.
resident lifecycle 조회는 비동기로 guard 해제를 기다리며 부분 저장을 손상으로 오인하지 않는다.
실제 손상과 abandoned guard의 거부는 유지한다. session/poller nonce를
응답 뒤·cleanup 때에도 다시 확인하여 이전 응답이 새 소유자를 덮어쓰지 못한다. 각 session의
poller는 하나이며 자동 판단은 ESRCH만 죽음 증거로 쓴다. 상주 실행기의 `--release`·`held` 판단만 아래
상주 실행기 절의 등록 시각 비교를 더한다. work/idle은 session을 보존하고 poller만 해제한다.
stop은 root/session만으로 자기 상태를 해제하며 config/token/server 부재에도 실행할 수 있다.
손상 상태·abandoned guard는 force도 우회하지 않는다. 12시간 만료도 owner 확인 후 force가 필요하다.
로컬 잠금은 다른 clone/기기·수동 세션을 잠그거나 이미 실행된 agent/in-flight 요청을 취소하지 않는다.
다른 clone/기기 사이의 중복은 서버의 실행기 lease가 막는다(아래 절). 수동 세션과 옛 플러그인 판의
감시는 lease에 참여하지 않으므로 막지 못한다.

기본 interval=60초, deadline=110분, request timeout=20초, body 한도=1MiB다. lease가 있으면 사이클 간격과
paused 대기는 beat 응답의 `nextBeatIn`을 따르고, 응답에 없으면 interval이다. fetch/body/sleep/guard
대기는 deadline에 묶이며 최대 1초마다 로컬 소유권을 확인한다. 5연속 전송 실패는 error; 정상
overview가 실패 수를 초기화한다. 같은 비어 있지 않은 작업 집합의 세 번째 work 반환은 stuck이고
빈 관측·작업 identity 변화는 반복 수를 초기화한다. check/HTTP 재시도는 작업 반복 수가 아니다.
이 지표는 AgentRun 내부 진전 watchdog이 아니다.

실제 메인 대화의 완료 통지·재무장, 설치된 skill/CLI/lib 본문과 장시간 latency/비용/권한 창은
[검증 보고서](../test-reports/active/2026-10-02-local-watch-executor.md)에서 자동 시험과 별도로 인수한다.

증거 제출 3종(`plan_submit`·`report_submit`·`validation_record`)은 모두 same-status
`TransitionEvent`(note `plan`·`report`·`validation`, actorId = 호출 토큰)를 남긴다 —
원장 = 감사 로그(불변식 8). `TransitionEvent.channel`은 사람 행에만 `web` | `session`이 실린다(에이전트 행은
null). 클린 사이클의 원장은 정확히 9건이다(제안 · 게이트① · `plan` · `in_review` · `validation` · 게이트② · `report` · `done` · 인수 `report`). `agent_next`의 원장은 따로다 —
`AgentRun`(에이전트·항목별 커서)과 `AgentRunStep`(범위가 확인된 outcome의 수락·거절 감사 기록)이며
`TransitionEvent`에는 남기지 않는다.

## 실행기 lease — `POST /api/runner`

실행기(runner)는 파이프라인 일을 자동으로 이어 가는 로컬 프로세스다. 관리형 `/harness:watch`
(mode `session`)와, plugin 0.5.14부터 창 없는 상주 실행기 `/harness:background`(mode `resident`, Pro 이상)가 쓴다.
서버는 프로젝트마다 lease 하나를 `Runner` 행으로 둔다. MCP 도구가 아니라서 에이전트 모델의 도구 목록에 없다.
결정과 근거는 `docs/proposals/completed/2026-10-21-runner-status-and-background-runner.md`.

- 인증·범위: 다른 REST 경로와 같다(hu_ + 본문 `project`). 실행기 위임 자격도 받으며 lease의 `tokenId`는 부모 토큰 id다. 선택되지 않았거나 연결이
  끊긴 프로젝트는 403과 사유다. 프로젝트 300회/10분 구간에 함께 센다.
- 본문: `{op, session, project?, client?}`와 op별 필드. `session`은 로컬 잠금의 UUID다.
  client 생략만 claude이며 null·빈 값·unknown은 거부한다.
  - `start`: `mode`(session|resident), `host`(1–64자), `branch?`·`permission?`(auto|allowlist|scoped, resident 필수), `autostart?`, `takeover?`. Codex는 resident/scoped와 명시적 autostart:false만 허용한다.
  - `beat`: `state?`(idle|working|waiting, 없으면 유지), `waitReason?`(dirty|branch, waiting일 때만 그리고 반드시), `lastResult?`(150자), `lastLog?`(경로 구분자 없는 파일 이름, 100자)
  - `stop`: `reason`(owner|stuck|error|plan)
  - `autostart`: `state`(on|off|refused), `host`(1–64자), `branch?`(on·refused 필수), `code?`(refused일 때만 그리고 반드시:
    dirty|autostart-branch|detached|push-url|checkout-in-use|other). `session`은 이 보고를 위해 CLI가 새로 만든 UUID다.
  - 그 밖의 본문(모르는 키 포함)은 400 `Invalid runner request.`
- 응답: 성공은 `{ok:true, paused}`(beat는 `stop:"plan"`을 더할 수 있다). beat는 다음 신호까지의 초 `nextBeatIn`을 싣는다.
  working이면 60이고, 아니면 `idleSince`부터 지난 시간에 따라 10분 미만 60, 2시간 미만 900, 그 뒤 1800이다(`idleInterval`).
  클라이언트는 60~3600초로 잘라 쓰고, 값이 없으면(옛 서버) 자기 interval을 쓴다. 옛 클라이언트는 이 필드를 무시한다. Codex start/beat는
  `binding:{session,client:"codex",mode:"resident",permission:"scoped"}`를 함께 돌려준다.
  409 `RUNNER_BUSY`는 `holder:{client, mode, host, seenAt}`를,
  409 `RUNNER_REPLACED`와 403 `PLAN_REQUIRED`는 코드를 싣는다. 문장은 product-copy §12.
- 잠금과 시계: 모든 op는 한 트랜잭션(READ COMMITTED)에서 User → Project `FOR UPDATE`를 잡은 뒤 접근·플랜·
  `Runner` 행을 읽는다. 시각은 DB 시계(`clock_timestamp()`)다.
- 생존(`packages/app-core/execution/runner-status.mjs`, 웹 배너와 같은 함수): stopped가 아니고 마지막 신호 뒤 3분 안이면 lease를 잡고 있다.
  working이 아니고 `idleSince`가 있으면 마지막 신호에 내려준 간격에 2분을 더한 시각까지다(3분보다 짧아지지 않는다).
  session·working만 신호와 프로젝트의 마지막 에이전트 활동(`AgentRun.openedAt`·`AgentRunStep.at`) 중 늦은 쪽 뒤 60분이다.
  응답 없는 행과 stopped 행은 새 start가 확인 없이 덮어쓰고, 살아 있는 행은 `takeover:true`로만 넘겨받는다.
- 재전송: 같은 client/session의 start는 성공(seenAt만 갱신)이고 beat는 멱등, 행이 없는 stop은 성공이다. Codex start는
  stopped 상태나 host/branch/mode/permission 변경을 거부한다. client 불일치도 RUNNER_REPLACED다. 행이 없거나 다른
  session이거나 stopped인 행에 대한 beat와 다른 session의 stop은 `RUNNER_REPLACED`다.
- 상태가 그대로이고 seenAt이 30초 안이면 beat는 쓰지 않는다. 다만 대기 시간이 감속 단계를 넘긴 beat는 쓴다.
  생존 판정이 저장된 seenAt으로 간격을 다시 계산하므로, 쓰지 않으면 실행기가 받은 간격보다 짧은 마감이 남는다.
- 대기 시각(`Runner.idleSince`, 마이그레이션 `20261106000000_runner_idle_since`): idle·waiting beat는 행이 working이었거나
  값이 비어 있으면 DB 시각을 넣고, 아니면 그대로 둔다. working beat는 비우고, 상태 없는 beat는 그대로 두며, 새 세션의 start는 비운다.
- 정지: owner는 행을 지운다. 다만 자동 시작이 켜진 resident 행은 `state=stopped`·`stopReason=owner`로 남긴다.
  배너가 "다음 로그온에 다시 시작한다"를 보이고 Pause를 두므로, 소유자가 로그온 전에 일시 정지할 수 있다.
  DB 검사(`Runner_stop_check`, 마이그레이션 `20261022000000_runner_signin_stop`)는 `owner`·`signin`을 `autostart`인
  resident 행에만 허용한다.
  stuck·error·plan은 `state=stopped`로 남아 배너가 이유를 보이고, 다음 start가 덮어쓴다.
- 자동 시작 보고(`autostart`): 로그온 작업이 실행기를 띄우지 못한 이유를 웹에 남긴다. 알림을 놓쳐도 배너에 남는다.
  Codex 요청은 거부하며 Claude 요청도 기존 Codex 행은 상태·host·생존과 무관하게 그대로 둔다.
  - on: 행이 없으면 `stopped`·`owner`·`autostart:true` 행을 만든다. 같은 PC의 resident 행이 있으면 `autostart`만 켠다.
    다른 행은 그대로 둔다.
  - refused: 살아 있는 행이 있으면 덮어쓰지 않는다(같은 PC면 `autostart`만 켠다). 없거나 stopped·응답 없는 행이면
    `stopped`·`stopReason=signin`·`lastResult=<code>` 행으로 바꾼다. 배너는 code를 고정 문구로 바꾸고, 모르는 값은 other다.
  - off: 같은 PC의 행만 본다. owner·signin으로 멈춘 행은 지우고, 그 밖의 행은 `autostart`를 끈다.
  - on·refused는 플랜이 `residentRunner`가 아니면 `PLAN_REQUIRED`이고 아무것도 쓰지 않는다. off는 플랜과 무관하다.
- 일시 정지: `Project.runnerPausedAt`. 웹 Action(`requireProjectWrite`)만 바꾸며 멱등이다. 실행기는 응답의
  `paused`를 보고 새 일을 시작하지 않는다. 진행 중인 역할은 끝까지 둔다.
- 플랜: resident start는 `residentRunner`(Pro·Max)가 아니면 `PLAN_REQUIRED`다. resident beat는 거절하지 않고
  `stop:"plan"`을 돌려준다. session은 플랜과 무관하다.
- CLI(plugin 0.5.13): 관리형 start는 로컬 잠금 뒤 lease를 잡고 결과를 잠금의 `runnerLease`(boolean)에 남긴다.
  BUSY면 잠금을 지우고 `busy` 이벤트를 낸다. 404면 `runnerLease:false`로 로컬 잠금만으로 돈다. poll은 beat(idle)
  뒤 `pipeline_next`를 부르고, paused면 `pipeline_next`를 부르지 않으며 반복 수도 바꾸지 않는다. work를 내기 전에
  beat(working)를, stuck·error로 끝날 때 stop을 한 번 보낸다. `harness-session --check`는 `runnerLease`인 Claude
  watch 세션에서만 state 없는 beat를 보내 `paused` 또는 `server:"unreachable"`을 싣고, `--release`는 stop(owner)을
  보낸다. Codex foreground는 이 경로를 부르지 않는다.
- 한계: 옛 플러그인 판과 수동 세션은 lease에 참여하지 않아 보이지도 막히지도 않는다. 서버를 롤백하면(404)
  CLI는 로컬 잠금만으로 계속 돈다.

### Codex resident 격리 후보와 적용 제약

2026-10-24 작업 트리의 `/api/runner`와 migration `20261024020000_runner_client`는
client와 scoped permission을 연결한다. client는 Runner metadata에만 있으며 기존
token scope·파이프라인/receipt/usage identity를 유지한다. Codex foreground는 lease를
사용하지 않는다. Codex resident helper는 start/beat의 정확한 binding echo를 요구하며
400/404/누락에 foreground나 lease 없는 모드로 전환하지 않는다. `harness-session --check`
역시 Codex resident에서는 확인 실패를 오류로 돌려주고 release의 stop은 저장 client를 쓴다.

`codex-main-loop.mjs`는 공통 루프의 interrupt adapter다. cycle마다 fresh App Server와
capability bridge를 만들고, 실제 runbook과 읽기 전용으로 복사한 완전한 verifier를 준다.
`codex-main-loop-tools.mjs`는 현재 서버가 지정한 fresh 역할·read/verify·인수 기록과, 검증 노드의
계획서 수정·제출(`resident_plan_submit`)·패스 기록(`resident_plan_review`)·보류 전 회차 기록만 열며
owner·임의 shell·nested agent·push는 열지 않는다. `resident-commit.mjs`는 명시된 현재
artifact byte/hash와 branch/HEAD를 확인하고, index lock·임시 index·ref 비교로 사용자의
staging을 보존한다. hooks·filters는 실행하지 않는다. foreground 런북의 수동 진입·handoff
부분은 resident의 저장 정책과 전용 도구 계약으로 명시적으로 확장하며 private 본문은 바꾸지 않는다.
handoff note의 상대·저장소 내부 절대 경로는 기존 `confirmCommitHandoff`처럼 정규화한다.
commit의 파일 입력은 저장소 상대 경로와 SHA-256이다. 잘못된 artifact 인자는 -32602로
교정 안내를 돌려주며, 권한·소유권 거부는 우회하지 않는다. Windows의 readOnly·다른
workspace·관리 파일 판정은 대소문자를 구분하지 않고 실제 경로 표기와 다른 Git 경로는 거부한다.
기존 staged 변경은 보존한다. ref 갱신 뒤 index 설치가 실패하면 자신의 index.lock을
남기므로 복구 때 실제 ref/index와 파일을 확인해야 하며 자동 초기화하지 않는다.
교정 가능한 입력·누락 경로 오류를 제외한 도구 거부는 bridge를 닫고 현재 turn을
중단한다. 거부 전에 함께 요청된 대기열의 dispatch도 실행하지 않는다. policy 거부 뒤
늦은 completed 응답이 와도 실패를 성공으로 분류하지 않는다.

상주 실행과 단계별 모델을 지정한 실행에서 Codex 메인 루프는 `role_file_read`에 절대 경로를 보낸다.
런북은 시작할 때 받은 절대 경로를 그대로 쓴다. 일반적인 상대 파일명이 들어오면 파일을 열거나
기준 폴더를 추측하지 않고 `-32602`를 반환한다. 같은 턴에서 올바른 절대 경로를 다시 제출할 수 있다.
교정은 읽기에만 적용한다. 상위 폴더 이동과 모호한 장치 경로, 제어문자, 과도한 길이, 권한·소유권·별칭
거부는 기존 중단 규칙을 따른다. Claude 메인과 개별 역할의 입력 규칙, `resident_commit`의 상대 경로 계약은 유지한다.

### Codex가 새 보고서와 이전 탐색 로그를 읽을 때

파일이 아직 없는 것이 정상인 경우가 있다. 아래 조회에서만 Codex에 `exists:false`, `hash:null`,
빈 본문과 전체 행 수 0을 반환한다. 파일이나 폴더를 자동으로 만들지 않는다.

| 조회 주체 | 해당 단계와 정확한 대상 |
| --- | --- |
| 작업 영역의 개발 담당, 독립 구현 검증, QA | 서버에서 확인한 `report` 단계에서 현재 항목의 자기 보고서 `docs/agents/<담당>/<항목>.md`를 처음 작성할 때 |
| 일반 상주 메인 | 한 항목의 `accept` 안내를 받은 뒤 해당 항목의 `docs/agents/main-loop/<항목>.md`가 없고 서버에 같은 항목의 인수 단계가 계속 유효함을 확인했을 때 |
| 후속 탐색 | `feature-scout`의 `start` 단계에서 기존 `docs/agents/feature-scout/scouting-log.md`를 조회할 때 |

기존 파일 도구가 허용한 정확한 절대 경로의 첫 페이지 조회에만 적용한다. 신규 보고서는 기존 쓰기 권한이 있어야 하며,
같은 파일 도구에서 이미 읽거나 쓴 파일이 사라졌다면 계속 오류로 알린다. 기존 파일에는 읽은 해시를 사용하고,
신규 파일만 `expectedHash:null`로 작성한다. 고정된 탐색 로그는 역할 종료 후 도우미가 작성한다.
보고서를 이미 커밋하고 제출을 재개한 경우, 다른 항목의 보고서, 설정된 QA 시나리오와 작업 영역의 지식 문서는 제외한다.
상주 메인은 현재 항목의 계획이나 등록된 보고서로 확인한 파일을 새 출력으로 간주하지 않는다.
관리형 인수의 기존 조회 계약은 유지한다.

Codex의 로컬 `file-read-diagnostic`은 아래 필드만 남긴다. 상주 실행의 로그와 관리형 실행의
표준 오류 출력에서 확인한다. 파일 읽기·쓰기 거부 사유도 고정 분류로 표시한다.

| 필드 | 의미 |
| --- | --- |
| `role` · `stage` | 메인 또는 역할과 서버 응답에서 확인한 단계. 확인할 수 없는 값은 `unknown` |
| `pathForm` | 필드 누락, 비문자열, 길이 초과, 제어문자, 절대 경로, 일반 상대 경로, 모호한 입력을 각각 `missing`, `non-string`, `too-long`, `control`, `absolute`, `relative`, `ambiguous`로 구분 |
| `target` | `runbook`, `configuration`, `qa-scenarios`, `plan`, `implementation-report`, `role-report`, `scouting-log`, `scratch` 중 확인된 대상. 나머지는 `other` |
| `outcome` · `rpcCode` | 읽기 실패는 `failed`와 반환 코드, 정상 부재는 `expected-absence`와 `null`, 이후 신규 쓰기가 성공한 경우는 `created-after-missing`과 `null`, QA의 확인된 입력 첫 페이지 읽기는 `first-page-read`와 `null` |
| `area` | 정규 절대 경로에서 확인한 부재와 그 후속 생성에만 표시한다. 고정된 문서 영역과 인수·구현 검증·QA 보고서 등을 구분하며 실제 폴더명은 기록하지 않는다. |
| `missingReads` | 같은 경로에서 해소되지 않은 부재를 1부터 256까지 누적한다. 이전 버전의 기록에는 이 필드와 `area`가 없다. |
| `qaLookup` | QA 조회에서 확인된 입력은 `required-input`, 기준 경로 중복은 `repeated-root` 또는 `repeated-docs`, 관례적인 문서 후보는 `conventional-document`, 판별할 수 없으면 `unknown` |
| `qaInput` | 확인한 입력의 종류만 표시한다. `configuration`, `runbook`, `scenarios`, `plan`, `implementation-report` 중 하나다. |
| `hasMorePages` | QA가 실제로 읽은 첫 페이지의 뒤에 추가 페이지가 있는지 표시한다. 첫 페이지 기록만으로 전체 검토를 판정하지 않는다. |

경로는 같은 브리지의 메모리에서만 대조한다. 정상 부재 또는 `-32004` 뒤 같은 경로에 `expectedHash:null`로 새 파일을 썼을 때
앞선 조회의 분류를 한 번 더 기록한다. 그사이 읽기에 성공하거나 기존 파일을 갱신하면 연결을 끝낸다.
같은 보고서를 두 번 조회한 다음 생성하면 두 부재 행의 횟수는 1과 2이고 생성 행의 횟수는 2다.
이 숫자는 한 파일의 조회 이력이므로 각 행의 값을 합산하지 않는다.
다른 역할 또는 다음 턴까지 연결하지 않는다. 파일명·본문·요청 인자·식별자·해시를 새 진단에 넣지 않는다.
정상 부재는 도구 실패로 집계하지 않는다. 실제로 거부된 호출은 이후 파일을 만들더라도 기존 검토 대상으로 남는다.
QA의 분류는 확인된 입력과 요청 경로를 메모리에서 대조한다. 관례적인 문서로 분류해도 실제 선택 입력인지
단정하지 않는다. 분류를 위해 새로 파일을 읽거나 목록을 가져오지 않고, 경로를 자동으로 다시 조합하지 않는다.
QA 조회 실패와 정상 읽기 기록은 별개다. 성공 행과 신규 생성 행은 검토 집계에 더하지 않는다.

### Codex 메인이 Git 근거를 조회할 때

`resident_git`의 도구 목록은 작업 항목 `key`와 `operation`을 요구한다.
파일은 해당 작업에서 읽을 수 있는 구체적인 절대 경로로 지정한다.

| 연산 | `paths` | `ref` |
| --- | --- | --- |
| `head` | 생략 | 생략 |
| `show` | 파일 1개 | 허용된 참조를 지정하거나 생략 |
| `diff` | 파일 1~50개 | 허용된 참조를 지정하거나 생략 |
| `status` | 파일 1~50개 | 생략 |

`show`와 `diff`에서 참조를 생략하면 현재 HEAD를 사용한다.
실제 커밋과 보고서 경로는 [기존 Git 접근 범위](./macos-runtime.md)에 따라 조회할 때 확인한다.
도구 목록의 조건을 적용하지 않는 클라이언트도 같은 실행기 검사를 거친다.

초기 Git 입력 검사에서 거부하면 로컬 메인 루프의 기존 `tool-refused` 행에
`gitInputReason`으로 처음 위반한 규칙 하나를 기록한다.

| 값 | 판정 |
| --- | --- |
| `invalid-operation` | 제공된 연산값을 지원하지 않음 |
| `paths-type` | 기존 누락값 처리 뒤에도 경로 목록이 배열이 아님 |
| `head-path-count`, `show-path-count`, `diff-path-count`, `status-path-count` | 해당 연산에서 허용하는 경로 개수를 벗어남 |
| `head-ref`, `status-ref` | 참조값을 받지 않는 연산에 `ref`가 있음 |

기존 실행기는 누락된 `paths`와 `null`을 빈 목록으로 취급한다. 경로 개수와 참조 조건을
함께 위반하면 개수를 먼저 판정한다. 공통 필수 키 누락, 권한·파일 접근 거부와 관리형 참조 거부에는
이 필드를 붙이지 않는다. 입력 원문, 임의의 필드명, 경로, 참조값이나 키를 분류값에 넣지 않는다.
후속 조회가 성공해도 앞선 거부는 검토 집계에 남는다.

### 계획 인계에서 누락된 Git 조회 필드를 교정할 때

기본 Codex 상주 실행에서 한 주기에 한 번만 교정할 수 있다. 먼저 키 없는 `pipeline_next`가
현재 진행할 수 있는 항목으로 계획 인계 하나를 가리켜야 한다. 이때 열린 역할 실행과
단계가 확인되고, 커밋 권한이 있으며, 해당 계획 파일이 로컬에 있어야 한다.
단계별 모델을 지정한 실행과 다른 도구는 이 교정에 참여하지 않는다.

프로젝트와 클라이언트, 세션 소유권을 검사한 뒤 다음 두 경우에만 잘못된 요청을 실행하지 않고
`-32602`와 고정된 교정 안내를 보낼 수 있다.

| 남은 입력 | 새 요청에 필요한 값 |
| --- | --- |
| `operation`이 `head`이고 다른 필드가 없음 | 확인한 항목의 `key`와 `operation: "head"` |
| 확인한 항목의 `key`만 있음 | 같은 `key`와 `operation: "head"` |

메인이 누락값을 대신 채우거나 호출을 재생하지 않는다. 추가 필드와 두 필드 동시 누락은
그대로 중단한다. 일반적인 Git 읽기는 커밋 권한을 추가로 요구하지 않는다.

공통 필드 검사에서 거부한 경우 로컬 `tool-refused`의 `gitShapeReason`은 `missing-key`,
`missing-operation`, `missing-both`, `extra-field`, `mixed` 중 하나다.
연산별 검사에서 나오는 `gitInputReason`과 구분한다. 원래 키·경로·임의 필드명은
분류에 넣지 않는다. 교정 이후에도 최초 거부는 검토 대상이다.

브리지는 본문을 읽기 전 각 요청의 접수 시점에 교정 상태를 확인한다. 교정 전이나 교정 중에
들어온 요청이 나중에 실행되지 않게 막는다. 기존 요청은 `stale-request`, 교정 대기 중인 다른
도구는 `correction-pending`으로 구분해 `resident-git-request-blocked`에 기록한다.
이 요청들은 도구를 실행하지 않는다. 기존 요청 수·대기열·시간 제한을 초기화하지 않는다.
새 교정이 잘못되거나 실행 권한을 잃으면 주기를 종료한다.

교정된 HEAD 확인 후에는 계획 파일을 다시 읽고 해시와 저장소 상대 경로를 명시해
`resident_commit`을 호출한다. 이어서 같은 항목의 `resident_dispatch`로 원래 역할을 재개한다.
교정된 조회 또는 로컬 커밋만으로 주기를 성공 처리할 수 없다. 같은 실행에서 계획 제출이
확인되고 원래 역할이 완료돼야 한다.

#### 인계 상태 조회와 조건부 계획 제출

도우미는 `board_get`에 선택적 `planHandoff`를 넣어 상태를 전진시키지 않고 인계를 확인한다.
`qaSubmission`과 함께 사용할 수 없다. 역할·역할 실행 ID, 파이프라인 실행과 계획 단계 ID,
버전, 템플릿 릴리스 ID와 공백을 제거한 인계 안내의 해시를 대조한다.
유효한 응답은 `planHandoff.state`가 `current`이고 같은 인계를 구별하는 `stamp`가 있다.
이미 바뀐 대상, 구형 서버의 일반 보드 응답과 확인할 수 없는 결과로는 교정하지 않는다.

모델은 기존 `plan_submit`에 커밋 문자열을 지정한다. 교정된 인계의 도우미만 검증된 커밋을
`commit: {sha, planHandoff}`로 묶어 전송한다. 이때 `planHandoff`에는 조회 때 받은
`stamp`를 포함한다. 기존 문자열만 받는 서버는 이 형식을 거부한다. 서버는 프로젝트의
쓰기 트랜잭션에서 대상과 인계 기록을 다시 대조한 뒤 일치할 때만 계획을 제출한다.
다른 실행으로 재배정되거나 이미 제출된 인계에는 같은 제출을 반복하지 않는다.

서버 트랜잭션과 로컬 Git 커밋은 별개다. 커밋 이후에 대상이 바뀌거나 서버 응답이 끊기면
로컬 커밋을 보존한다. 이전 커밋을 다른 역할 실행에 자동 제출하거나 파일을 초기화하지 않는다.

### Codex 메인이 디렉터리를 탐색할 때

작업 트리에서 경로를 알고 있는 파일은 정확한 절대 경로로 직접 읽는다. 특정 커밋의 근거는
기존 `resident_git` 계약에 따라 확인한다. 인수 보고서를 작성할 때 상위 폴더를 미리 조회하거나
만들 필요가 없다. 인수 조건과 쓰기 권한을 충족하면 새 보고서를 쓰는 도구가 필요한 상위 폴더를 만든다.

디렉터리 탐색은 확인한 허용 폴더의 절대 경로에서 시작한다. 하위 폴더는 `role_file_list` 응답 중
`type`이 `directory`인 항목의 `path`를 그대로 쓴다. 한 페이지에 최대 200개가 반환된다.
`nextOffset`이 숫자이면 그 값으로 다음 페이지를 확인한다. `incomplete`가 참이거나 `skipped`가
양수인 결과만으로 필요한 자료가 없다고 단정하지 않는다. 확인할 수 없는 필수 자료는 보고한다.

허용된 경로의 목록 조회에서 대상이나 그 상위 경로가 없으면 `-32004`를 반환한다. 같은 턴에서
경로를 교정해도 앞선 거부는 검토 대상이다. 권한·소유권·별칭 거부는 기존 중단 규칙을 따른다.
메인 브리지는 목록 거부 사유를 고정값으로 기록한다. Codex에서 목록 부재와 실행 문맥을 확인하면
기존 로컬 `tool-refused` 행에 아래 필드를 추가한다.

| 필드 | 의미 |
| --- | --- |
| `directoryStage` | 마지막으로 관찰한 메인 단계. 식별할 수 없으면 `unknown` |
| `directoryArea` | 현재 인수 보고서의 상위 폴더와 정확히 일치하면 `acceptance-parent`, 같은 폴더지만 현재 보고서를 확인하지 못하면 `main-loop-reports`. 그 밖에는 `docs-agents`, `docs`, `scratch`, `repository`, `other`로 구분 |
| `directoryPage` | 첫 페이지는 `first`, 양의 시작 위치를 지정한 요청은 `continuation` |

영역은 요청한 디렉터리를 가리킨다. 어느 상위 경로가 실제로 없었는지, 모델이 어떤 목적으로
조회했는지는 이 값으로 판단할 수 없다. `acceptance-parent`는 상주 메인이 확인해 둔 인수 출력이나
관리형 인수에 배정된 보고서가 현재 단계·항목에 일치할 때만 쓴다. 상주 메인에서 이미 필수 자료로
확인됐거나 다음 단계 조회로 출력의 연결이 끊긴 경우는 제외한다. 진단은 권한을 부여하거나 서버에
추가로 확인하지 않는다. 경로·항목 식별자·예외 원문은 남기지 않는다.

실제 설치·native 인수와 OS별 지원 판정은 [C4 후속 인수](../proposals/completed/2026-11-12-codex-dual-client-runtime-follow-ups.md)에 별도로 기록한다.

구 서버는 client를 검사하지 않고 session만으로 행을 삭제할 수 있다. 따라서 schema
확장만으로 혼합 서버 운영을 허용하지 않는다. 모든 reader/writer의 호환성 확인 후
Codex를 활성화하고, 롤백 때는 실제 실행 종료와 Codex 행 보존/정리 조건이 충족될 때까지
호환 서버를 유지한다. [후보 DDL 리허설](../test-reports/completed/2026-10-24-codex-resident-contract.md)은
이 적용 제약의 근거다. 현재 migration의 실제 legacy 보존·실패 시 rollback은
`tests/server/integration/runner-client-migration.test.ts`가 원래 두 migration부터 재현한다.

## 상주 실행기 — `/harness:background` (plugin 0.5.14)

`plugin/bin/harness-background.mjs`(Windows는 `harness.ps1 background`)가 창 없이 도는 상주 프로세스를 띄운다.
루프는 `plugin/runtime/background.mjs`의 `runResident`다. 결정과 근거는 위 제안서 B-1~B-4와 spike 결정 B1~B7이다.

공통 루프는 `execution.start/classify/stopMode`로 실행 시작·결과 판독·종료 전략을 받는다.
Claude는 `drain`을 유지하고 Codex 격리 후보는 `interrupt`를 사용한다. 명시적
`--start --client codex --propose yes|no`와 후보 `$harness-background` skill을 연결한다.
Codex 자동 watch/sign-in과 검증되지 않은 OS의 공개 지원은 활성화하지 않는다.
실행마다 generation을 증가시키고 해당 handle의 settlement만 소비한다. interrupt 전략은
중지·소유권 상실 뒤 새 overview·dispatch·결과 보고를 막고 자식의 종료 확인을 기다린다.

- 시작: 사용자가 스킬이 보여 준 `!` 명령으로 `--start`를 실행한다. auto 모드 분류기는 세션 뒤에도 남는 프로세스를 띄우는
  명령을 거절하므로 스킬이 직접 실행하지 않는다. 시작 검사는 다음과 같다.
  - 작업 트리가 깨끗한지(`git --no-optional-locks status --porcelain -z`, 추적되지 않은 파일 포함), 브랜치 위인지 본다.
    `pushurl`을 따로 둔 원격이 없는지 보고, 로컬 잠금이 없는지(죽은 Claude resident의 잠금은 지우고, 지울 수 없는 잠금은
    `held`로 거부한다) 본다.
  - `project_get`을 확인하고 `claude.exe`가 있는지 본다. `claude -p`를 한 번 띄워 init 메시지의 `permissionMode`를
    읽고 모델 요청 전에 끝낸다. 이 탐색 실행도 위임 자격으로 띄우며, 자격을 받지 못하면 `runner-credential`로 시작을 거부한다.
  - auto면 `permission:auto`다. 아니면 `allowlist`이고, 실행은 `--permission-mode acceptEdits` + 허용 목록이다.
    dontAsk는 파일 쓰기까지 거부하므로 쓰지 않는다(실측).
  - 그다음 정책(commit 고정 true)과 잠금(`mode:"resident"`)을 쓰고 lease start(mode resident, branch, permission,
    autostart)를 보낸다. 404면 시작하지 않는다. 상주 프로세스를 Node `detached`로 띄우고, 그것이 poller로 자리 잡을
    때까지 기다린다.
- 한 사이클: beat(idle 또는 waiting) → paused면 쉼 → `pipeline_next`. 쉬는 시간은 beat 응답의 `nextBeatIn`이고,
  없으면 interval(60초)이다.
  - 할 일이 있으면 실행 직전 검사를 한다. 미커밋이나 브랜치 변경이면 waiting으로 보내고 알림은 대기 하나에 한 번이다.
    대기가 새로 생기거나 풀리면 다음 사이클을 1초 뒤에 돌아, 배너가 60초를 기다리지 않고 바뀐 상태를 받는다.
    받은 간격이 interval보다 길면 그사이 checkout을 interval마다 로컬로 다시 보고, 대기가 풀리면 바로 다음 사이클로 간다.
  - 검사를 통과하면 `claude -p "/harness:watch --once --session <id>"`를 띄운다. `--settings <common>/harness/background-settings.json`,
    `--disallowedTools "Bash(git push:*)" "PowerShell(git push*)" mcp__harness_owner ScheduleWakeup CronCreate`, stream-json을 붙인다.
    예약 도구를 빼는 이유(plugin 0.6.17): 메인 루프가 역할을 기다리며 `ScheduleWakeup`으로 깨우기를 예약하면, 일을 마친
    뒤에도 `claude -p`가 그 시각까지 끝나지 않는다. 실행기는 실행이 끝나야 멈추므로 stop과 다음 실행이 그만큼 늦어진다
    (#387: 작업 종료 00:19, 예약 00:36). 역할 완료 알림이 이 세션을 깨우므로 예약 없이 턴을 끝내면 된다.
  - 승인 차단과 자식 자격: `background-settings.json`의 `deny`와 `--disallowedTools` 양쪽에 승인 서버 규칙
    `mcp__harness_owner`(`APPROVAL_SERVER_RULE`)를 넣는다. deny는 권한 모드보다 우선하므로 `auto`에서도 부를 수 없다.
    실행 직전에 위임 자격을 확인해 자식 환경의 `HARNESS_TOKEN`을 그 값으로 바꾸고 `HARNESS_OWNER_TOKEN`을 지운다.
    실제 토큰의 해시는 `HARNESS_BINDING_TOKEN_HASH`로 넘겨, 자식의 watch가 로컬 결합을 그 해시로 확인한다.
    첫 자격을 받지 못하거나 갱신 규칙(아래 실행기 위임 자격 절)이 실패로 끝나면 실제 토큰으로 띄우지 않고 멈춘다.
    로컬 정지 이유는 `runner-credential`이고 서버 stop과 알림은 error다.
    모델 대상 실행(`modelTarget`)은 이 자식을 띄우지 않으므로 자격을 받지 않는다.
  - 도는 동안 beat(working)를 보내고, 다음 working beat는 그 응답의 `nextBeatIn`(서버는 60초)을 따른다. 브랜치 감시와 2시간 상한은 2초마다 본다. 브랜치가 바뀌면 실행을 끝내고
    branch 대기로 바꾸고 알림을 띄우며, 이 중단은 실패로 세지 않는다. 브랜치 확인이 한 번 실패하면 로그만 남기고 다음
    확인에 맡긴다.
  - 끝나면 결과 한 줄(`lastResult`)과 로그 이름(`lastLog`)을 beat로 보낸다. 앞뒤 작업 서명이 같거나 비정상 종료·
    시간 초과면 실패이고, 3회 연속이면 멈춘다. 셋 모두 진전 없음이면 stop(stuck), 오류·시간 초과가 섞이면
    stop(error)다. 일시 정지 중에 끝난 실행은 알림 하나를 띄운다.
  - Claude 사용 한도(plugin 0.6.6): stream에서 429로 끝난 턴(`result.api_error_status === 429`)이 있으면 그 실행은
    `limited`다. 뒤에 다른 결과가 와도 바뀌지 않는다. 재개 시각은 `rate_limit_event`(`status:"rejected"`)의
    `resetsAt` + 60초를 분 단위로 올린 값이다. `resetsAt`이 없거나 지났거나 8일보다 멀면 지금 + 30분이다.
    - 이 실행은 실패와 진전 판정에 넣지 않고, 앞선 실패 횟수도 그대로 둔다. 결과 한 줄은
      `limited: Claude usage limit until <YYYY-MM-DDTHH:MMZ>`(UTC 분)이고, 형식은 `packages/shared/execution/runner-contract.mjs`의
      `limitedResult`·`limitedUntil`이 한곳에서 정한다.
    - 재개 시각 전까지는 `pipeline_next`와 새 실행 없이 beat(idle)만 서버 간격대로 보내고, 재개 시각이 더 가까우면 그때
      깬다. 그 뒤 평소 사이클로 돌아간다. 알림은 한도 실행이 이어지는 동안 한 번이다.
    - `--status`는 실행 중이고 재개 시각이 아직이면 `limitedUntil`(ISO)을 준다. 웹 배너는 `lastResult`를 같은 형식으로
      읽는다. 서버 계약과 DB는 그대로다(새 대기 사유가 아니라 idle이다).
  - 백그라운드 작업(plugin 0.6.12): `claude -p`는 마지막 턴 뒤 남은 백그라운드 작업을 기본 10분만 기다리고 끝낸다.
    메인 루프가 백그라운드로 띄운 역할이 그보다 오래 돌면 중간에 끊기고, 실행은 success로 끝난다. 그래서 자식 환경에
    `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0`을 넣어 끝까지 기다리게 한다. 상한은 실행기의 2시간 상한이다.
    - 그래도 메인 루프가 백그라운드로 띄운 작업(`task_started`의 `is_backgrounded:true`, 역할 안에서 띄운 작업 제외)이
      멈춘 뒤(`stopped`·`killed`) 메인 루프의 말이 더 없으면 그 실행은 실패다. 결과 한 줄은
      `error: Claude stopped background work before it finished`이고, 남은 미커밋은 `waitInterrupted`로 기다린다.
- 자식 정리: Windows에서 각 `claude -p`는 `runtime/windows/job-launch.ps1`이 만든 kill-on-close job 안에서 돈다
  (breakaway 없음). 상주 프로세스나 런처가 죽으면 도구 셸까지 끝난다. 시간 초과와 브랜치 중단은 런처를 끝내는 것이다.
  다른 OS는 자식을 자기 프로세스 그룹으로 띄우고 그룹에 SIGKILL을 보낸다.
- push 차단: 접두어 거부 규칙에 더해, 자식 환경에만 `GIT_CONFIG_COUNT`/`KEY`/`VALUE`로 빈
  `url.stagekeeper-push-blocked://.pushInsteadOf`를 덧붙인다. 사용자 git 설정 파일은 바꾸지 않는다.
- 멈춤: 로컬 `--stop`은 `lifecycle:"stopping"`을 쓴다. Claude는 진행 중인 실행을 마치고,
  Codex는 interrupt와 실제 종료 확인 뒤 stop(owner)을 보낸다. 자기 guard 안에서 stopped
  상태를 먼저 저장하고 잠금을 지워, 바로 시작한 successor의 상태를 이전 실행이 덮어쓰지 않는다.
  상주 프로세스와 기록된 child가 모두 이미 없으면 `--stop`이나 다음 start(로그온 시작 포함)가
  죽은 Claude runner의 잠금을 지운다. 실행 중 재부팅이나 강제 종료로 죽은 Claude runner도 같다.
  Codex는 PID 사망만으로 잠금을 회수하지 않으며 terminal·child 정리가 확인되어야 한다. 아래 unsettled 잠금도 보존한다.
  - 서버의 `stop:"plan"`·`RUNNER_REPLACED`·404와 5연속 요청 실패도 client의 drain/interrupt 전략으로 멈춘다. stuck·error·plan은
    stop을 보내고, replaced·404는 보내지 않는다.
  - 종료 요청·child settlement가 실패하면 `resident-run-unsettled`로 구분하고 자기 lock을
    stopping으로 보존하고 잠금에 `unsettled:true`를 남긴다. 서버 stop과 clearState를 호출하지 않으며 로컬 상태는
    stopping/unsettled다. 다음 start나 반복 stop은 PID가 사라졌다는 이유로 이 잠금과 미정리 child 기록을 지우지 않는다.
  - Codex 상주 잠금과 unsettled 잠금의 `children`에는 고정 항목 `{pid, nonce:"legacy-reclaim-guard"}`(Windows는 PID 4,
    그 밖은 PID 1)을 둔다. plugin 0.5.14~0.5.18의 start·`--stop`은 기록된 PID가 모두 죽어야 잠금을 지우고 권한 오류도
    살아 있음으로 보므로, 이 항목이 있으면 그 판들은 잠금을 지우지 않고 `--stop`은 stopping만 기록한다.
    새 판은 이 항목을 child로 세지 않는다. 2026-10-27 혼합 호스트 인수에서 0.5.18이 죽은 Codex 잠금을 지운 F1의 수정이다.
  - 남은 프로세스가 없는데 PID 사망만으로 지울 수 없는 잠금(Codex 상주 잠금·unsettled 잠금)은 start와 `--stop`이
    `held`로 거부하고 `--status`가 `held:true`를 보인다. poller가 없는 잠금은 시작 대기 20초에 30초를 더한 시간이
    지나야 프로세스가 끝난 것으로 본다. owner가 `--release`로 확인하면 runner와 기록된 child가 모두 끝났는지 보고
    세션·시작 시각·unsettled 여부·커밋 안 된 파일·실행 로그를 보여 준다. 그 세션으로 `--release --session`을 실행하면
    guard 안에서 같은 세션과 남은 프로세스 없음을 다시 확인한 뒤 잠금을 지우고 서버에 stop(owner)을 보내 lease를 바로 푼다.
    스킬은 확인 결과를 보여 주고 한 번 묻고, 명시적 동의가 있을 때만 이 명령을 실행한다. 이 owner 확인이 Codex 계약의
    terminal·child 확인을 대신하는 유일한 해제 경로다(2026-10-27 혼합 호스트 인수 F2의 수정).
  - 프로세스의 같은 실행 확인: Windows는 죽은 프로세스의 PID를 몇 초 안에 새 프로세스에 준다(windows-2022에서
    짧게 끝난 프로세스의 70~90%가 20초 안에 죽은 PID를 받았다). 그래서 poller와 기록된 child 항목에 등록 시각
    `at`(ISO, 프로세스가 생긴 뒤 적는다)을 둔다. 고정 항목과 `binding`에는 두지 않고 `schemaVersion`도 올리지 않는다.
    없거나 형식이 틀린 `at`은 없는 것으로 보며 손상으로 보지 않는다. `--release`, start·`--stop`의 `held`·`locked`
    구분, `--status`의 `held`와 `running`은 PID가 ESRCH이거나 확인하는 프로세스 자신의 PID면 끝났다고 본다. Windows에서 `at`이
    있는데 PID가 살아 있다고 나오면 그런 PID 모두를 PowerShell `Get-Process` 한 번으로 물어 지금 그 PID를 쓰는
    프로세스의 생성 시각을 얻는다. 생성 시각이 `at`보다 2초 넘게 늦으면 PID를 물려받은 다른 프로세스이므로 끝났다고
    본다. 질의 실패·5초 시간 한도 초과·답 없음과 `at`이 없는 항목은 살아 있음으로 남는다. 질의는 guard 밖에서 하고,
    guard 안에서는 `kill(pid, 0)`만 다시 확인하며 guard 밖에서 판정하지 않은 항목은 PID만으로 판단한다. 다른 OS는
    질의하지 않는다. 시작 전부터 PID가 재사용된 경우 자동 회수는 하지 않는다.
  - 0.6.34부터 시작 명령은 첫 guard에서 이전 실행기와 기록된 자식의 생존 여부를 확인한다.
    시작 준비를 마친 뒤 guard 안에서 다시 읽은 잠금·정책·해당 세션의 중지 요청 여부가 달라졌으면
    기존 관찰로 그 상태를 지우지 않는다. Windows에서 같은 호스트의 활성 Claude 상주 실행기이고
    v1 잠금에 poller가 등록됐으며 미정산 상태나 호환용 보호 항목이 없을 때만 다음 예외를 적용한다.
    첫 검사에서 poller와 모든 자식이 `ESRCH`였으면 두 번째 검사에서 같은 PID가 사용 중이어도
    이전 실행기는 종료된 상태로 본다. 생존 조회가 권한 오류 등으로 불명확하면 잠금을 보존한다.
    이 판정은 한 번의 시작 명령 안에서만 유효하며 PID에 종료 신호를 보내지 않는다.
    watch의 `poller-active`, foreground release와 소유자 해제 절차는 유지한다.
- 로컬 파일(공통 Git 디렉터리의 `harness/`):
  - `background.json`: 상태(`--status`가 읽음)
  - `background-settings.json`: 허용·거부 목록
  - `background.log`
  - `runs/<UTC시각>.jsonl`·`.meta.json`(·`.stderr.txt`): 최근 50개
  - `autostart.json`: 로그온 작업 등록 기록
- 자동 시작(Windows): `--autostart-on`은 관리자 권한 없이 로그온 작업을 등록한다. 동작은
  `conhost.exe --headless powershell.exe … harness.ps1 background --start --from-autostart …`이다.
  - 기기 연결로 저장된 hu_(사용자 환경 변수)가 있어야 켠다(없으면 `autostart-token`). 서버는 위 "기기 연결" 절의 순서로 정한다.
    등록 때의 브랜치와 다르면 시작을 거부하고 알림을 띄운다.
  - 등록은 그때의 플러그인 경로를 가리키므로, `--status`가 경로 차이를 알린다.
  - `--autostart-on`·`--autostart-off`와 로그온 시작의 거부는 `autostart` op로 서버에 보고한다(plugin 0.5.17).
    거부는 등록 때의 브랜치와 고정 code를 싣는다. 보고는 연결·토큰·서버를 알 수 없거나, 토큰이 다른 저장소를 가리키거나,
    다른 실행기가 lease를 잡았거나(busy), 플랜·경로가 막혔으면 보내지 않는다. 일시적 실패(연결 오류·408·429·5xx)는
    시작 lease처럼 다섯 번까지 다시 보낸다(plugin 0.5.18). 로그온 직후 네트워크가 조금 늦게 붙어도 거부가 배너에 닿게 하려는 것이다.
    끝내 실패해도 명령 결과는 같고 `background.log`에 남는다. 수동 시작의 거부는 보고하지 않는다(소유자가 그 자리에서 이유를 본다).
- 한계: 실행 중에 사람이 같은 작업 트리를 만지는 경우(같은 파일 편집, 커밋·stash·pull, 같은 checkout의 대화
  세션)는 막지 못한다. 안내(`pause before you edit …`)와 인수 검사에 맡긴다.

## 실행기 위임 자격 — `POST /api/runner/credential`

Claude 상주 실행기가 자식 `claude -p`에 실제 `hu_` 대신 넘기는, 승인할 수 없는 자격이다. 결정과 근거는
`docs/proposals/completed/2026-12-06-single-token-device-connect.md`(결정 14)다. MCP 도구가 아니라서 에이전트 모델의 도구 목록에 없다.

- 요청: `Authorization: Bearer <루트 hu_>`, 본문 없음. 처리 순서는 인증 → 계정 단기 요청 한도 → 발급이다.
- 응답: 200 `{ token, expiresAt }`(ISO 8601). 401은 토큰 누락·형식 오류·미등록·폐기·만료다. 403은 위임 자격으로
  요청한 경우로 `A runner credential cannot issue another credential.`이다. 429는 계정 10분 한도이며 다른 REST 경로와
  같은 제한 metadata와 `Retry-After`를 싣는다.
- 발급(`tokens/runner-credential.ts`의 `issueRunnerCredential`): 같은 부모의 만료된 위임 행을 지운 뒤 새 `UserToken`
  행을 만든다. 값은 `parentTokenId` = 부모 id, `label: "background runner"`, `sessionApprovals: false`,
  `expiresAt` = 발급 시각 + 24시간(`RUNNER_CREDENTIAL_TTL_MS`), `usageTrackingStartedAt` = 발급 시각이다. 평문은 응답에만 싣는다.
- 인증: 위임 행은 자기와 부모가 모두 미폐기·미만료일 때만 통한다. 부모를 폐기하면 다음 요청부터 위임 자격도 401이다.
  부모 행이 지워지면 FK(`ON DELETE CASCADE`)로 함께 지워진다. 승인 허용은 행 값과 관계없이 꺼진 것으로 본다.
- 쓸 수 없는 곳: 승인 서버 `gate_approve`(승인 허용 꺼짐 문장), `POST /api/projects`(403
  `A runner credential cannot register a project.`), 위임 자격 재발급(403).
- 웹: `/settings/devices`(Connected devices)의 목록과 승인 허용 스위치는 루트 토큰(`parentTokenId: null`)만 다룬다. 보드 첫
  안내의 "Connect this computer" 단계도 프로젝트 소유자의 활성 루트 토큰만 센다.
- 플러그인(`plugin/runtime/runner-credential.mjs`): `requestRunnerCredential`은 20초 제한과 redirect 거부로 요청하고,
  200이 아니거나 응답 토큰이 `hu_` 형식이 아니거나 부모와 같은 값이거나 이미 만료됐으면 실패한다. `credentialKeeper`는
  남은 수명이 실행 상한(기본 2시간)의 두 배와 1시간 중 큰 값보다 짧으면 실행 직전마다 새로 받는다. 첫 발급은 어떤
  실패든 실패다. 갱신이 401·403이면 부모 토큰이 폐기됐거나 허용되지 않은 것이므로 현재 자격을 버리고 실패한다.
  429·5xx·네트워크 오류·잘못된 응답이면 현재 자격의 남은 수명이 실행 상한보다 길 때만 그 실행에 현재 자격을 쓰고
  로그 한 줄을 남긴 뒤 다음 실행 전에 다시 받는다. 아니면 실패한다. 어느 경우에도 실제 토큰으로 대신하지 않는다.
  상주 프로세스 자신은 실제 토큰으로
  lease·`pipeline_next`·발급을 부르고, 자식에게만 위임 자격을 준다(위 상주 실행기 절).
- 마이그레이션 `20261205090000_single_user_token`: `UserToken.sessionApprovals`(기존 행은 false, 새 행 기본값은 true)와
  자기 참조 `parentTokenId`(인덱스, `ON DELETE CASCADE`)를 더한다. `UserToken`에 없는 토큰 id가 쥔 `Runner` 행을 지워,
  퇴역한 토큰으로 잡힌 lease가 `hu_` 실행기의 시작을 막지 않게 한다.

## MCP 도구 계약 — 승인 서버

서버 이름 `harness_owner`, 엔드포인트 `/api/mcp/owner` — 에이전트 서버(`/api/mcp`)와 **다른 엔드포인트**다.
Claude Code에서 보이는 이름은 `mcp__harness_owner__<tool>`. 두 엔드포인트는 같은 검증기(`verifyUserToken`)로 같은 `hu_`를
받는다. 서버를 나눠 두어 클라이언트의 `mcp__harness` 허용 규칙이 승인 도구까지 허용하지 않게 한다. 에이전트 서버의
등록 집합은 그대로다(`src/server/mcp/tools.test.mjs`의 WEB_ONLY 가드).

| 도구 | 입력 | 효과 | 누가 | Phase |
| --- | --- | --- | --- | --- |
| `gate_approve` | `{project, key, gate, planCommit?, gateEntry?: {runId, entryId}}` | 사람 게이트 전이(actor human, channel session). `→ implementing`은 validation 필수 + `planCommit` 일치. slots-v1은 현재 gateEntry가 필요하다. 정상 응답 `{item, next: PipelineNext}`에는 런북 단계 번호가 없다. 세션은 next를 같은 턴에 수행한다 | 승인 허용이 켜진 루트 `hu_`(Pro·Max) | 5 |

`project`는 스키마에서 선택이지만 없으면 `project required: …`로 거부한다. 호출마다 도구 층에서 `project` →
프로젝트 소유(`projectFor(slug, userId)`) → 사용 가능 여부 → 토큰의 승인 허용 → 플랜(`allowsSessionApprovals` — Free는 웹 전용)
→ 프로젝트 요청 한도 → 게이트 순으로 검사한다. 소유를 먼저 보므로 남의 slug는 스위치·플랜 상태와 관계없이
`not the owner of this project`로 떨어지고 접근·게이트를 조회하지 않는다.
거부 사유(`isError`; `product-copy.md`에 같은 문장 — 승인 허용 꺼짐은 §9, 나머지는 §12):
`project required: …` ·
`not the owner of this project` ·
`Session approvals are off for this device. Turn them on in Settings → Connected devices on the Stagekeeper web, or approve in the Inbox.` ·
`session approvals are not on the free plan — approve in the Inbox, or upgrade the plan` ·
`not a gate: <id>` · `This item is on hold. Resume it before approving.` · `not waiting at <id> — the item is at <cursor>` ·
`no validation record — a session approves implementation only after plan-verifier's pass is recorded; approve in the Inbox to override` ·
`planCommit required — state the commit you are approving (board_get shows it)` ·
`planCommit mismatch: the board records 3f2a9c1`.
판정은 `src/server/pipeline/board-rules.ts`의 `decideGate` 하나이고 — 웹 Inbox와 세션이 같이 쓴다 — 쓰기는
`board.gate`다: 경계 게이트(`before-plan`·`before-implement`)는 사람 전이(`transitionIn`)가 원장이고, 그 밖의 게이트는
같은 상태의 이벤트(note `gate:<id>`)가 원장이다. actor `human`, actorRef = 사용자, `channel: "session"` — 원장 행은
웹 게이트와 같은 모양에 `channel`만 다르다. 세션 채널은 웹보다 전제가 하나 더 붙는다(`before-implement`의 검증
기록·`planCommit` 일치); 웹 Inbox는 그 전제 없이 승인할 수 있다. 게이트는 런의 커서가 그 자리에 서 있어야 열린다 —
그래프가 그 게이트를 뺐으면 열 게이트 자체가 없다.

공통 `board.gate`는 transaction의 저장 결과만 반환한다. MCP adapter가 성공 mutation 뒤에
조언을 조회하며, advice 실패는 `isError:true`/text JSON `{error}`로 이미 승인됐음을 안내한다.
이때 `pipeline_next`를 항목 key로 읽고 `gate_approve`를 재시도하지 않는다. 정확한 reason은
product-copy §12를 따른다. mutation 예외·commit 확인 실패는 원래 예외를 전파하며 저장 완료나
rollback을 단정하지 않는다. 웹은 advice를 조회하지 않고 성공 저장 뒤 경로를 재검증한다.

**승인 허용**(`UserToken.sessionApprovals`)은 토큰(기기)마다 있는 스위치다. 새 루트 토큰은 켜진 채 만들어지고, 마이그레이션
`20261205090000_single_user_token` 전부터 있던 토큰은 꺼진 채 옮겨진다. 웹 세션의 소유자만 `/settings/devices`에서
바꾸며(`setUserTokenSessionApprovals`), 다음 요청부터 적용된다. 위임 자격·폐기된 토큰·남의 토큰은 바꿀 수 없다
(`Token not found.`). 로컬 설정이나 MCP로는 바꿀 수 없다. Free에서는 화면이 스위치를 숨기지만 저장된 값은 유지되고,
서버는 승인할 때마다 플랜을 다시 본다.

클라이언트 등록과 호출 규칙:

- Claude Code: init 스킬이 `harness`와 함께 `harness_owner`(`<base>/api/mcp/owner`, `Authorization: Bearer ${HARNESS_TOKEN}`)를
  매번 사용자 범위로 등록한다. 이미 있으면 지우고 다시 등록해 예전 `${HARNESS_OWNER_TOKEN}` 등록을 바꾼다. 권한 허용
  목록에 승인 도구를 넣지 않으므로 승인마다 Claude Code의 권한 확인을 거친다.
- Codex: `harness-codex complete-init`은 Codex 0.148.0 이상에서만 등록하고, 그보다 낮으면 등록 전에
  `codex-version-unsupported`로 멈춘다. `harness`와 `harness_owner`를 `codex mcp add <이름> --url <주소>`로 등록하고(같은
  이름의 예전 항목은 통째로 바뀐다), App Server로 두 항목에 `http_headers_helper`를, `harness_owner`에
  `default_tools_approval_mode = "prompt"`를 쓴 뒤 url·helper·`bearer_token_env_var` 없음·`prompt`(도구별 `approval_mode`도
  `prompt`)를 다시 읽어 확인한다. helper(`storedConnectionHeadersHelper`)는 등록 안의 명령 한 줄이다. macOS·Linux는
  `~/.stagekeeper/env`를, Windows는 PowerShell로 사용자 환경 변수를 읽어 저장된 서버가 등록 기준 주소와 같을 때만
  `{"Authorization":"Bearer …"}`를, 아니면 `{}`를 출력한다. 등록 뒤 어느 단계든 실패하면 `harness_owner`를 지우고,
  `mcp get`이 그 이름이 없다고 답하는지 확인한 뒤 원래 오류로 실패한다. 지우기나 그 확인이 실패하면 두 오류와 직접 지울 명령
  `codex mcp remove harness_owner`를 담은 `codex-approval-server-left`로 실패한다.
- 두 클라이언트의 지침과 도구 설명은 같은 규칙을 둔다: 사용자가 이 대화에서 승인하라고 말했을 때만 `gate_approve`를
  부르고, `harness.json`의 slug를 `project`로 넣는다.
- 사람이 없는 실행 경로는 승인 도구를 쓰지 못한다. Claude 상주 실행기는 설정 `deny`와 `--disallowedTools`에
  `mcp__harness_owner`를 넣고 자식에게 위임 자격만 준다. Codex 관리형 프로세스(메인 루프·역할)는 `harness` 외 MCP 서버를
  끄고(`inheritedPolicyOverrides`의 `enabled=false`) `HARNESS_TOKEN` 대신 `HARNESS_ROLE_CAPABILITY`를 쓴다. `harness`의
  `http_headers_helper`는 아무 헤더도 내지 않는 명령(`neutralHeadersHelper`)으로 덮어 저장된 토큰을 읽지 않으며,
  `assertRolePolicy`가 유효 설정의 그 값을 확인한다. Claude 역할
  정의에 `tools:` 줄이 없거나 `*` 또는 `mcp__harness_owner`로 시작하는 항목이 있으면 `renderClaudeRole`이 생성 전에 거부한다.

남는 위험:

- 사람이 앞에 있는 세션에서는 셸 명령과 하위 에이전트가 `HARNESS_TOKEN`을 읽어 승인 서버를 직접 부를 수 있다. 예전
  소유자 토큰을 설정한 경우와 같은 수준이며, 명령 실행마다 클라이언트의 권한 확인을 거친다.
- 저장된 `hu_`(Windows `HKCU\Environment`, macOS·Linux `~/.stagekeeper/env`, 1단계 때 사용자가 셸 설정 파일에 넣은 줄)와,
  그 값을 환경 변수로 받은 프로세스(상주 실행기 자신, 터미널에서 띄운 클라이언트)의 환경(macOS `ps -E`, Linux
  `/proc/<pid>/environ`)은 같은 사용자의 프로세스가 읽을 수 있다. 상주 실행기의 위임 자격은 자식 환경 변수로 실제 토큰이
  새는 경로를 막을 뿐, 이 경로를 일부러 읽는 저장소 코드는 막지 못한다. 소유자는 OS 격리를 쓰지 않고 이 수준을 유지하기로
  했다(결정 17, 위 "기기 연결" 절).
- 위임 자격은 실행기가 멈춰도 폐기되지 않고 발급 후 24시간 동안 에이전트 서버 도구에 쓸 수 있다. 승인은 할 수 없다.
- Codex 사용자가 `approvals_reviewer = "auto_review"`를 쓰면 승인 확인이 사람이 아니라 Codex의 검토 에이전트로 간다.

## 상태 기계

`packages/app-core/pipeline/transitions.mjs`의 `RULES`가 유일한 출처다. 이 표에 없는 전이는 존재하지 않는다.

| from | to | actor | kind | 전제 |
| --- | --- | --- | --- | --- |
| `proposed` | `planning` | human | gate | — |
| `in_review` | `implementing` | human | gate | — |
| `proposed` | `planning` | pipeline | auto | 그래프에 `before-plan` 게이트가 **없을 때만**. 판정은 `pipeline.mjs`의 `advance` |
| `in_review` | `implementing` | pipeline | auto | 그래프에 `before-implement` 게이트가 **없을 때만** |
| `in_review` | `planning` | human | bounce | 검증 기록을 지운다. 선택 `result`(되돌리기 노트 `Sent back: …`) |
| `proposed` | `on_hold` | human | hold | `result` 필수 |
| `in_review` | `on_hold` | human | hold | `result` 필수 |
| `on_hold` | `planning` | human | resume | 검증 기록을 지운다 |
| `on_hold` | `implementing` | human | resume | — |
| `done` | `implementing` | human | reopen | `result` 필수. `acceptedAt`을 지우고 백로그 `removedAt`·`removedReason`을 모두 null로 복원한다(상한은 세지 않는다 — 복원이지 추가가 아니다) |
| `done` | `planning` | human | reopen | `result` 필수. 검증 기록도 지운다. 복원은 위와 같다 |
| `planning` | `in_review` | agent | plan | `plan_submit` 선행 |
| `planning` | `on_hold` | agent | hold | `result` 필수 |
| `in_review` | `on_hold` | agent | hold | `result` 필수. 메인 루프의 계획 검증 정지 규칙(독립 패스 3회 연속 결함)만 사용한다. 검증 기록은 보존하며 재개 기본값은 planning이다 |
| `implementing` | `done` | pipeline | auto | 현재 실행의 구현 구간 완료 · 결합 보고서 · 고정 result 필수 |
| `implementing` | `on_hold` | agent | hold | `result` 필수 |

부수 규칙: 폐기는 `proposed`·`in_review`에서만(행은 남고 `discardedAt`이 찍힌다) ·
미결(`done`·`on_hold`가 아닌 것)이 2건이면 새로 올리지 않는다 · 최신 행이 `on_hold`인 항목은 다시 올리지
않는다(서버가 거부한다). 소유자가 재개로 잇는다 · `validation` 기록은
`in_review`에서만, 그리고 마지막 `plan_submit` 뒤 plan-verifier의 `verify` ok 원장이 있어야 · `plan_submit`은 `planning`·`in_review`에서만 · `report_submit`은
`in_review`·`implementing`·`done`에서만 · `reason`·`result`·`validation`은 각 150자(선택 `result`도 같다).

식별자·라벨의 대응은 `CONTEXT.md` 「States」. 한국어 상태명(승인대기 등)은 v1/ApcH 시절
이름이며 이 저장소의 DB·MCP·템플릿에는 없다.

## 파이프라인 그래프

선택적 `qa` 노드는 implement와 accept 사이에서 항목 key를 가진 `qa-verifier`를
호출한다(Pro/Max). QA 진입 시 구현 완료 `done`을 기록하며, 현재 entry와 구현 커밋에 묶인
verify/ok·정상 report/ok·구조화된 pass 보고가 모두 있어야 accept로 간다. 실패·차단 보고는
wait-on-QA로 멈추고, 오래된 보고나 닫힌 실패 run은 완료 근거가 아니다. 최종 인수는 메인
루프만 한다. 기존 그래프·기본값은 보존한다. 계약과 배포 순서는
[qa-verifier.md](./qa-verifier.md)를 따른다.

QA 역할이 결과 없이 `agent_next`에 `agentRunId`를 명시하면 채널과 관계없이 현재 열린 역할
실행에만 연결한다. ID가 다르면 새 역할을 만들거나 사용량을 기록하기 전에 거부한다.
명시적으로 새 QA를 시작하는 기존 경로는 계속 사용할 수 있다.

선택적 `impl-verify` 노드는 implement와 accept 사이(`qa`가 있으면 그 앞)에서 항목 key를 가진
`impl-verifier`를 호출한다(Pro/Max). 진입 시 구현 완료 `done`을 기록하며, 현재 entry에서
verify/ok·정상 report/ok로 닫힌 run과 그 run에 묶인 보고가 있어야 다음 노드로 간다. 보고는
열린 결합 run, `docs/agents/impl-verifier/<KEY>.md` 경로, SHA 커밋, 현재 impl-verify entry가
있을 때만 받는다. 실패·차단 보고는 wait-on-impl-verify로 멈추고, 이전 entry의 run은 통과든
실패든 완료 근거가 아니다. 그래프에 이 노드가 있으면 인수는 커서가 accept에 선 뒤에만 받는다.
최종 인수는 메인 루프만 한다. Codex 도우미는 아직 이 디스패치를 거부한다. 계약과 배포 순서는
[impl-verifier.md](./impl-verifier.md)를 따른다.

순서의 단일 출처는 `packages/app-core/pipeline/pipeline.mjs`, 편집 원본인 `PipelineDefinition`, 펼친 실행 판인 `PipelineVersion`이다. `Pipeline`은 프로젝트 안에서 이름·보관 상태를 갖고 `PipelineRule`은 항목 type별 선택을 정한다. 런북에는 순서가 없다.

실행 판의 `PipelineVersion.pipelineId`와 `pipeline` 관계는 필수다. migration A가 기존 판을 기본 Pipeline에 연결하고, 별도 cleanup migration B가 null 부재를 확인한 뒤 NOT NULL을 강제한다. 새 프로젝트의 `Project.defaultPipelineId`는 지연 생성을 위해 nullable로 유지한다. 운영 적용은 A와 nullable 서버를 먼저 배포한 뒤 B와 필수 schema 서버를 배포하는 두 release 순서를 따른다. B는 기존 writer가 남긴 null을 자동 보정하지 않고 전환을 거부한다. 롤백·재도입은 [제안서의 배포·롤백 절](../proposals/completed/2026-10-16-multiple-pipelines.md)을 따른다.

- **앵커와 슬롯.** plan·implement·accept는 각각 한 번이며 순서가 고정된다. verify는 선택이며 plan과 implement 사이다. 새 정의에는 propose를 저장하지 않는다. doc-auditor·feature-scout는 앵커 사이에 반복 배치할 수 있다. 첫 생성은 접미가 없고 이후 #2, #3 등을 배정한다. 이동·다른 슬롯 삭제로 기존 ID를 바꾸지 않는다. doc-audit·scout는 기존 별칭이며 편집 정규화는 연결 게이트도 함께 옮긴다. 기본 그래프와 scout opt-in은 보존한다.
- **정의와 연결.** 정의는 steps/gates를 저장한다. `pipeline:<id>`는 같은 프로젝트의 활성 정의를 펼치며 `before-pipeline:<id>`는 펼친 첫 단계 앞 게이트가 된다. 순환·중복·앵커 역순은 거부한다. 앵커가 없는 조각은 다른 Pipeline 안에서 쓸 수 있지만 항목의 기본·규칙·선택 대상은 될 수 없다. 저장은 직접·간접 사용처도 재조립하고, 항목을 받던 사용처가 깨지면 전체를 취소한다. 실행 그래프가 같으면 기존 실행 판을 재사용한다.
- **선택과 발굴.** 현재 실행은 저장된 Discover work·Assign work 노드와 Selection policy를 따른다. Pipeline 탭의 Run rules는 기본 Pipeline과 유형별 예외를 설정하며 별도 자동 선택·발굴 스위치는 없다. 웹 Put on the board는 활성 실행 가능 Pipeline을 직접 고를 수 있다. 다운그레이드 후에도 저장된 기본·규칙과 항목 선택은 유지된다.
- **legacy 설정 보존.** `Project.autoProposeEnabled`·`Project.autoScoutEnabled`와 서버의 `setAutomaticPick`·`setAutomaticScout`는 기존 실행·초기 Default 변환 호환성을 위해 남는다. 폐기한 웹 Action·컨트롤을 다시 노출하지 않는다. legacy head의 설정 읽기와 오류 문구는 해당 호환 경로의 계약이며 현재 Pipeline 탭에 스위치가 있다는 뜻이 아니다.
- **legacy 발굴 중단.** 서버 호환 API는 `User → Project` 잠금 안에서 소유권·프로젝트 쓰기 접근을 검사하고 설정 저장과 열린 독립 Scout run 종료를 함께 수행한다. 꺼진 동안 독립 Scout `agent_next`는 단계·새 run을 주지 않고, 종료된 run의 `backlog_add`는 거부한다. 이미 전달된 로컬 지시 자체를 취소하지는 않는다. entry에 묶인 Scout 슬롯과 다른 에이전트는 유지한다. 레거시(format=null) 항목의 Scout는 독립 run과 구별되지 않으므로 실제 커서가 Scout에 있을 때 그 공유 run을 보존하고 호출을 허용한다. 레거시 슬롯이 없을 때는 일반 중단 규칙을 적용한다.
- **legacy migration.** `20261001000000_automatic_scout_control`과 기존 true 기본값·행은 보존한다. 웹 계약 정리에 새 migration이나 데이터 삭제는 없다.
- **게이트.** before-<slotId>는 해당 슬롯 앞 간선이다. before-propose는 없다. before-plan과 before-implement만 승인이 상태 전이를 함께 수행한다. 나머지는 same-status 감사 이벤트다. 새 형식의 승인은 읽어 둔 gateEntry(runId, entryId)를 그대로 제출해야 하며 잠긴 현재 회차에서 한 번만 소비된다. 과거 이벤트나 같은 timestamp는 재승인 근거가 아니다.
- **버전과 회차.** 새 PipelineVersion.format은 slots-v1, 기존 행은 null이다. 실행 판 번호는 프로젝트 전체의 증가 일련번호이고 정의 번호는 Pipeline별로 증가한다. 항목은 시작한 실행 판에 고정된다. 예외는 Proposed·slots-v1·열린 런이며 그 런에 묶인 AgentRun이 하나도 없는 경우다. 소유자의 웹 Change pipeline이 User → Project 잠금과 expectedUpdatedAt CAS 아래 다른 Pipeline의 현재 실행 판으로 다시 고정하고, 새 entryId로 머리에서 시작한다. 같은 상태 이벤트 `pipeline-changed:<옛 판 id>:<새 판 id>`를 human/web으로 남기고 필요하면 별도 자동 전이를 기록한다. 이후 pipeline_next의 version·entry도 새 판을 가리킨다. 이 변경은 두 MCP 서버에 없다. PipelineRun.entryId는 진입·reset마다 새로 생성한다. 기존 행의 nodes/gates를 backfill하지 않는다. 알 수 없는 형식은 거부한다. GET과 head 조회는 Pipeline·정의·실행 판을 생성하지 않는다. 첫 쓰기는 가상 기본을 지연 생성하며, 모든 쓰기는 User → Project 순서로 잠근 뒤 접근·플랜을 재검사한다.
- **실행 결합.** 새 dispatch 응답의 entry={runId,entryId,slotId}는 PipelineRun을 식별한다. agent_next는 이 entry에 결합하고 응답에 실제 agentRunId와 receipt={runId,revision,stepId}를 준다. 모든 outcome은 응답 receipt를 그대로 제출하며, 결합 실행은 entry도 함께 제출한다. agentRunId·stepId는 선택적 호환 필드이며 제출하면 receipt와 일치해야 한다. 현재 회차·단계·revision이 다르면 쓰기 전에 거부한다. 프로젝트 에이전트는 entry가 있어도 key를 생략한다. 항목 생성 전 PM은 결합 없는 실행이다.
- **완료 증거.** plan_submit은 planning→in_review를 같은 transaction에서 처리한다. verify는 validation_record로 완료한다. implement는 같은 AgentRun의 verify/ok, 결합 Report, 정상 report/ok 종료가 모두 필요하다. hold 보고는 완료가 아니다. 프로젝트 슬롯은 정확한 entry의 닫힌 AgentRun으로 완료한다. 다음 슬롯 진입에서는 이전 슬롯의 사실을 재사용하지 않는다.
- **구간 종료와 인수.** 구현 구간의 마지막 슬롯을 지난 뒤, before-accept를 기다리기 전에 서버가 pipeline:<versionId>로 done을 기록하고 result에 "Implementation span completed."를 추가한다. agent의 done 전이는 없다. accept는 acceptedAt이라는 별도 증거이며 생략할 수 없다. 인수 뒤 슬롯도 계속 진행한다.
- **저장과 상한.** 실제 run 개설은 소유자 User→PipelineRun→AgentRun 순서의 잠금 아래 fresh access·plan·소유자 전체 rolling 30일 수를 확인하고 생성한다. 열린 실행 재개는 계수하지 않는다. 단계 기록과 커서 CAS는 같은 짧은 transaction이고 템플릿·변수 렌더는 밖에서 한다. 실패 CAS는 원장까지 rollback한다. 계획 제출/hold로 닫힌 정확한 실행의 마지막 terminal outcome만 한 번 보충할 수 있다.
- **보고 식별자.** report_submit.runId는 AgentRun ID다. entry.runId와 혼동하지 않는다. 결합 없는 기존 보고도 감사 행으로 남지만 새 형식의 성공 증거는 아니다. 삭제 관계는 PipelineRun→AgentRun cascade, AgentRun→Report 참조 set-null이다.

### 문서 감사의 첫 요청과 재개

항목의 `slots-v1` 감사 배정에는 `agentNext`가 있다. 이 객체에는 `agent`와 발급된 `entry`만 들어 있다.
첫 호출에는 검증된 프로젝트·설치·클라이언트 문맥을 함께 쓴다. 배정 응답의 최상위 key는
메인 루프가 항목을 조회하는 데 쓰며 감사 역할에 전달하지 않는다. 구버전 서버에서도 같은
역할명과 원래 entry를 사용한다. 부모의 runId와 단계 응답의 agentRunId를 바꾸어 쓰지 않는다.

역할별 브리지가 entry와 현재 receipt를 확인한다. Claude의 기본 도구 훅은 하위 에이전트 ID와
세션 ID가 있으면 첫 감사 호출의 문맥을 고정한다. 공통 Git 디렉터리 아래 `harness/audit-bindings/`에
세션·하위 에이전트 ID의 해시를 파일명으로, 서버·프로젝트·실행 문맥의 해시를 내용으로 저장한다.
같은 역할 실행이 다른 entry나 독립 실행으로 바뀌면 거부한다. 파일은 권한 증명이 아니며 토큰과
본문을 포함하지 않는다. 구버전 플러그인은 이 디렉터리를 읽지 않는다.

서버는 동일 감사 entry의 닫힌 실행이 있으면 부모가 아직 다음 단계로 전진하지 않았더라도 재개설하지 않는다.
거부나 응답 유실 뒤에는 메인 루프가 해당 항목의 `pipeline_next`를 다시 확인한다. 같은 배정이
유효할 때만 결과 없이 재조회하며 이전 결과를 새 단계에 제출하지 않는다. 독립 감사의 완료는
해당 entry의 완료 증거가 되지 않는다.

## 보드 기록 규약

출처: ApcH `PROJECT_BOARD.md` 안내 블록(`de25a1c`). 그 블록은 v2에서 서버 규칙과
웹 도움말로 나뉘었고, 아래는 **사람이 읽어야 하는 규약** 쪽이다.

### 인수 다섯 조건

`done` 기록은 재현 검증 후에 받아들인다. 다섯 다 에이전트의 보고가 아니라 **직접 본 것**이어야 한다.

1. 변경 파일 목록 ↔ 계획서 「고칠 파일」 — 행위자 기록(`docs/agents/<행위자>/<항목ID>.md`)은
   규약상 같은 커밋에 함께 들어가므로 대조에서 제외한다
2. diff ↔ 계획서 「구현 스케치」
3. 검증 명령 직접 재실행
4. 백로그에서 그 항목이 제거됐는지 확인 — v2에서는 서버가 `removedAt`을 채우므로
   웹 백로그 화면이나 `backlog_list`로 확인한다
5. `결과`가 가리키는 상세 기록(`docs/agents/<행위자>/<항목ID>.md`)의 실재 확인

보고서의 제출 당시 인수 여부는 `Report.isAcceptance`에 저장한다. 재개나 이후 인수가 과거 보고서의 종류를 바꾸지 않는다.
기존 main-loop 보고서는 같은 트랜잭션의 report 감사 이벤트로 목적을 복원하며, 복원하지 못한 행은 null이다.

인수 기록은 `report_submit({ actor: "main-loop" })`으로 서버에 남긴다(`done`에서). 서버는 그 시각을
`BoardItem.acceptedAt`에 적고, 그때까지 항목은 배너에서 소유자 차례로 센다. 다섯 조건은 여전히 사람이
직접 재현하며, 기록은 그 결과를 적은 `docs/agents/main-loop/<항목ID>.md`다. 조건이 하나라도 깨지면
항목 상세에서 되돌린다(reopen, 사유 필수) — 계획이 유효하면 `implementing`, 아니면 `planning`.
`done`은 pipeline이 구현 구간 완료 증거를 확인한 상태이며 인수는 아니다.

### 게이트②가 승인하는 것

기록된 `planCommit`이다. 카드의 **Read the plan ↗**은 그 커밋을 연다. 검증 뒤 소유자가 계획서를
고쳤으면 커밋하고 세션이 `plan_submit`을 재호출해야 승인 대상이 된다 — 기록에 없는 편집은 승인된 것이
아니다. dev는 구현 전에 디스크의 계획서를 `planCommit`과 대조하고(`git diff --quiet <planCommit> --
docs/plans/<항목ID>.md`), 다르면 `blocked`로 멈춘다.

### 커밋 핸드오프

에이전트가 커밋 권한이 없어 멈추면 `agent_next({ outcome: "handoff", receipt, note: <준비된 파일 경로> })`를
보내고 멈춘다. 서버는 수락한 `AgentRunStep`과 revision 증가를 함께 저장하고, requires가 여전히 맞으면 같은 단계를 돌려준다 — 전진·분기·refused 증가는 없다. 배너는
열린 run의 **마지막 수락/이전** 원장 행이 handoff면 소유자 차례로 세고, 그 경로를 터미널 줄에 보여 준다. 소유자가
커밋한 뒤 세션이 outcome 없이 다시 부르면 그 단계가 이어진다. 옛 스텁(outcome 없이 멈추는 것)도 그대로
동작한다 — 서버가 침묵할 뿐 거부하지 않는다.

Claude 상주 실행기의 1회 실행(`/harness:watch --once`, watch 스킬 7절)에서는 그 실행이 보낸 역할의 핸드오프를
소유자 차례로 두지 않는다. 저장된 커밋 정책(항상 yes)이 소유자의 커밋과 계속 요청을 대신한다. 메인 루프는 인계 파일
하나만 런북 규칙대로 커밋하고, 같은 run을 outcome 없이 재개해 역할이 제출을 마치게 한다. 파일이 없거나 checkout
밖이거나 커밋·재개가 실패하면 그 항목만 기다린다. 앞선 실행이 남긴 핸드오프와 감시·foreground 세션의 핸드오프는
지금처럼 소유자 차례다. 서버 판정과 배너는 바뀌지 않는다. Codex 상주 실행은 위의 전용 도구 계약(`resident_commit`,
`resident_dispatch`)으로 핸드오프를 커밋하고 재개한다.

### 역할 커밋 경계

Claude 플러그인(0.6.5부터)의 PreToolUse 훅 `plugin/bin/harness-commit-guard.mjs`가 역할 서브에이전트의 셸 명령에서
`git commit`과 `git add`를 거부한다. 훅은 `if` 조건(`Bash(*git*commit*)`, `Bash(*git*add*)`와 같은 PowerShell 조건)이
맞는 호출에서만 뜬다. 판정은 아래 규칙이 한다.

- 입력에 `agent_id`가 없는 호출(메인 세션)은 보지 않는다. 메인 루프와 소유자의 `commit:no`는 지시문으로 지킨다.
- 세션의 프로젝트 루트(`CLAUDE_PROJECT_DIR`, 없으면 호출의 `cwd`)에서 위로 찾은 checkout 루트에 `workspaces` 배열이 있는
  `harness.json`이 있어야 판정한다. 연결되지 않은 저장소의 서브에이전트는 보지 않는다.
- `REPORT_AGENTS`의 역할은 언제나 거부한다. 역할은 위의 커밋 핸드오프로 파일을 넘긴다. 이유는
  `Stagekeeper: <role> does not commit. Leave the file uncommitted and send agent_next outcome handoff with its path as note; the main loop commits it.`다.
- `harness.json` `workspaces[].agent`의 역할은 그 checkout의 git 공통 디렉터리 `harness/watch.json`의 `commit`이
  false일 때만 거부한다. 이유는 `Stagekeeper: this session's commit policy is no. Leave the changes uncommitted and report them; the owner commits.`다.
  상주 실행기의 정책은 항상 yes라 여기에 걸리지 않는다.
- 명령은 따옴표와 주석 밖의 `&&`, `||`, `;`, `|`, `&`, 줄바꿈, 괄호, `$(`로 나눈다. 조각마다 환경 변수 대입과 `if`·`env`
  같은 앞말을 건너뛴 첫 단어가 `git`·`git.exe`(경로 포함)이고, 전역 옵션(`-C`, `-c`, `--git-dir`, `--work-tree` 등) 뒤
  하위 명령이 `commit`·`add`인지 본다. `bash -c`·`sh -c`·`pwsh -Command`의 인수는 한 번 더 같은 방식으로 본다.
- 입력이나 파일을 읽지 못하면 판정 없이 통과한다. 훅 자체가 실패해도 명령은 진행한다(`onFailure: "continue"`).
  별칭, 커밋하는 스크립트, `cmd /c` 같은 다른 실행기, 변수로 만든 하위 명령, 따옴표 안의 명령 치환은 찾지 못한다.
  보안 경계가 아니라 지시문 뒤의 안전망이다.
- Windows 번들은 같은 훅을 `harness.ps1 commit-guard`로 내장 Node에서 돌린다.

Codex는 역할에 임의 셸을 열지 않으므로 이 훅이 없다.

### `검증:` 줄 형식

```text
검증: 클린 패스 (YYYY-MM-DD, 무편집 N라운드)
```

메인 루프가 **무편집 클린 패스가 나왔을 때만** 쓴다. 결재함이 이 줄의 **존재만으로**
판정하므로(있으면 통과 칩, 없으면 「검증 전」) 클린 패스가 아닌데 쓰면 거짓 통과가 된다.
v2에서는 `validation_record`가 `in_review`에서만 받고, 되돌리기·재개 시 서버가 지운다. 그리고 마지막
`plan_submit` 뒤에 plan-verifier의 `verify` ok 원장이 있어야 받는다 — 검증 뒤 계획서를 고쳐 재제출했으면
그 검증은 옛 문서의 것이다(`report_submit`의 verify 벽과 대칭, `invariants.md`).

### `근거`·`결과`

각 150자 이내 요약이다. 상세는 `docs/agents/<행위자>/<항목ID>.md`에 쓴다.
`근거`는 **행을 만든 주체가 쓰고 이후 바꾸지 않는다** — pm 선정이면 pm, 소유자
직접 발주면 메인 루프. 게이트 결정과 검증 라운드 상세는 보드에 쌓지 않는다.

### `on_hold` 재개

보류 항목은 pm이 다시 올리지 않는다(`board_propose`가 거부한다). 소유자가 재개로 잇거나 백로그에서 제거한다.
보류 중에는 그 키의 `pipeline_next`가 어느 노드에서든 `wait`·`hold`로 답하고, 재개하면 그 단계의 답이 다시 온다.
게이트에서 멈춘 항목도 보류 중에는 웹과 세션 모두 승인을 거부한다(`This item is on hold. Resume it before approving.`). 재개한 뒤 실행이 게이트에 있으면 다시 승인할 수 있다.
계획부터 다시 쓸 것이면 `planning`으로, 기존 계획으로 이어갈 것이면 `implementing`으로 되돌린다.
화면의 주 버튼은 멈춘 자리(보류 이벤트의 `from`)로 돌아가는 쪽이다.

### 백로그 작성 규칙

사람은 Title만 필수다. Area·Source·Type은 선택이고 Source는 자유롭게 쓴다.
scout는 Title·Area·Source·Type을 모두 채운다. Area는 roster 안의 workspace 경로이며,
새 기능이라 아직 파일이 없어도 workspace는 있어야 한다. 담당이 없으면 보고서에만 남긴다.
pm은 빈 area에서 워크스페이스가 하나면 그 dev, 여럿이면 title/source로 배정하며
reason에 `area unset — guessed`를 적는다. 저장된 area는 고치지 않는다.

scout source의 첫 줄은 `Evidence: competitor` / `Evidence: users ask` / `Evidence: our hole`.
competitor는 URL과 왜 이 사용자에게 필요한지, users ask는 요청자·출처,
our hole은 관측과 코드 확정을 구분한 `file:line`을 적는다. `Effect:`와 `Cost:`를 덧붙인다.
자기 문장으로 확인한 사실을 쓰고 외부 문장은 복사하지 않는다. 서버는 이 문장 형식을 검사하지 않는다.

- Key는 모든 추가 경로에서 기존·제거된 ITEM 숫자 suffix의 최대값+1을 발급한다.
  최소 두 자리이며 99 다음은 ITEM-100. 기존 FEAT 등의 key는 바꾸지 않는다.
- `type`은 feat/fix/refactor/docs 또는 null. `addedBy`는 owner 또는 추가한 실행의 에이전트(work-discoverer/feature-scout)이며 서버가 열린 실행에서 정한다.
  공개 backlog 응답(중첩 응답 포함)은 type·addedBy·removedReason을 보이고 내부
  `typeSetBy`·`addedByRunId`는 내보내지 않는다.
- 사람의 type 변경은 읽어 둔 `typeBefore`에 대한 CAS이고, 제목만 고친 저장은 type 작성자를 바꾸지 않는다.
  비우면 type/typeSetBy 모두 null. `plan_submit`의 선택 type은 빈 값·에이전트 값을 채우거나
  바꾸되 owner 값은 보존한다. 다를 때만 응답에 `typeKept: "owner"`가 실린다.
  제출할 type의 근거는 커밋 전 계획서에 쓰며 응답을 받고 계획서를 다시 고치지 않는다.
- `backlog_add`는 `User → Project` 잠금 안에서 run 소속·열림, 누적 3건(제거분 포함),
  플랜 상한을 검사하고 key를 발급한다. 닫힌·타 프로젝트·다른 agent run은
  `backlog_add needs an open feature-scout run`, 누적 초과는 `this run already added 3 items`.
  토큰은 agent 정체를 인증하지 않으며 열린 scout run이 권한 근거다.
- 보드에 올리는 것만으로 제거하지 않는다. 완료는 `removedReason: done`, 사람 제거는 owner,
  Proposed 폐기는 discarded. In review 폐기는 백로그를 유지한다. 제거 시 removedAt도 함께 찍으며
  살아 있는 행의 removedReason은 null이다. 재열기는 두 열을 모두 null로 한다.
- 후보는 제거되지 않았고 최신 행이 미결도 보류도 아닌 백로그 항목이다.
  head는 미결 2건을 먼저 검사한다. 후보가 없을 때 Scout 노드가 이미 dispatch 중이면 head는 쉰다.
  그 다음 자동 발굴 설정을 검사하며 꺼져 있으면 사람이 백로그를 추가하도록 안내한다.
  마지막 추가·제거 시각 뒤 report/ok 수락 원장과 함께 닫힌 scout run이 있으면 다시 부르지 않는다.
  그래프에 묶인 scout 완료도 이 판정에 포함하며, 도중 닫힌 run은 포함하지 않는다.
  후보가 있으면 PM 자동 선택 설정과 dispatch 상한을 본다. head scout는 PM 자동 선택 설정과 상관없이 돈다.
  dispatch 상한에서도 선택된 agent의 열린 단독 run은 재개할 수 있다. 그래프 슬롯 run은 head가 이어받지 않는다.
  head scout는 entry 없이 receipt만 사용하고, 그래프 Scout는 기존 slot 결합 규칙을 따른다.

## 계획서 절 일곱

`docs/plans/<항목ID>.md`. `# <항목ID>: <제목>`은 문서 제목이지 절이 아니다.

1. 현재 동작
2. 문제
3. 고칠 파일
4. 구현 스케치
5. 테스트
6. 범위 밖 의존
7. 대안

## Execution receipts and board writes

Every outcome (ok, blocked, failed, handoff) requires the unchanged receipt from a prior step response. Calls without outcome remain read/resume calls. The server checks project, agent and key before auditing; unknown or foreign run IDs share one error and produce no ledger row.

A successful compare-and-swap on run ID, revision, step and closed state rotates revision and atomically records the accepted outcome and cursor/refusal changes. Standalone/legacy in-scope stale attempts record accepted:false; stale bound slot entries return without a ledger write; they never satisfy verification or drive handoff UI. Legacy accepted:null rows remain evidence. Rate limits use callerTokenId, falling back to the run opener only for legacy rows. All returned step bodies recheck requires.

A board-closed run may accept one final terminal outcome for its matching receipt and existing template step, unless an accepted/legacy terminal outcome already exists there. It changes revision but preserves closedAt. Closed-run responses are done:true with guidance for the next query; handoff and template-removed steps cannot be final terminal evidence.

Board mutations claim id, updatedAt, observed status and discardedAt:null before evidence/event writes. Human callers retain their supplied updatedAt token; agent/pipeline callers use the transaction read. Every write uses max(now, prior updatedAt + 1ms). Any later failure rolls back all earlier writes.

project_sync shares normalized workspace validation with the config parser. It reads the stored roster and validates the union inside a Serializable transaction before upserts. Omitted workspaces remain stored; P2034 returns a retry instruction without partial writes.

## 토큰 인증 사용 기록

`UserToken`의 nullable `lastUsedAt`은 작업 완료가 아니라 등록된 미폐기 credential을 받아들인 시각이다. MCP `/api/mcp`·`/api/mcp/owner`와 REST `/api/templates`, `/api/project`, `/api/runbook`, `/api/projects`, `/api/runner`, `/api/runner/models`, `/api/runner/credential`, `/api/device`의 인증 직후 내부 ID로 기록한다. 위임 자격의 요청은 부모 토큰의 행에 기록한다. downstream body·project·plan·tool 거부는 이미 받아들인 credential의 기록을 취소하지 않는다. 유효 hu_의 PROJECT_REQUIRED 401도 기록한다.

기록은 id·미폐기·(기존 시각 없음 또는 요청 시각보다 60초 이상 이전)의 원자적 updateMany다. 최초 기록은 즉시 저장하고 역순 요청·폐기 후 기록은 행을 바꾸지 않는다. 매 인증은 query를 await하므로 60초 조건은 행 변경만 줄이고 추가 DB 왕복·대기는 남는다. 부가 기록/진단 오류는 원래 인증 결과를 바꾸지 않으며 고정 메시지만 진단한다. 최초 인증 조회 실패는 기존대로 전파한다. 웹 목록·이름 변경·연결 해제와 기기 연결의 발급은 사용 기록이 아니다.

신규 writer는 발급 시 `usageTrackingStartedAt`만 설정한다. 기존 행은 backfill 없이 두 열 null이며 Unknown이다. 시작값만 있으면 Never used(추적 후 기록 없음), lastUsedAt이 있으면 UTC 분으로 표시한다. 기록은 완전한 감사나 실제 미사용 보증이 아니다. DB 확장 → 새 generated client/앱 → 구버전 worker drain 순서로 배포한다. 롤백은 nullable 열과 기록을 보존한다. 새 서버 렌더에서 목록을 갱신하며 polling·탭 간 자동 최신화는 없다.

## Dual-client 소스 계약

2026-10-03 구현한 공통 계약에 2026-10-24 Codex resident 후보를 연결했다. 현재 Windows의
실제 모델·설치·기본 graph 검증과 후보별 범위는 [resident 보고서](../test-reports/completed/2026-10-24-codex-resident-live.md)에
기록한다. 물리적 clean host·다른 OS·혼합 호스트와 배포의 남은 required 조건은
[runtime 보고서](../test-reports/active/dual-client-runtime-report.md)에서 추적한다.
2026-11-05 macOS 전체 실행 경로 구현 요청에 따라 Codex native bundle은 Windows와 macOS를 대상으로 한다.
macOS의 설치·명령·종료·복구 계약은 [macos-runtime.md](./macos-runtime.md)를 따른다.
그 밖의 OS에서 `harness-background --client codex`와
`harness-codex`의 `complete-init`·`prepare`·`next`·`dispatch`는 인자 해석 직후 token·서버 호출·상태 파일보다 먼저
`codex-platform`으로 거부한다. Claude resident, background의 status·stop·release와 `harness-codex`의 `stop`·`release`는
막지 않아 남은 로컬 세션을 정리할 수 있다. Codex skill도 같은 문장으로 helper 실행 전에 멈춘다.
macOS는 포함된 runtime이 없거나 바뀌면 시작하지 않는다. 소스 지원 범위와 실제 설치·모델 인수,
공개 배포 상태는 구분한다.

`GET /api/templates`, `pipeline_next`, `agent_next`의 선택적 `client`는 `claude|codex`이며
생략은 Claude다. Codex 성공 응답은 REST body 또는 MCP `ServerResult.item`의 text JSON 내부에
`runtime:{client:"codex",protocol:"harness-runtime-v1"}`을 포함한다. Claude의 기존 shape에는 추가하지 않는다.
client는 원장·승인·사용량 identity나 token scope에 저장하지 않는다. 다른 유효 caller도 같은
열린 run의 receipt와 slots-v1 entry를 재사용하며 기존 CAS·호출자 사용량 계약을 따른다.

REST는 요청 언어의 완전한 entitled bundle만 전달하고 언어 fallback을 하지 않는다.
MCP는 프로젝트 언어에 `CODEX.runbook.md` 행이 없을 때만 전체 영어 bundle로 fallback한다.
행이 있으나 불완전하면 거부한다. bundle은 Codex 런북·dev·플랜의 보고 역할과 공통 문서 네 개이며,
각 역할 stub과 런북에 정확히 한 개의 protocol marker가 있어야 한다. 단계는 기존 parser로 검증한다.
`agent_next`는 모든 단계 body를 먼저 render한 뒤 cursor/outcome transaction을 시작한다.
`pipeline_next`는 Codex bundle과 source hash를 확인한 뒤 lazy advance를 수행한다.

Claude 생성기는 받은 스텁을 그대로 쓰되 `plugin/runtime/claude-agent.mjs`의 `renderClaudeRole`로
plan-verifier의 `tools:`에만 `Write`를 더한다. front matter에 `tools:` 줄이 없거나 목록에 `*` 또는 `mcp__harness_owner`로
시작하는 항목이 있는 역할은 `Claude role <role> must list its tools without the approval server`로 거부한다.
하위 에이전트가 승인 서버 도구를 상속하지 못하게 하는 검사다. Claude Code가 세션을 worktree에 격리하면 해석할 수 없는
Bash 명령(코드를 담은 heredoc 등)을 거부하므로, 스크래치 하네스를 셸로 만들 수 없기 때문이다.
저장소를 바꾸지 않는 계약은 스텁의 Never 규칙과 런북의 *Verifier tree check*가 그대로 지킨다.
템플릿과 Codex 역할은 바뀌지 않으며 Codex plan-verifier는 계속 read-only sandbox다.

Codex `pipeline_next`는 매 호출에 현재 raw source의 `codexRunbookVersion`을 보낸다.
CRLF를 LF로 정규화한 치환 전 런북의 hash이며 생성 body의 hash가 아니다.
Claude의 기존 `runbookVersion` 함수와 init/seed의 정규화·stale 판정은 유지한다.
Codex stale/missing hash는 실행 거부이고 Claude advisory 계약은 변경하지 않는다.

Codex의 keyed `wait/on:handoff`와 overview item에는 현재 열린 실행에서 얻은 선택적
`resume:{agent,key,format,entry?,agentRunId}`를 추가한다. legacy null과 slots-v1을 구분하며,
이 projection은 실행을 새로 열거나 handoff를 지우지 않는다. helper는 명시적 계속 요청의
`--handoff-commit`과 현재 role/key의 준비 파일·commit을 확인한 후 같은 run에 outcome 없는 재개를 한다.
helper는 full SHA·파일 경로·LF 정규화 내용 hash·agent/key·기존 run/entry를 `commitHandoff`로
새 역할에 전달한다. 역할 시작과 plan/report 제출 직전에 commit·파일·실행 결합을 다시 확인한다.
인계 note는 저장소 안의 해당 산출물 상대/절대 경로를 받을 수 있다. 제출용 상대 `path`와
파일 도구용 `absolutePath`를 구분하며 저장소 밖 경로나 다른 역할/항목의 파일은 거부한다.
역할의 commit 생성 권한은 계속 false다. 소유자가 이미 커밋한 동일 산출물의 제출은 허용하며,
내용이 바뀌면 이전 커밋으로 제출하지 못한다. board의 planCommit과 인계 커밋은 별도 증거다.
승인 이후에는 저장된 next 조언 대신 현재 client/hash의 최신 pipeline 응답과 board 증거를 다시 읽는다.

0.6.35부터 확인된 QA 보고서의 인계를 재개한 Codex 역할에는 `report_submit`의 `qa` 입력만
제시한다. 역할은 준비한 판정과 증거를 그대로 전달하고 `qa.targetCommit`은 검증한 구현 커밋으로
유지한다. 도우미는 현재 배정과 보고 단계의 receipt, 인계를 대조해 항목·역할·보고서 상대 경로·
보고서 전체 커밋·실행을 붙인다. 기존 호출이 이 값을 명시하면 모두 일치해야 한다. 인계 없는 역할,
다른 보고서와 서버의 QA 판정 검사는 그대로다. 거부 시 접근, 입력, 인계 대조, 도구 호출 중
어느 단계에서 실패했는지와 분류만 진단에 남긴다.

0.6.36부터 상주 Codex가 직접 확인한 QA 보고서 인계는 같은 실행기 프로세스와 세션에서
이어갈 수 있다. 배정, 기존 AgentRun과 인계 후 receipt, 구현·계획 커밋, 보고서 커밋과
파일 해시를 함께 보관한다. 보고 전용 턴을 시작하려면 부모 실행 시간과 인계를 처음 확인한
뒤 300초인 복구 시간에 각각 150초 이상 남아 있어야 한다. 역할 준비 뒤에도 시간을 다시
확인한다. 부모의 시간이 부족하면 이전 실행의 자식·통신·등록을 정리한 뒤 같은 세션의
다음 실행으로 한 번 넘긴다.

복구는 현재 세션·배정·브랜치·파일을 대조하고 `board_get`의 `qaSubmission`을 조회한다.
시작하지 않은 보고 턴은 `unsubmitted`에서만 열 수 있다. 보고 전송 결과가 불명확하면
조회를 사용한다. `submitted`는 이번 요청과 같은 경로·커밋·판정이 저장됐다는 근거가 있을
때만 기존 receipt로 종료한다. 부모의 시간 한도가 먼저 끝났다면 이전 실행이 정리된 뒤 같은
세션의 다음 실행에서 소유권·권한·배정·receipt·파일·저장된 판정을 다시 대조한다. 보고가
`submitted`이고 종료를 보내기 전이었음이 확실할 때 복구 시간 300초 안에서 기존 receipt로
한 번 종료할 수 있다. 이미 종료를 보냈거나 전송 여부가 불명확하면 상태만 조회한다. `closed`는 추가 쓰기 없이
끝낸다. 불일치, 충돌, 미확정 상태는 중단한다. 인계 기록은 메모리에 있으며 실행기 재시작
뒤의 인계와 관리형 모델의 보고 절차는 각자의 기존 경로를 사용한다.

0.6.37부터 확인된 상주 Codex QA 인계의 보고 전용 턴은 `agent_next({})`로 이미 열린
보고 단계를 읽는다. `report_submit` 성공 뒤 `agent_next({outcome:"ok", receipt})`로 같은
단계를 종료한다. `receipt`는 조회 응답의 현재 값이고 `note`는 기존 길이 한도 안에서
종료에만 쓸 수 있다. 도우미가 프로젝트·역할·항목·실행·배정·클라이언트와 설치 정보를 붙인다.
이전 형식에 적힌 식별자는 현재 값과 일치할 때 허용하며 `entry`와 `agentRunId`의 `null`은
미지정으로 처리한다. `installation`을 명시하려면 도우미가 확인한 동일한 설치 정보가 있어야 한다.
알 수 없는 필드, 조회와 종료 입력의 혼합, 현재 단계와 다른 receipt, 새 인계 요청은 요청을
서버로 전송하기 전에 거부한다. 거부 진단은 조회·종료의 입력 검사, 소유권 확인, 전송 시도,
응답 검증을 구분한다. 전송 시도는 역할의 `agent_next` 동작을 기준으로 하며 서버의 수신 여부는
확인하지 못한다. 진단은 고정된 분류만 기록한다.

로컬 실행은 canonical common Git의 `harness/watch.json`, `watch.lock.json`, `watch.guard`를 공유한다.
기존 binding 다섯 key는 그대로이고 새 metadata는 top-level `client`, `mode`, `lifecycle`, `children`이다.
`poller`와 `children` 항목은 `{pid, nonce}`에 선택 key `at`(등록 시각)을 더할 수 있다. 옛 판은 이 key를 무시하고
PID만으로 판단하므로 잃어도 안전한 정보다.
누락 metadata는 Claude/watch/active다. foreground start는 활성 state를 덮어쓰지 않는다.
`mode`는 watch·foreground·resident(plugin 0.5.14, 상주 실행기)다. 옛 판은 resident를 손상 상태로 보고 거부한다 —
같은 저장소에서 섞여 돌지 않게 하려는 의도다. resident는 자기를 poller로, job 런처를 children으로 등록한다.
공통 session CLI의 stop은 token/config 없이 stopping을 기록하고 release는 stopping·poller null·children empty를 요구한다.
Codex adapter는 terminal turn 확인과 실제 child/bridge 종료 뒤 child를 정리한다. process death만으로
미확인 turn을 정리하지 않는다. Claude host는 자신의 native role/tool 완료를 직접 확인해야 한다.
포그라운드 잠금은 호스트 프로세스를 기록하지 않으므로, 호스트가 닫히면 stopping과 끝난 child 기록이 남아 release가
계속 quiescence-required가 된다. 이때 release는 foreground 잠금에 `processLeft`(poller 또는 살아 있는 child가 있는지)를
함께 돌려준다. owner가 그 세션이 닫혔다고 확인하고 `processLeft:false`에서 한 번 더 동의하면, Codex skill이
`release --session <id> --abandoned yes`를 실행한다. guard 안에서 같은 세션·stopping·foreground·poller 없음·기록된
child 모두 종료를 다시 확인한 뒤 잠금을 지운다. watch·resident 잠금과 살아 있는 child가 있는 세션에는 쓰지 않는다
(2026-10-27). 거부한 `prepare`의 locked 응답은 이 안내를 위해 `startedAt`을 함께 준다.
업데이트된 watch는 `--start --managed`를 사용한다. metadata 없는 legacy stop의 즉시 정리 계약은 유지하되
새 skill/adapter는 그 경로로 managed 잠금을 반납하지 않는다. guard·successor의 ID/nonce를 확인하며 자동 회수하지 않는다.

정지 요청은 잠금의 `lifecycle:"stopping"`과 함께 `harness/watch.stop.json`(`{schemaVersion:1, session, requestedAt}`)에도
남긴다. session·background·legacy watch의 stop이 이 파일을 쓰고, 소유자는 잠금의 lifecycle이나 이 파일 가운데 하나가
자기 session을 가리키면 stopping으로 다룬다(`lifecycleOf`). release는 둘 중 하나만 있어도 stopping으로 본다. 잠금을 지울 때
이 파일도 지운다. 형식을 읽을 수 없는 파일은 요청이 없는 것으로 본다. 이 파일의 형식은 잠금 형식과 따로 고정해,
잠금 형식이 바뀌어도 판이 다른 reader가 정지를 요청할 수 있게 한다. 옛 판 소유자는 이 파일을 모르므로 lifecycle도 계속 쓴다.

잠금의 회수 조건을 바꾸는 변경은 출시된 판의 reader가 새 잠금을 지우지 않도록 옛 판이 이해하는 값으로 표현한다.
옛 판이 무시하는 key에는 잃어도 안전한 정보만 둔다. `plugin/bin/harness-released-readers.test.mjs`는
`origin/main` 이력에서 찾은 출시 판과 현재 판의 release·legacy stop·status·`--stop`을 현재 writer가 만든
Codex·unsettled 잠금에 실행해 잠금이 남는지 확인한다. 살아 있는 Codex 실행기를 옛 판이 멈출 수 있는지와
죽은 Claude 실행기의 잠금이 여전히 회수되는지도 함께 확인한다.

macOS native child를 기록한 잠금은 `schemaVersion:2`이며 `{pid,nonce,sandbox:{kind,root}}`를 보관한다.
현재 reader는 lock v1/v2와 policy v1을 읽는다. 그보다 높은 잠금이나 정책은 `newer-state`로 다룬다. status는 `newer:true`와 session을
보이고, `--stop`은 그 session에 정지 요청 파일만 남기며, start·release·회수는 하지 않는다(읽기는 관대하게, 지우기는 엄격하게).
v2의 macOS sandbox child는 dead PID만으로 반납할 수 없다. 명시적 stop 뒤 설치된 scanner로
같은 서명의 모든 관찰 대상이 끝났음을 확인한 후에만 정산하며, `--abandoned yes`도 이를 생략하지 않는다.
그래서 이 판 이후의 reader만 남은 뒤에는 회수 의미를 바꿀 때 `schemaVersion`을 올리면 된다. 그보다 옛 판이 아직 쓰이면,
옛 판은 1이 아닌 `schemaVersion`을 손상으로 보고 정지도 못 하므로 PID 4 항목처럼 옛 판이 회수하지 않는 표현을 함께 둔다.

Codex role dispatcher는 모델 없는 effective config와 플랫폼별 실행 preflight 후 새 App Server thread를 시작한다.
역할의 `agent_next` 요청에서 선택적 `entry`·`agentRunId`의 null은 미지정으로 처리한다.
현재 dispatch 또는 직전 서버 응답의 binding을 주입하며, 명시된 다른 entry·실행 ID는 계속 거부한다.
공통 MCP parser는 기본적으로 객체 응답을 요구한다. 로컬 client의 `backlog_list`와
`board_list` 호출만 객체 배열 계약을 선택하며, 빈 배열도 유효하다. 오류 본문은 여전히
객체여야 하고 JSON-RPC ID·content 검사와 pipeline/agent 응답의 객체 계약은 유지한다.
CLI 탐색은 PATH의 지원되지 않는 Windows wrapper를 실행하지 않고 다음 후보를 검사한다.
npm wrapper는 package identity·entry와 실제 `--version` 응답을 확인한다. helper는 선택한 경로·
버전과 건너뛴 후보를 `cli-selected`로 출력하고, 그 실행 파일로 기존 App Server preflight를 수행한다.
다른 inherited MCP·plugin을 끄고 shell 환경을 `inherit="none"`으로 설정한다. 상속된 명시적 환경 값도 비우되
`PATH`와 대소문자 별칭에는 고정 시스템 도구 경로만 지정한다. POSIX는 `/usr/local/bin:/usr/bin:/bin`,
Windows는 시스템 디렉터리와 Windows PowerShell 경로다. 사용자 도구 경로·credential 값은 전달하지 않는다.
named filesystem/network policy와 도구 목록을 확인한다.
허용된 역할 MCP 도구만 개별 `approval_mode="approve"`로 설정하고 기본값은 `prompt`로 유지한다.
사용자 설정의 `harness`에 저장된 역할 밖 도구의 개별 허용은 `prompt`로 덮는다.
owner 도구·권한 상승 요청은 거부한다. legacy sandbox 설정이 named policy와 함께 남아 있으면 실행하지 않는다.
실제 적용된 설정이 역할 정책과 다르면 모델을 호출하지 않고, 다른 설정의 키 이름(값은 제외)을 담은
`codex-role-policy`로 실패한다.
파일 도구가 없는 PM을 제외하고, POSIX는 동일 named policy의 `command/exec`로 고정 marker를 먼저 확인한다.
POSIX preflight는 `cat` 명령의 경로 해석도 확인해 읽기 도구가 없는 셸에서 모델을 시작하지 않는다.
실행 불가 시 모델을 호출하지 않고 `codex-role-execution-unavailable`로 실패한다.
Windows native preflight가 실패했을 때 세션이 정지됐거나 소유권이 끝났으면 실행 불가로 보고하지 않고
그 소유권 오류로 끝낸다.
이를 재초기화·WSL 설치·다른 클라이언트 로그인으로 복구하도록 안내하지 않는다.
Stagekeeper 런타임 호환성 결함으로 보고하고 미확인 소유권과 역할 권한을 유지한다.
marker 성공만으로 파일 읽기/쓰기 격리 인수 통과를 선언하지 않는다.

Windows에서는 `plugin/runtime/role-files.mjs`가 역할별 localhost MCP bridge에
`role_file_read/list/search/write`를 추가한다. 서버 domain 도구 목록·managed 역할 TOML은
그대로이며 파일 도구를 서비스에 전달하지 않는다. PM에는 파일 도구를 주지 않는다.
로컬 도구의 bridge schema는 선택적 `project`를 받는다. 현재 dispatch의 project와 같은지
확인한 뒤 backend 호출에서 제거하며, 다른 값과 나머지 미허용 인자는 거부한다.
`rolePermissions`의 동일한 절대 경로 정책을 사용하고 가장 구체적인 규칙을 적용한다.
root deny, 외부/인증 경로 차단, 다른 workspace deny, Git·관리 파일 read-only를 유지한다.
실행기 상태 폴더(`<git common dir>/harness`)는 모든 역할에서 deny이고, plan-verifier는
`docs/agents/main-loop`도 읽지 못한다.
관리 경로가 아직 없어도 쓰기를 거부하며 device/UNC/ADS·junction/symlink/hardlink 별칭을
거부한다. 파일 쓰기는 현재 SHA-256 또는 신규 파일의 null을 요구하며 변경 시 거부한다.
허용 경로의 잘못된 hash 형식은 `-32602`, 쓰기 전 읽은 현재 hash와의 불일치는
`-32005`로 구분한다. 파일을 다시 읽고 현재 내용을 검토한 뒤 정확한 hash로 재시도할 수
있으며 해당 실패는 파일을 변경하지 않는다. 쓰기 중 파일 identity·내용 변경과 실제
권한·소유권 거부는 계속 일반 거부로 처리한다.
허용된 파일의 최초 읽기 또는 디렉터리 조회·검색에서 대상이 없으면 브리지는
`-32004`로 경로 부재를 알린다. [새 보고서와 이전 탐색 로그](#codex가-새-보고서와-이전-탐색-로그를-읽을-때)에 한해
현재 단계에 따라 파일 읽기가 정상 부재를 반환할 수 있다.
이 응답은 쓰기 권한을 부여하지 않는다. 현재 단계가 신규 파일 생성을 요구할 때만
`expectedHash:null`로 생성하며, 금지된 경로는 존재 여부와 관계없이 일반 거부로 남긴다.
읽기·검색·요청 크기는 제한되고 불완전한 검색은 명시하며 검증 성공으로 취급하지 않는다.

Windows preflight는 이 파일 backend의 실제 scratch 생성·읽기·hash 일치와 drive root
접근 거부를 모델 전에 확인한다. 파일 호출에도 `agent_next` receipt, active Codex 소유권,
완료·중지 fence를 적용한다. 겹친 정상 도구 요청은 역할별 제한된 큐에서 순차 실행한다.
최대 HTTP 요청/큐 길이는 각각 32, 역할의 총 도구 호출 예산은 100이다. 실행 직전에 최신
receipt와 active 소유권을 확인하고, 중지하면 대기 요청을 실행하지 않는다. bridge 종료는
진행 중 요청의 종료를 기다린다. broker는 고정 데이터 연산만 수행하며 모델 코드나
임의 명령을 실행하지 않는다. shell/unified exec는 Windows에서 비활성화한다.
역할 도구 실패는 `role-tool-failed`의 고정 reason/systemCode로 기록한다. resident는
generation과 함께 background log에, foreground는 stderr에 남긴다. native helper 실패는
검증된 stage·exit·출력 크기 진단을 포함한다. 도구 인자·경로·파일 본문·요청 ID·토큰과
임의 exception 문구는 남기지 않는다. 이 기록은 실패 원인 관찰이며 실행 권한이나 재시도
허용 범위를 바꾸지 않는다.

macOS에서 Codex가 명령을 실행하거나 등록 해제를 처리할 때 오류가 발생하면 로컬
`macos-command-settlement` 행을 남긴다. `phase`는 처음 관찰한 오류 지점인
`registration`, `activation`, `monitor`, `supervisor`, `quiescence`, `settlement` 중 하나다.
`systemCode`는 허용 목록에 있는 시스템 오류 코드이며 알 수 없으면 `null`이다.
`outcome`은 자식 등록을 확인하지 못한 경우 `not-confirmed`, 정산하지 못한 경우 `retained`,
세션이나 자식이 달라진 경우 `replaced`, 등록 해제를 마친 경우 `settled`다.
여기서 `settled`는 명령 자체의 성공을 뜻하지 않는다. 이 진단을 도구 거부로 중복 집계하지 않는다.
저장 공간이 부족한 동안에는 진단도 기록되지 않을 수 있다.

플러그인 0.6.43부터 기본 Codex 역할의 App Server 통신과 소유권 확인에서 실패가 관측되면
역할 호출마다 최대 한 번 `role-transport-diagnostic`을 로컬에 기록한다. 상주 실행은 백그라운드
로그, 일반 포그라운드 실행은 표준 오류를 사용한다. 호스트 정책 사전 점검과 메인 턴,
별도 관리형 모델 전송에는 이 역할 진단을 추가하지 않는다.

| 필드 | 의미 |
| --- | --- |
| `role` | 고정 역할명. 사용자 워크스페이스의 개발자 이름은 `dev`로 표시한다. |
| `firstCause` | 부모가 첫 오류에서 관측한 분류다. `stdin-error`, `response-parse`, `response-handler`, `process-error`, `process-exit`, `process-close`, `transport-notification`, `ownership-check` 중 하나다. |
| `systemCode` | 입력 파이프 또는 자식 프로세스 오류의 허용된 시스템 코드다. 모르면 `null`이다. |
| `ownership` | 소유권 확인 예외에서 확인할 수 있는 `phase`, `target`, `systemCode`만 담는다. 확인할 근거가 없으면 `null`이다. |
| `monitorTerminationRequested` | 소유권 확인을 담당하는 감시기가 자식에게 종료 신호를 요청했는지 나타낸다. |
| `exitCode`, `exitSignal` | 부모가 관측한 프로세스의 종료 코드와 허용된 신호다. 확인하지 못한 값은 `null`이다. |
| `turnStartRequested`, `turnStarted`, `matchingTerminal` | 턴 시작 요청 시도, 턴 식별자 수신, 같은 턴의 종료 알림 확인을 각각 나타낸다. |

첫 관측은 메모리에 보관하고 정리 단계에서 종료 정보를 덧붙인다. `process-exit`은 종료가 먼저
관측된 뒤 통신 실패가 확인된 경우다. 별도 종료 이벤트 없이 닫힘이 먼저 오면 `process-close`로
분류한다. 정상 종료 뒤 발생한 연결 닫힘은
실패로 세지 않는다. 응답을 해석하지 못한 경우와 해석한 응답을 처리하다 실패한 경우를 구분한다.
자식이 보낸 `transport/error` 본문의 임의 필드는 신뢰하지 않는다. 감시기의 종료 요청은 자식이 실제로
그 신호 때문에 종료됐다는 증거가 아니다. `matchingTerminal`이 참이어도 역할 판정 성공을 뜻하지 않는다.
통신 거부 응답, 사용량, 자식 등록 해제와 잠금 보존 조건을 변경하지 않으며 기존 도구 거부 수와
중복 집계하지 않는다. 원문, 표준 오류 내용, 파일 경로와 실행 식별자는 기록하지 않는다.
정리 때에도 저장이 불가능하거나 부모 프로세스가 그 전에 끝나면 이 행이 남지 않을 수 있다.

소유권 확인 중 보호 디렉터리의 `owner.json` 쓰기에 실패한 경우에는 정리 과정의 읽기 오류가
호출자에게 전달돼도 먼저 포착한 `state-write`와 `guard-owner`, 허용된 시스템 코드를 역할 진단에
사용한다. 이 정보는 해당 예외 객체에 연결된 메모리에만 남는다. 기존 예외, 파일 내용과 잠금
보존 규칙은 그대로다. 자식 내부의 실패가 프로세스 종료로만 관찰되면 부모는 종료 정보만 기록한다.

`role_command_exec` 입력 거부는 역할의 `role-tool-failed`와 메인의 `tool-refused`에
`commandInputReason`을 추가한다. 실행기가 해당 입력을 검사하면서 판정한 경우에만 첫 거부 조건을 남긴다.

| 사유 | 거부 조건 |
| --- | --- |
| `arguments-type` · `unexpected-field` | 인자가 객체가 아니거나 도구가 받지 않는 필드가 있다. |
| `command-missing` · `command-type` | 명령이 누락됐거나 문자열이 아니다. |
| `command-empty` · `command-too-long` · `command-nul` | 공백을 제외하면 비어 있거나 원래 문자열이 4,096 UTF-16 코드 단위를 넘거나 널 문자를 포함한다. |
| `cwd-format` · `cwd-not-directory` | 작업 폴더 형식이 잘못됐거나 허용된 위치에 디렉터리 대신 파일이 있다. |
| `timeout-invalid` | 제한 시간이 허용된 정수 범위를 벗어난다. |

도구 인자를 검사하기 전에 브리지가 프로젝트를 확인하고 일치하는 `project` 필드를 제거한다. 프로젝트·소유권·권한
거부는 명령 형식 오류로 분류하지 않는다. 디렉터리가 아닌 작업 위치의 기존 거부 코드는 Windows `-32000`,
macOS `-32602`다. 명령 원문, 임의 필드명과 작업 폴더명은 세부 사유에 넣지 않는다.

4,096단위는 스크립트 파일의 바이트 수와 다르다. 길이가 긴 검증 코드는 실행할 역할의 허용된 임시 폴더에
`role_file_write`로 준비하고 짧은 Node 명령으로 실행한다. 명령이 참조할 위치는 복사본의
`STAGEKEEPER_ROLE_SCRATCH`다. 파일을 준비할 때도 기존 쓰기 권한과 해시 검사가 적용된다.
입력 거부를 받은 도구는 자동으로 파일을 쓰거나 명령을 다시 실행하지 않는다.

`view_image`와 `request_permissions_tool`도 모든 역할에서 비활성화하며 effective config로
확인한다. 기존 named filesystem/network policy와 승인 거부는 유지한다.

Windows install bundle에 검증된 runtime이 있으면 `role-commands.mjs`가 모델 전에 실제
Node pipe 자식 실행·파일 허용/거부·AAP 전용 파일 거부·root listing 거부·부모와 자식의
loopback network 거부를 시험한다. 성공한 non-PM 역할에만 `role_command_exec`을 추가한다.
source-only checkout은 파일 backend를 유지하며, 잘못된 bundle은 명령 preflight에서 실패한다.
CLI의 shell/unified exec는 계속 비활성화한다.

명령은 같은 파일 정책으로 내보낸 repository와 role scratch의 새 복사본에서 실행한다.
Git·`.codex`·`.claude`·`.next`·`.env`(예제 제외)와 denied 경로를 제외하고 binary도 hash를
기록한다. alias/hardlink·복사 중 변경은 거부한다. 한 파일 128MiB, 100,000개·총 2GiB,
각 snapshot 준비 300초를 상한으로 둔다. 최대 8개 파일을 별도 buffer로 복사하며 모든
진행 중 복사를 join한 뒤 오류를 전파·정리한다. 실제 경로와 IO 전후 identity·mtime·size를
매번 확인하며 권한·경로 결과를 cache하지 않는다.
역할 SID 권한은 복사 전에 부여한다(helper `prepare`). 상속 권한은 빈 repository·scratch·runtime
루트에, root의 상속되지 않는 Traverse 권한은 복사 전 root에 둔다. 복사된 파일은 생성 시 상속하며
채워진 트리에는 ACL을 쓰지 않는다.
`cwd`는 repository 상대 경로다. 생략·빈 문자열·정확히 `.`는 repository root를 뜻하며,
중첩 `.`·`..`, 절대 경로와 Windows 특수 경로 문자는 계속 거부한다. 명령 인자 형식과
100~300000ms timeout 범위 오류는 MCP `-32602`로 반환하며 같은 권한 안에서 수정할 수 있다.
timeout을 주지 않으면 60000ms다.
소유권·파일 접근·실행 환경 거부는 일반 거부로 유지한다.
`STAGEKEEPER_ROLE_SCRATCH`는 복사한 scratch다.
전체 source/scratch hash·누락 수/경로·누락 목록 잘림을 결과에 포함한다. 결과의 단계별 소요
시간(`timings`, helper ACL 단계 `aclMs`)은 숫자 ms만 담는다. 모든 복사본 쓰기와
산출물은 버리며 원본으로 동기화하지 않는다. 원본 수정은 guarded 파일 도구를 사용한다.
누락된 Git·환경·network 의존성을 별도 인수로 남기고 exit 0을 전체 검증으로 해석하지 않는다.

Windows에서 PM과 `qa-verifier`를 제외한 역할의 Git 조회는 별도 `role_git_read` 고정 데이터 도구를 사용한다.
QA는 모든 플랫폼에서 파일·브라우저 도구만 사용하며 Git·명령 실행 도구를 받지 않는다.
`head`, `show`, `diff`, `status`만 제공하며 일반 명령 backend에 Git이나 원본 `.git`을
추가하지 않는다. 파일 선택은 절대 경로의 구체적인 허용 파일 최대 50개이며 같은 파일
정책·receipt·active 소유권·중지 fence를 적용한다. `show`는 한 파일만, `show/diff`의 ref는
HEAD 또는 해당 dispatch에 기록된 planCommit을 허용한다. 인계 재개에서는 검증된
commitHandoff.commit도 허용하되 그 인계 파일 하나에만 적용한다. 외부·다른 workspace·인증·환경
파일·directory·glob은 거부하고 전체 저장소 검증으로 해석하지 않는다.
여러 파일을 넣은 `show` 등 입력 형식 오류는 `RoleGitInputError`/MCP `-32602`로 반환한다.
허용된 commit의 tree 조회가 성공했지만 선택 파일이 없으면 `RoleGitPathMissingError`/
`-32004`로 부재를 알린다. 두 경우는 같은 범위에서 교정할 수 있다. 임의 ref·금지 경로·
실제 Git 실행 실패·소유권 상실은 계속 일반 거부이며 resident cycle을 종료한다.
현재 경로가 삭제되었거나 일반 파일로 바뀌어도 비교 commit에서 directory/tree·symlink·
submodule이면 거부한다. literal pathspec의 역사 tree 재귀로 금지된 하위 파일을
노출하지 않도록 HEAD와 조회 ref의 파일 type과 선택 범위를 먼저 확인한다.

기존 native Git의 고정 builtin 조회만 shell 없이 실행한다. 세션의 공통 Git 디렉터리와
worktree HEAD를 확인하고 객체·필요한 index를 새 owned 비공개 데이터베이스에 복사한다.
공통 디렉터리의 양쪽 경로에서 ancestor alias/link를 먼저 거부한 뒤 OS의 native realpath를
비교한다. Windows TEMP의 8.3 축약 이름과 Git이 기록한 긴 이름은 같은 실제 디렉터리이면
일치한다. 다른 저장소나 junction/symlink를 세션 binding으로 허용하지 않는다.
원본 config·hooks·credentials·replace refs·alternates·promisor 데이터는 사용하지 않는다.
소유자 환경을 전달하지 않으며 system/global config·pager·fsmonitor·외부 diff·textconv·
lazy fetch·submodule 조회를 비활성화한다. system/global config와 attributes 파일은 `NUL`
대신 조회 디렉터리의 빈 owned 파일을 가리킨다. 객체 alias/hardlink·복사 중 변경을 거부하고
파일 128MiB·100,000개·총 2GiB·준비 300초, 조회 10초·출력 1MiB를 상한으로 둔다.
표준 Git for Windows의 cmd/bin launcher 대신 같은 설치의 실제 builtin(2.56부터 `ucrt64`,
이전 판 `mingw64`)을 호출한다. launcher의 종료만 reader 종료로 계산하지 않으며 확인되지 않는 shim은 거부한다.
프로세스를 같은 소유권에 등록하고 중지 시 실제 종료와 reader EOF를 기다려 settle한다.

`diff`는 현재 HEAD에서 만든 private index와 현재 허용 파일을 사용해 선택한 HEAD/planCommit과
비교한다. 따라서 계획 이후 HEAD에 추가로 commit된 파일도 diff에 포함된다.
추적되지 않은 신규 파일은 `status`로 확인한다. `status`는 복사한 private index와 선택한
현재 파일을 사용하고 선택 파일의 assume-unchanged·skip-worktree flag를 복사본에서만
지운다. 이 flag로 실제 수정이 숨겨지면 검증 증거가 될 수 없다. 원본 index가 없으면
HEAD에서 복사본 index만 구성한다. ignore rules·rename 추적·filter·line-ending 변환을
재현하지 않는다. 응답에 commit·파일 hash·선택 파일 범위를 명시하고 원본 파일과 HEAD가
조회 중 변경되면 거부한다. Git 조회 산출물·index 변경은 버리며 원본 metadata 쓰기나
commit은 허용하지 않는다. 누락·거부·출력 상한은 blocked이며 성공 판정으로 사용하지 않는다.

trusted PowerShell/C# helper는 새 LPAC profile에 `registryRead`만 주며 AAP opt-out과
AppContainer SID·capability를 suspended process에서 확인한다. ACL은 새 owned root의
metadata와 복사본에만 부여한다. 원본 repository·인증·drive root의 ACL은 바꾸지 않는다.
실행 helper는 새 profile을 만든 뒤 그 SID가 준비한 SID와 같은지, root와 세 루트에 준비한 규칙이
있는지 읽기만으로 확인하고 다르면 실행하지 않는다.
Node의 일반 realpath/module semantics를 유지하기 위해 쓰지 않는 drive letter를 같은
logon session에 임시 매핑한다. process 전용 매핑으로 주장하지 않으며 정상 종료 확인 뒤
정확한 target을 지정해 해제한다. 자식은 같은 LPAC와 kill-on-close Job Object를 상속한다.
stdin EOF, 고정된 환경과 runtime/System32 PATH만 전달하며 network capability는 없다.
helper는 사용하는 Windows PowerShell 코어 모듈(Management·Utility)을 `$PSHOME`에서 절대
경로로 먼저 로드하며 host 모듈 경로의 자동 로드 탐색에 의존하지 않는다.

helper는 `prepare` 실행을 포함해 소유권 등록·active 확인 뒤에만 컴파일/실행하며 command 중에도 active를 확인한다.
신뢰된 compiler 임시 파일은 검증한 owned 하위 디렉터리에서 만들고, untrusted 실행 전에
같은 compiling process가 삭제한다. 실제 시작 marker와 종료 acknowledgement를 구분하며
컴파일 중 도착한 stop도 suspended 자식의 resume 전에 확인한다.
stop·소유권 상실·timeout·출력 상한·root 종료 시 job 전체를 종료한다. active process 0,
root terminal, output reader EOF, drive/profile cleanup을 확인한 nonce acknowledgement 뒤에만
tracked helper를 settle한다. 오류·ack 누락은 ownership과 owned 복사본을 보존한다. 명령이
끝난 트리에 ACL 변경을 전파하지 않으며 확인된 owned root만 삭제한다. 비정상 helper 종료의
남은 profile/drive는 명시적 복구 대상이며 자동 잠금 회수 근거가 아니다.

ack 누락 진단은 실패 경계·종료 코드·고정 stage·숫자 HRESULT/Win32·출력 바이트 수만 담는다.
stderr의 다른 줄이나 임의 메시지·경로·토큰은 반영하지 않는다. background의 손상 상태 진단도
고정 phase·파일 역할·오류 종류·허용된 시스템 코드만 기록하며, 기존 상태 보존과 시작 거부를 유지한다.
resident 실행 중 lifecycle·heartbeat·상태 저장·종료 정리에서 잡힌 상태 오류도 같은 진단을
고정 operation과 함께 기록한다. 진단 기록은 소유권 확인과 중지·정리 판정을 바꾸지 않는다.

종료 확인을 마친 owned 복사본을 삭제할 때는 Windows의 일시적인 실행 파일 잠금에 대해
Node의 100ms 선형 backoff로 최대 10회 재시도한다. 재시도 후에도 삭제가 실패하면 오류를
전파하며, 종료 미확인 상태의 소유권·복사본 보존 조건은 유지한다.

운영자는 고정 Node source와 libuv pipe backport로 만든 runtime·원본 npm·license를
`package-windows-plugin.mjs`로 전달한다. 완전한 verifier는 2026-10-28 owner 결정에 따라 plugin
source의 `skills/reconciling-proposals-with-codebase`에 공개로 포함한다. Claude Code가 읽는 문구는 이
스킬을 `harness:reconciling-proposals-with-codebase`로 부르며, 맨 이름은 같은 이름의 개인·프로젝트
스킬이 먼저 잡히므로 쓰지 않는다. 생성기는 이 추적 사본을
Codex skill 경로에 복사하고 두 사본의 checksum이 원본과 같은지 확인한다. Windows helper는
`bin/harness.ps1`에서 bundled Node를 검증해 실행하며 별도 Node/검증 스킬 설치를 요구하지
않는다. `runtime/windows/node`가
없는 source 설치에서는 `bin/harness.ps1`이 Claude helper를 PATH의 `node.exe`로 실행한다.
`codex` 작업이나 `--client codex` 호출은 같은 packaging 실패로 거부한다. runtime 디렉터리가
있으면 검증에 실패해도 PATH의 Node로 넘어가지 않는다. `bin/harness.ps1`도 Management·Utility
모듈을 `$PSHOME`에서 절대 경로로 먼저 로드한다. PowerShell 7의 모듈 경로를 물려받은 Windows
PowerShell은 `Get-FileHash`를 찾지 못해 올바른 bundle도 거부했다. generated binary는
public Git에 넣지 않는다. private 로컬 패키지 생성·시험과 실제
패키지 공개/설치는 별도 상태이며 완전한 Windows 인수와 출시 승인 전 readiness를 선언하지 않는다.

내용이 바뀐 install bundle은 Claude/Codex manifest의 버전을 함께 올린다. Claude Code의
같은 버전 update는 이전 캐시를 유지할 수 있으므로 새 파일을 같은 버전으로 배포하지 않는다.
업데이트 인수는 종료 코드만 확인하지 않고 실제 client의 설치/loader 경로에서 전체
inventory·runtime·완전한 verifier checksum을 새 배포물과 대조한다. 설치 변경 후 client를
재시작해 적용하며 이전 소유권/실행을 자동으로 회수하거나 이전 generated 파일을 채택하지 않는다.

parent HARNESS token 대신 일회성 localhost bridge capability만 child에 준다. verifier의 완전한 owner package를
scratch의 `.agents/skills/reconciling-proposals-with-codebase`로 복사하고, 원본·복사본의 checksum과 파일 수를
init metadata와 비교한다. 이 패키지만 scratch 쓰기 권한보다 좁은 읽기 전용 권한으로 지정한다.
owner `.codex` 인증 디렉터리는 계속 차단한다. 실제 skill 목록에서 복사본의 정확한 경로 하나를 확인해
그 skill만 활성화하며 같은 이름의 원본을 포함한 다른 skill은 비활성화한다. 부모 대화·판정 목록을 전달하지 않는다.
PM은 파일 도구가 없고 scout만 web search를 허용한다. Git metadata는 read-only이며 child commit은
main loop/owner로 handoff한다. 실제 모델의 tool/kernel 격리 증거는 별도로 필요하다.

### 스킬 유지보수 원칙

클라이언트별 스킬은 각 클라이언트의 실행 진입점을 소유한다. Claude의 plugin root 치환과
watch 완료 알림, Codex의 실제 스킬 경로 해석과 foreground·App Server 실행처럼 서로 다른
계약은 분리해서 유지한다. 비슷한 문구를 정리하면서 호출 이름·승인·중단·재개·지원 범위를
통일하지 않는다. 경로별 편집 원본과 검증 위치는 [플러그인 안내](../../plugin/README.md#편집-원본과-배포-경로)에 둔다.

공통 verifier는 `plugin/skills/reconciling-proposals-with-codebase/` 하나를 원본으로 유지한다.
Codex 설치 경로의 사본은 양 OS 패키징이 전체 리소스와 함께 만들고, 기존 checksum·완전성·실제
loader 검사를 유지한다. verifier 패키지 밖의 공통 문서에 의존시켜 독립 배포·staging 경계를
깨지 않는다. 이 경계는 일반 진입점 스킬의 참조 문서 배치와 구별한다.

짧은 OS 거부·권한·잠금·중단 조건은 각 진입점에서 직접 읽을 수 있게 남긴다. 코드가 판정할 수
있는 조건은 해당 helper·runtime이 계속 강제하며, 스킬은 그 결과에 따라 행동하도록 안내한다.
기존 문구 시험의 존재만으로 구조가 최적이라고 판단하거나, 추출을 위해 검사를 먼저 약화하지 않는다.

긴 반복 절차의 공통화는 실제 계약 불일치나 같은 이유의 반복 수정 근거가 있을 때 검토한다.
유지·직접 수정·추출의 대안과 소비자·변경 원본·설치 후 참조 경로·검증 대상을 먼저 정한다.
참조 구조가 바뀌면 설치된 클라이언트가 필요한 문서를 읽고 기존 정상·거부·중단 조건을 따르는지
확인한다. 줄 수 감소만으로 추출하지 않으며, 근거가 없으면 현재 배치를 유지하는 것도 완료 결과다.

## Failed acceptance and owner retry

`pipeline_next` at accept returns `{action:"wait", on:"acceptance", key, node:"accept", version, checks, note}` while an uncleared AcceptanceFailure exists. `board_get` includes the latest active failure even outside the History window. A main-loop report in done is refused while failed; other reporters retain their existing rules.

Only the owner web action runs acceptance again. Under User → Project → current run locks, owner authorization and expectedUpdatedAt CAS, it advances updatedAt, writes same-state `acceptance-retry` with human/web, and sets clearedAt to that event time. It neither advances the cursor nor changes acceptance/backlog. Reopen clears active failures in the same transaction and restores backlog as before. Both retain the audit rows. Retry is absent from both MCP registries.

Rollout requires compatible watch first, then the additive migration before server/web, then a verified full template bundle. Production migration, template seeding and marketplace changes require their own authorization.
## Optional GitHub repository list

GitHub list authorization is independent of the existing login and Project.disconnectedAt. The separate App requests Metadata read only;
its user token sees the intersection of user access and installation permissions. Manual URL/direct registration remains available without this authorization.
Public selection has no installation/revision requirement. Authorized selection carries repository ID, canonical owner/name, installation ID and connection revision;
the actual createProject Action revalidates them before token creation or registerWebProject. Editing only project details preserves authorized provenance.

`/api/github/connection/start` is an authenticated same-origin JSON POST. Its client performs top-level navigation from the returned fixed GitHub URL.
OAuth and installation callbacks consume separate single-use states bound to user, browser and expected revision; callbacks never register a project.
API routes authenticate directly because the proxy excludes `/api`. JSON endpoints use JSON 401 responses; top-level callbacks return fixed clean navigation URLs.
Private HTTP/fetch results use no-store. Browser request generations and expected-user checks prevent old-account results from repopulating the form.

Authorization/scope revision and refresh tokenVersion are separate fences. Refresh has one DB lease and stores the token pair atomically;
an uncertain or expired lease never retries the consumed refresh token. Disconnect clears local secrets before attempting individual token revocation;
an unconfirmed external revoke remains explicitly unconfirmed and never removes an installation or the user's whole grant.
Signed raw-body webhooks stop authorization or invalidate scope and deduplicate delivery IDs in the same DB transaction.

See [ADR-0006](../ADR/0006-optional-github-repository-list.md) and the README's optional-list setup for keyring, maintenance and activation/rollback contracts.

## 사용량 초기화권

- 사용자 생성 트랜잭션의 DB 트리거가 가입분 1장을 지급한다. 도입 시 기존 계정도 1장씩 받는다.
  재로그인은 지급하지 않는다. 삭제된 계정의 초기화권과 사용 기록은 함께 삭제된다.
- Polar에서 해당 계정의 Pro 또는 Max 구독 상품에 대해 실제로 결제된 양수 주문을 확인하면
  계정별 첫 결제분 3장을 지급한다. 주문을 오래된 순으로 확인하므로 기존 결제자도 동기화 시 대상이다.
  지급 키와 순번의 고유 제약은 소비 후에도 유지한다. 갱신·플랜 변경·재구독·중복 전송은 추가 지급하지 않는다.
  가입과 결제 지급분은 무기한이다. 수동 플랜 변경이나 체험 상태만으로 지급하지 않는다.
- 운영자는 이벤트와 보상에 대해 무기한이나 미래 UTC 만료 시각을 정한다. 계정별 요청 UUID로 중복 지급을 막는다.
  유효 기간은 만료 시각 직전까지다. 같은 만료 시각은 수량을 묶고 무기한은 마지막에 둔다.
  서버는 사용 가능한 묶음별 대표 ID·만료 시각·수량만 공개한다. 개별 지급 사유와 사용 시각은 DB에 보존한다.
- 웹 세션의 계정만 초기화할 수 있다. Free와 Pro에서 현재 사용률이 양수이면 직접 선택한 1장을 쓴다.
  Max는 보유만 가능하다. 사용 직전 계정 잠금 후 가입자의 현재 제한 상태와 서버가 검증한 웹 세션 버전을 확인하고,
  DB 시각으로 구간과 유효성을 확인한다. 잠금 대기 중 회원이 제한되거나 세션이 회수되면 초기화권과 사용량은 그대로다.
  화면을 연 뒤 한도 구간·플랜·사용률·초기화 버전이 변하거나 선택한 권이 만료·소진되면 변경 없이 다시 조회한다.
- 사용 시각 기록과 사용 횟수 0 설정, 초기화 버전 증가를 한 트랜잭션에 넣는다.
  현재 구간 시작과 종료 시각, 진행 중인 실행, 요청 제한은 유지한다. 같은 구간의 재전송도 추가 차감하지 않는다.
