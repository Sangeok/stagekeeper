---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-07"
approved-by: "user"
approved-at: "2026-12-07"
approval-scope: "결정 1~8의 구현, 영향 파일 표의 변경, Verification Plan의 검증. 커밋·푸시·PR·병합은 별도 지시."
completed-at: "2026-12-08"
verification-summary: "#582로 `dev`에 병합해 `main` `1647ee60`으로 승격했다. 단위·전체 시험, 공개 CI `shared-distribution-acceptance`의 Windows·macOS·macOS Intel 다리(저장된 연결로 두 서버 ready, macOS는 토큰 없이 먼저 띄운 데몬도 ready, 다른 서버는 failed), 임시 `CODEX_HOME`의 재연결 확인과 운영 재인수(`docs/test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md`)를 통과했다. 운영에서는 기기 연결 전부터 떠 있던 데몬에 재시작 없이 두 서버가 붙었고, 파이프라인과 세션 승인은 in-process 세션에서 확인했다. 데몬 세션에서 모델이 도는 파이프라인은 돌리지 않았다."
closed-at: null
closed-by: null
closed-reason: null
owners: ["user:Sangeok"]
related:
  - "docs/test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md"
  - "docs/bugs/completed/2026-12-08-codex-daemon-mcp-start-fails.md"
  - "docs/proposals/completed/2026-12-06-single-token-device-connect.md"
  - "docs/test-reports/completed/2026-12-07-codex-539d1fa-acceptance.md"
  - "docs/architecture/protocol.md"
  - "https://developers.openai.com/codex/mcp"
---

# Codex MCP 연결이 토큰을 기기 저장소에서 직접 읽게 하기

## Summary

Codex는 `harness`·`harness_owner` MCP 서버의 토큰을 환경 변수 `HARNESS_TOKEN`에서 읽는다. 관리형 데몬
모드에서는 데몬 프로세스의 환경만 읽기 때문에, 기기를 연결하기 전에 시작된 데몬에서는 두 서버가 시작되지
않는다([버그 문서](../../bugs/completed/2026-12-08-codex-daemon-mcp-start-fails.md)). 이 제안은 등록의
`bearer_token_env_var`를 Codex의 `http_headers_helper`로 바꾼다. helper는 연결마다 기기 저장소에서 토큰을
읽고, 저장된 서버가 등록 주소와 같을 때만 `Authorization` 헤더를 낸다. 토큰이 기기에 저장돼 있으면 데몬을
쓰든 안 쓰든 같게 동작한다. init 뒤나 기기를 다시 연결한 뒤에도 Codex나 데몬을 다시 시작할 필요가 없다.
세션 승인은 그대로다.

## Goal

- 기기에 연결을 저장한 사용자는 Codex를 데몬으로 쓰든 데몬 없이 쓰든 `harness`와 `harness_owner`가 붙는다.
- 기기를 다시 연결하면 다음 Codex 세션부터 새 토큰을 쓴다. 데몬이나 터미널을 다시 시작하지 않아도 된다.
- Codex 세션 승인(`harness_owner`, 호출마다 묻기)은 지금과 같다(2026-12-06 제안서 결정 1·8).
- 작업 유형: 플러그인 인증 전달 방식 변경, Codex 사용자 설정 등록 계약 변경, 안내 문구와 문서 갱신.

비목표:

- Claude Code 등록 방식. Claude Code는 데몬이 없어 이 결함이 없다. Claude Code도 MCP 헤더 helper를 지원하므로
  같은 방식으로 맞추는 일은 필요해지면 별도로 다룬다.
- 환경 변수로만 준 토큰을 Codex MCP 연결에 쓰는 것(결정 2).
- MCP OAuth 인가 서버(2026-12-06 제안서 비목표와 같음).
- Codex 데몬 자체의 동작 변경.

실패로 보는 결과(기술적으로 동작해도):

- 토큰 값이 Codex 설정 파일, 명령 인자, 플러그인 출력, 로그에 남는다.
- 역할 실행이나 관리형 메인 루프가 소유자 토큰으로 서버를 부를 수 있다.
- 저장된 연결과 다른 서버로 토큰이 간다.
- macOS나 Windows 한쪽에서만 동작한다.

## Proposal Size

`proposal-size`: `standard`

