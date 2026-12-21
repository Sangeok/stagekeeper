---
status: "proposed"
date: "2026-12-13"
applies-to: ["src/server/operations","src/server/mcp","src/app/api","plugin/runtime","plugin/bin/harness-watch.mjs"]
decision-makers: ["repository maintainer"]
consulted: []
informed: []
supersedes: []
superseded-by: null
---

# 응답 후 최소 지표와 본체의 독립 경보를 사용한다

## Context and Problem Statement

HTTP 200이어도 MCP 응답은 업무 조건으로 거절될 수 있다. 자격과 호출 빈도 제한을 장애로 일괄 처리하면 서비스 문제를 좁히기 어렵다. 운영 도구가 응답하지 않아도 서버에서 확인한 문제와 복구 근거를 확인할 필요가 있다.

## Scope

[운영 신호 제안](../proposals/active/admin-service-operations.md)에서 정한 로컬 합성 요청, 분 단위 합계, 점검과 시험 수신함 및 집계 조회를 다룬다. 외부 서비스 전송·실제 고객 추적·실행판 변경·플러그인 출시를 포함하지 않는다.

## Decision Drivers

일반 사용자의 서비스 결과를 바꾸거나 요청 원문을 저장하지 않아야 한다. 실제로 확인된 요청과 도구의 거절을 구분하고, 반복 통지·누락 자료와 수신 실패를 재현할 수 있어야 한다.

## Considered Options

호스팅 대시보드만 사용하거나, 전체 요청과 오류 내용을 저장하거나, 고정한 범주의 집계 및 시험 경보를 본체에 두는 방법을 검토했다.

## Decision Outcome

세 번째 방식을 격리 검증한다. 응답 생성까지의 지연과 정해진 경로군·결과를 별도로 기록한다. MCP 도구의 상태가 확정되는 지점에서 좁은 분류값만 전한다. 계정·기기·프로젝트·경로·호스트·예외 원문과 인증 자료를 관측하지 않는다. 플러그인의 보고 버전은 시험 설정과 로컬 출처가 맞는 경우에만 기존 배포 선언에서 읽는다. 버전 표식은 권한 판단에 사용하지 않는다.

판정은 5분 단위의 완결 구간을 사용한다. 같은 문제를 경로군·종류별로 묶고 실제 정상 응답이 있는 구간에서만 복구한다. 점검과 전달은 운영자 화면과 독립적이며 재시도에도 시험 수신이 중복되지 않게 한다.

### Acceptance

자율 구현 요청에 따라 합성 검증만 적용한다. 실제 운영 기준과 수신처, 배포 및 계정별 정보 처리는 열지 않는다.

### Consequences

개별 고객의 영향 정도, 요청 전문이나 세션별 행적은 확인할 수 없다. 지연 95백분위는 저장한 구간의 상한으로 표시한다. 저장 실패가 있으면 표본이 누락될 수 있다. 기존 플러그인이나 표식 없는 호출은 구분할 수 없다.

### Confirmation

같은 서버의 일반 API와 도구 성공·거부·빈 응답·5xx·예외를 대조하고 수집 장애 전후 원래 업무 결과가 같은지 확인한다. 옛 호출과 선택 헤더의 호환성, 중복·동시성·복구·재발, 인증과 집계 응답의 미노출을 별도로 검증한다.

## Pros and Cons of the Options

호스팅 정보만으로는 내부 도구의 성공 여부를 설명하기 어렵다. 전문 기록은 수집 비용과 개인정보 노출 위험을 크게 늘린다. 최소 집계와 제한된 사건은 식별과 상세 원인 분석을 포기하고 운영 판단에 필요한 규모와 상태를 제공한다.

## More Information

[OpenTelemetry HTTP 규격](https://opentelemetry.io/docs/specs/semconv/http/http-spans/) · [MCP 도구 결과](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) · [서버 경계](../architecture/server.md)

## Review Checklist

- [x] 운영자 확인과 고객 요청 분류를 분리한다.
- [x] 운영 지표나 실제 발신을 기본 활성화하지 않는다.
- [ ] 실환경의 경보 기준, 비용과 배포·운영 정책을 승인받는다.
