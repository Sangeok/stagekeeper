---
status: 'completed'
stage: null
result: 'pass'
report-kind: 'acceptance'
report-size: 'standard'
test-levels: ['static', 'integration', 'contract', 'end-to-end']
test-tools: ['Node.js test runner', 'Playwright', 'Prisma', 'PostgreSQL', 'npm run check', 'npm run test:server:integration']
created-at: '2026-12-13'
completed-at: '2026-12-13'
last-executed-at: '2026-12-13T10:34:25+09:00'
tested-revision: 'ec4d595eee72c6ee21cdc79a0a97669b747e16de + local changes, input 07555ee7057d709a602cbca193472c84b594a0f8b5fdef577ca75aec665a445b'
owners: ['user:Sangeok']
related: ['docs/proposals/active/admin-local-acceptance.md', 'docs/proposals/active/admin-period-dashboard.md', 'docs/proposals/active/admin-protected-changes.md', 'docs/ADR/0030-acceptance-report-run-link.md']
primary-area: 'server/admin'
observed-environments:
  - 'local | signed admin API | Node 26.4.0, PostgreSQL 17.12 | synthetic operator and member'
  - 'local | web and registered MCP tools | Chrome on macOS, Next.js 16.5.0 | synthetic owner and support'
  - 'local | preview and production request shapes | in-process Request, PostgreSQL 17.12 | synthetic operator'
test-summary: 'pass: 로컬 관리자 인수와 기존 업무 보호 — 필수 17개 통과, 정보성 원본 인덱스 검사에서 미추적 참조 26건은 문서 포함 사본에서 해소'
follow-up: ['docs/bugs/active/admin-accepted-run-missing-confirmation.md', 'docs/bugs/active/acceptance-link-blocks-completion.md', 'docs/bugs/active/admin-long-period-reads-time-out.md', 'docs/bugs/active/admin-read-delayed-by-audit-lock.md', 'docs/bugs/active/usage-request-body-ownership-check.md', 'docs/bugs/active/web-connect-sign-in-loses-destination.md']
---

# 관리자 조회와 본체 업무의 격리 통합 인수

## Summary and Decision

본체의 새 관리자 조회에서 같은 시각의 수치와 권한을 확인하고, 선택적인 기록 장애가 회원 업무로 이어지는지 살폈다. 격리된 합성 인수와 고정한 개발 브랜치의 결합 대조까지 진행했다. 이 결과로 실제 고객 자료 사용이나 운영 개방을 승인할 수 없다.

## Scope and Criteria

[합성 인수 제안](../../proposals/active/admin-local-acceptance.md)의 로컬 기준을 우선한다. 업무상 성공과 분석에서 귀속을 확인할 수 있는 성공을 구분한다. 외부 인증·유료 모델·실제 결제·원격 DB와 배포·실제 관리자 계정은 제외한다.

