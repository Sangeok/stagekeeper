---
status: 'completed'
stage: null
result: 'pass'
report-kind: 'regression'
report-size: 'standard'
test-levels: ['static', 'contract', 'integration']
test-tools: ['Node.js', 'Git', 'npm']
created-at: '2026-12-15'
completed-at: '2026-12-15'
last-executed-at: '2026-12-15T11:19:03+09:00'
tested-revision: '022c6c2be75ae591a8de1da48d0bf27d532e6a0d'
owners: ['user:Sangeok']
related:
  - 'docs/architecture/protocol.md'
  - 'docs/bugs/active/codex-doc-audit-transport-stops.md'
  - 'docs/test-reports/completed/2026-12-15-codex-doc-audit-transport-controls.md'
  - 'docs/proposals/completed/2026-12-15-codex-role-transport-diagnostics.md'
primary-area: 'plugin/codex-runtime'
observed-environments:
  - '로컬 | 합성 역할 프로세스와 HTTP 브리지 | macOS ARM64, Node 22.23.3 | doc-auditor'
  - '로컬 | 격리 실행기와 잠금 파일 | macOS ARM64, Node 22.23.3 | 상주 메인과 역할'
test-summary: 'pass: Codex 역할 최초 오류 진단 — 61개 조건에서 기존 판정과 정산을 유지하고 진단 대상 46개에 한 건씩 전달했다.'
follow-up:
  - 'docs/bugs/active/codex-doc-audit-transport-stops.md'
---

# Codex 역할의 최초 오류 보존과 종료 상태 대조

## Summary and Decision

이전 [원인 대조](./2026-12-15-codex-doc-audit-transport-controls.md)에서 같은 거부로 나타나던
프로세스 조기 종료, 입력 오류, 응답 오류와 소유권 확인 실패를 구분했다. 로컬 기록기가 실패해도
원래 오류와 자식 등록 보존 결과가 같았다. 이 시험은 역할의 통신을 끊은 장애에서 복구를 시도하지 않는다.

## Scope and Criteria

| 기준 | 관련 코드 | 확인 범위 |
| --- | --- | --- |
| R1 | [App Server](../../../plugin/runtime/codex-server.mjs), [역할 실행](../../../plugin/runtime/codex-thread.mjs) | 최초로 관측한 오류와 뒤이은 자식 종료를 구분한다. |
| R2 | [세션](../../../plugin/runtime/local-session.mjs) | 보호 파일을 쓰다 실패한 뒤 발생한 읽기 오류가 최초 진단을 덮지 않는다. |
| R3 | [진단 필터](../../../plugin/runtime/role-transport-diagnostics.mjs), [메인 루프](../../../plugin/runtime/codex-main-loop.mjs) | 허용한 값만 기록하고 진단 자체가 실패해도 실행·정산 정책을 유지한다. |
| R4 | [전용 리허설 승인 범위](../../proposals/completed/2026-12-15-codex-role-transport-diagnostics.md) | 공간 부족과 조회 실패를 모델을 쓰기 전에 감지하고 다른 단계를 유지한다. |

## Test Target

공개 플러그인은 변경 전 `12060c56`과 0.6.43 후보를 대조했다. 다섯 런타임 모듈의 바이트 지문이
시험 사본과 커밋에서 일치했다. 전용 CI의 공간 검사는 별도 저장소의 로컬 변경을 사용했다.
전용 CI의 실제 실행 대상과 인증 설정은 변경하지 않았다.

## Preconditions and Test Data

- 별도 홈과 임시 작업 폴더에서 같은 버전의 Node와 기본 권한 마스크 `022`를 사용했다.
  실제 App Server 처리 코드, 역할 브리지, 상주 루프와 잠금 처리에 합성 자식과 도구 응답을 연결했다.
- 프로세스 종료, 파이프 단절과 잘못된 응답은 각각 독립 조건으로 만들었다.
  `ENOSPC`는 해당 시험의 파일 연산에 주입했다. 호스트의 공간을 실제로 채우지 않았다.
  존재하지 않는 실행 파일을 직접 기동하는 대신 PID 없는 기동 실패 이벤트를 모의했다.
- CI 실행기의 부수 효과와 인증·모델 호출은 대역으로 바꿨다. 현재 Mac에서는 읽기 전용 용량 조회와
  워크플로에서 추출한 공간 검사만 실제 파일시스템에 적용했다.

