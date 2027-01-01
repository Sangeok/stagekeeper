---
status: "active"
stage: "investigating"
resolution: null
severity: "medium"
created-at: "2027-01-01"
completed-at: null
found-in: "1e4e8f307a8c9ac7202b68b9043b82d2b03279d4"
owners: []
related: []
primary-area: "server/maintenance"
observed-environments: ["운영 | 예약 유지보수 | Node.js | cron"]
fixed-by: []
conclusion-summary: null
follow-up: []
---

# 예약 유지보수의 500 응답에서 실패 단계가 구분되지 않음

## Symptom

예약 요청 한 건이 500으로 종료됐다. 성공 여부나 어느 작업까지 완료됐는지를 이 응답만으로 판단할 수 없었다. 인증 실패(401)나 설정 누락(503)과는 다른 응답이다. 한 번의 관측이며 모든 실행이 실패하거나 결제 데이터가 변경됐다는 증거는 없다.

## Reproduction

실제 운영 요청은 수동 재실행하지 않는다. 테스트에서 인증된 GET을 호출하고 GitHub 연결 정리 또는 계정 삭제 기록 정리에 예외를 주입하면 두 경우 모두 같은 500이 반환된다. 네 결제 관련 작업은 각각 자체 예외를 처리하므로 해당 예외만으로는 같은 500이 재현되지 않는다.

## Evidence

| 근거 | 확인한 것 |
| --- | --- |
| `src/app/api/cron/github-maintenance/route.ts` | 필수 정리 단계는 공통 오류 응답을 사용한다. |
| `tests/server/github-maintenance-route.test.ts` | 실패를 주입한 실제 GET에서 HTTP 응답과 후속 처리 여부를 비교한다. |
| `tests/server/github-maintenance.test.ts` | 트랜잭션의 어느 단계에서 예외가 생겨도 원래 예외가 전달되고 재시도하지 않는다. |

## Cause

운영 500의 원인은 아직 확정 전이다. 서로 다른 단계가 같은 응답을 반환하고 당시 단계별 근거가 없어 과거 실행 하나를 소급 진단할 수 없다.

| ID | 가설 | 구분 방법 | 현재 판단 |
| --- | --- | --- | --- |
| H1 | GitHub 연결 정리가 끝나지 못함 | 다음 실패 요청의 `stage=github-connections`와 같은 호출의 트랜잭션 로그를 대조 | unverified |
| H2 | 계정 삭제 기록 정리가 끝나지 못함 | 다음 실패 요청의 `stage=account-deletion-purge` 확인 | unverified |

## Fix

이 변경은 원인 수정이 아니라 실패 위치를 구분하는 진단 보강이다. 플랫폼이 부여한 동일 실행 ID로 로그를 모은다. `Maintenance request failed.`의 `stage`와 허용된 `reason`을 읽고, GitHub 정리에서 실패했다면 같은 요청의 `GitHub cleanup transaction failed.`에서 작업 종류·단계·경과 시간을 확인한다. `begin`은 콜백 진입 전, `finish`는 쿼리 응답 후 트랜잭션 반환 전이라는 뜻이다. 숫자나 단계만으로 잠금 소유자나 연결 풀 고갈을 단정하지 않는다. 원문 예외, 요청 헤더, 계정 식별자 및 쿼리는 진단 로그에 넣지 않는다. 비밀값과 실행 ID는 이 공개 문서에 옮기지 않는다.

## Verification

- 배포 버전이 이 변경을 포함하는지 먼저 확인한다. 다음 정상 스케줄의 플랫폼 요청과 같은 호출의 로그만 읽는다. 수동 호출이나 데이터 변경은 필요하지 않다.
- 500이 반복되면 단계·분류가 가리키는 작업만 격리된 합성 환경에서 재현한다. 원인을 입증한 뒤 원인 수정과 회귀 검사를 별도로 진행한다.
- 200이면 그 실행에서 필수 정리 작업이 반환됐다는 뜻이다. 개별 결제 작업의 성공이나 과거 500의 원인이 밝혀진 것은 아니다. 관측 한 번만으로 닫지 않는다.

## Resolution

아직 닫지 않음. 운영 원인과 수정 검증은 남아 있다.