선택 근거: 인증 정보 전달 경로를 바꾸고, Codex 사용자 설정의 등록 계약이 바뀌며, 다섯 개 이상 파일이 바뀐다.

## Current State

- 등록: `harness-codex complete-init`이 `codex mcp add <이름> --url <주소> --bearer-token-env-var HARNESS_TOKEN`으로
  두 서버를 등록하고 `codex mcp get --json`으로 url·변수 이름을 확인한다(`plugin/bin/harness-codex.mjs:67-95`).
  `harness_owner`는 App Server의 `config/value/write`로 `default_tools_approval_mode = "prompt"`를 쓰고
  `config/read`로 다시 읽어 확인한다(`plugin/runtime/codex-server.mjs:76`).
- 저장소: macOS·Linux는 `~/.stagekeeper/env`(600)에 `export HARNESS_TOKEN='…'`·`export HARNESS_SERVER='…'` 두 줄,
  Windows는 사용자 환경 변수(`HKCU\Environment`)다(`docs/architecture/protocol.md:93-105`).
- 해석: 플러그인 스크립트는 저장된 서버가 대상 서버와 같을 때 저장된 토큰을 먼저 쓰고, 아니면 `HARNESS_TOKEN`을
  쓴다(`docs/architecture/protocol.md:107-117`, `plugin/runtime/connection.mjs:19-29`). MCP 등록만 환경 변수를
  읽으므로 "클라이언트 재시작 뒤 새 프로세스 환경에서 값을 받는다"(`docs/architecture/protocol.md:116`).
- 역할 실행, 관리형 메인 루프, 격리 모델 turn은 사용자 설정을 읽은 뒤 `inheritedPolicyOverrides`가 만든
  `-c mcp_servers={…}`로 App Server를 띄운다. 이 덮기는 `harness`를 자기 주소·도구·
  `bearer_token_env_var = "HARNESS_ROLE_CAPABILITY"`로 바꾸고 다른 MCP 서버를 끈다
  (`plugin/runtime/codex-server.mjs:59-72`, 호출: `plugin/runtime/codex-thread.mjs:274`,
  `plugin/runtime/model-transport.mjs:124`, 메인 루프는 `plugin/runtime/codex-main-loop.mjs:173`에서 앞의 것을 쓴다).
  실행할 때 `HARNESS_ROLE_CAPABILITY`에 매번 새 무작위 값을 넣는다(`plugin/runtime/codex-thread.mjs:395`,
  `plugin/runtime/codex-main-loop.mjs:176`, `plugin/runtime/model-transport.mjs:79`). 덮은 결과는
  `assertRolePolicy`가 확인하며, 지금은 `http_headers_helper`를 보지 않는다(`plugin/runtime/codex-server.mjs:97-143`).
- 플러그인에는 Codex 최소 버전 확인이 없다.
- 안내: init은 연결 뒤 "새 터미널에서 Codex를 다시 시작"하라고만 한다
  (`plugin/codex/skills/harness-init/SKILL.md:53-54`).

### 확인한 Codex 동작

2026-12-07에 Codex 0.174.0(macOS ARM64)과 임시 `CODEX_HOME`, `dummy-` 값만 기록하는 가짜 MCP 서버로
확인했다. 데몬에는 TUI로 붙거나, 모델 없이 `codex app-server proxy`로 제어 소켓(WebSocket)에 붙어
`thread/start`를 보내고 `mcpServer/startupStatus/updated` 알림과 서버가 받은 헤더를 봤다. 실제 데몬과 실제
토큰은 쓰지 않았다.

