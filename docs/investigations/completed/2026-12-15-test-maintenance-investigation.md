---
status: "completed"
created-at: "2026-12-15"
completed-at: "2026-12-15"
owners: ["repository owner"]
related:
  - "docs/architecture/testing/README.md"
  - "docs/architecture/testing/writing.md"
  - "docs/architecture/testing/organization.md"
  - "docs/architecture/testing/maintenance.md"
  - "docs/investigations/completed/2026-12-09-test-writing-criteria-gaps-investigation.md"
  - "docs/ADR/0014-list-weakened-tests-with-a-commit-status.md"
  - "https://github.com/Sangeok/stagekeeper/pull/467"
primary-area: "기존 테스트의 필요성과 회귀 검출력"
observed-environments:
  - "Stagekeeper dev 6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc의 Git 추적 파일"
  - "로컬 macOS, Node.js 26.4.0, 저장소의 TypeScript, 메모리상의 합성 Action manifest"
conclusion-summary: "같은 빌드 목록을 읽는 두 검사에서 한쪽의 검증 범위가 다른 쪽에 포함됐고, 같은 호출을 반복해도 상태 변화나 서로 다른 진입점을 검증하는 사례가 있었다."
follow-up:
  - "docs/ADR/0021-preserve-regression-detection-when-consolidating-tests.md"
  - "docs/architecture/testing/maintenance.md"
---

# 어떤 테스트를 정리해도 회귀를 놓치지 않는가

## Summary

빌드 결과에서 설정 Action 4개를 찾는 검사와 그 4개를 포함해 5개를 찾는 검사를 비교했다.
등록 여부를 바꾼 32가지 합성 입력 중 4개짜리 검사만 잡은 누락은 없었다.
반면 같은 호출을 연속 실행해야 반복 한도를 검증할 수 있는 사례도 있었다.
테스트를 정리할 때는 입력, 상태, 실행 경계와 실패하는 단언을 함께 비교하기로 했다.

## Problem

[앞선 조사](./2026-12-09-test-writing-criteria-gaps-investigation.md)는 테스트 작성과 약화 방지를 다뤘고
기존 사례의 정리는 범위에서 제외했다. 남은 문제는 테스트가 실행되고 통과하더라도
다른 검사가 이미 잡는 결함을 반복해서 확인하는지, 이름만큼의 검증을 하는지 판단하는 일이었다.

- **영향**. 같은 요구를 여러 곳에서 관리하면 변경 시 한쪽만 갱신될 수 있다. 반대로 비슷해 보이는 검사를
  제거하면 권한·경합·복구의 차이를 놓칠 수 있다.
- **발생 조건과 빈도**. 조사 시점의 빌드 검사에서 같은 소스 경로와 export 이름을 확인하는 중복이 12쌍이었다.
  운영 장애 빈도나 전체 테스트의 중복률은 측정하지 않았다.
- **심각도**. 검증 품질과 유지보수에 미치는 영향을 중간으로 평가했다. 실제 사용자 피해는 확인하지 않았다.

## Scope

Git에서 추적하는 `*.test.ts` 264개와 `*.test.mjs` 185개를 정적으로 확인했다.
실행 실험은 아래에 명시한 빌드 검사 5개의 콜백에 한정했다.
이 조사에서는 제품과 테스트를 바꾸지 않았고, 전체 테스트의 삭제 가능 여부나 CI 시간 절감량을 추산하지 않았다.

## Evidence

