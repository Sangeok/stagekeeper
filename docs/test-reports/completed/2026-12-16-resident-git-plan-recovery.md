---
status: 'completed'
stage: null
result: 'pass'
report-kind: 'regression'
report-size: 'standard'
test-levels: ['static', 'contract', 'integration']
test-tools: ['Node.js', 'Git', 'PostgreSQL', 'npm']
created-at: '2026-12-16'
completed-at: '2026-12-16'
last-executed-at: '2026-12-16T11:36:02+09:00'
tested-revision: '0f2176d687f85e92908d0b498f4fd6a1efc73490'
owners: ['user:Sangeok']
related:
  - 'docs/architecture/protocol.md'
  - 'docs/bugs/active/resident-git-plan-handoff-stops.md'
  - 'docs/proposals/completed/2026-12-16-resident-git-plan-recovery.md'
primary-area: 'plugin/codex-runtime'
observed-environments:
  - '로컬 | MCP 브리지·플러그인 배포본 | macOS arm64, Node.js 22.23.3 | 상주 메인과 계획 역할'
  - '로컬 | 실제 MCP 경로·격리 PostgreSQL | macOS arm64 | 계획 인계 확인과 제출'
test-summary: 'pass: 계획 인계 중 Git 조회 교정 — 제한된 두 입력에서만 기회를 열고 대상이 바뀌거나 역할이 끝나지 않으면 성공 처리를 막았다.'
follow-up:
  - 'docs/bugs/active/resident-git-plan-handoff-stops.md'
---

# 계획 인계 중 Git 조회를 교정할 때의 실행 범위

## Summary and Decision

다른 주기로 넘기지 않고 현재 역할에 계획을 제출하려면 교정한 조회, 파일 해시 확인, 명시적 커밋,
원래 역할 재개와 완료가 모두 필요하다. 공개 패키지의 로컬 검증 범위는 이 절차와 실패할 때의 보호 동작이다.
실제 모델이 누락을 인식해 요청을 고치는 빈도는 별도 확인 대상이다.

## Scope and Criteria

- R1. 공통 입력 거부를 분류하고 확인된 두 요청만 교정 대상으로 삼는다.
- R2. 교정 전에 도착한 요청을 다시 실행하지 않는다. Git 조회가 성공해도 역할이 끝나지 않으면 주기를 실패로 판정한다.
- R3. 제출 시점에 같은 활동 중인 인계 하나가 있어야 한다. 응답이 유실되거나 요청이 겹쳐도 제출이 중복되지 않아야 한다.
- R4. 일반 호출과 기존 Git 권한·오류 처리·검토 집계가 유지돼야 한다.

## Test Target

기존 0.6.44와 변경된 0.6.45의 배포 파일을 비교했다. 구현 커밋 `af744fa7` 이후에는
새 브리지 시험의 시간 한도만 조정했다. 시험 자체는 플러그인 배포 파일에 포함되지 않는다.

## Preconditions and Test Data

서버 쪽은 개인 데이터가 없는 임시 PostgreSQL에 마이그레이션을 적용했다.
플러그인 쪽은 격리한 Git 저장소와 로컬 HTTP 브리지를 사용했다.
서버와 플러그인을 연결한 대조에서는 모델 동작과 호스트 소유권 확인만 모의했다.

## Test Matrix

| ID | 기준 | Gate | 검사 | 기대와 관측 | 판정 |
| --- | --- | --- | --- | --- | --- |
| T1 | R1 | required | [입력과 커밋 범위](../../../plugin/runtime/resident-git-recovery.test.mjs) | 확인된 항목 키만 또는 HEAD 연산만 제공하면 한 번 교정한다. 누락·추가·복합 오류의 값이 유출되지 않았다. E1 | PASS |
| T2 | R2 | required | [대기열과 종료](../../../plugin/runtime/codex-main-loop-git-recovery.test.mjs) | 지연된 요청을 차단하고 커밋·제출·역할 완료를 생략한 응답을 성공으로 처리하지 않았다. E2 | PASS |
| T3 | R3 | required | [서버 통합](../../../tests/server/integration/plan-handoff.test.ts) | 재배정과 동시 제출을 구별하고 원래 실행에서 한 번만 제출했다. E3 | PASS |
| T4 | R4 | required | [기존 Git 조건](./2026-12-16-resident-git-input.md) | 별도 교정 대상이 없는 61개와 추가 12개의 응답과 후속 판정이 유지됐다. E4 | PASS |