| ID | 조건 | 결과 |
| --- | --- | --- |
| C1 | 토큰 없는 환경의 데몬, `http_headers_helper`가 파일에서 토큰을 읽음 | helper가 데몬의 자식으로 실행됐고 서버가 그 토큰을 받았다 |
| C2 | C1에서 파일의 토큰만 바꾸고 새 세션 | 데몬을 다시 시작하지 않았는데 새 토큰을 보냈다 |
| C3 | helper 값에 인자를 붙임 | 셸 명령으로 실행됐다. Codex 소스상 macOS·Linux는 `sh -c`, Windows는 `%COMSPEC% /Q /D /C`다 |
| C4 | 데몬 없이(`codex exec`) helper가 `$HOME/.stagekeeper/env`를 읽음 | 토큰을 보냈다. 저장된 서버가 등록 주소와 다르면 보내지 않았다 |
| C5 | 데몬 없이, 토큰이 환경 변수에만 있음 | helper는 정리된 환경(기본값 `HOME`·`PATH` 등)에서 실행돼 토큰을 보지 못했고 `Authorization` 없이 요청했다 |
| C6 | `bearer_token_env_var`와 helper를 함께 등록, 환경 변수 없음 | 연결을 시도하지 않았다(지금의 실패와 같음). 환경 변수가 있으면 그 값이 helper보다 앞섰다 |
| C7 | helper에 환경 변수 전달(`http_headers_helper_env_vars`), 토큰이 환경 변수에만 있음 | 데몬 없이는 보냈고, 데몬에서는 데몬이 그 변수를 갖지 않아 `Authorization` 없이 요청했다 |
| C8 | 사용자 설정의 `harness`에 helper가 있고 `-c mcp_servers={harness={…}}`로 덮음 | 유효 설정에 사용자 helper가 그대로 합쳐졌다. 덮는 쪽에 `http_headers_helper`를 주면 그 값으로 바뀌었다 |
| C9 | 이미 있는 항목을 `codex mcp add`로 다시 등록 | 항목 전체가 바뀌어 `bearer_token_env_var`, helper, 도구별 설정이 모두 사라졌다 |
| C10 | App Server `config/value/write`로 `mcp_servers.harness.http_headers_helper`를 씀 | 설정 파일에 쓰였고 `config/read`가 같은 값을 돌려줬다 |
| C11 | `--strict-config`로 띄운 App Server, MCP 항목에 모르는 키 | "unknown configuration field"로 시작하지 않았다. `http_headers_helper`는 받아들였다 |
| C12 | 토큰 없는 데몬이 떠 있는 채로 설정 파일의 등록을 `bearer_token_env_var`에서 helper로 바꿈 | 바꾸기 전 세션은 "HARNESS_TOKEN … is not set"으로 실패했고, 바꾼 뒤 세션은 데몬을 다시 시작하지 않았는데 helper 토큰을 보냈다 |

공식 문서와 소스에서 확인한 것:

