---
status: "pending"
stage: "blocked"
proposal-size: "standard"
created-at: "2026-12-23"
approved-by: "Sangeok"
approved-at: "2026-12-23"
approval-scope: "Stagekeeper 단계와 파이프라인 예시 구현 및 검증. 병합·운영 배포 제외."
completed-at: null
verification-summary: null
closed-at: null
closed-by: null
closed-reason: null
owners: []
related:
  - "docs/conventions/pipeline-recipe-authoring.md"
---

# 목적별 설계 예시와 게시 레시피 구분

## Summary

프로젝트 파이프라인의 기존 공유 라이브러리에 제품 출시 안내문과 디자인 인계 예시를 제공한다. 사용자는 이름 대신 원하는 산출물로도 예시를 찾을 수 있다. 예시는 읽기 전용 설계이고 실행 레시피로 게시하지 않는다.

## Goal

산출물, 필요한 입력, 접근 범위, 중간 검토 및 반려 경로를 보고 자신의 업무에 맞는 조합인지 판단한다. 단순 설명을 실행 권한이나 실제 검증 근거로 오인하지 않게 한다.

## Proposal Size

`standard`. 라이브러리 표시, 모델, 테스트, 화면 캡처, 작성 가이드에 걸친 변경이다.

## Current State

기존 라이브러리는 게시 레시피만 표시하며 현재 운영 어댑터는 개발 단계만 해석한다. 업무 분야 태그나 계약 단위 테스트만으로 비개발 실행이 가능한 것은 아니다.

## Scope

기존 라이브러리 안에서 설계를 읽고 검색하는 기능만 추가한다. 편집기 삽입 메뉴, 현재 파이프라인, 게시·복사·연결 경로, 실행 어댑터, 외부 계정, DB 마이그레이션은 수정하지 않는다.

## Proposal

설계 예시는 게시 레시피와 다른 자료형으로 유지하며 서버 작업이나 레시피 참조를 받지 않는다. 공통 검색에서 제목, 목적, 입력, 산출물, 태그로 찾는다. 프로젝트 이용 가능성 필터는 게시 레시피에만 해당하므로 선택 시 설계 예시는 표시하지 않는다. 게시 레시피 수에는 설계 예시를 포함하지 않는다.

## Affected Files

라이브러리 모델과 화면은 `src/fsd/features/edit-pipeline`, 비교 장면은 `tests/screens/workflow-design-example.json`, 추가 기준은 기존 레시피 작성 가이드에 둔다.

## Verification

예상 산출물 검색과 단일 설계 표시, 메뉴의 읽기 전용 상태, 기존 게시 레시피 조회와 명시적 미리보기 유지, 375px·1280px에서의 탐색을 확인한다. 실제 앱 브라우저와 화면 판정이 통과하기 전까지 화면 검증 완료로 표시하지 않는다.

상세 내용을 보는 기준은 설계 예시를 펼친 화면에서 확인한다. 반대로 ‘Needs setup or access’를 선택한 화면은 설정이나 권한이 필요한 게시 레시피만 보여야 하며, 설계 예시는 보이지 않아야 한다. 두 화면은 각각 375px와 1280px에서 확인한다.

## Risks and Rollback

예시가 실행 가능하다는 오해가 가장 큰 위험이다. 게시 목록과 카운트를 나누고 실행 제어나 프로젝트 연결을 주지 않는다. 화면 변경을 되돌려도 저장 데이터, 작업 권한 및 기존 Run에는 영향이 없다.
