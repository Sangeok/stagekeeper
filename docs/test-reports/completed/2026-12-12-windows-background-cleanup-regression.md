---
status: 'completed'
stage: null
result: 'fail'
report-kind: 'regression'
report-size: 'compact'
test-levels: ['integration']
test-tools: ['Node.js test runner', 'GitHub Actions']
created-at: '2026-12-12'
completed-at: '2026-12-12'
last-executed-at: '2026-12-12T20:37:51+09:00'
tested-revision: '589ff1f69e09ab70ef8bed189667253474a88f8a'
owners: []
related:
  - 'docs/test-reports/completed/2026-12-12-background-and-doc-audit-regression.md'
  - 'docs/bugs/completed/2026-12-12-windows-background-test-fails-with-parallel-copies.md'
  - 'https://github.com/Sangeok/stagekeeper/pull/667'
primary-area: 'plugin/background-runner-tests'
observed-environments:
  - 'GitHub Actions | CLI | Windows 2022, Node 22 | 백그라운드 시험'
test-summary: 'fail: Windows 240회 중 미정산 잠금 해제 3회, 로그인 시작의 자격 증명 요청 1회 실패.'
follow-up:
  - 'https://github.com/Sangeok/stagekeeper/issues/412'
---

# Windows 백그라운드 시험의 종료 순서 수정 후 반복 검증

## Summary and Decision

[병합본 실험](./2026-12-12-background-and-doc-audit-regression.md)에서 남은
시험 종료 경합을 수정했다. 배포 파일은 동일하다. 알림과 실행기 종료를 확인하는 시험의 변경이
한 벌과 병렬 실행의 실패를 없앴는지 확인한다.

## Scope and Criteria

| 기준 ID | 근거 | 범위 | 필수 조건 |
| --- | --- | --- | --- |
| R1 | [병렬 실행 실패](../../bugs/completed/2026-12-12-windows-background-test-fails-with-parallel-copies.md) | 같은 머신에서 1·2·3벌 반복 | 매번 시험 54개 발견, 통과 51개와 OS 전용 생략 3개, 그 밖의 실패·취소·누락 0개 |

## Test Target and Preconditions

- [전용 실행](https://github.com/Sangeok/stagekeeper/actions/runs/48966016687)은 측정 대상 커밋을 직접 체크아웃한다.
  `npm ci`, `npm run db:generate` 후 `node --test --test-reporter=tap plugin/bin/harness-background.test.mjs`를 실행한다.
- 각 벌 수에 러너 8대씩 배정한다. 한 러너에서 지정한 벌 수만큼 동시에 시작하고 끝나면 다음 회차로 넘어간다.
  러너당 5회차다. 각 시험은 별도 임시 저장소·서버·모의 클라이언트를 사용한다. 실사용 계정과 외부 서비스는 사용하지 않는다.
- 비교 대상보다 자식 PID 재사용과 미등록 대조군이 3개 늘었다. 한 파일이라도 실패하면 해당 조건은 실패다.
  서로 다른 머신에서 수행한 결과를 동일한 환경의 인과 실험으로 간주하지 않는다.
- 첫 수정본 `d880a433`은 [일반 Windows 시험](https://github.com/Sangeok/stagekeeper/actions/runs/48964678559/job/150601639721)에서
  종료 관찰용 소켓의 `ECONNRESET`이 처리되지 않아 중단했다. [같은 버전의 반복 실행](https://github.com/Sangeok/stagekeeper/actions/runs/48964678579)도 취소했으며 표에 합산하지 않았다.
  여기서는 시험용 수명 확인 연결의 이 오류만 종료로 처리한다. 제품 통신 오류와 다른 소켓 오류는 그대로 실패한다.

## Test Matrix

| ID | 기준 ID | Gate | 조건 | 기대 | 실제 결과와 근거 | 판정 |
| --- | --- | --- | --- | --- | --- | --- |
| T1 | R1 | required | 한 벌 | 40회 모두 성공 | 40회 통과 | PASS |
| T2 | R1 | required | 두 벌 | 80회 모두 성공 | 78회 통과, 2회 실패 | FAIL |
| T3 | R1 | required | 세 벌 | 120회 모두 성공 | 118회 통과, 2회 실패 | FAIL |

## Findings and Follow-up

각 행은 [실행 48966016687](https://github.com/Sangeok/stagekeeper/actions/runs/48966016687)의
벌 수·러너·회차·동시 실행 번호를 대조했다. Node 22.23.5로 실행했고 각 파일에서 54개를 발견했다.
총 4회 실패했다. 각 실패의 단언 위치는 시험 대상 파일을 기준으로 한다.

- [두 벌 4회차](https://github.com/Sangeok/stagekeeper/actions/runs/48966016687/job/150605881521)와
  [두 벌 5회차](https://github.com/Sangeok/stagekeeper/actions/runs/48966016687/job/150605881543)는
  미정산 실행기의 소유자가 요청한 최종 해제 결과가 기대와 달랐다(954행). 이 두 호출의 반환 코드는 확인하지 못했다.
- [세 벌 4회차](https://github.com/Sangeok/stagekeeper/actions/runs/48966016687/job/150605881594)에서는
  다른 세션으로 해제를 시도한 단언(950행)에서 `still-running`이 기록됐다.
- [세 벌 3회차](https://github.com/Sangeok/stagekeeper/actions/runs/48966016687/job/150605881467)는
  로그인 시작 때 다른 실행기가 이미 프로젝트를 사용 중임을 나타내는 `busy`를 기대했다(1276행).
  진단에 `runner-credential`이 남았다. 모의 자격 증명 요청의 실패 사유는 알 수 없다.

[미정산 실행의 후속 실험](https://github.com/Sangeok/stagekeeper/actions/runs/48968640074)은
위 집계와 분리했다. 시험 복사본에서 생존 조회를 관찰했다. 144회 중 최초 해제 조회가
1회 실패했다. [버그 기록](../../bugs/completed/2026-12-12-windows-background-test-fails-with-parallel-copies.md)에
생존 조회 순서와 추가로 수집할 근거를 남겼다.

## Test Data and Cleanup

임시 서버와 시험용 저장소는 일회용 Windows 러너에 한정했다. 운영 데이터 변경은 없다.
실패한 회차도 포함했다. 원본 명령 출력과 비공개 정보는 보관하지 않는다.

## Conclusion

필수 병렬 실행이 실패해 전체 판정은 `fail`이다. 병렬 실패는 이전 7/200회에서 4/200회로 줄었다.
이번 표본에서는 폴더 삭제 오류와 첫 자격 증명 거절 뒤의 알림 단언 실패가 재발하지 않았다.
잠금 해제 시점의 프로세스 식별과 모의 자격 증명 응답을 별도로 확인한 뒤 같은 방식으로 다시 측정한다.

## Review Checklist

- [x] 대상 커밋과 중단한 시도, 별도 진단을 구분했다.
- [x] 모든 회차를 대조하고 완료 기준에 따라 판정했다.
- [x] 데이터 정리와 민감정보, 후속 문서 링크를 확인했다.