- `http_headers_helper`는 헤더 이름과 문자열 값의 JSON 객체를 출력하는 로컬 명령이다. Codex는 연결마다 helper
  헤더를 캐시하고, 같은 출처 POST가 401·403이면 한 번 다시 실행해 값이 바뀐 경우에만 재시도한다. 명시적
  bearer 토큰과 OAuth가 helper의 `Authorization`보다 앞선다(https://developers.openai.com/codex/mcp).
- helper는 10초 안에 끝나야 하고 출력은 64 KiB까지다(openai/codex 0.174.0
  `codex-rs/http-headers-helper/src/lib.rs:21-22`). helper 헤더는 서버와 같은 출처의 요청에만 붙고, MCP 요청의
  리디렉션은 따라가지 않는다(`codex-rs/rmcp-client/src/http_headers.rs:170`, `:195-196`). 환경 변수 전달을 쓰려면
  helper가 절대 경로 실행 파일이어야 하고, Windows에서는 `.exe`여야 한다(openai/codex #64672).
- MCP helper는 openai/codex #38245(2026-08-12 병합)로 들어왔다. 첫 릴리스는 0.148.0이다. 0.147.0의
  `codex-rs/config/src/mcp_types.rs`에는 helper가 없고, 0.148.0 태그는 병합 커밋을 포함한다. CI가 고정한
  0.167.1에도 있고, 0.167.1에는 관리형 데몬(`codex-rs/app-server-daemon`)도 있다.
- Windows에서 helper가 받는 기본 환경에는 `PATH`·`SYSTEMROOT`·`COMSPEC`·`USERPROFILE`이 있다
  (`codex-rs/protocol/src/shell_environment.rs`).
- `codex mcp add`에는 helper 옵션이 없다.

## Approaches

| 안 | 내용 | 판단 |
| --- | --- | --- |
| A | 연결 뒤 `codex app-server daemon restart` 안내 | 버림. Codex 업데이트 때 업데이트 루프가 토큰 없는 데몬을 다시 띄워 또 깨진다 |
| B | 플러그인의 stdio 중계기가 저장소에서 토큰을 읽어 HTTP로 전달 | 버림. MCP 전송을 새로 구현해야 하고, 사용자 설정에 플러그인 버전이 든 경로를 적어야 한다 |
| C | Codex 설정에 토큰 값을 직접 적음 | 버림. 공유되는 설정 파일에 평문 토큰이 남는다 |
| D | `bearer_token_env_var`와 helper를 함께 등록 | 버림. 환경 변수가 없으면 연결을 시도하지 않는다(C6) |
| E | helper가 환경 변수도 받아 저장소 다음으로 씀 | 버림. 데몬에서는 효과가 없어 데몬 여부에 따라 동작이 갈리고(C7), Windows에서는 `.exe`가 필요해 쓸 수 없으며, 버전 없는 경로에 helper 파일을 따로 둬야 한다 |
| F | MCP OAuth | 버림. 인가 서버를 새로 만들어야 한다 |
| G | helper가 기기 저장소만 읽음 | 채택 |

## Scope

포함 범위:

- Codex 사용자 범위 `harness`·`harness_owner` 등록을 helper 방식으로 바꾸고, 예전 등록을 바꿔 쓴다.
- 역할 실행·관리형 메인 루프의 `harness` 덮기에 helper 무력화를 넣고 정책 검사로 확인한다.
- init 안내: Codex는 저장된 연결이 필요하다는 것과, 재시작 대신 새 세션을 열라는 것.
- 아키텍처·사용자 문서, 플러그인 버전, 시험과 macOS 실제 Codex 리허설.

제외 범위:

- Claude Code 등록, 서버 인증 방식, 기기 저장소 형식.

## Proposal

### 결정

1. **토큰 전달**: 두 등록에서 `bearer_token_env_var`를 없애고 `http_headers_helper`를 둔다. Codex는 연결마다
   helper를 실행해 헤더를 받는다(C1·C4).
2. **토큰 출처는 기기 저장소뿐이다.** helper는 환경 변수를 읽지 않는다. 그래야 데몬 여부와 상관없이 같은 결과가
   나온다(C5·C7). 저장된 토큰이 먼저라는 지금의 해석 규칙(`protocol.md:112-114`)과도 맞는다. Windows 백그라운드
   실행기의 자동 시작도 이미 저장된 토큰이 있어야 한다(`plugin/bin/harness-background.mjs:560`).
3. **서버 확인**: helper는 저장된 서버가 등록할 때 정한 기준 주소와 정확히 같을 때만 토큰을 낸다. 기준 주소는
   등록 주소를 `serverUrl`로 정규화한 값이다. 기기 연결도 `serverUrl`로 만든 주소를 저장하므로
   (`plugin/bin/harness-connect.mjs:80`, `:99`) 같은 서버면 문자열이 같다. 다르면 `{}`를 출력해 토큰을 보내지
   않는다(C4).
4. **helper는 등록 안의 명령 한 줄이다.** 따로 파일을 두지 않아 플러그인 경로나 버전에 묶이지 않는다.
   - macOS·Linux(`sh -c`):

     ```sh
     [ -f "$HOME/.stagekeeper/env" ] && . "$HOME/.stagekeeper/env"; if [ -n "$HARNESS_TOKEN" ] && [ "$HARNESS_SERVER" = '<기준 주소>' ]; then printf '{"Authorization":"Bearer %s"}' "$HARNESS_TOKEN"; else printf '{}'; fi
     ```

   - Windows(`cmd /C`): `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -EncodedCommand <스크립트>`.
     스크립트는 `[Environment]::GetEnvironmentVariable('HARNESS_TOKEN','User')`와 `HARNESS_SERVER`를 읽어 같은 규칙으로
     JSON을 출력한다. `-EncodedCommand`로 따옴표 해석을 피한다.
   - 기준 주소에는 따옴표가 들어가지 않는다(`device-store.mjs`의 `validServer`가 거부한다). 저장된 토큰은
     `hu_` 뒤 `[A-Za-z0-9_-]` 43자만 받으므로(`plugin/runtime/device-store.mjs:21`,
     `plugin/lib/tokens/format.mjs:8`) JSON과 셸 따옴표를 깨지 않는다.
5. **등록 절차**: 서버마다 `codex mcp add <이름> --url <주소>`로 등록한다. 이 명령은 같은 이름의 항목 전체를
   바꾸므로 예전 등록의 `bearer_token_env_var`도 함께 사라진다(C9). 이어 App Server의 `config/value/write`로
   `http_headers_helper`를 쓰고(C10), `harness_owner`에는 지금처럼 `prompt` 설정을 쓴다. 확인은
   `codex mcp get --json`의 변수 이름 비교 대신 `config/read`로 url, helper 값, `bearer_token_env_var` 없음,
   `harness_owner`의 `prompt`를 다시 읽어 한다. 등록 뒤 어느 단계든 실패하면 `harness_owner`를 지우는 지금의
   되돌림 규칙(`protocol.md:635-639`)을 그대로 쓴다.
6. **역할 실행, 관리형 메인 루프, 격리 모델 turn**: 셋 다 `inheritedPolicyOverrides`를 쓰므로 그 `harness` 덮기에
   아무 헤더도 내지 않는 helper(macOS·Linux `printf '{}'`, Windows `echo {}`)를 넣어 사용자 helper가 합쳐지지
   않게 한다(C8). `assertRolePolicy`는 유효 설정의 helper가 그 값인지 확인하고 다르면 `codex-role-policy`로
   거부한다. 역할 자격 `HARNESS_ROLE_CAPABILITY`는 명시적 bearer라 helper보다 앞서므로, 무력화가 빠져도 소유자
   토큰이 서버로 가지는 않는다. 무력화는 역할 프로세스가 저장된 토큰을 읽는 일 자체를 막는다.
7. **init 안내**: Codex MCP는 저장된 연결로만 인증한다. `harness-connect --check`가 `connected`이고 `source`가
   `env`이면(`plugin/bin/harness-connect.mjs:68`), 그 연결로는 Codex의 Stagekeeper 도구가 인증되지 않는다고 알리고
   브라우저 기기 연결(`--start`, `--wait`)을 권한다. 소유자가 거절하면 init은 계속하되, 기기를 연결하기 전에는
   Codex의 Stagekeeper 도구를 서버가 거부한다고 알린다. 연결 뒤에는 터미널이나 데몬을 다시 시작하라는 대신 새
   Codex 세션을 열라고 안내한다. 떠 있던 데몬도 다음 세션부터 새 등록을 읽고(C12), 토큰이 바뀌어도 다음 세션부터
   새 토큰을 쓴다(C2).
8. **Codex 최소 버전 0.148.0**: helper가 처음 들어간 릴리스다. `complete-init`은 등록 전에 Codex 버전을 읽고,
   그보다 낮으면 등록하지 않고 Codex를 업데이트하라고 안내한다.

### 결과

| 경우 | 지금 | 바꾼 뒤 |
| --- | --- | --- |
| 데몬 + 기기에 저장 | 데몬이 시작될 때 환경에 토큰이 있었을 때만 동작 | 동작 |
| init 전부터 떠 있던 데몬 | 데몬을 다시 시작해야 동작 | 다음 세션부터 동작(C12) |
| 데몬 없음 + 기기에 저장 | 터미널 환경에 토큰이 있을 때만 동작 | 동작 |
| 데몬 없음 + 환경 변수로만 줌 | 동작 | 인증 없이 요청. init이 기기 연결을 안내 |
| 데몬 + 환경 변수로만 줌 | 실패 | 인증 없이 요청. init이 기기 연결을 안내 |
| 기기 재연결 | 재시작해야 적용 | 다음 세션부터 적용 |

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `plugin/bin/harness-codex.mjs` | update | `registerMcpServers`의 등록·확인(결정 5), Codex 최소 버전(결정 8) | medium: 등록 계약 변경 |
| `plugin/runtime/codex-server.mjs` | update | helper 명령 생성, `inheritedPolicyOverrides`의 무력화 helper, `assertRolePolicy` 확인, App Server 설정 쓰기 | medium: 역할 격리 경계 |
| `plugin/bin/harness-codex.test.mjs`, `plugin/runtime/codex-server.test.mjs` | update | 등록 모양, 되돌림, 토큰 값 미출력, 역할 helper 무력화 | low |
| `plugin/bin/harness-session.test.mjs`, `plugin/runtime/role-files.test.mjs`, `scripts/rehearsals/support/model-client-fixture.mjs` | update | 유효 설정 fixture에 무력화 helper가 있어야 새 정책 검사를 통과한다 | low |
| `plugin/codex/skills/harness-init/SKILL.md` | update | 결정 7의 안내 | low |
| `scripts/rehearsals/rehearse-shared-distribution.mjs` | update | 실제 Codex로 MCP 인증 확인. 지금은 토큰을 환경 변수로만 넘기므로(262-273행) 기기 저장소에 넣도록 바꾼다 | medium: CI 시간 |
| `docs/architecture/protocol.md` | update | 93-117행의 해석·재시작 문구, 635행의 Codex 등록 | low |
| `docs/architecture/verification.md` | update | CI 표의 "공유 배포 실물 설치·서버 호환성" 행 설명, 손 인수의 `--no-daemon` 사용 이유 | low |
| `docs/conventions/product-copy.md` | update | 937행의 Codex `harness_owner` 등록 설명 | low |
| `README.md` | update | Codex 등록 설명(226행, 283행) | low |
| `plugin/.codex-plugin/plugin.json`, `plugin/.claude-plugin/plugin.json` | 변경 없음 | `dev`가 이미 `main`(0.6.30)보다 높은 0.6.31을 달고 있어 이 변경은 0.6.31로 함께 나간다 | low |

## Safety Analysis

- 토큰 노출: 등록에는 저장소 경로와 기준 주소만 들어간다. helper 출력은 Codex가 읽어 메모리에 캐시하며,
  플러그인은 helper를 실행하거나 그 출력을 기록하지 않는다. 등록 확인은 helper 문자열을 비교할 뿐 실행하지 않는다.
- 저장소 파일을 셸로 불러오는 것: 셸 설정 파일이 이미 같은 파일을 불러온다(`PROFILE_LINE`). 파일은 600이고
  플러그인이 쓴다. 신뢰 수준은 지금과 같다.
- 다른 서버로의 전송: helper가 기준 주소를 비교하고, Codex는 helper 헤더를 같은 출처 요청에만 붙이며 리디렉션을
  따라가지 않는다(위 "확인한 Codex 동작"의 소스 근거).
- 역할 격리: 결정 6. 덮기와 정책 검사, 명시적 역할 자격이 함께 막는다.
- 401 처리: 연결을 해제하거나 다른 서버로 바꾸면 helper가 `{}`나 새 토큰을 내고, Codex는 401 뒤 한 번 다시
  읽어 값이 바뀌었을 때만 재시도한다.
- 출시된 판과의 호환:

  | 상황 | 결과 |
  | --- | --- |
  | 새 플러그인으로 init | `codex mcp add`가 예전 항목을 통째로 바꾸고 helper를 쓴다(C9·C10) |
  | 업데이트 뒤 init을 다시 하지 않음 | 예전 등록이 남아 지금처럼 동작한다. 역할 실행은 새 덮기가 무력화 helper와 역할 자격을 넣으므로 영향이 없다 |
  | 예전 플러그인으로 되돌림 | 예전 `complete-init`을 다시 하면 `codex mcp add`가 helper를 지우고 `bearer_token_env_var` 등록으로 돌아간다(C9). 다시 하기 전에는 helper 등록이 남고, 예전 역할 덮기는 helper를 덮지 않지만 명시적 역할 자격이 앞서 소유자 토큰은 서버로 가지 않는다 |
  | helper를 모르는 Codex(0.148.0 미만) | `--strict-config`로 띄우는 App Server(역할 실행, `complete-init`)는 모르는 키가 있으면 시작하지 않는다(C11). 0.174에서는 그 밖의 세션이 모르는 키를 무시했다(`codex mcp list` 확인). 결정 8의 버전 확인으로 이런 Codex에는 등록하지 않는다 |

확인한 항목:

- [x] 테스트와 스크립트 참조(`bearer_token_env_var`를 쓰는 시험·리허설)
- [x] 런타임 side effect(helper 실행 주체, 실행 환경, 시간 제한)
- [x] 외부 SDK 영향(Codex 설정 병합, 등록 명령, App Server 설정 API)
- [x] 출시된 plugin·서버와 함께 쓰는 상태: 위 호환 표
- [ ] Windows 실제 동작(구현 단계의 공유 배포 리허설로 검증)

## Approval

승인 메모:

- 2026-12-07 사용자가 재검토 반영본(C9~C12, 최소 버전 0.148.0, 공유 배포 리허설 검증)을 승인했다.

## Execution Plan

1. 등록·확인·되돌림과 역할 helper 무력화의 실패 시험을 먼저 쓰고 실패를 확인한다.
2. helper 명령 생성(macOS·Linux, Windows), 등록 절차, 역할 덮기와 정책 검사를 구현한다.
3. init 안내와 아키텍처·사용자 문서를 고친다. 매니페스트는 `dev`의 0.6.31을 그대로 쓴다.
4. `shared-distribution-acceptance` 리허설에 실제 Codex MCP 인증 확인을 넣는다(Verification Plan).
5. 임시 `CODEX_HOME`과 가짜 서버로 macOS에서 토큰 교체와 서버 불일치를 다시 확인한다.
6. PR, CI(Windows는 4의 리허설로 확인), 병합 뒤 운영에서 데몬이 떠 있는 Mac으로 손 확인을 하고 버그 문서를 닫는다.

## Verification Plan

실행할 검증:

```bash
npm test
npm run check
npm run verify:fsd && npm run verify:server && npm run verify:shared && npm run test:architecture
npm run docs:check
```

검증 기준:

- 단위 시험: 등록이 helper를 쓰고 `bearer_token_env_var`가 없다. 명령 인자와 출력에 토큰 값이 없다. 확인 단계가
  다른 helper·남은 변수를 거부하고 `harness_owner`를 되돌린다. 역할 덮기가 helper를 무력화하고, 다른 helper가
  합쳐진 유효 설정을 `assertRolePolicy`가 거부한다.
- 실제 Codex, 모델 없음(`shared-distribution-acceptance`, Windows·macOS): 연결을 기기 저장소에 둔 채
  `complete-init`을 하고 App Server `thread/start`로 MCP를 시작하면 `harness`·`harness_owner`가 시작에 성공한다.
  저장된 서버를 다른 주소로 바꾸면 토큰 없이 요청해 시작에 실패한다. macOS에서는 토큰 없는 환경에서 데몬을 먼저
  띄우고 `codex app-server proxy`로 같은 확인을 한다. 기존 job에 단계를 더하므로 CI 표는 job이 아니라 행 설명만
  바뀐다.
- 임시 `CODEX_HOME`(macOS, 손): 저장소의 토큰을 바꾸면 다음 세션이 새 토큰을 쓴다.
- 운영(macOS, 손): 기기 연결 전부터 데몬이 떠 있던 Mac에서 init 뒤 데몬 재시작 없이 새 세션으로 파이프라인과
  세션 승인이 동작한다.
- 기존 실패와 신규 실패는 `dev` 기준 실행과 비교해 구분한다.

## Verification Results

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| `npm test` | Passed | 2026-12-07 작업 트리, 831개 중 실패 0(건너뜀 50) |
| `npm run check` | Passed | lint·docs·CI 표·typegen·tsc·`test:scripts` |
| `npm run verify:fsd`·`verify:server`·`verify:shared`·`test:architecture` | Passed | `test:architecture` 597개 중 실패 0. 첫 실행에서 `scripts/pr`의 시간 민감 시험 2개가 실패했고, 따로 돌리면 통과했으며 전체 재실행도 통과했다 |
| `npm run verify:plugin-version` | Passed | `dev` 0.6.31, `main` 0.6.30 |
| 실제 Codex macOS, 로컬 | Passed | Codex 0.174.0과 CI 고정판 0.167.1, 임시 `CODEX_HOME`과 가짜 MCP 서버로 `shared-codex-mcp.mjs` 실행: 데몬 없는 App Server와 토큰 없이 띄운 데몬 모두 두 서버 ready, 저장된 서버가 다르면 두 서버 failed |
| 실제 Codex Windows·macOS CI(`shared-distribution-acceptance`) | Passed | PR #582의 [47792680501](https://github.com/Sangeok/stagekeeper/actions/runs/47792680501)과 `1647ee60`의 [47964090613](https://github.com/Sangeok/stagekeeper/actions/runs/47964090613). `1647ee60` 실행의 세 다리에서 저장된 연결로 두 서버 ready, 다른 서버는 failed. macOS 두 다리는 토큰 없이 먼저 띄운 데몬도 ready |
| 임시 `CODEX_HOME` 재연결(macOS, 손) | Passed | Codex 0.174.0, 가짜 MCP 서버. 등록을 그대로 두고 기기 저장소의 토큰만 바꾸자 다음 세션의 요청이 모두 새 토큰이었다 |
| 운영(macOS, 손) | 부분 통과 | [재인수 보고서](../../test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md): 기기 연결 전부터 떠 있던 데몬에 재시작 없이 새 세션의 두 서버가 붙었다(T3). 파이프라인과 세션 승인은 in-process 세션에서 통과했다(T4). 세션마다 브라우저 도구를 끄는 설정 덮기를 주면 Codex가 데몬에 붙지 않아, 데몬 세션의 모델 파이프라인은 돌리지 않았다(T6) |

## Risks and Rollback

잔여 리스크:

- Windows의 helper는 모델 없는 CI(Windows Server 2022)에서 동작했다. 실제 Windows 세션과 느린 기기에서 PowerShell
  시작 시간이 helper 제한 10초 안에 드는지는 보지 않았다. Windows Codex에 관리형 데몬이 있는지도 확인하지 않았다.
- 데몬에 붙은 세션에서 모델이 도는 파이프라인은 돌리지 않았다. 데몬과 in-process는 MCP 연결을 맺는 프로세스만
  다르고, 연결 뒤 도구 호출은 같은 서버로 간다.
- 환경 변수로만 토큰을 주던 Codex 사용자는 기기 연결을 한 번 해야 한다.
- Codex가 helper 계약(실행 셸, 출력 형식, bearer 우선순위)을 바꾸면 등록이 깨질 수 있다. CI의 Codex 고정 버전을
  올릴 때 공유 배포 리허설이 잡는다.
- `codex app-server proxy`와 데몬 제어 소켓은 실험 기능이라 바뀔 수 있다. 시험에만 쓰고 제품 경로에는 쓰지 않는다.

롤백 방법:

- 구현 PR을 되돌리고 플러그인 버전을 올려 배포한다. 사용자가 init을 다시 하면 `bearer_token_env_var` 등록으로
  돌아간다.

## Completion or Closure Notes

완료 기록(`status: "completed"`일 때 작성):

- completed-at: 2026-12-08
- verification-summary: front matter와 같다. 세부 결과는 Verification Results에 있다.
- implementation PR/commit: [#582](https://github.com/Sangeok/stagekeeper/pull/582)(병합 `2687f208`). `main` `1647ee60`으로 승격했다.
- changed files summary: 변경 파일은 구현 PR에 있다. 설계 범위는 Affected Files 표다.
- remaining follow-up: 없음. 남은 확인은 Risks and Rollback에 있다.

닫힘 기록(`status: "closed"`일 때 작성):

- closed-at: TBD
- closed-by: TBD
- closed-reason: TBD
- close summary: TBD
- remaining follow-up: TBD

## Review Checklist

- [x] 모든 `{placeholder}`를 처리했고, pending 문서의 완료/닫힘 전용 `TBD` 외에는 현재 상태에 맞게 갱신했다.
- [x] `status`는 `pending`, `completed`, `closed`만 사용했다.
- [x] 문서 위치와 `status`가 일치한다. `active/`는 `pending`, `completed/`는 `completed` 또는 `closed`다.
- [x] `stage`는 pending 문서에서만 사용했고, `completed` 또는 `closed` 문서에서는 `stage: null`로 갱신했다.
- [x] `stage: "approved"`라면 `approved-by`, `approved-at`, `approval-scope`가 모두 채워져 있다.
- [x] `proposal-size`는 `small` 또는 `standard`만 사용했고, standard 강제 조건에 해당하는 작업을 small로 낮추지 않았다.
- [x] 승인 기록은 front matter를 단일 기준으로 사용하고, 본문 `Approval` 섹션에는 승인 조건과 참고 메모만 적었다.
- [x] 변경 범위와 제외 범위가 명확하다.
- [x] 영향 파일별 작업과 판단 근거가 적혀 있다.
- [x] 안전성 분석에서 라우팅, import, 자산, 타입, 런타임 side effect를 필요한 만큼 확인했다.
- [x] 검증 명령과 성공 기준이 적혀 있다.
- [x] 검증 실패가 있다면 기존 실패와 신규 실패를 구분했다.
- [x] 잔여 리스크를 명시했다. 없으면 "없음"이라고 적었다.
- [ ] 완료 문서라면 `completed-at`, `verification-summary`, Completion or Closure Notes가 실제 수행 결과로 갱신되어 있다.
- [ ] 닫힌 문서라면 `closed-at`, `closed-by`, `closed-reason`, Completion or Closure Notes가 닫힘 결정과 일치한다.