| 기준 ID | 기준 문서 또는 요구사항 | 적용 범위 | 우선순위 | 확인 기준 |
| --- | --- | --- | --- | --- |
| R1 | [지원과 권한](../../proposals/active/admin-member-read.md), [보호 변경](../../proposals/active/admin-protected-changes.md) | 세션·업무 범위 | MUST | 미인증·다른 범위와 회수 후에는 개인 자료 없음 |
| R2 | [사용 분석](../../proposals/active/admin-usage-analytics.md), [대시보드](../../proposals/active/admin-period-dashboard.md) | 가입·실행·보유 집합 | MUST | 동일 원장의 기간과 멤버십을 같은 기준으로 계산 |
| R3 | [인수 보고의 실행 연결](../../ADR/0030-acceptance-report-run-link.md) | 정상 인수와 보조 기록 | MUST | 새 근거만 반영, 보조 기록 충돌 시 회원 업무 보존 |
| R4 | [납부와 계약](../../proposals/active/admin-billing-evidence.md) | 대조와 삭제 | MUST | 누락 보류, 탈퇴 전후 감사·권한과 다른 회원 보존 |
| R5 | [기간·장애 확인](../../proposals/active/admin-local-acceptance.md#대량-자료와-장애) | 반복 조회·권한·감사·복구 | MUST | 같은 수치, 정상 업무 유지, 감사 실패 시 비노출 |
| R6 | [검증 규칙](../../architecture/verification.md) | 스키마·빌드·회귀·개발 브랜치 대조 | MUST | 동일한 입력·기존 자료 보존과 결합 가능성 |

## Test Target

- 기준 커밋에서 미커밋·미추적 입력 포함 1,514개를 동결했다. 시험 501개와 나머지 1,013개, 별도 어드민 제품 182개와 대역 12개를 구분했다.
- 일반 연결은 서명 경로 `/api/admin/v1`과 별도 관리자 앱, 테스트용 인증 제공자와 격리 DB를 사용했다. 실제 브라우저에서 로그인·사유별 읽기·집계와 복귀를 확인했다. 측정 중 관리자 조회의 변경 기능은 닫았다.
- 실제 가입·종료 경로는 별도 합성 계정의 웹과 등록한 MCP 도구로 진행했고 외부 제공자에 해당하는 지점만 대역을 사용했다. 과거 가입 시각 경계는 고정 표본으로 검증했다.
- 긴 기간의 시간 측정은 55개 이력과 최종 기간 SQL을 사용했다. 이후 변경된 본문 획득과 보조 표 충돌 보호의 제품 및 인접 시험 네 파일은 해당 시간 측정에 들어 있지 않다.
- [검증 시점의 dev](https://github.com/Sangeok/stagekeeper/commit/b1a2e65a57be5cccb7b932017b4f4c11a2876e89)를 별도로 합친 사본은 1,517개 입력이다. 실제 작업 트리와 Git 이력은 전환하지 않았다.

## Preconditions and Test Data

기존 관찰 자료의 해시와 DB 역할·이력·다른 연결을 확인했다. 통합 시험용 DB, 일반 브라우저 DB, 신규 사용 여정과 장기 부하 DB를 분리했다. 승인된 시험용 시작 데이터만 보존하고 생성한 단기 시험 행은 원래 시험의 종료 절차로 제거했다. 원본 자격과 오류 원문은 본문에 남기지 않는다.

## Test Matrix

| ID | 기준 ID | Gate | 시나리오와 방법 | 기대 결과 | 관찰과 근거 | 판정 |
| --- | --- | --- | --- | --- | --- | --- |
| T1 | R1 | required | 등록·인증·회수, 다른 역할과 종료 뒤 재조회 | 접근 범위 분리 | 접근 200에서 회수 후 401, 다른 담당자 유지 · E1 | PASS |
| T2 | R1, R2 | required | 서비스 처리 함수에 환경별 합성 서명 | 비로컬 집계와 변경 차단 | 세 형식 105건, 필드·권한·감사 비교 · E2 | PASS |
| T3 | R2 | required | 일반 역할의 대시보드와 네 영역의 상세·SQL | 같은 시각과 대상 | 기간과 역할별 수치 일치 · E3 | PASS |
| T4 | R2, R4 | required | 웹 우선·기기 우선, 결제와 탈퇴 | 중복 없음, 종료 실패 보존 | 대조 완료 뒤 금액 일치, 탈퇴 참조 정리 · E4 | PASS |
| T5 | R3 | required | 기존 보고와 신규 주 실행자의 정상 제출 | 추정 없이 새 근거만 | 미연결 0/1과 새 1/1 · E5 | PASS |
| T6 | R3 | required | 같은 제출 동안 보조 표만 쓰기 대기 | 대기 해제 전 필수 업무 확정 | 장기 충돌에도 원래 인수 유지 · E6 | PASS |
| T7 | R5 | required | 180일 원장의 장기·동시 조회와 경계 | 같은 결과와 감사 | 90일 비교 20회와 두 세션 40건 정상 · E7 | PASS |
| T8 | R5 | required | 감사 잠금 및 해제 | 실패 응답의 자료 없음, 복구 후 한 번만 승인 | 대기 중 503, 복구와 재전송 거부 · E8 | PASS |
| T9 | R2, R6 | required | 웹 본문 점유·소진·읽기 실패 | 기존 거부와 원래 읽기 도구 보존 | 400, 저장 0, 다음 정상 204 · E9 | PASS |
| T10 | R1, R6 | required | 새 실행 역할로 변경한 뒤 실제 회원 진단 | 필요한 열만 조회 | 두 503의 원인 제거 후 일반 연동 통과 · E10 | PASS |
| T11 | R4, R6 | required | 고정 dev에서 결제 복귀와 QA 재요청 결합 | 두 계약과 기존 회귀 보존 | 수동 3경로 조정 후 결합본 통과 · E11 | PASS |

### Scenario Details

#### T4 · 같은 계정에서의 확인

웹에서 등록 뒤 연결하는 경우와 기기 요청 → 로그인 → 수령 → 등록을 대조했다. 계정별 재방문과 재연결, 같은 익명 전송 세 번과 반복 자동 실행을 확인했다. 한 명부터 결제를 대조하고 두 번째 계정의 빈 응답까지 확인한 뒤 합산했다. 이전 보고와 신규 보고의 귀속을 확인한 후 공급자 종료 거부와 정상 종료를 각각 대조했다. 정상으로 처리한 본인 탈퇴를 반복하지 않았다.

#### T6 · 회원의 필수 업무와 선택 기록

다른 시험 연결이 보조 관계의 쓰기만 막는 동안 기존 등록 도구로 인수를 제출했다. 연결 잠금을 해제하기 전부터 다른 조회로 보고·보드 인수·실행 종료·완료 전환을 확인했다. 정상 쓰기와 공존하는 경우, 원천 삭제와 바깥 트랜잭션의 실패는 별도 사례로 비교했다.

## Commands and Static Checks

| ID | 연결 대상 | Gate | 명령 또는 방법 | 성공 기준 | 실제 결과 및 근거 | 판정 |
| --- | --- | --- | --- | --- | --- | --- |
| C1 | R6 | required | `npm run db:generate`, `npm run db:validate`, Prisma migrate status 및 diff | 이력과 스키마 일치 | 55개 이력, 대기와 차이 0 · E12 | PASS |
| C2 | R1~R6 | required | `npm run test:server:integration` 직렬 실행 | 모든 대상 통과, 원장 불변 | 328/328 · E12 | PASS |
| C3 | R6 | required | `npm run test:server`, `npm test`, `npm run test:fsd` | 적용 시험에 실패 없음 | 서버 815, 패키지 811, FSD 498 · E13 | PASS |
| C4 | R6 | required | `npm run build`, `npm run test:build-output` | 최신 코드와 출력 일치 | 기본 Turbopack, 산출물 15/15 · E13 | PASS |
| C5 | R6 | required | 문서 포함 사본의 `npm run check`, `npm run test:architecture` | 정적·타입·구조·회귀 통과 | 스크립트 851, 아키텍처 734 · E13 | PASS |
| C6 | R6 | informational | 원래 Git 인덱스 기준 `npm run docs:check` | 모든 참조를 추적 중 | 미추적 링크 26건 · E14 | FAIL |
| C7 | T11 | required | 같은 명령군의 결합 사본과 결제 동작 대조 | 실패·원장 차이 없음 | PG 348/348, 서버 816건 등 · E11 | PASS |

## Evidence Registry

| ID | 종류 | 정리한 증거 | 보존 위치 |
| --- | --- | --- | --- |
| E1 | API·UI | 기존 쿠키가 남았더라도 회수 후 보호 API 두 종류가 거부됐다. 로그아웃 뒤 쿠키가 제거됐고 새로운 미등록 브라우저에는 발급되지 않았다. | 본문 |
| E2 | 계약 | 환경별 35개 요청에서 34개를 감사하고 다른 환경 서명 1개는 앞에서 거절했다. 반환 권한은 로컬 22, 나머지 각 11이다. 허용된 회원 지원 업무 200, 비로컬 여섯 집계는 자료가 없는 보류, 개인 결제·설정·미리보기 403이었다. 개인 결제 업무의 권한이 접근 응답에 있어도 환경 조건이 별도로 적용됐다. | 본문 |
| E3 | SQL·화면 | 현재 회원 51명·프로젝트 131개, 첫 실행 6/40과 관찰 중 11명, 시작 19·종료 16·정상 완료 10·인수 확인 4/7. 1일·7일·30일·90일과 오늘 포함·복귀, 너비 320~1440 양 테마를 대조했다. | 본문 |
| E4 | 원장 | 한 명만 대조한 1/2는 보류했다. 2/2에서 1,200센트 납부와 환불 합계 1,200센트였다. 제공자 대역 400 시 보존, 204 후 개인 자료 0, 감사 14/14행 비식별화와 최소 증빙 1건, 다른 계정과 익명 합계 불변이었다. | 본문 |
| E5 | MCP·SQL | [새 인수 연결](../../bugs/active/admin-accepted-run-missing-confirmation.md)의 이전 및 이후 결과가 개인 진단·전체 합계 1/2와 일치했다. | 본문 및 결함 문서 |
| E6 | 충돌·복구 | [보조 표만 잠긴 경우](../../bugs/active/acceptance-link-blocks-completion.md) 이전 16.6초의 대기 뒤 필수 업무가 취소됐다. 보완 후 해제 전 23.5ms에 완료됐고 선택 연결은 0이었다. | 본문 및 결함 문서 |
| E7 | DB 계획·HTTP | [지연 보완](../../bugs/active/admin-long-period-reads-time-out.md) 후 실제 18개 SQL의 결과 지문 일치. 55개 이력의 어드민 경유 90일·직전은 p50 247.85ms, p95 253.52ms였다. | 본문 및 결함 문서 |
| E8 | 장애 | [감사 잠금](../../bugs/active/admin-read-delayed-by-audit-lock.md) 해제 전 1,583.94ms에 빈 503과 관련 기록 0건, 해제 뒤 83.33ms에 200과 각 한 건, 재전송 403이었다. | 본문 및 결함 문서 |
| E9 | 계약 | [본문 획득 오류](../../bugs/active/usage-request-body-ownership-check.md)와 처리 오류를 포함한 10건, 소유권 검사 15건 통과. 점유한 다른 읽기 도구의 원래 바이트와 제어권이 그대로였다. | 본문 및 결함 문서 |
| E10 | 브라우저·권한 | 최초 일반 연동에서 실행기 5개 열에 대한 조회 권한이 없었다. 사본의 해당 열만 허용하고 다른 12열과 표 전체 읽기·쓰기를 차단했다. 26건 통과·별도 조건 37건 제외, 업무 변경 0건이다. | 본문 |
| E11 | 임시 결합본 | [19개 후속 커밋 비교](../../proposals/active/admin-local-acceptance.md#2026-12-13-dev-사본과-기존-브랜치)에서 결제·계정 등 65건, FSD 498건·빌드 산출물 15건, 단위 814건·스크립트 852건 통과. 조건 제외는 각각 51·8건이었다. | 본문 및 제안 |
| E12 | 사후 대조 | 두 사본의 직렬 통합과 이후 세 환경 대조에서 기존 55개 이력과 61개 업무 표·권한·스키마 일치. 미적용 이력과 다른 접속이 없었다. | 본문 |
| E13 | 명령 | 서버 및 화면 시험은 모두 통과했다. 패키지 단위 50건·전체 스크립트 8건·아키텍처 7건은 환경별 제외다. 로컬 호스트의 표준 생성 권한을 사용한 전용 사본에서 프로세스와 패키지 비교도 통과했다. | 본문 |
| E14 | 문서 | 실제 인덱스를 그대로 유지했다. 검사 시점의 미추적 문서와 관련 이력 안내를 별도 인덱스에서 포함하면 공식 검사가 통과했다. | 본문 |

시험의 최초 실패와 보완 후 검증을 구분했다. 복제 중 오류 메시지에 합성 관측 행 하나가 표시됐고 비공개 로컬 로그를 검사했다. 고객 자료·실제 자격·외부 전송은 없었다. 개인정보와 원본 응답·인증값은 보고서에 남기지 않았다.

## Findings and Follow-up

| ID | 심각도 | 발견 사항과 근거 | 추적 위치 | 재검증 조건 |
| --- | --- | --- | --- | --- |
| F1 | high | 보조 기록 대기가 원 보고까지 취소 · E6 | [수정](../../bugs/active/acceptance-link-blocks-completion.md) | 실제 통합 시 정상·충돌·복구와 실패 격리 유지 |
| F2 | medium | 실행 연결 누락과 집계 지연 · E5·E7·E8 | [관련 결함과 결정](../../proposals/active/admin-local-acceptance.md) | 실제 분포와 읽기·쓰기 성능 비교 |
| F3 | medium | 소유권 검사와 입력 스트림 충돌 · E9 | [수정](../../bugs/active/usage-request-body-ownership-check.md) | 기존 금지 계약을 보존한 검사 |
| F4 | medium | 기기 로그인 복귀의 출처 불일치 · E4 | [로컬 복귀](../../bugs/active/web-connect-sign-in-loses-destination.md) | 승인된 제공자와 실제 콜백 |
| F5 | medium | 합성 역할의 일부 열 누락과 비로컬 보류 · E2·E10 | [접근 경계](../../proposals/active/admin-local-acceptance.md#환경별-반환-계약의-추가-대조) | 새 환경에서 실제 역할과 허용 필드 검증 |
| F6 | low | 원래 인덱스에서 미추적 링크 미인식 · E14 | [검증 절차](../../architecture/verification.md) | 릴리스 후보에 문서가 포함된 상태에서 재검증 |

## Test Data and Cleanup

| 리소스 | 테스트 중 변경 | 정리 작업과 최종 상태 | 남은 영향 |
| --- | --- | --- | --- |
| 통합 DB | 시험 소유 합성 행·세션 | 시험 종료와 독립 검산으로 기존 상태 일치 · E12 | 없음 |
| 일반 조회용 사본 | 새 전용 DB와 역할, 기존 합성 표본 복제·승인된 표시 시각 갱신 | 이전 일반 원장 보존, 새 55개 이력에서 업무 표와 권한·감사 대조 | 로컬 확인용 자료와 테스트 접근 이력 유지 |
| 가입·탈퇴 | 별도 두 합성 회원 | 한 명 탈퇴 확인, 대역·앱 중지, 비교용 전용 DB 보존 | 비교 회원 1명과 비식별 감사·증빙 |
| 대량 자료 | 장기 합성 원장 | 전용 앱·클러스터 중지, 증거 보존 | 재현용 로컬 사본에 한정 |
| 후속 dev | 임시 3방향 결합 | 실제 브랜치·인덱스와 원래 파일 유지 | 수동 해소 세 파일과 근거를 별도 보존 |

## Conclusion

필수 사례와 명령이 모두 충족됐다. 정보성 원본 인덱스 검사 한 건의 차이는 문서의 추적 상태에 해당한다. 실제 서비스의 도메인, 제공자, 역할, 운영 부하와 비용은 승인 전까지 별도다. 적용 기준이나 통합 대상이 달라지면 새 검증으로 기록한다.

## Review Checklist

- [x] 대상과 이력·작업 트리, 역할·환경과 범위를 고정했다.
- [x] 모든 기준과 실행 항목, 사후 대조에 판정과 근거를 연결했다.
- [x] 필수와 정보성 실패를 따로 판단하고 원본 민감 자료를 제외했다.
- [x] 시험 데이터의 최종 상태와 발견 사항의 후속 위치를 확인했다.
- [x] 이 보고서를 포함한 문서 검사와 마무리 검토를 마쳤다.
