# Stagekeeper

사람의 승인 권한과 에이전트의 실행 권한을 분리하면서, 개발 작업이 계획에서
검증과 인수까지 이동하는 과정을 공유 상태로 관리하는 제품 도메인이다.

## Language

**작업 발굴 (Discover work)**:
새 작업 후보를 발견하고 필요성을 뒷받침하는 근거와 함께 백로그에 추가하는 단계.
_Avoid_: Scout, Automatic scouting

**작업 배정 (Assign work)**:
명시된 선택 기준과 증거에 따라 백로그 후보를 선택하고 담당자를 배정하여 보드에 등록하는 단계. 선택 기록은 적용 기준, 출처, 후보 비교와 실행 가능성을 포함한다.
_Avoid_: PM, Automatic picking

**선택 정책 (Selection policy)**:
어떤 작업을 먼저 배정할지 소유자가 정한 기준. 작업의 필요성에 대한 증거와 구별하며 동등한 후보를 결정하는 규칙도 포함한다.

**프로젝트 (Project)**:
Stagekeeper가 파이프라인들과 하나의 권한 경계로 관리하는 코드 저장소와 그 작업 기록. 저장소 연결을 해제해도 프로젝트는 보존된다.
_Avoid_: 앱, 워크스페이스, 저장소 계정

**프로젝트 소유자 (Project Owner)**:
프로젝트의 데이터와 사용 여부를 관리하는 유일한 개인 사용자. 개인 플랜에는 초대·공유·Member 역할이 없다.
_Avoid_: Member, 플랜 Owner, 저장소 소유자

**저장소 소유자 (Repository Owner)**:
연결된 GitHub 저장소가 속한 개인 또는 조직 계정. 프로젝트 소유자와 다른 주체일 수 있다.
_Avoid_: 프로젝트 소유자

**사용 가능 (Available)**:
소유자가 현재 작업에 사용할 수 있는 프로젝트 목록에 포함된 상태.
_Avoid_: Active, Locked

**선택되지 않음 (Not Selected)**:
데이터와 연결을 보유하지만 현재 작업할 프로젝트 목록에는 포함되지 않은 상태. 다시 선택하면 기존 작업을 이어갈 수 있다.
_Avoid_: Paused, Locked, 삭제됨

**연결 해제됨 (Disconnected)**:
소유자가 저장소 연동을 명시적으로 해제하고 기존 프로젝트와 이력을 읽기 전용으로 보존한 상태.
_Avoid_: 삭제됨, 선택되지 않음, Claude 종료됨

**저장소 재연결 (Reconnect Repository)**:
연결 해제된 저장소의 기존 프로젝트를 소유자가 명시적으로 다시 연결해 작업을 이어갈 수 있게 하는 동작.
_Avoid_: 새 프로젝트 생성, 자동 복구, 사용 선택

**워크스페이스 (Workspace)**:
한 프로젝트 안에서 특정 경로, 담당 에이전트, 검증 명령이 함께 묶인 작업 영역.
_Avoid_: 프로젝트, 패키지

**백로그 항목 (Backlog Item)**:
아직 보드 흐름에 들어가지 않았거나 향후 작업 후보로 관리되는 요구 사항.
_Avoid_: 보드 항목, 이슈

**보드 항목 (Board Item)**:
계획, 검증, 구현, 인수의 상태 흐름을 가지는 실행 중이거나 완료된 작업 단위.
_Avoid_: 백로그 항목, 태스크 행

**게이트 (Gate)**:
다음 실행 단계로 진행할지 사람이 명시적으로 결정하는 승인 지점.
_Avoid_: 자동 전이, 에이전트 승인

**파이프라인 (Pipeline)**:
이름을 붙여 저장한 단계와 게이트의 구성. 입력 조건에 맞는 작업에서 직접 실행하거나 다른 파이프라인 안에 포함할 수 있다. 메인·서브는 사용하는 관계이며 고정 종류가 아니다.
_Avoid_: 메인 전용, 서브 전용, 실행 불가능한 부속품

