---
status: "proposed"
date: "2026-12-13"
applies-to: ["src/server/admin","tests/server/integration"]
decision-makers: ["repository maintainer"]
consulted: []
informed: []
supersedes: []
superseded-by: null
---

# 기존 작업·전환 증거를 확장 조회에서 별도로 집계한다

## Context and Problem Statement

[파이프라인 조회](../proposals/active/admin-pipeline-read.md)의 기본 계약은 종료 수와 정상 완료·최종 인수, 관리형 모델 계열을 분리한다. 작업 자체가 완료로 바뀐 뒤에도 검증 단계가 남아 있을 수 있다. 사전 배정 단계의 승인과 작업 승인이 또한 합쳐져 보인다.

## Scope

합성 테스트 DB의 `pipelines.metrics`로 접근 가능한 집계만 보완한다. 실행 상태, 모델 선택, 실제 사용자 권한, 보관, 수집과 원본 스키마는 유지한다.

## Decision Drivers

기존 호출과 응답이 계속 동작해야 한다. 종료와 인수, 사용자가 폐기한 작업, 아직 남은 문제를 따로 검증할 수 있어야 한다. 모델명과 사용자별 자료가 관리 API로 넘어가지 않아야 한다.

## Considered Options

상세 원장에 사유를 일괄 추가하기, 미확인 종료를 실패로 재분류하기, 기존 확인 사실만 고정 범위의 확장으로 읽기를 비교했다.

## Decision Outcome

서명한 업무 요청의 추가 키를 처리할 경우에만 보드 단위 조작, 인수 실패와 현재 미해소, 열린 작업과 폐기 구분, 정해진 모델 분류 코드를 반환한다. [PostgreSQL에서 확인할 규칙](../proposals/active/admin-pipeline-read.md#실행-결과-보완-계약)에 맞춰 집계한다. 기존 기간과 계정 제외 및 감사 기준을 유지한다. 확인할 근거가 없는 값은 추정하지 않는다.

### Acceptance

본체의 최종 결정은 저장소 검토에 남긴다. 자율 개발 지시가 포함하는 합성 검증에서만 적용한다. 운영·실제 모델 조회 및 개별 작업 조치는 포함하지 않는다.

### Consequences

분류를 추가할 때 양쪽 계약이 함께 필요하다. 같은 기간·대상 집합을 쓰며 선택하지 않은 집계나 임의 문자열을 반환하지 않는다. 새 조회가 느리면 지표별 비용을 대조해 확장만 닫을 수 있다.

### Confirmation

기본·이전 확장과 신규 형식, 동일 보드의 여러 실행, 현재와 과거, 늦은 실패 해소, 중단과 미확인, 역할·임의 식별값·감사 실패를 대조한다.

## Pros and Cons of the Options

원장을 변경하면 실행 경로에 부담을 준다. 상태 단정은 과거 기록의 의미를 바꾼다. 확장 조회는 기본 응답의 이점을 유지하고 원문 노출을 막지만 읽기 비용을 추가한다.

## More Information

[기존 본체 관리자 모듈](../architecture/server.md)과 [관리자 파이프라인 제안](../proposals/active/admin-pipeline-read.md)을 따른다.