## Test Matrix

| ID | 기준 | Gate | 조건과 기대 | 관측 | 판정 |
| --- | --- | --- | --- | --- | --- |
| T1 | R1 | required | 실제 입력 파이프 단절, 종료·닫힘 순서, 응답 파싱·처리 실패 | 35개 중 26개에서 각각 진단 한 건, 정상·중단 등 나머지 9개에서 0건. E1 | PASS |
| T2 | R2 | required | 소유권 갱신의 일시적 쓰기 실패와 정리 중 추가 오류 | 소유 파일 열기와 부분 쓰기 실패에서 최초 쓰기 분류를 보존했다. E2 | PASS |
| T3 | R1, R2 | required | 상주 실행 상태, 등록·해제, 승인과 실패를 변경 전과 대조 | 26개 중 20개에서 각각 진단 한 건. 업무 상태와 자식 정산은 전후 일치했다. E2 | PASS |
| T4 | R3 | required | 허위 입력, 동기 예외·비동기 거부, 종료 경합 | 허용값만 기록했고 판정과 RPC 응답은 바뀌지 않았다. E3 | PASS |
| T5 | R4 | required | 10GiB 경계, 부족·측정 불가, 여러 볼륨, 다른 단계 | 등록 전과 구독 인증 전에 차단할 수 있었다. E4 | PASS |

## Commands and Static Checks

| ID | 연결 | Gate | 방법 | 결과 | 판정 |
| --- | --- | --- | --- | --- | --- |
| C1 | R1–R3 | required | 통신과 상주 실행 대조 61개에서 양쪽 판정과 신규 진단 행 비교 | 전후 비교 모두 통과. E1–E3 | PASS |
| C2 | R1–R3 | required | Node 역할·메인·세션 짝 시험과 `npm test` | 집중 64건 통과. 전체 1,029건 통과, 환경 조건 69건 건너뜀. E3 | PASS |
| C3 | R4 | required | 전용 CI의 `npm run check`와 호환 시험, 워크플로의 공간 검사 명령 대조 | 164건 통과. Windows용 시험 명령은 macOS에서 22건 통과. E4 | PASS |
| C4 | R1–R3 | required | macOS ARM64 번들을 만들고 포함된 Node로 배포 파일을 직접 실행 | 인벤토리 2,094개와 구현 5개 비교 및 6개 조건 모두 통과. E5 | PASS |

## Evidence Registry

### E1. 최초 오류와 종료 순서

| 처음 관측한 상황 | 기록한 분류 | 구별한 결과 |
| --- | --- | --- |
| 실제 입력 파이프가 닫힘 | `stdin-error`, `EPIPE` | 이후 종료 코드가 0이어도 최초 입력 오류 보존 |
| 읽을 수 없는 JSON | `response-parse` | 정상 JSON을 처리하다 발생한 예외와 구별 |
| 수신자 처리 중 예외 | `response-handler` | 입력 본문을 싣지 않음 |
| 자식이 코드 37로 먼저 종료 | `process-exit` | 종료 코드 37, 감시기의 종료 요청 없음 |
| 종료 이벤트 없이 닫힘만 확인 | `process-close` | 관측한 종료 정보만 기록 |
| 자식이 통신 오류 알림을 직접 보냄 | `transport-notification` | 알림에 포함된 가짜 원인·신호 무시 |

입력 실패와 자식 종료 순서를 바꾸면 먼저 관측한 사건이 기록됐다. 자식 종료 이후 버퍼에서
정상 완료 알림을 읽어 처리를 마친 경우에는 오류를 만들지 않았다. 자식 내부 오류가 프로세스
종료로만 드러나는 대조에서는 자식의 내부 시스템 코드를 추측하지 않았다.

### E2. 소유권 확인과 상태 저장

잠금 파일을 교체할 때 공간 부족을 한 번 주입하자 `ownership-check`, `state-write`, `lock`,
`ENOSPC`가 남았다. 감시기 종료 요청과 실제 `SIGTERM`은 별도 값이었다.
같은 경로에서 `EIO`와 `EACCES`도 각각 구분됐다.