**실행 (Pipeline Run)**:
선택한 작업과 입력, 그 시점의 펼친 파이프라인 구성을 고정한 수행 기록. 한 작업에 여러 실행 기록이 남을 수 있으며 동시에 진행하는 실행은 하나다. 실행 완료와 작업 인수는 별개다.
_Avoid_: 파이프라인 정의, 작업 인수

**실행 규칙 (Run Rules)**:
새 작업을 시작할 때 파이프라인을 자동 선택하는 프로젝트별 기본값과 유형별 예외. 직접 실행할 수 있는 파이프라인의 목록이나 메인·서브 구분을 정하지 않는다.
_Avoid_: 파이프라인 종류, 전역 Settings

**에이전트 (Agent)**:
정해진 역할과 도구 권한으로 보드 항목의 일부 책임을 수행하는 실행 주체.
_Avoid_: 사용자, 서비스

**검증 (Validation)**:
계획이 코드와 맞는지 독립된 맥락에서 확인하고 그 결과를 기록하는 행위.
_Avoid_: 구현 테스트, 승인

**증거 (Evidence)**:
보드 항목이 만들어지거나 상태를 주장할 때 근거가 되는 관측·진단 정보.
_Avoid_: 결과, 의견

**결과 (Result)**:
한 단계의 수행이 남긴 확인 가능한 산출물 또는 그 위치.
_Avoid_: 증거, 상태

**인수 (Acceptance)**:
에이전트의 보고를 대신 믿지 않고 변경·검증·기록을 직접 재현해 완료를 받아들이는
사람의 확인.
_Avoid_: 구현승인, 검증

**실행기 (Runner)**:
게이트 사이의 준비된 단계를 사람 대신 이어 가는 소유자 PC의 로컬 프로세스. 프로젝트마다 하나만 서버의
실행 권리(lease)를 가지며, 게이트를 열거나 push하지 않는다. 일시 정지는 새 일만 막는다. 두 가지가 있다 —
Claude Code 세션 안의 `/harness:watch`와, 창 없이 도는 background runner(`/harness:background`, Pro 이상).
_Avoid_: executor(화면 문구), 에이전트, 워커

## States

보드 항목의 상태. **식별자**는 DB에 저장되고 MCP가 돌려주며 템플릿이 참조하는 값이고,
**라벨**은 화면이 보여주는 영어 낱말이다(제품은 영어로 서비스한다 — `docs/conventions/product-copy.md`).
유일한 출처는 `packages/core/pipeline/transitions.mjs`의 `STATUSES`; 라벨은
`src/fsd/entities/board-item/model/status-label.ts` 한 곳.

| 식별자 | 라벨 | 뜻 | 여기서 여는 사람 동작 |
| --- | --- | --- | --- |
| `proposed` | Proposed | pm이 올렸다. 계획 요청(게이트①)을 기다린다 | Request plan · Put on hold · Discard |
| `planning` | Planning | 계획을 요청했다. dev가 계획서를 쓴다 | — (에이전트 차례) |
| `in_review` | In review | 계획서가 제출됐다. 검증과 승인(게이트②)을 기다린다 | Approve implementation · Send back · Put on hold · Discard |
| `implementing` | Implementing | 구현을 승인했다. dev가 코드를 바꾼다 | — (에이전트 차례) |
| `done` | Implemented (인수 기록 뒤 Accepted) | dev가 끝났다고 보고했다. 인수 기록(`acceptedAt`, main-loop의 `report_submit`)이 오면 인수된 것이다. 인수에서 결함이 나오면 사람이 되돌린다 | Reopen implementation · Reopen planning |
| `on_hold` | On hold | 멈춰 있다. 재개하면 이어진다 | Resume planning · Resume implementation |

_Avoid_: 한국어 상태명(승인대기·계획지시·검토대기·구현승인·완료·보류 — v1/ApcH 시절의 이름), 라벨을 식별자 자리에 쓰기
