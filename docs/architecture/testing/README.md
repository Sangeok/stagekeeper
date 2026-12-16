# 테스트 품질 기준

테스트를 추가할 때는 새로 잡을 결함을, 정리할 때는 변경 뒤에도 잡아야 할 결함을 먼저 적어 본다.
예를 들어 “다른 사용자가 승인을 요청하면 거부하고 승인 기록도 남기지 않는다”는
요청의 결과와 저장 상태를 함께 확인할 수 있는 계약이다.

## 작업별 안내

| 하려는 일 | 확인할 문서 |
| --- | --- |
| 동작을 추가하거나 버그를 고치고 테스트를 작성한다 | [작성 규칙](./writing.md) |
| 테스트와 보조 코드를 어디에 둘지 정한다 | [배치 규칙](./organization.md) |
| 기존 테스트의 필요성을 평가하거나 통합·삭제한다 | [유지보수와 정리](./maintenance.md) |
| 작성 오류나 경고를 확인하고 고친다 | [작성 자동 검사](./writing.md#작성-자동-검사) |
| 로컬 명령, CI 실행 범위, DB 격리 절차를 확인한다 | [저장소 검증](../verification.md) |

테스트를 추가하거나 고친 뒤 `npm run verify:test-writing`으로 변경분을 확인한다. 오류를 고치고 경고가 가리키는 테스트를 검토한다. PR 결과를 읽는 방법과 코드 예시는
[테스트 실무 안내](../../handbook/testing/index.html)에서 볼 수 있다.

## 다섯 가지 판단 기준

| 기준 | 리뷰에서 확인할 질문 | 판단 근거 |
| --- | --- | --- |
| 검증 가치 | 어떤 계약을 지키고, 깨지면 누구에게 어떤 피해가 생기는가? | [ISTQB의 위험 기반 테스트](https://istqb.org/wp-content/uploads/2024/11/ISTQB_CTFL_Syllabus_v4.0.1.pdf#page=52)는 발생 가능성과 영향을 함께 본다. 드물어도 다른 사용자의 승인이나 데이터 손실을 막는 사례는 중요하다. |
| 중복성 | 같은 조건과 환경에서 같은 결함을 잡는 검사가 이미 있는가? | [Google의 테스트 가독성 원칙](https://abseil.io/resources/swe-book/html/ch12.html)은 각 사례의 의도가 또렷해지는 반복을 허용한다. 같은 호출도 재시도 후 상태나 다른 권한을 확인하면 의미가 다르다. |
| 검증 신뢰성 | 핵심 단언이 실제로 실행되고, 잘못된 동작 때문에 실패하는가? | [Rotten Green Tests 연구](https://rmod-files.lille.inria.fr/Team/Texts/Papers/Delp19a-RottenGreenTests-ICSE2019-v2.pdf)는 실행되지 않는 단언을 발견했다. 목록을 순회할 때는 필요한 항목이 사라져도 통과하는지 살핀다. |
| 유지보수성 | 동작을 보존한 변경에도 유지되며, 실패하면 깨진 계약을 알 수 있는가? | [Google의 변경 감지 테스트 사례](https://testing.googleblog.com/2015/01/testing-on-toilet-change-detector-tests.html)처럼 구현을 그대로 옮긴 기대값은 무해한 변경에도 깨진다. 공개 API나 배포 목록처럼 구조 자체가 계약인 경우는 그 범위를 명시한다. |
| 비용 효율성 | 필요한 환경을 유지하면서 실행 시간, 자원 사용량, 수정 비용과 실행 빈도가 위험에 맞는가? | [Google SMURF](https://testing.googleblog.com/2024/10/smurf-beyond-test-pyramid.html)는 속도와 자원 비용을 실제 환경 재현성 및 신뢰성과 함께 비교한다. 실제 DB의 rollback을 확인하려면 DB에서 관찰한 결과가 필요하다. |

이 다섯 기준은 Stagekeeper에서 사용하는 리뷰 질문이다. 점수를 합산해 삭제 여부를 정하지 않는다.
먼저 계약과 관찰할 결과를 확인하고, 그 검증을 보존하는 대안끼리 비용을 비교한다.

[조사 기록](../../investigations/completed/2026-12-15-test-maintenance-investigation.md)에
출처별 적용 범위와 저장소 사례를, [ADR 0021](../../ADR/0021-preserve-regression-detection-when-consolidating-tests.md)에
통합·삭제 근거를 정한 이유를 남겼다.
