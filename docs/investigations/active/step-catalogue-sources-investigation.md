---
status: "active"
created-at: "2026-12-23"
completed-at: null
owners: []
related:
  - "docs/conventions/pipeline-step-authoring.md"
  - "docs/conventions/pipeline-recipe-authoring.md"
  - "docs/proposals/active/pipeline-step-contract.md"
  - "docs/proposals/active/pipeline-workflow-contract.md"
primary-area: "단계 카탈로그와 업무별 예시 레시피"
observed-environments:
  - "공개 원본의 고정 커밋과 Stagekeeper dev 87f60e45, 2026-12-23"
conclusion-summary: null
follow-up:
  - "docs/proposals/active/pipeline-step-contract.md"
---

# 단계 카탈로그: 무엇을 참고하고, 언제 새 단계를 만들 것인가

## Summary

사용자가 이름을 외우지 않아도 **원하는 산출물**에서 출발해 단계를 찾고 업무용 레시피를 조합할 수 있어야 한다. 출처가 많은 것과 독립적으로 쓸 단계가 많은 것은 다르다. 예를 들어 두 저장소의 ADR 작성법은 *기술 결정 기록* 하나의 근거이고, 같은 Playwright 문서의 테스트 계획과 테스트 코드 생성은 다른 사람이 각각 인수할 수 있는 두 산출물이다.

[개별 원본·입력·결과·적용 경계 표(CSV)](step-catalogue-sources-investigation.csv)에 고정 커밋 단위로 기록했다. **기존 조사 42개 저장소와 추가 전문 도구 9개**, 총 51개에서 155개 관찰 행이 나왔다. Graphify의 한 파일을 두 관점에서 분석했으므로 서로 다른 원본 파일은 154개다. 이는 출시 단계 수가 아니다. **이 문서가 추가하는 실행 가능 단계는 0개**다. 논의한 80~100개는 탐색 전의 추정이지 목표 할당량이나 출시 약속이 아니다.

## 확인 방법과 읽는 법

- 비교 기준은 [현재 개발 단계 정의](../../../packages/app-core/pipeline/development-steps.mjs), [단계](../../conventions/pipeline-step-authoring.md) 및 [레시피 작성 규칙](../../conventions/pipeline-recipe-authoring.md)이다. 개발 노드 종류 11개 중 기본 필수는 Plan·Implement·Accept다. 새 비개발 실행을 이들이 처리한다고 가정하면 안 된다.
- 개별 행은 upstream의 행동을 그대로 승인한 지침이 아니다. `intent`는 연구용 라벨이며 런타임 ID가 아니다. `input_output`은 **제안하는** 결과, `adaptation_boundary`는 보강·옵션·미채택 또는 권한 제한이다. `revision`은 **원본** 버전이다. 실제로 채택할 때는 일치하는 로컬 계약 ID·정수 버전·적용 버전을 별도 기록한다.
- 출처 행은 개발 등 37개, 비즈니스·제품·운영 77개, 디자인·문서·데이터·도구 33개, 보충 대조 8개다. 비즈니스의 77행만 묶어도 잠정 레이블 66개이며, 이 안에도 어댑터와 옵션이 있다. 분야별 레이블을 합산해 신규 단계 수로 쓰지 않는다.
- 새 버전 검토 시 원래 행을 최신 브랜치 링크로 덮지 않는다. 원본 파일·커밋과 이용 조건을 다시 확인하고, 채택/변경한 점과 **해당 Stagekeeper 버전**을 기록한다. 출처에서 실행기·에이전트 권한·후크·모델·업로드 권한을 가져오지 않는다.

## 중복을 거르는 기준