## Commands and Static Checks

| 명령 | 결과 |
| --- | --- |
| `npm run verify:test-writing -- --base 6e489f81` | 시험 파일 3개, 오류와 경고 모두 0건 |
| `npm run verify:fsd`, `verify:server`, `verify:shared`와 `npm run check` | 경계·린트·타입 등 통과, 스크립트 1,087건 통과, 8건 건너뜀 |
| `npm run test:architecture` | 970건 통과, 7건 건너뜀 |
| `npm run test:server`, `npm run test:server:integration` | 서버 561건과 진입점 186건, 격리 DB 242건 통과 |
| `npm test` | 1,074건 통과, 69건 건너뜀, 실패와 취소 0건 |
| `npm run build`, `npm run test:build-output` | 빌드 성공, 산출물 시험 15건 통과 |
| `npm run verify:plugin-version` | 로컬에 고정한 main과 dev 기준으로 두 매니페스트가 모두 상승 |

집중 시험과 전체 시험을 동시에 수행했을 때 새로운 브리지 시험 4건이 개별 10초 제한을 넘었다.
실제 Git과 세션 검사를 유지하고 새 시험만 사례별 30초, HTTP 요청별 20초로 조정했다.
동시에 기존 아키텍처 시험에서도 별도 디코더 명령이 30초를 넘었다. 이 시험은 변경 없이
독립 실행에서 통과했다. 제품의 시간 제한과 기존 시험의 판정은 바꾸지 않았다.

## Evidence Registry

### E1. 입력과 권한

기존 설치본에서는 필수 키 누락 대조가 기대한 교정 코드와 달리 `-32000`으로 끝났다.
후보에서 같은 실험은 현재 인계의 유효성이 확인된 경우에만 `-32602`가 나왔다.
잘못된 재요청, 권한 상실, 변경된 실행과 다른 항목을 거부했다.

### E2. 실행 순서

본문을 모두 받은 후에야 접수 시점을 기록하도록 임시로 바꾼 대조에서는 앞서 시작한 조회가 교정으로 인정됐다.
종료 확인을 제거한 대조에서는 인계 확인이나 역할 종료가 끝나지 않아도 성공이 보고됐다.
원래 시험은 두 동작을 모두 검출했다.

### E3. 상태 확인과 제출

격리 DB를 사용하는 실제 서버 요청 경로로 인계를 기록한 후 조회가 보드 상태를 바꾸지 않는지 비교했다.
구형 서버에 새 형식의 제출을 전달했을 때 계획이 등록되지 않았다.
신형 서버에서 제출 응답을 버리고 같은 요청을 반복했을 때 계획 이벤트가 한 건만 남았다.
실제 플러그인과 서버를 연결해 작업 키를 생략한 실험에서도 계획 파일 하나만 커밋했고,
원래 역할 실행의 계획 제출과 승인된 종료가 각각 한 번 기록됐다.

### E4. 패키지

배포본에 포함된 2,095개 파일의 내용과 권한을 확인했다.
61개 조건의 정상 13건, 입력 거부 21건, 주기 중단 26건, 파일 부재 1건은 변경 전과 같았다.
추가 대조를 포함해 공통 필드 거부 7건에만 세부 사유가 추가됐다.
합성 시험에서 기존 거부 48건과 검토 표시는 유지됐다.

## Findings and Follow-up

[관측된 원래 오류](../../bugs/active/resident-git-plan-handoff-stops.md)는 요청의 필드 구성을 알 수 없다.
서버와 로컬 Git 작업 사이에 인계가 달라지면 로컬 커밋을 보존하고 서버가 바뀐 대상에 등록하지 않도록 한다.

## Test Data and Cleanup

두 템플릿 채널에서 각각 계획 제출과 역할 종료를 확인했다. 격리 DB 종료와 시험 포트 반환을 확인했다. 임시 DB와 서버 사본은 작업 폴더 밖에서 분리했고 실제 계정 정보와 비공개 입력 원문은 포함하지 않았다.

## Conclusion

현재 인계의 확인과 서버 제출, 원래 역할의 완료를 구별했다. 실제 모델 실행은 이 판정에 포함하지 않았다.

## Review Checklist

- [x] 제품 동작과 시험용 대역의 경계를 구분했다.
- [x] 원래 요청을 재구성했다는 주장을 배제했다.
- [x] 배포 전후 판정과 확인 자료를 대조했다.
