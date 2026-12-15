---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-15"
approved-by: "user"
approved-at: "2026-12-15"
approval-scope: "전용 macOS 전체 리허설의 인수 전 증거 대조를 구현하고 모델 없이 로컬 검증까지 진행한다. 사용자 프로젝트, 일반 인수 규칙과 운영 환경은 유지한다."
completed-at: "2026-12-15"
verification-summary: "클릭 후 실제 화면과 승인 게이트를 17개 조건으로 대조했다. 정상 1건만 인수됐으며 집중 133건, 전체 검사와 기본 빌드를 통과했다."
closed-at: null
closed-by: null
closed-reason: null
owners: []
related:
  - "docs/architecture/qa-verifier.md"
  - "docs/architecture/pipeline-execution.md"
  - "docs/test-reports/completed/2026-12-15-codex-qa-evidence-contract.md"
  - "docs/test-reports/completed/2026-12-15-codex-qa-acceptance-controls.md"
  - "docs/test-reports/completed/2026-12-15-codex-qa-before-accept.md"
---

# 전용 Codex 파이프라인에서 브라우저 관측을 인수 전에 대조한다

## Summary

macOS 전용 전체 리허설에 기존 `before-accept` 게이트를 추가했다.
시험 페이지가 클릭 후 보여 준 결과와 QA가 제출한 네 사례를 대조하고, 근거가 일치해야
시험용 소유자가 그 게이트를 승인한다. 최종 인수 결정은 메인 루프에 남는다.

## Goal

잘못된 구현, 클릭 누락과 시나리오 일부 제출을 구분한다. 관측의 진위가 불명확하면
인수 기록을 남기기 전에 시험을 실패시킨다. 유효한 네 사례는 기존 인수와 문서 감사로 이어져야 한다.

## Proposal Size

시험 단계, 시험 페이지, 보고서 형식과 게이트 검증이 함께 바뀌어 standard로 검토한다.

## Current State

다음은 구현 전 기준이다.

전용 실행 `49305225462`의 공백 사례는 정상이다. 원본 보고서와 인용한 화면 모두 이전 출력이
사라졌음을 보여 준다. 이전 감사의 반대 해석은 정정했다. 실제 사고로 간주하지 않는다.

