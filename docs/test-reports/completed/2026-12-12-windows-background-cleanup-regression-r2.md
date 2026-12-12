---
status: 'completed'
stage: null
result: 'pass'
report-kind: 'regression'
report-size: 'compact'
test-levels: ['integration']
test-tools: ['Node.js test runner', 'GitHub Actions']
created-at: '2026-12-12'
completed-at: '2026-12-12'
last-executed-at: '2026-12-12T22:18:50+09:00'
tested-revision: 'cea1542eff3f858e6dc5e580201ba869d87452fe'
owners: []
related:
  - 'docs/test-reports/completed/2026-12-12-windows-background-cleanup-regression.md'
  - 'docs/bugs/completed/2026-12-12-windows-background-test-fails-with-parallel-copies.md'
  - 'https://github.com/Sangeok/stagekeeper/pull/668'
primary-area: 'plugin/background-runner-tests'
observed-environments:
  - 'GitHub Actions | CLI | Windows 2022, Node 22.23.5 | 백그라운드 실행기'
test-summary: 'pass: 시험 파일 240회 전부 통과. 매회 55건 발견, 52건 통과, OS 전용 3건 생략.'
follow-up: []
---

# Windows 백그라운드 시험의 PID 생존 조회와 HTTP 연결 분리 후 재검증

## Summary and Decision

[이전 실행](./2026-12-12-windows-background-cleanup-regression.md)에서 실패한 미정산 해제와
로그인 거절을 포함해 시험 파일 전체를 같은 벌 수로 반복했다. 파일 실행 실패는 4건에서 0건으로 줄었다.
[#412](https://github.com/Sangeok/stagekeeper/issues/412)의 시험 격리 문제를 종결할 근거로 사용한다.

## Scope and Criteria

| 기준 ID | 근거 | 필수 조건 |
| --- | --- | --- |
| R1 | [백그라운드 시험 격리](../../bugs/completed/2026-12-12-windows-background-test-fails-with-parallel-copies.md) | 모든 파일 실행에서 시험 55건을 발견하고 52건 통과, OS 전용 3건 생략, 취소·실패·누락 0건 |

## Test Target and Preconditions

- 러너가 측정 대상 커밋을 직접 체크아웃하고 `npm ci`와 `npm run db:generate`를 실행했다.
  병합 커밋 `8291dac1`에서 동일한 플러그인과 시험 파일을 확인했다.
- 각 조건에서 Windows 러너 8대가 각각 5회차를 실행했다. 회차 안에서는 같은 파일을 한꺼번에 시작하고
  모두 종료한 뒤 다음 회차를 시작했다. 각 시험은 임시 Git 저장소와 독립된 로컬 서버를 사용했다.
- 실행 명령은 `node --test --test-reporter=tap plugin/bin/harness-background.test.mjs`다.
  실제 실행기와 자식의 종료를 확인했다. 미정산 해제 시험은 그 이후 두 PID에 대한 Windows 생존 조회를
  고정했다. 별도 대조에서 살아 있거나 조회가 불명확한 자식의 해제를 거부하도록 검사했다.
  실제 프로세스 번호와 생성 시각을 대조하는 기존 시험도 실행했다.
- 로그인 거절 시험에서는 모의 서버가 HTTP 연결을 매번 닫는다. 응답 유실 때 실행기를 시작하지 않는 시험을
  한 건 추가했다. 제품의 잠금 해제, 자격 증명 재시도와 권한 규칙은 변경하지 않았다.

## Test Matrix

| ID | 기준 ID | Gate | 조건 | 기대 | 실제 결과와 근거 | 판정 |
| --- | --- | --- | --- | --- | --- | --- |
| T1 | R1 | required | 한 벌 | 40회 성공 | E1, 40/40 | PASS |
| T2 | R1 | required | 두 벌 | 80회 성공 | E1, 80/80 | PASS |
| T3 | R1 | required | 세 벌 | 120회 성공 | E1, 120/120 | PASS |

E1은 [실행 48975380866](https://github.com/Sangeok/stagekeeper/actions/runs/48975380866)의
24개 작업이다. 러너별로 벌 수·회차·동시 실행 번호의 중복과 누락을 검사하고 회차별 종료 코드,
시험 수와 작업별 집계가 일치하는지 확인했다. 12,480건 통과, 720건 생략이다.

## Findings and Follow-up

[변경 전 별도 진단](https://github.com/Sangeok/stagekeeper/actions/runs/48974944595)은
두 시험만 세 벌로 반복해 240회 중 미정산 해제 1회가 실패했다. 이 결과는 E1에 합산하지 않았다.
그때 모의 자격 증명 응답은 240건 모두 HTTP 200이었다. 이전에 발생한 네트워크 실패의 세부 원인은
확인하지 못했다. 수정 뒤 표본에서 같은 증상이 나오지 않았다.

## Test Data and Cleanup

러너의 일회용 저장소와 모의 서버만 사용했다. 임시 워크플로는 PR에서 제거했다.
운영 데이터 변경은 없다. 진단은 횟수와 반환 코드로 제한하고 인증 정보·원문은 보관하지 않는다.

## Conclusion

필수 조건 세 개가 통과했다. 이번 결과로 실제 제품에서 PID 재사용이 일어나지 않는다고 볼 수는 없다.
소유권이 불명확할 때 잠금을 보존하는 규칙은 유지한다.

## Review Checklist

- [x] 이전 실행을 연결하고 측정 대상과 대조 조건을 명시했다.
- [x] 모든 회차와 판정 근거를 대조했다.
- [x] 시험 데이터와 민감정보 처리, 임시 워크플로 제거를 확인했다.
