---
status: "proposed"
date: "2026-12-13"
applies-to: ["src/server/admin","prisma/schema.prisma","src/app/api/admin"]
decision-makers: ["repository maintainer"]
consulted: []
informed: []
supersedes: []
superseded-by: null
---

# 운영자 변경의 의도·승인·실행 결과를 한 경계에 둔다

## Context and Problem Statement

기존 [운영자 전용 API](0019-operator-read-api.md)의 서명과 세션은 누가 무슨 요청을 보냈는지 확인한다. 네트워크 응답을 잃고 다시 요청하거나, 변경을 확인하는 사이 권한과 대상 상태가 바뀌는 경우는 별도 처리해야 한다.

## Scope

[합성 변경과 검증](../proposals/active/admin-protected-changes.md)에 한정한다. 실제 직원 등록, 본인 확인 수단 발급·교체, 실제 고객이나 유료 계약 변경, 외부 발송과 배포를 포함하지 않는다.

## Decision Drivers

최신 권한, 변경 영향과 다시 인증한 주체가 동일한 요청을 승인해야 한다. 중복·재시도·감사 저장 실패, 마지막 관리자의 접근 상실과 자격 노출에 대응해야 한다.

## Considered Options

기존 로그인으로 바로 적용하는 방식, 운영 권한을 일정 시간 승격하는 방식, 변경할 대상과 의도별로 다시 인증하는 짧은 변경 요청을 비교했다.

## Decision Outcome

서버가 계산한 미리보기와 승인 유효기간, 업무 요청 식별값을 사용한다. 이전 계정 상태·권한을 재검증하고 기존 로그인과 같은 시간 단계 재사용 및 실패 제한을 적용한다. 전송 서명 nonce는 요청마다 새로 만들되, 업무는 같은 요청 식별값으로 한 번만 적용한다. 결과 조회에 필요한 최소 정보만 남기고 처리 결과와 감사가 원자적으로 확정되도록 한다. 담당자 본인에게 권한을 추가하지 못하도록 하고 현재 보호할 수 있는 관리자가 사라지는 변경을 거부한다.

### Acceptance

로컬 합성 데이터를 이용하는 개발과 인수 범위다. 최종 인가·영향·업무 경계의 별도 확인 없이 관측·계정·운영 환경에 쓰기를 열 수 없다.

### Consequences

추가 확인과 요청표 보존 비용이 생긴다. 처리 결과가 불확실한 경우에 새 요청을 만드는 대신 같은 상태를 재조회할 수 있다. 고객과 연결된 대상을 삭제할 때 이력의 개인 식별 참조도 정리해야 한다.

### Confirmation

권한 부족·자가 변경·마지막 관리자·교차 대상·다중 세션·코드 재사용·동시 변경·오래된 화면·응답 유실·감사 실패를 격리 자료로 재현한다. 고객 업무와 운영자 업무의 데이터 경계를 각각 검증한다.

## Pros and Cons of the Options

바로 적용하면 확인 뒤 상태가 달라진 대상을 처리할 위험이 있다. 일괄 권한 승격은 승인한 동작 밖에서도 효력이 남는다. 개별 요청은 매번 한 단계 더 필요하지만 사유·대상·영향과 재인증을 묶어 범위를 제한한다.

## More Information

[OWASP 변경 승인](https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html) · [인증기 사용과 재시도](https://pages.nist.gov/800-63-4/sp800-63b/authenticators/) · [서버 경계](../architecture/server.md)

## Review Checklist

- [x] 실제 권한을 바꾸는 환경과 합성 인수 범위를 분리한다.
- [x] 기존 세션과 처리 요청의 재사용을 구별한다.
- [ ] 운영 정책·비밀 저장·복구·기록 보관을 검토한다.