[QA 계약](../../architecture/qa-verifier.md#authority-and-evidence)은 필수 시나리오의 근거 검토를
역할과 인수자에게 맡긴다. [형식 검사](../../../src/server/pipeline/qa-report.ts)는 제출 목록 내부의
상태를 검증한다. [인수 기록](../../../src/server/pipeline/board-service.ts)은 현재 실행 단계와
메인 루프의 인수 요청을 확인한다. [기존 합성 대조](../../test-reports/completed/2026-12-15-codex-qa-evidence-contract.md)의
모순과 부분 제출은 이 검사들을 통과해 인수 대기로 갔다.

[전용 리허설](../../../scripts/rehearsals/rehearse-codex-macos.mjs)은 인수 뒤에
[구현 함수 대조](../../../scripts/rehearsals/pipeline/pipeline-smoke-steps.mjs)를 한다.
이 단계에서 오답을 잡더라도 이미 기록한 인수를 되돌리지 않는다. 클릭 누락은 함수 호출로 검출할 수 없다.

## Scope

- 전용 macOS Codex의 `pipeline` 합성 페이지와 인수 전 증거 검사, 자동 시험과 문서만 변경한다.
- 기존 설치, 앱 서버, 플러그인, DB 스키마, 일반 프로젝트 설정, 비공개 템플릿과 인수 권한을 유지한다.
  `init`, `eval`, `qa-handoff-check`, `qa-handoff`의 계약과 실행 횟수도 유지한다.
- 외부 게시, 전용 CI 대상 변경, 모델 사용과 운영 반영은 제외한다.

## Proposal

1. 리허설이 네 필수 ID와 입력, 기대 출력을 미리 고정한다. `normal`은 One two three와 2에서
   `one-two`, `whitespace`는 공백만 있는 비어 있지 않은 입력과 3에서 빈 문자열,
   `zero`는 빈 입력과 0에서 `RangeError`, `fraction`은 a b와 1.5에서 `RangeError`다.
   빈 결과의 구조화 값은 `empty`로 표기한다. 빈 입력과 공백 입력은 구분한다.
2. 외부 시험 페이지는 Preview를 실행한 뒤 입력 조합, 실제 출력과 예외 여부에서 계산한
   짧은 표식을 화면에 표시한다. 입력을 바꾸면 기존 표식을 지운다. 오답에 정답 표식을 주지 않는다.
   테스트 안내에는 각 ID, 구조화된 expected·actual 값과 전용 브라우저가 저장한 클릭 후 화면 파일
   인용 형식을 명시한다. 개인 데이터나 실제 입력을 추가로 저장하지 않는다.
3. 전체 리허설에만 `before-accept`를 요청한다. 현재 보드와 실행을 확인하고 같은 실행에서 정상 종료한
   QA의 보고서 한 건, 검증·보고 성공, 구현 보고 커밋, 테스트 주소를 확인한다. 실행을 건너뛰거나
   이전 보고서를 가져오면 승인하지 않는다. 저장된 판정은 `pass`, 필수 네 ID는 정확히 한 번씩,
   각 상태와 정규화된 기대값·실제값은 고정된 계약과 일치해야 한다.
4. 각 사례가 인용한 전용 실행 폴더 안의 서로 다른 브라우저 스냅샷에서 같은 빌드,
   해당 클릭 표식과 실제 결과 노드를 확인한다. 고정 파일명 규칙, 직접 자식, 일반 파일, 크기 한도와
   링크 금지를 적용한다. 외부 경로를 따라가지 않는다. 비어 있는 결과 노드와 결과 노드 누락을 구분한다.
   근거가 모호하거나 맞지 않으면 게이트 승인 호출을 생략하고 제한된 분류로 실패한다.
5. 검사에 사용한 보드 시각과 게이트 실행·진입 ID를 같은 승인에 사용한다. 오래된 승인은 기존 서비스가
   거부한다. 승인에 성공한 뒤에도 기존 메인 인수, 문서 감사, 독립 함수 검사와 자원 정리를 유지한다.
   게이트 자체를 관측하지 못하면 성공으로 기록할 수 없다.

## Affected Files

| 영역 | 작업 | 위험과 대책 |
| --- | --- | --- |
| `scripts/rehearsals/rehearse-codex-macos.mjs` | 전체 파이프라인의 시나리오 문서, 페이지와 게이트 연결 | 다른 모드와 기존 주기·정리 유지 |
| `scripts/rehearsals/pipeline/` | 고정 증거 비교와 짝 시험 | 입력·경로·관측 누락의 거부 대조 |
| 전용 리허설 짝 시험과 격리 통합 시험 | 게이트 승인 전후 상태 대조 | 미승인 시 인수 시각과 인수 보고가 없는지 확인 |
| `docs/architecture/verification.md` | 전용 검사 범위와 실패의 의미 | 사용자가 설정하는 일반 QA와 구분 |

## Safety Analysis

자유 문장 비교는 같은 뜻을 다르게 쓴 정상 보고도 거부할 수 있다. 형식이 정해진 시험만 이 규칙을 사용한다.
모델이 제출한 목록 자체를 기준으로 삼지 않는다. 표식만 믿지 않고 실제 결과 노드와 대조한다.
시험 페이지가 악의적으로 브라우저를 조작하는 환경까지 인증하지 않는다.
기존 역할 권한, 운영 데이터, API, 의존성, 라우팅, 정적 자산과 공개 CI 작업은 변경하지 않는다.
저장소 일반 프로젝트에 적용하려면 소유자가 승인한 기준과 실행별 증거의 출처를 따로 설계해야 한다.

## Approval

시험용 소유자에게만 새 승인 기준을 적용한다. 일반 프로젝트의 인수 정책 변경은 별도 결정으로 남긴다.

## Verification Plan

- 원래 실행의 커밋된 QA 표와 제출용 JSON, 실제로 인용한 화면을 재대조한다.
- 정상·클릭 누락·공백 처리 오답을 독립 Chrome에서 비교한다. 표식과 실제 결과가 어긋난 경우도 검사한다.
- 정상 네 건, 일부 제출, 중복, 다른 빌드·실행·주소, 모순된 값, 클릭 전 또는 재사용한 근거,
  잘못된 파일명·경로·링크·크기와 불완전한 단계를 대조한다. 자유 문구와 순서는 판정하지 않는다.
- 격리 PostgreSQL에서 승인 전 직접 인수가 거부되는지와 정상 게이트 승인 후 별도 인수만 성공하는지 확인한다.
- 전용 시험, `npm run docs:check`, 경계 검사, `npm run test:architecture`, `npm run check`,
  `npm test`와 `npm run build`를 수행한다. 실제 모델의 형식 준수 여부는 별도 실행이 필요하다.

## Risks and Rollback

접근성 표현이나 모델의 형식이 달라지면 합성 시험이 중단될 수 있다. 전용 실행 자료에서 파일명과
표시 형식을 확인하고 인수 전 검사를 보완한다. 되돌릴 때는 페이지와 안내, 게이트, 검사와 문서를
같이 되돌린다. 완료된 시험 기록은 덮어쓰지 않는다.

## Verification Results

[기준선 대조](../../test-reports/completed/2026-12-15-codex-qa-acceptance-controls.md)와
[수정 후 회귀 시험](../../test-reports/completed/2026-12-15-codex-qa-before-accept.md)에 조건과
증거를 기록했다. 수정 전에는 클릭 누락, 오답과 부분 보고를 통과로 인정하고 메인이 인수를
명시적으로 요청하면 세 경우 모두 인수 기록이 남았다. 새 검사에서는 세 경우 모두 인수 전에 중단됐다.

| 검사 | 로컬 결과 |
| --- | --- |
| 실제 Chrome·Playwright MCP와 격리 PostgreSQL | 17개 조건 중 정상 1건만 승인 및 인수, 나머지 16건 인수 없음 |
| 전용 리허설·경계 집중 시험 | 133건 통과 |
| FSD·서버·공유 경계, 린트, 타입 | 통과 |
| `npm test` | 1,010건 통과, 69건 건너뜀 |
| `npm run test:architecture` | 935건 통과, 7건 건너뜀 |
| `npm run check` | 전체 통과. 스크립트 시험 1,052건 통과, 8건 건너뜀 |
| `npm run build` 및 `npm run test:build-output` | 기본 Turbopack 빌드와 산출물 15건 통과 |

이동한 문서를 인덱스에 반영하기 전에는 문서 검사가 이전 파일을 찾다가 멈췄다. 이동과 추가 파일을
모두 반영한 뒤 다시 검사했다. 처음에는 시험 환경이 Turbopack의 포트 생성을 막았다. 제한을 풀어도
첫 시도의 캐시를 사용할 때 같은 오류가 발생했다. 해당 캐시를 분리하고 기본 빌드와 산출물 검사를 통과했다.
로그 보호용 `umask 077`이 하위 명령에 전달된 첫 전체 검사에서는 macOS 패키지와 설치 권한 시험이 실패했다.
같은 두 실패를 재현한 뒤 기본값 `022`에서 해당 파일의 20건과 전체 검사를 통과했다. 검사 기준과 배포 파일은
변경하지 않았다. 건너뛴 시험은 플랫폼과 실행 환경의 제약을 따른다.

## Completion or Closure Notes

로컬에서 시험 페이지·인수 전 검사·실행기 연결과 짝 시험을 구현했다. 승인에 사용한 보드와 실행을
메모리에 보관해 마지막 원장까지 대조한다. 이 값은 공개 결과에 싣지 않는다.
코드는 `harness/codex-evidence-closeout`에서 확인했다. 실제 모델의 새 보고 형식 준수 여부와
원격 CI 환경은 후속 확인 대상이다. 제품과 일반 프로젝트의 인수 정책은 유지했다.

## Review Checklist

- [x] 설계 기준과 승인 범위를 기록하고 포함·제외 영역을 구분했다.
- [x] 기본 빌드 및 회귀 시험과 시험 환경에서 발생한 실패를 대조했다.
- [x] 전용 실험의 한계와 되돌리는 방법, 후속 확인 범위를 기록했다.