| 판단 | 실제 예 | 사용자에게 남는 결과 |
| --- | --- | --- |
| 기존 단계 보강 | 목표 역산 계획 검토 → Verify; 코드 단순성 → Implementation check | 단계가 늘지 않고 판단에 새 근거가 붙는다. |
| 별도 단계 후보 | 명세를 의존성 있는 티켓 초안으로 분해; 접근성 장벽을 재현 위치별로 분류 | 입력과 별개로 다음 사람이 인수할 산출물이 있다. 게시나 적합성 인증을 뜻하지 않는다. |
| 실행 옵션 또는 도구 | PDF와 DOCX 내보내기, 특정 기간만 조사, React 규칙 집합 | 결과 계약이 같으면 카드 하나의 선택지다. 실제 읽기/렌더/실행은 각각 검증된 어댑터가 있어야 한다. |
| 레시피 | 문안 작성 → 주장 검토 → 브랜드 검토 → 소유자 확인 | 단계를 복제하지 않고 순서와 승인 지점만 조합한다. |
| 보류 또는 제외 | 자동 테스트를 통과시키기 위한 기대값 변경, 무조건 외부 게시, 권리 불명 자산 | 채택하지 않는다. 결과 초안은 외부 조치나 소유자 승인이 아니다. |

**교차 분야 중복:** 제품 요구사항과 엔지니어 명세는 서로 다른 결정을 받는 경우만 분리한다. 디자인과 개발의 접근성은 입력·범위·증거의 차이를 먼저 옵션으로 본다. 문헌 검토·주장별 출처 대조·일반 요약은 이름이 비슷해도 결과가 다를 수 있다. 슬라이드 개요 작성과 PPTX 출력은 한 작업 흐름의 앞뒤이지 같은 기능의 중복이 아니다.

## 사용자가 고를 수 있는 레시피 예시 (설계, 아직 등록하지 않음)

| 하고 싶은 일 | 시작 입력과 권한 | 단계별 결과 | 수락 또는 멈춤 기준 |
| --- | --- | --- | --- |
| 릴리스 안내 문안 만들기 | 승인된 변경 목록·공개 가능한 근거·브랜드 기준. 자료 읽기 및 로컬 초안만. | 변경별 근거표 → 문안 시안 → 주장-근거 대조 → 브랜드 검토 → 소유자 확인 → 내보내기 | 사실과 광고 문구를 분리하고 근거 없는 주장은 표시한다. 저장은 게시가 아니며 수정된 문안은 다시 검토한다. |
| 디자이너에게 화면 인계하기 | 요구사항과 사용이 허가된 브랜드 자료·고정 화면 버전. 시안 파일과 미리보기만. | 브리프 → 시안·미리보기 → 접근성/누락 상태 검토 → 소유자 결정 → 고정한 사양·자산 목록 | 렌더링되지 않은 파일이나 권리 불명 자산으로 검토 완료 처리하지 않는다. 구현은 다음 업무다. |
| 명세 변경의 영향 검토하기 | 고정한 명세·계획·티켓·구현 변경. 저장소 읽기/증거 연결만. | 명세·계획·티켓 불일치표 → 구현 후 준수 근거 → 기존 QA·수락 | 계획 일치가 구현 통과를 뜻하지 않는다. 근거는 같은 변경판이어야 한다. |
| 고객 피드백 CSV를 분석해도 되는지 판단하기 | 승인된 로컬 샘플·스키마·기간. 외부 업로드 없이 입력 읽기만. | 형식 검증 → 결측·분포 요약 → 제외 행과 한계를 밝힌 보고서 → 소유자 확인 | 행 번호가 있는 오류를 남긴다. 빈 결과를 성공으로 바꾸지 않고, 분포를 원인으로 해석하지 않는다. |
| 거래 제안의 적합성 검토하기 | 승인된 요구사항·제품 사실, 비식별화된 요청서. 초안만 작성. | 요구별 적합성표 → 근거 없는 약속 목록 → 제안서 초안 → 소유자 확인 | 고객 연락·서명·견적 발송은 범위 밖이다. |

예시 레시피에는 목적, 입력·권한, 예상 결과, 실패 시 돌아갈 곳이 필요하다. 실행 검증을 통과한 정의만 라이브러리에 노출하고, 복사본과 고정 버전 연결을 구별한다. 화면에서의 탐색·미리보기 자체가 승인, 저장 또는 실행으로 바뀌지 않아야 한다.

## 공통 출처 목록

우선 검토 7곳은 별도 표시했다. 마지막 열은 **관찰 행 수**다. 라이선스 표시는 본문·부속 자산·의존성의 재사용 권리 전체를 보증하지 않는다. 첨부 CSV에는 행별 확인 위치가 있다. 원문, 로고, 예시 자산과 스크립트는 이 조사에 포함하지 않았다.

