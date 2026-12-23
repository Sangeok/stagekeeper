---
status: "active"
stage: "confirmed"
resolution: null
severity: "low"
created-at: "2026-12-23"
completed-at: null
found-in: "87f60e45b30a29d105c661c2e2290db3d9597fdf"
owners: []
related: ["docs/architecture/qa-verifier.md"]
primary-area: "pipeline/qa"
observed-environments: ["격리된 dev 사본 | 서버 파이프라인 질의 | Linux Node 24 | qa-verifier"]
fixed-by: []
conclusion-summary: null
follow-up: []
---

# QA가 완료되지 않았는데 결함 수정을 안내함

## Summary

시나리오가 통과해도 같은 실행의 검증 또는 보고서 종료 기록이 없으면 QA 단계는 끝나지 않는다. 이때 대기 이유가 제품이나 테스트 환경을 고치라고 안내했다.

## Symptom

- Expected: 시나리오 판정, 대상 커밋 확인, 정상 종료 증거를 구분한다.
- Actual: 현재 커밋의 통과 보고서만 있고 정상 종료가 확인되지 않으면 `QA pass. Review the report and fix the defect or test environment before explicitly retrying QA.`를 반환한다. 구현 보고서가 없을 때도 다른 커밋이라고 단정한다.
- Impact: 재시도하기 전에 무엇을 확인할지 잘못 안내한다. 완료 처리나 승인 여부 자체는 바뀌지 않아 낮은 심각도로 분류했다. 운영 발생 빈도는 확인하지 않았다.

## Reproduction

현재 구현 커밋의 모든 시나리오가 통과한 보고서를 준비한다. 저장된 실행의 verify 결과를 blocked로 바꾸고 QA 완료 결과를 조회한다. 정상 종료를 확인할 수 없는데도 기존 응답은 결함 수정을 안내한다.

## Evidence

`src/server/pipeline/qa-query.test.ts`의 기존 실행 변형에 대기 이유 단언을 더하자 수정 전 `no-verify`에서 기존 응답 때문에 실패했다. 데이터베이스 모형으로 질의 결과 해석을 검증한 것이며 실사용 빈도 측정은 아니다.

## Cause

`qaEntryResult`가 완료 여부는 여러 증거로 판단하지만 대기 이유는 대상 일치 여부와 시나리오 판정만으로 만들었다. 기존 테스트는 두 종료 누락 변형에서 완료되지 않는지만 확인했다. 도입 커밋은 추적하지 않았다.

## Fix

통과 보고서에 종료 증거가 부족한 경우와 대상 보고서 자체가 없는 경우를 각각 설명한다. 확인되지 않은 결함을 추정하지 않는다. 기존 단계 순서, 판정, 승인, 저장, 재시도 정책은 유지한다.

## Verification

같은 커밋에 실패나 차단이 보고된 경우, 정상 종료 누락, 대상 불일치, 대상 보고서 누락, 정상 완료를 같은 회귀 테스트에서 대조한다. 수정 전 종료 누락 단언 실패, 수정 후 재검사 통과. 원격 CI와 운영 검증은 아직 수행하지 않았다.

## Resolution

아직 닫지 않음. 개발 브랜치 반영과 그 리비전의 검증이 남았다.

## Review Checklist

- [x] 원본 동작과 새 안내를 테스트 결과로 구분했다.
- [x] 제품 결함이나 환경 장애를 실제로 관찰했다고 주장하지 않는다.