첫 변경에서는 소유 파일을 일부만 쓴 뒤 정리에 실패하면 `read-json`과 비어 있는 시스템 코드만
관측됐다. 추가 보완 후에는 `state-write`, `guard-owner`, `ENOSPC`가 남았다.
기존 호출자는 동일한 정리 오류를 받았고 보호 폴더와 등록이 유지됐다. 후속 작업을 자동 재시도하거나
잠금을 강제로 해제하지 않았다.

### E3. 기존 동작과 기록 보호

- 새로운 진단 형식에 시험용 경로와 식별자를 넣으면 변경 전 메인 경계 시험이 단언에 실패했다.
  수정 후 정해진 필드만 다시 구성했다. 등록된 역할 밖의 개발자 이름은 `dev`로 표시했다.
  소유 파일 부분 쓰기 시험도 추가 보완 전에 최초 시스템 코드가 없어 실패했다.
- 임의 오류 필드, 값을 읽을 때 예외를 내는 속성, 기록 함수의 동기 예외와 비동기 거부,
  정리가 던진 원래 예외를 대조했다. 원래 판정과 상태를 유지했다. 기록 실패 시 행이 디스크에
  남는다는 보장은 없다. 여기서 건수는 기록기에 전달된 행을 기준으로 한다.
- 첫 전체 제품 시험에서는 기존 연결 대기 시험이 0.4초 안에 두 번 이상 조회해야 하는 조건에서
  한 번만 조회해 실패했다. 해당 코드와 시험에는 변경이 없었다. 같은 단독 시험과 최종 전체 실행은 통과했다.
  최초 지연의 원인은 확인하지 못했다.

### E4. 공간 확인

`pipeline`과 `all`에서 실행 자료, 실행기, 임시 폴더를 각각 부족하게 만든 여섯 조건 모두 최초 시작 전에 멈췄다.
정확히 10GiB에서는 진행했고 한 바이트 부족하면 거부했다. 조회 실패와 유효하지 않은 수치도 거부했다.
워크플로는 실제 작업 사본 위치까지 다시 확인했다. 이 단계의 네 가지 부족 대조에서 모형 인증과
검증 명령 실행은 0건이었다. 현재 Mac에서 추출한 검사 명령은 작업 볼륨 부족을 알리고 코드 1로 종료했다.
이 결과는 의도한 차단이다.

### E5. 배포 형태의 대조

두 플러그인 매니페스트의 판은 0.6.43이었다. 2,094개 파일의 해시와 권한을 비교했고
Stagekeeper 제품의 `.test.mjs` 파일은 번들에 없었다.
번들의 Node 22.23.3에서 정상, 입력 파이프 단절, 응답 파싱 오류, 조기 종료,
잠금 쓰기 실패, 소유 파일 부분 쓰기 실패를 각각 한 번 실행했다. 정상 조건에는 진단이 없었고
오류를 넣은 다섯 조건에는 서로 구별되는 분류와 종료 보류가 남았다.
부분 쓰기 조건에서는 실제로 불완전한 소유 파일을 유지하고 자식 등록도 두 건 남겼다.
이 기록은 시험 도중 관측한 값이다. 시험을 마친 뒤 실제로 살아 있는 합성 자식은 없었다.

## Findings and Follow-up

이번 범위에서 신규 미해결 회귀는 없었다. [기존 감사 중단](../../bugs/active/codex-doc-audit-transport-stops.md)의
당시 최초 원인은 여전히 미확정이다. 최초 관측이 남지 않은 과거 실행을 소급해서 판정할 수 없다.
용량 검사는 검사 뒤에 생기는 동시 사용이나 저장 장애를 막지 않는다.

## Test Data and Cleanup

대조용 자식과 작업별 임시 폴더를 정리했다. 원본 실행의 DB와 로그를 변경하지 않았다.
로컬 시험으로 실제 사용자 계정, 구독 인증, 모델, 원격 실행기와 운영 환경을 사용하지 않았다.

## Conclusion

로컬에서 관측 원인과 종료 정보를 구분했고 두 공간 검사 지점에서 시작 거부를 확인했다.
실제 Mac 워크플로와 Windows 호스트 검증, 배포는 수행 범위에서 제외했다.

## Review Checklist

- [x] 정상 종료와 통신 중단, 진단 수집과 실제 복구를 구분했다.
- [x] 변경 전 실패와 보완 후 통과를 기록했다.
- [x] 실제 입력, 개인 경로, 계정 및 식별자를 제외했다.