| 분류 | 고정 저장소 | 검토 목적 | 확인한 조건 | 행 |
|---|---|---|---|---|
| 우선 | [affaan-m/ECC](https://github.com/affaan-m/ECC/tree/40de59afeb0e345d880c9847ee7e4abaf77a918e) | 검토·평가 설계·운영 초안 | [루트 MIT / 일부 파일 Apache-2.0](https://github.com/affaan-m/ECC/blob/40de59afeb0e345d880c9847ee7e4abaf77a918e/LICENSE) | 20 |
| 우선 | [anthropics/knowledge-work-plugins](https://github.com/anthropics/knowledge-work-plugins/tree/cda82fc853026cda5cfac488ea6d931cf5c89859) | 조사·요구사항·브랜드 검토 | [Apache-2.0](https://github.com/anthropics/knowledge-work-plugins/blob/cda82fc853026cda5cfac488ea6d931cf5c89859/LICENSE) | 6 |
| 우선 | [anthropics/skills](https://github.com/anthropics/skills/tree/719bc4d770751e89b8937629f83a2f87bcdef070) | 문서·시안·형식별 편집 | [항목별 조건 / 일부 미확인](https://github.com/anthropics/skills/blob/719bc4d770751e89b8937629f83a2f87bcdef070/skills/docx/LICENSE.txt) | 8 |
| 우선 | [coreyhaines31/marketingskills](https://github.com/coreyhaines31/marketingskills/tree/52e78c716af775e50b80f72025413872aa0b09b5) | 마케팅 분석·카피·실험 | [MIT](https://github.com/coreyhaines31/marketingskills/blob/52e78c716af775e50b80f72025413872aa0b09b5/LICENSE) | 22 |
| 우선 | [garrytan/gstack](https://github.com/garrytan/gstack/tree/773211e86968b1b8e741c0b33f4faf04d11b0059) | 계획·QA·CI·테스트 감사 | [MIT](https://github.com/garrytan/gstack/blob/773211e86968b1b8e741c0b33f4faf04d11b0059/LICENSE) | 7 |
| 우선 | [mattpocock/skills](https://github.com/mattpocock/skills/tree/6634aff3416b6cd9cc6ac825ab68349096ff35eb) | 명세·티켓·진단·인계 | [MIT](https://github.com/mattpocock/skills/blob/6634aff3416b6cd9cc6ac825ab68349096ff35eb/LICENSE) | 7 |
| 우선 | [msitarzewski/agency-agents](https://github.com/msitarzewski/agency-agents/tree/b279797b8f4427a466657b6e051cc329c1374a5b) | 직군별 산출물과 역할 | [MIT](https://github.com/msitarzewski/agency-agents/blob/b279797b8f4427a466657b6e051cc329c1374a5b/LICENSE) | 16 |
| 전문 도구 | [data-privacy-stack/presidio](https://github.com/data-privacy-stack/presidio/tree/0fab7d8fcddf1de11a48ce4e0b7b2a5f6e3a0b5f) | 명시된 개인정보 탐지·가림 처리 | [MIT](https://github.com/data-privacy-stack/presidio/blob/0fab7d8fcddf1de11a48ce4e0b7b2a5f6e3a0b5f/LICENSE) | 1 |
| 전문 도구 | [evidentlyai/evidently](https://github.com/evidentlyai/evidently/tree/34771fe41c08ca074d96a52aaf4a45cd640cbaf5) | 데이터 분포 비교 | [Apache-2.0](https://github.com/evidentlyai/evidently/blob/34771fe41c08ca074d96a52aaf4a45cd640cbaf5/LICENSE) | 1 |
| 전문 도구 | [frictionlessdata/frictionless-py](https://github.com/frictionlessdata/frictionless-py/tree/a89290dd78145a6b30c41da03994c8d4a00d1370) | 표와 스키마를 대조한 오류 보고 | [MIT](https://github.com/frictionlessdata/frictionless-py/blob/a89290dd78145a6b30c41da03994c8d4a00d1370/LICENSE.md) | 1 |
| 전문 도구 | [jgm/pandoc](https://github.com/jgm/pandoc/tree/140147adb6285468e95b19a17de8785a76d886cd) | 문서 형식 변환 | [GPL-2.0-or-later](https://github.com/jgm/pandoc/blob/140147adb6285468e95b19a17de8785a76d886cd/pandoc.cabal) | 1 |
| 전문 도구 | [KhronosGroup/glTF-Validator](https://github.com/KhronosGroup/glTF-Validator/tree/40a561dad1bfaee4f1adbcb3d0fb0718fdf6b200) | 3D 파일 구조 검증 | [Apache-2.0](https://github.com/KhronosGroup/glTF-Validator/blob/40a561dad1bfaee4f1adbcb3d0fb0718fdf6b200/LICENSE) | 1 |
| 전문 도구 | [nteract/papermill](https://github.com/nteract/papermill/tree/e4e4ddd362037309c53ab5230541759707779687) | 노트북 실행 결과 검토 | [BSD-3-Clause](https://github.com/nteract/papermill/blob/e4e4ddd362037309c53ab5230541759707779687/LICENSE) | 1 |
| 전문 도구 | [remotion-dev/skills](https://github.com/remotion-dev/skills/tree/2d814248b8204fd4ee081ec67a8d334f020a3b88) | 자막·영상 편집 | 미확인, 재배포 제외 | 1 |
| 전문 도구 | [vale-cli/vale](https://github.com/vale-cli/vale/tree/e66eb3a1d8d2fe1fb5519d3fc1c380945f0f01a1) | 문체 기준 검토 | [MIT](https://github.com/vale-cli/vale/blob/e66eb3a1d8d2fe1fb5519d3fc1c380945f0f01a1/LICENSE) | 1 |
| 전문 도구 | [w3c/epubcheck](https://github.com/w3c/epubcheck/tree/6000e8e2e9d2625af371bad953993772f0dd8860) | 전자책 파일 규격 검증 | [BSD-3-Clause text](https://github.com/w3c/epubcheck/blob/6000e8e2e9d2625af371bad953993772f0dd8860/LICENSE.md) | 1 |
| 조사 | [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills/tree/702dac3bb2282d8c88c003acb15070e21331cd08) | 웹 성능 진단 | [MIT](https://github.com/addyosmani/agent-skills/blob/702dac3bb2282d8c88c003acb15070e21331cd08/LICENSE) | 2 |
| 조사 | [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official/tree/c9308d8f85c0dd11919e9c9620743e5246980241) | 변경분 테스트 누락 검토 | [Apache-2.0](https://github.com/anthropics/claude-plugins-official/blob/c9308d8f85c0dd11919e9c9620743e5246980241/plugins/pr-review-toolkit/LICENSE) | 1 |
| 조사 | [assafelovic/gpt-researcher](https://github.com/assafelovic/gpt-researcher/tree/972de01cdb27dd5008f165d54cf813189b2a2d2e) | 자료 조사 실행 구조 | [Apache-2.0](https://github.com/assafelovic/gpt-researcher/blob/972de01cdb27dd5008f165d54cf813189b2a2d2e/LICENSE) | 1 |
| 조사 | [blader/humanizer](https://github.com/blader/humanizer/tree/772ddef05eaca885ea74a24eb3ff56c96a200a3b) | 문체 수정 | [MIT](https://github.com/blader/humanizer/blob/772ddef05eaca885ea74a24eb3ff56c96a200a3b/LICENSE) | 1 |
| 조사 | [bmad-code-org/BMAD-METHOD](https://github.com/bmad-code-org/BMAD-METHOD/tree/466d3822ba28eeff215d08a52500b2aa4df06cf3) | E2E/API 테스트 초안 | [MIT](https://github.com/bmad-code-org/BMAD-METHOD/blob/466d3822ba28eeff215d08a52500b2aa4df06cf3/LICENSE) | 1 |
| 조사 | [bytedance/deer-flow](https://github.com/bytedance/deer-flow/tree/688af862c020daa933c52ead6864549982d79403) | 출처 조사 및 오디오 대본 | [MIT](https://github.com/bytedance/deer-flow/blob/688af862c020daa933c52ead6864549982d79403/LICENSE) | 2 |
| 조사 | [cathrynlavery/diagram-design](https://github.com/cathrynlavery/diagram-design/tree/aadb0331b392a43329d6bae45f5976e22a519a24) | 다이어그램 구성 | [MIT](https://github.com/cathrynlavery/diagram-design/blob/aadb0331b392a43329d6bae45f5976e22a519a24/LICENSE) | 1 |
| 조사 | [danielmiessler/Fabric](https://github.com/danielmiessler/Fabric/tree/c274f2cde1cc3f6573b14c5a744f6ebc58c4c6be) | 인터뷰 요점 추출 | [MIT](https://github.com/danielmiessler/Fabric/blob/c274f2cde1cc3f6573b14c5a744f6ebc58c4c6be/LICENSE) | 1 |
| 조사 | [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail/tree/c01848810e995f356b91dfcf5d1d24fa8c5dda67) | 코드 단순성 검토 | [MIT](https://github.com/DietrichGebert/ponytail/blob/c01848810e995f356b91dfcf5d1d24fa8c5dda67/LICENSE) | 1 |
| 조사 | [emilkowalski/skills](https://github.com/emilkowalski/skills/tree/82d613b20ae1ef6e8c1951232d8f8edabf784f95) | UI 애니메이션 검토 | [MIT](https://github.com/emilkowalski/skills/blob/82d613b20ae1ef6e8c1951232d8f8edabf784f95/LICENSE) | 1 |
| 조사 | [EveryInc/compound-engineering-plugin](https://github.com/EveryInc/compound-engineering-plugin/tree/624c2b9dc361fc1def4a6fbee9886f607bdf5ab1) | 재발 방지 지식화 | [MIT](https://github.com/EveryInc/compound-engineering-plugin/blob/624c2b9dc361fc1def4a6fbee9886f607bdf5ab1/LICENSE) | 1 |
| 조사 | [Fission-AI/OpenSpec](https://github.com/Fission-AI/OpenSpec/tree/cbd4eddfba9997ad58bdc51c69b3f1d39013a239) | 구현-명세 대조 | [MIT](https://github.com/Fission-AI/OpenSpec/blob/cbd4eddfba9997ad58bdc51c69b3f1d39013a239/LICENSE) | 1 |
| 조사 | [github/awesome-copilot](https://github.com/github/awesome-copilot/tree/8bb2e0c028577aa870e83e10d024229e607149c5) | ADR 작성 | [MIT](https://github.com/github/awesome-copilot/blob/8bb2e0c028577aa870e83e10d024229e607149c5/LICENSE) | 2 |
| 조사 | [github/spec-kit](https://github.com/github/spec-kit/tree/571736d35db0f0611f2faf90bc0703f2eb632670) | 명세·계획·티켓 정합성 검사 | [MIT](https://github.com/github/spec-kit/blob/571736d35db0f0611f2faf90bc0703f2eb632670/LICENSE) | 1 |
| 조사 | [google-labs-code/stitch-skills](https://github.com/google-labs-code/stitch-skills/tree/5f0a59a4b58fd4e1eac60b95447bfb8005412902) | 시안에서 디자인 사양 도출 | [Apache-2.0](https://github.com/google-labs-code/stitch-skills/blob/5f0a59a4b58fd4e1eac60b95447bfb8005412902/LICENSE) | 1 |
| 조사 | [googleworkspace/cli](https://github.com/googleworkspace/cli/tree/a03c82b813732736e64d62910fd98f48b01a40c7) | 권한을 제한한 문서·일정 데이터 입력 | [Apache-2.0](https://github.com/googleworkspace/cli/blob/a03c82b813732736e64d62910fd98f48b01a40c7/LICENSE) | 2 |
| 조사 | [Graphify-Labs/graphify](https://github.com/Graphify-Labs/graphify/tree/2229fd5871a460d383406b889fe3ba1f7108a418) | 출처 기반 관계 지도 | [Apache-2.0](https://github.com/Graphify-Labs/graphify/blob/2229fd5871a460d383406b889fe3ba1f7108a418/LICENSE) | 2 |
| 조사 | [K-Dense-AI/scientific-agent-skills](https://github.com/K-Dense-AI/scientific-agent-skills/tree/e4e38c16181e688f379e7fbe287a9fae882b447d) | 문헌·근거·표 데이터 점검 | [MIT](https://github.com/K-Dense-AI/scientific-agent-skills/blob/e4e38c16181e688f379e7fbe287a9fae882b447d/LICENSE.md) | 3 |
| 조사 | [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill/tree/bada7b70eb0c0f0d59ebfeac5c3022d54646b0eb) | 화면 미감·카피 참조 | [MIT](https://github.com/Leonxlnx/taste-skill/blob/bada7b70eb0c0f0d59ebfeac5c3022d54646b0eb/LICENSE) | 1 |
| 조사 | [microsoft/playwright](https://github.com/microsoft/playwright/tree/fc76d166768430e7303e7580ba1dfdf9b0fb06a0) | 테스트 시나리오 설계 / 테스트 코드 초안 | [Apache-2.0](https://github.com/microsoft/playwright/blob/fc76d166768430e7303e7580ba1dfdf9b0fb06a0/LICENSE) | 1 |
| 조사 | [mvanhorn/last30days-skill](https://github.com/mvanhorn/last30days-skill/tree/d95277f2d684b4004383158cd71772e82dfd5cdb) | 시점 제한 동향 조사 | [MIT](https://github.com/mvanhorn/last30days-skill/blob/d95277f2d684b4004383158cd71772e82dfd5cdb/LICENSE) | 1 |
| 조사 | [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/tree/da1055ec70df4e4945eb4250e13aeacc01411ae7) | 디자인 원칙·시각 검토 | [MIT](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/blob/da1055ec70df4e4945eb4250e13aeacc01411ae7/LICENSE) | 1 |
| 조사 | [nexu-io/open-design](https://github.com/nexu-io/open-design/tree/7f5c0c0d96313388847a0a3aa66a87b7fb6b020d) | 디자인 브리프 | [Apache-2.0](https://github.com/nexu-io/open-design/blob/7f5c0c0d96313388847a0a3aa66a87b7fb6b020d/LICENSE) | 1 |
| 조사 | [NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent/tree/7c12506566d809006fb0182fa90d4ae6a36897d4) | 주장-출처 대조 | [MIT](https://github.com/NousResearch/hermes-agent/blob/7c12506566d809006fb0182fa90d4ae6a36897d4/LICENSE) | 1 |
| 조사 | [Nutlope/hallmark](https://github.com/Nutlope/hallmark/tree/04977e15f3dfd6ee4b74c887dac3eb52665d6c92) | UI 디자인 방향 비교 | [MIT](https://github.com/Nutlope/hallmark/blob/04977e15f3dfd6ee4b74c887dac3eb52665d6c92/LICENSE) | 1 |
| 조사 | [obra/superpowers](https://github.com/obra/superpowers/tree/522986dabe61efd8bee711a6ffe30df679cf6195) | 구현 계획 | [MIT](https://github.com/obra/superpowers/blob/522986dabe61efd8bee711a6ffe30df679cf6195/LICENSE) | 3 |
| 조사 | [open-gsd/gsd-core](https://github.com/open-gsd/gsd-core/tree/e1845a7a43ea83d1ead3cda70981fd90c4b94b86) | 목표 역산 계획 검토 | [MIT](https://github.com/open-gsd/gsd-core/blob/e1845a7a43ea83d1ead3cda70981fd90c4b94b86/LICENSE) | 1 |
| 조사 | [openai/skills](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431) | 시안-구현 인수 기준 | [Figma Developer Terms (해당 스킬)](https://github.com/openai/skills/blob/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/figma-implement-design/LICENSE.txt) | 1 |
| 조사 | [openclaw/openclaw](https://github.com/openclaw/openclaw/tree/3f9a966ebf40d52a6b29835c508966a7a466a56f) | 자료에서 다이어그램 도출 | [MIT](https://github.com/openclaw/openclaw/blob/3f9a966ebf40d52a6b29835c508966a7a466a56f/LICENSE) | 1 |
| 조사 | [pbakaus/impeccable](https://github.com/pbakaus/impeccable/tree/e5dff61ece40654c2c8e7eb0b8149eab3c3b25f7) | UI 품질 검토 | [Apache-2.0](https://github.com/pbakaus/impeccable/blob/e5dff61ece40654c2c8e7eb0b8149eab3c3b25f7/LICENSE) | 1 |
| 조사 | [phuryn/pm-skills](https://github.com/phuryn/pm-skills/tree/9af7bfd0bc47fdad43c2eaa7a43cd13918e7aaef) | 제품 조사·기획·우선순위 | [MIT](https://github.com/phuryn/pm-skills/blob/9af7bfd0bc47fdad43c2eaa7a43cd13918e7aaef/LICENSE) | 17 |
| 조사 | [sickn33/agentic-awesome-skills](https://github.com/sickn33/agentic-awesome-skills/tree/6cf6489aed742ba0a0e42d15b2ebdc35a0af5cc7) | 대안 발상 | [MIT](https://github.com/sickn33/agentic-awesome-skills/blob/6cf6489aed742ba0a0e42d15b2ebdc35a0af5cc7/LICENSE) | 1 |
| 조사 | [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills/tree/18e8440f8e9eebe072fe1617bf19af957e942a97) | React 성능 검토 기준 | [MIT (skill front matter)](https://github.com/vercel-labs/agent-skills/blob/18e8440f8e9eebe072fe1617bf19af957e942a97/skills/react-best-practices/SKILL.md) | 1 |
| 조사 | [VoltAgent/awesome-claude-code-subagents](https://github.com/VoltAgent/awesome-claude-code-subagents/tree/bb1ae62123a2025aa66124393cca74157f5e15ac) | 기술 문서 초안 | [MIT](https://github.com/VoltAgent/awesome-claude-code-subagents/blob/bb1ae62123a2025aa66124393cca74157f5e15ac/LICENSE) | 1 |
| 조사 | [wshobson/agents](https://github.com/wshobson/agents/tree/1f81e6c0ec110edb0886e731aefe325604aac4a7) | 기술 결정 문서 | [MIT](https://github.com/wshobson/agents/blob/1f81e6c0ec110edb0886e731aefe325604aac4a7/LICENSE) | 1 |

ECC는 루트 MIT와 5개 운영 스킬의 파일별 Apache-2.0 표기가 다르다. Anthropic 문서·출력 스킬은 개별 파일별 조건을, OpenAI 저장소의 Figma 스킬은 전용 Developer Terms를 확인한다. Remotion 스킬의 재배포 조건 및 개별 자산 권리가 미확인이면 링크로만 남긴다. Pandoc의 GPL, Hallmark 사진, 폰트·음성 또는 별도 검증기 의존성도 해당 사용 형태 기준으로 다시 검토한다.

## Verification 및 다음 조치

| 가설 | 근거 / 확인 방법 | 판단 |
|---|---|---|
| H1. 원본 수만큼 단계를 만들어야 한다 | 51개 저장소의 고정 파일과 기존 정의를 대조. 같은 ADR 산출물, 여러 출력 형식과 앞뒤 산출물이 섞여 있다. | ruled-out |
| H2. 대표 업무를 산출물에서 역산하면 도메인별 복제 없이 조합할 수 있다 | 위 레시피로 입출력·권한·실패/승인을 설계했다. 실제 저장·재개·권한 철회와 1,000개 탐색은 이 조사에서 실행하지 않았다. | unverified |

[첫 대표 레시피의 실행 계약과 수락 사례](../../proposals/active/non-development-announcement-pilot.md)를 별도 제안으로 연결한다. 다음 구현은 ① 대표 레시피 하나의 입력·고정 산출물·수락/거부 예시 확정, ② 기존 단계의 보강/옵션/새 계약 분류, ③ 검증된 로컬 실행 경로에서 같은 입력 재시도·잘못된 입력·수정 후 재승인까지 확인, ④ 그 결과가 있는 레시피만 라이브러리에 노출하는 순서다. 나머지 출처를 탐색한다는 이유로 이 대표 사례의 구현을 미루지 않는다. 승인된 증거 없이 외부 메시지 발송·구매·배포로 확대하지 않는다.