아래 코드 링크는 조사 당시의 [기준 커밋](https://github.com/Sangeok/stagekeeper/tree/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc)에 고정했다. 이후 검사 이름이나 경로가 바뀌어도 당시 내용을 비교할 수 있다.

### Known Facts

TypeScript 구문 트리에서 `test`, `it`, `t.test`의 콜백 3,026개를 식별했다.
반복문에서 등록되는 실행 사례 수와 다르다. 본문이 일치하는 한 쌍은
[설치 CLI](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/scripts/rehearsals/rehearse-client-init-smoke.test.ts)와
[파이프라인 CLI](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/scripts/rehearsals/rehearse-pipeline-smoke.test.ts)의 도움말·잘못된 옵션 검사였다.
각각 다른 모듈의 `main`을 호출하므로 한 CLI만 깨져도 다른 검사는 통과할 수 있다.

단언을 따로 비교하면 [slug 검사](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/packages/app-core/projects/slug.test.mjs#L12-L18)는
허용 목록의 `a-b`를 플래그가 없는 같은 정규식으로 다시 두 번 검사한다.
[상태 전이 검사](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/packages/app-core/pipeline/transitions.test.mjs#L40-L60)는
`isOpen("done")`이 거짓인지 두 사례에서 확인한다. 두 곳 모두 겹치는 단언만 검토 대상이다.
반대로 [QA 제출 상태 조회](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/tests/server/integration/qa-submission-query.test.ts#L105-L111)는
같은 요청을 두 번 보낸 뒤 DB 상태를 대조해 반복 조회의 부수효과까지 확인한다.

[빌드 검사](https://github.com/Sangeok/stagekeeper/tree/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/tests/build-output)에서 [`assertActions`](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/tests/build-output/fixtures/action-manifest.ts)는
파일 경로 끝과 export 이름이 일치하는 항목이 하나 이상 있는지 확인한다. 직접 호출 지점 10곳에서
반복을 펼치면 정상 입력 기준 호출 15회, 항목별 존재 검사 38회다. 고유한 (소스 경로, export 이름)은 26개다.

| 같은 항목을 두 번 확인하는 파일 쌍 | 겹치는 항목 | 수 |
| --- | --- | ---: |
| [pipeline-save](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/tests/build-output/pipeline-save.test.ts) · [pipeline-settings](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/tests/build-output/pipeline-settings.test.ts) | 보관, 이름 변경, 기본 파이프라인, 규칙 설정 | 4 |
| pipeline-save · [project-guard](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/tests/build-output/project-guard.test.ts) | `savePipeline` | 1 |
| [mutation-identifiers](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/tests/build-output/mutation-identifiers.test.ts) · project-guard | `updateBacklogItem`, `removeBacklogItem` | 2 |
| [inbox-card-boundary](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/tests/build-output/inbox-card-boundary.test.ts) · project-guard | 재인수, 사람의 전이, 승인, 폐기, 제안 | 5 |

이는 **존재 단언의 중복**이다. 파일별로 함께 검증하는 허용 목록, 비공개 모듈의 비노출,
클라이언트 참조 등은 이 수치에 들어가지 않는다. 12개 테스트를 삭제해도 된다는 결론을 내릴 수 없다.

### 외부 근거와 적용 범위

다음은 조사에서 채택한 관점이다. [다섯 가지 공통 질문](../../architecture/testing/README.md)과
[일곱 가지 처리 방법](../../architecture/testing/maintenance.md)은 Stagekeeper의 검토 방식이다.

| 질문 | 자료가 제시한 근거 | 이 저장소에서의 해석 |
| --- | --- | --- |
| 유사한 입력 중 무엇을 남길까? | [ISTQB CTFL 4.0.1 §4.2](https://istqb.org/wp-content/uploads/2024/11/ISTQB_CTFL_Syllabus_v4.0.1.pdf#page=39)는 동등 분할, 경계값, 결정표를 다룬다. [NIST SP 800-142](https://csrc.nist.gov/pubs/sp/800/142/final)는 조건 간 상호작용을 다룬다. | [slug](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/packages/app-core/projects/slug.test.mjs)의 1·2·40·41자는 서로 다른 경계다. [승인 거부](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/src/server/mcp/owner-tools.test.mjs)는 모두 거부돼도 소유권과 승인 설정에서 멈추는 지점이 다르다. |
| 무엇을 우선 보호할까? | [ISTQB §5.2](https://istqb.org/wp-content/uploads/2024/11/ISTQB_CTFL_Syllabus_v4.0.1.pdf#page=52)는 위험의 발생 가능성과 영향을 함께 본다. [Google SMURF](https://testing.googleblog.com/2024/10/smurf-beyond-test-pyramid.html)는 비용과 신뢰성, 실제 환경 재현성을 함께 비교한다. | [서비스 대역](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/src/server/projects/connection-service.test.ts)은 예외 처리와 충돌 응답을 검증한다. [격리 DB](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/tests/server/integration/project-connection.test.ts)에서 저장 결과를 다시 읽어야 실제 rollback을 확인할 수 있다. |
| 같은 코드가 같은 검증인가? | [Software Engineering at Google 12장](https://abseil.io/resources/swe-book/html/ch12.html)은 의도를 읽기 쉽게 하는 반복을 허용한다. [변경 감지 테스트 사례](https://testing.googleblog.com/2015/01/testing-on-toilet-change-detector-tests.html)는 구현을 베낀 기대값의 문제를 보여 준다. | [연결 Action 검사](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/tests/server/project-connection-bindings.test.ts)의 지역 변수명과 필드 순서는 동작 검사로 대체 가능한지 검토한다. 세션 소유자 전달, 인증 선행, 원격 노출 범위는 보존한다. |
| 통과 결과를 신뢰할 수 있나? | [Delplanque 외, ICSE 2019](https://rmod-files.lille.inria.fr/Team/Texts/Papers/Delp19a-RottenGreenTests-ICSE2019-v2.pdf)는 실행되지 않는 단언을, [Zhang 외, ISSTA 2014](https://homes.cs.washington.edu/~mernst/pubs/test-independence-issta2014-abstract.html)는 실행 순서가 결함을 가리는 경우를 다룬다. | [색상 토큰 검사](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/src/fsd/shared/config/light-palette.test.ts)는 입력 목록이 비면 루프가 돌지 않는다. 현재 토큰은 4개다. 실제 단언 누락이나 순서 의존을 발견했다는 뜻은 아니다. |
| 실행 비용은 어떻게 줄일까? | [GitLab의 테스트 전략](https://docs.gitlab.com/development/testing_guide/testing_strategy/)은 담당과 실행 시점을 구분한다. [Meta의 선별 실행 사례](https://engineering.fb.com/2018/11/21/developer-tools/predictive-test-selection/)는 변경별로 실행 대상을 고른다. | 실행 시점을 조정할 수 있는지 별도로 판단한다. 다른 회사의 선별 실행 성과를 이 저장소의 예상 절감률로 쓰지 않는다. |
| 중복을 어떻게 입증할까? | [Rothermel 외의 축소 연구](https://onlinelibrary.wiley.com/doi/10.1002/stvr.256)는 일부 조건에서 결함 검출력이 크게 감소함을 보였다. [Google의 변이 테스트 연구](https://research.google/pubs/state-of-mutation-testing-at-google/)는 결함을 넣어 검출 여부를 확인한다. | [PR #467](https://github.com/Sangeok/stagekeeper/pull/467)에서도 결함을 넣어 남은 서버 테스트의 실패를 확인했다. 검토할 결함은 보호할 계약에 맞춰 선택한다. |

### Unknowns

동적으로 생성하는 사례와 보조 함수 내부의 의미상 중복은 전수 판정하지 않았다.
합성 목록으로는 실제 Next 빌드, 운영 환경, 과거 버전이나 특정 OS의 동작을 증명할 수 없다.
제품 동작의 결함, 테스트 삭제 후 검출력, 실행 시간 개선 여부도 별도 확인이 필요하다.

## Hypotheses

| ID | 가설 | 근거와 확인 방법 | 판단 |
| --- | --- | --- | --- |
| H1 | 설정 4개를 확인하는 검사만 발견하는 등록 누락이 있다 | 두 검사에 동일한 등록 조합을 입력하고 한쪽만 실패하는 경우를 센다 | `ruled-out` (조사한 32가지 조합) |
| H2 | [pipeline-change](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/tests/build-output/pipeline-change.test.ts)의 단언은 허용하지 않은 추가 노출을 잡지 못한다 | 같은 파일에 export를 하나 더 등록하고 필수 항목을 제거한 대조군과 비교한다 | `confirmed` |
| H3 | 동일한 호출문은 한 번만 실행해도 같은 조건을 검증한다 | [watch](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/plugin/bin/harness-watch.test.mjs)의 연속 조회와 빈 응답 전후의 반복 상태를 비교한다 | `ruled-out` |

## Verification

조사 커밋에서 `git ls-files '*.test.ts' '*.test.mjs'`로 파일 목록을 얻었다.
등록 검사 집계에는 [공유 대상 목록](https://github.com/Sangeok/stagekeeper/blob/6eb12e5a7f6ee416c47f1f7d75b283af018ac2fc/tests/server/fixtures/guarded-actions.ts)과 반복문을 펼쳐 포함했다.

실험을 재현하려면 아래 절차에 따라 같은 입력을 두 검사에 각각 공급한다.

1. 로컬 TypeScript로 위 표의 `pipeline-save`, `pipeline-settings`, `mutation-identifiers`,
   `project-guard`와 `pipeline-change`의 원본 모듈 및 두 fixture를 메모리에서 불러온다.
   `node:test` 등록을 콜백 수집으로 바꾸고 manifest 읽기와 guard 파일 존재 확인을 대체한다.
   실제 목록 파서, 경로 필터, 단언은 그대로 실행한다.
2. 정상 대조군으로 해당 파일들이 요구하는 모든 Action을 `node`에 등록한다.
   각 항목에 고유 ID, 소스 경로, export 이름, 유효한 `workers`를 제공하고 `edge`는 빈 객체로 둔다.
   각 실험은 정상 대조군에서 다시 시작한다.
3. 설정 5개에 각각 한 비트를 배정해 0부터 31까지 순회한다. 해당 비트가 꺼진 Action만 제외한다.
   별도 실험에서는 같은 소스 경로에 예상 밖의 export를 추가하거나 필수 Action 하나를 뺀다.
   콜백별 성공 여부와 실패한 단언을 비교한다.

| 확인 항목 | 가설 | 판단 기준 | 결과와 해석 |
| --- | --- | --- | --- |
| 정상 대조군 | H1, H2 | 다섯 콜백 모두 성공 | 5개 모두 통과했다 |
| 설정 등록 32조합 | H1 | 4개 검사만 실패한 조합이 한 건이라도 있는가 | 둘 다 실패 30건, 5개 검사만 실패 1건, 둘 다 통과 1건, 4개 검사만 실패 0건이었다. 차이는 `saveProjectModelsAction`만 누락한 경우다 |
| 설정 파일에 export 추가 | H1 | 등록 범위를 제한하는 단언이 있는가 | `pipeline-save`만 허용 목록 검사에서 실패했다 |
| 변경 파일에 export 추가 또는 필수 항목 제거 | H2 | 두 변경을 모두 거부하는가 | 추가하면 다섯 콜백 모두 통과했다. `changeItemPipeline`을 빼면 `pipeline-change`만 실패했다. 이 검사는 필수 항목의 존재만 확인한다 |
| 백로그 수정·삭제 중 하나씩 누락 | H1의 비교 방법을 다른 파일 쌍에 적용 | 같은 누락을 양쪽에서 검출하는가 | `mutation-identifiers`와 `project-guard`가 각각 같은 경로와 이름을 지목했다. 나머지 검증의 중복 여부는 별개다 |
| 연속 조회의 역할 | H3 | 같은 문장의 실행 전후 상태가 같은가 | 코드 대조 결과, `work` 두 번 뒤 빈 응답으로 횟수를 초기화하고 다음 세 번의 응답이 `work`, `work`, `stuck`인지 검사한다. 이 행은 정적 검토다 |

## Conclusion

설정 등록 검사 두 개는 통합 후보이고 변경 Action의 단독 노출을 주장하는 검사는 보강 검토 대상이다.
허용 범위를 먼저 확인해야 한다. 합성 입력에 대한 검사 반응으로 운영 환경에서 추가 Action이 노출됐다고 판단하지 않는다.
실행 중 상태가 변하거나 진입점이 다르면 코드가 같아도 고유한 검증을 남긴다.

## Follow-up Actions

[ADR 0021](../../ADR/0021-preserve-regression-detection-when-consolidating-tests.md)과
[정리 규칙](../../architecture/testing/maintenance.md)에 사유별 증거와 최종 검사 묶음의 확인 절차를 반영했다.
실제 통합을 진행할 때는 새 빌드로 남은 검사에 같은 누락이 잡히는지 확인한다.
이 조사에서 테스트를 제거하거나 자동 판정 기준을 바꾸지 않았다.

## Review Checklist

- [x] 조사 시점과 환경, 영향, 재현 조건을 명시했다.
- [x] 정적 집계와 합성 입력 실험을 구분하고 가설별 판단과 근거를 연결했다.
- [x] 남은 불확실성과 후속 결정을 기록했다.
