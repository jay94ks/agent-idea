# 구현 현황 및 불변식 추적표

[English](../IMPLEMENTATION_STATUS.md) · [남은 마일스톤](MILESTONES.md) · [README](README.md)

## M4.18 — miner 배포본 감사 · 2027-01-02

**실패 — 별도로 플레이할 수 있는 C++ Vulkan 버전이 없습니다.** Agent Idea가 만든 산출물을 사용자의 최종 요구에 비춰 외부에서 판정했습니다. 내부 검토의 PARTIAL과 이전 실행 기록은 그대로 둡니다. 감사 시점의 게임 원본을 보존했고, 추가 구현을 의뢰하거나 대체 렌더러를 넣지 않았습니다. 사용자가 확인한 이 시점까지의 miner 누적 비용은 **미화 69달러**입니다.

### 실제로 전달된 지시와 빠진 조건

1. 사용자는 웹 게임과 함께 Vulkan 사용을 요구했습니다. 평가자가 실사용 채팅에 보낸 첫 지시는 Linux/WSL에서 재현할 수 있는 오프스크린 보드, 빌드 절차, 픽셀 검사부터 만들라는 내용이었습니다. 이후 셰이더 작업도 `native/vulkan/` 안에서 기존 보드 형식을 유지하고 `make materials` 검사를 추가하는 범위로 한정했습니다. 다른 기능을 요청할 때는 이 결과를 보존하도록 지시했습니다.
2. 사용자가 감사 때 명확히 한 최종 목표는 별도의 C++ 렌더러로 직접 플레이하는 Vulkan 게임입니다. 평가자가 이 완료 조건을 배정까지 전달하지 못했습니다. **평가 지시에서 목표가 좁아진 문제와 실제로 배포본에 기능이 없는 문제**를 함께 기록합니다. 명시적인 네이티브 게임 제작 지시를 받았을 때 Agent Idea가 수행할 수 있는지는 이번 결과만으로 판단할 수 없습니다.
3. 실제 대화·조율·실행·검토·보고 세션을 사용했습니다. 제한 모드에서 내부 검토자가 네이티브 프로그램을 직접 실행하지 못했습니다. 아래 WSL, Windows, 오프라인 브라우저 검증은 평가자가 별도로 수행했습니다. 이 결과로 내부 판정을 바꾸지 않았습니다. 개정된 역할 프롬프트와 방법론을 적용한 유료 재실험은 진행하지 않았습니다.

### 실행 경로별 판정

| 대상 | 확인한 사실 | 판정 |
|---|---|---|
| Windows x64 ZIP | [빌드 스크립트](../../examples/miner/desktop/package.py)가 Go로 컴파일합니다. 총 17개 항목은 EXE 한 개, [실행 자산 14개](../../examples/miner/desktop/assets.txt), 매니페스트와 안내서입니다. [launch()](../../examples/miner/desktop/main_windows.go#L58-L82)가 로컬 `index.html` 경로를 만들고 `msedge.exe --app=…`을 시작한 뒤 종료합니다. 한글·공백·#·%가 포함된 경로에 압축을 풀어 실행하니 Edge 창이 응답했고 런처는 0으로 종료했습니다. 앞서 대화상자를 한 번 찾지 못했지만 최종 EXE 단독 검사에서는 HTML 누락을 알리고 1로 종료했습니다. | 웹 실행 통과. 네이티브 게임 납품 실패. |
| C++ Vulkan | [render.cpp](../../examples/miner/native/vulkan/render.cpp#L40-L161)가 [파일로 저장한 보드](../../examples/miner/native/vulkan/export.cjs)를 읽어 칸별로 삼각형을 그리고 결과를 버퍼에 복사해 PPM 한 장을 저장합니다. 게임 창, 연속 화면 출력, 실시간 입력, 캐릭터 렌더링이 없습니다. 이 실행 파일은 Windows ZIP에도 없습니다. | 오프스크린 렌더링 통과. 대화형 버전은 소스와 배포본 모두에 없습니다. |
| Vulkan 재질 검사 | WSL llvmpipe LLVM 20.1.2, CPU Vulkan 1.4, Khronos 검증 레이어 환경입니다. 240×192 출력에서 0·1·2·8번 칸이 바뀌었습니다. 두 SPIR-V 변형 검증 통과, 재질 표본 2,880개 전부 변화, 기본 4건과 재질 5건의 잘못된 입력 거부, 체크섬 11개 일치, 검증 오류 0건입니다. | 소프트웨어 장치에서 통과. 하드웨어 게임 출력은 미실행입니다. Windows 장치 목록 조회만으로 게임 구동을 입증할 수 없습니다. |
| 브라우저 게임 | 압축본을 오프라인 Edge 159에서 실행했습니다. WebGL 재질 표본 5,157개 중 5,095개가 달라졌습니다. [파편 검사](../../tests/e2e/miner-fragments.cjs)에서 원본 삼각형 5,427개, 16조각, 붉은 단면, 외부 색상 4,008개를 확인했습니다. 다른 조각 위에 안착한 조각은 일반 5개, 동작 줄이기 4개입니다. 81칸 모두 같은 위치에서 선택됐습니다. 재시작, 키보드·포인터 입력, 승리, 좁은 화면도 별도로 검사했습니다. | 해당 브라우저 사례에 한해 통과. |

**사용자 제보 화면**에는 “루나: 지뢰 폭발로 사망했습니다.”가 표시되고 캐릭터 한 몸이 칸 위에 누워 있습니다. 장치나 렌더링 방식은 표시되지 않습니다. [모델 로더](../../examples/miner/luna-avatar.js#L171-L178)는 WebGL2가 필요하며 [소프트웨어 출력에서는 모델을 숨깁니다](../../examples/miner/luna-avatar.js#L381-L386). [간이 캐릭터](../../examples/miner/rover-3d.js#L104-L152)는 온몸이 함께 넘어지므로 화면과 부합합니다. 정확한 발생 원인은 미확정입니다. 향후 재현 시 배포본 식별 정보와 `#overlay[data-backend]`, `#luna-model`의 load·active·reason 값을 함께 수집해야 합니다. 다른 환경의 WebGL 검사가 통과했더라도 이 제보는 미해결로 유지합니다.

### 재현 정보와 검사 범위

- 보존한 `examples/miner` Git 트리 ID는 `776c09163a008eb0d7aa3679385081b9200f645f`입니다. 해당 커밋에서 `git rev-parse HEAD:examples/miner`로 대조합니다. `Starlight-Minesweeper-windows-amd64.zip`의 SHA-256은 `e8bb55be81d249a3a9cd549db309aba52e09fcf310da0d291d988640e3a6b2e2`, 압축 해제한 EXE는 `4c7ac868303553fc51e1d5b0f36a62d3ce99978f01cbf56ee7f28af8007f8b52`입니다. 생성된 바이너리와 개인 세션 로그는 Git에 포함하지 않습니다.
- 별도 사본에서 [브라우저와 ZIP 검사](../../examples/miner/README.md#verify) 후 실행 파일과 실제로 열린 프로세스를 대조합니다. [native/vulkan](../../examples/miner/native/vulkan/README.md)에서는 `make -B check`, `make materials`, `make evidence` 순으로 실행해 생성된 `SHA256SUMS`를 확인합니다. 실행 대상별로 결과를 분리합니다.
- 게임은 `node --test` 29/29, `GO111MODULE=off GOPROXY=off GOTOOLCHAIN=local go test -v ./desktop` 2/2, ZIP 생성과 `--check`를 통과했습니다. `python3 tests/e2e/miner-archive.py`는 잘못된 사본 6개를 거부했습니다. 앞서 40번 칸에서 시간 초과된 게임 진행 검사는 이후 외부 실행에서 통과했습니다. 배포 대상에서 제외된 [v5 미리보기](../../examples/miner/ms-v5-2-preview.js#L96-L98)는 1배율에서 테두리 색상 `#9c94cf`와 정확히 일치하는 픽셀이 0개여서 1건 실패했고 6건 통과, 수동 2건 미확인입니다.
- Agent Idea는 `corepack pnpm -r typecheck`에서 워크스페이스 9개, `AGENT_IDEA_QEMU_SMOKE=1 corepack pnpm exec vitest run --pool=threads --poolOptions.threads.singleThread --testTimeout=60000 --hookTimeout=60000`에서 21개 파일 108/108이 통과했습니다. 백엔드 연결 종료 검사도 통과했습니다. 이는 Agent Idea 자체의 검사입니다. 다음 평가 조건은 [M4.18](MILESTONES.md#m418--플레이-가능한-vulkan-버전--실패)에 기록했습니다.

### 지적 이후 Agent Idea에 반영한 사항

[렌더러 방법론](../../fixtures/methodologies/3d-renderer-architecture/examples/vulkan-checks.md), 게임 제작·셰이딩 지침, [검증 스킬](../../fixtures/skills/patch-and-verify/SKILL.md), [평가 규칙](../../AGENTS.md)을 개정했습니다. 원래 요청부터 배포본 진입점과 실제 렌더링 프로세스까지 추적해 대상별로 판정합니다. 평가자가 임시로 수정했던 캐릭터, 구형 보드, 외부 파편 검사 세 파일은 최종 기록 전에 모두 복원했습니다. 보존한 게임 트리는 동일합니다.

`corepack pnpm exec vitest run tests/integration/methodologies.test.ts packages/capabilities/src/capabilities.test.ts --pool=threads --poolOptions.threads.singleThread --testTimeout=60000 --hookTimeout=60000`에서 7/7이 통과했습니다. 등록·링크·접근 권한을 검증했으며 실제 에이전트가 다음 실행에서 새 지침을 준수할지는 미검증입니다.

## M4.16–4.17 · 최종 감사 · 2027-01-02

**miner를 이 시점까지 진행하는 데 든 누적 비용은 미화 69달러입니다.** 2027년 1월 2일 사용자가 확인한 프로젝트 누계입니다. 청구서 대조나 제공자·역할·도구별 집계는 하지 않았습니다.

- [역할별 프롬프트](../../packages/model-openai/src/role-templates.ts)에 제출 도구와 완료 기준을 명시하고 미배정, 구현 결함, 검증 자료 부족, 최종 게시를 구별했습니다. 이전 라이브 대화가 조율자 전용 계획 도구가 없다고 반복해 안내한 사례를 반영했습니다. [역할별 평가표](../../ROLE_PROMPTS.md#11-implemented-prompt-composition-and-role-handoffs)에 검증 기준이 있습니다.
- 실패한 실행자와 교체된 실행자의 ID가 같아 과거 세션에 이벤트 287개가 쌓인 동안 현재 세션은 배정 6회, 입력 토큰 0개로 표시됐습니다. 교체 시 새 ID를 부여하고 재시작 시 중복 기록을 복구하도록 수정해 [회귀 검사](../../tests/integration/live-watch-push.test.ts)를 추가했습니다. 과거 기록의 귀속은 추정해 바꾸지 않았습니다.
- 실제 Electron 세션에 루나 단독 요구를 전달했습니다. 캐릭터 선택 UI, 다른 캐릭터의 렌더링 경로와 배포 자산 두 개를 뺐습니다. 외부 테스트에서 이전 기준이 남은 세 건이 실패해 26/29였고 해당 테스트 두 파일과 v5 예제에 대한 후속 요청을 접수했습니다. 내부 검토자는 이동과 파편 검사를 통과시켰으나 게임 진행 검사에서 40번 칸 시간 초과를 보고했습니다. 외부 실행과 내부 PARTIAL을 구분합니다.
- 루나의 전방을 90도 보정해 이동 방향과 발끝 방향의 내적이 −0.31에서 0.9944로 올랐습니다. 양 발목 궤적 32개 시점으로 계산한 한 주기 이동량은 두 화면 모두 1.34963칸입니다. 따라가기와 네 번 확대 후 정지 오차 1 CSS px를 확인했습니다. 지지하는 발의 미끄러짐과 IK는 미검증입니다.
- 일반·동작 줄이기 모두 실제 삼각형 5,427개를 16조각으로 나눴습니다. 겉면 색상 4,008개와 붉은 단면, 밝은 가장자리와 정착을 확인했습니다. 81칸의 선택 위치는 모두 유지됐습니다.
- WSL llvmpipe CPU에서 Khronos 검증을 켜고 Vulkan 기본 검사, 두 재질의 SPIR-V 검증 및 픽셀 비교, 증거 묶음 생성을 실행했습니다. 타일 표면 표본 2,880개가 모두 달라졌고 기호 색상을 유지했습니다. 오류 입력 5건 거부, 기본 묶음 해시 11개 일치, 검증 오류 0건입니다. 수직 시점 오프스크린 보드만 대상입니다.
- 한글·공백·#·% 경로에서 Windows x64 런처가 코드 0으로 종료되고 Edge 게임 창이 응답했습니다. 첫 런처 단독 복사본은 index.html 누락을 알리고 코드 1로 종료했습니다. 이후 재실행에서 자동화가 대화상자를 찾지 못한 사례가 있습니다. 오프라인 게임 조작은 별도 Edge 검사입니다.

## M4.10–4.15 · 같은 프로젝트에서 이어서 검증 · 2027-01-02

게임 추가 변경은 Electron의 실제 입력창, 조율자 배정, 독립 검토와 수정 요청을 거쳤습니다. 아래에는 검토한 소스를 외부에서 검증한 결과도 포함됩니다. 이 결과만으로 Agent Idea 내부 판정을 바꾸지 않습니다.

| 항목 | 재현과 관측 결과 |
|---|---|
| M4.12 · 데스크톱 | Vite 초기 번들 413.23 kB, gzip 116.18 kB입니다. 그래프와 3D 지연 로딩 청크의 경고는 남았습니다. [화면 검사](../../tests/e2e/desktop-readability.cjs)에서 1024 px 화면의 281 px 관찰자 창에 1,760 px 콘텐츠가 들어가는 문제를 재현했습니다. 창 너비에 맞춘 줄바꿈으로 9개 레이아웃과 관찰자 3개 화면의 측정 영역에서 넘침을 없앴습니다. 전송 거부 후 첨부 2개와 초안도 유지됩니다. 이 검사는 모의 브리지를 사용했습니다. |
| M4.12 · 게임 | 화면 전체의 가로 넘침이 0이어도 390 px에서 활성화한 깃발 모드가 두 줄로 표시됐습니다. [HUD 검사](../../tests/e2e/miner-readability.cjs)에 글자 줄 수 측정을 추가했습니다. CSS 수정 후 320·340·360·390 px에서 모두 한 줄입니다. WebGL과 소프트웨어 양쪽의 진행 표시와 조작부를 확인했습니다. |
| M4.13 · 개정 | 최근 알림 10개가 차면 변경 감지가 멈췄습니다. 현재 세대와 원문 ID를 대조해 영향받은 범위만 다시 계획합니다. 실제 검토 중 들어온 파편 색상·휴대폰 배치 변경이 새 작업으로 배정됐고 이전 판정이 새 요청을 닫지 않았습니다. 만료된 권한과 병렬 실행 중 한 세션의 ECONNRESET을 재현했습니다. 연결이 끊긴 작업만 차단하고 정상 인계는 독립 검토합니다. |
| M4.10 · 기획 | 내장 스킬 8개, 캐릭터 동작을 포함한 방법론 12개입니다. 기획 스킬 3개가 패키지 검사에 통과했습니다. 읽기 권한·철회, 연결 예제, [가상의 보상 기록](../../fixtures/methodologies/game-content-planning/files/first-survey.json)을 검사했습니다. 실제 대화가 스킬 3개와 연결 예제를 읽고 첫 숫자에서의 선택형 안내와 시간제한 임무를 비교해 안내를 추천했습니다. 기획 질문 전후 체크리스트는 20개로 유지됐습니다. 유저 플레이테스트와 보상 배포는 하지 않았습니다. |
| M4.13 · 중단 복구 | 재계획에서 재질 명세만 작성하고 배정을 누락해 현 세대의 미배정 항목 검사를 추가했습니다. 별도 요청에서 대화와 Vulkan 실행자가 응답하지 않아 테스트 창을 닫은 뒤 남은 자식 프로세스를 확인해 종료하고 수정한 앱에서 같은 프로젝트를 열었습니다. 로컬 SSE로 무응답·호출 취소·응답 조기 종료를 검사했고 [IPC 연결 해제](../../tests/e2e/backend-disconnect.cjs) 시 타이머가 있어도 종료됐습니다. 네트워크 원인은 확정하지 못했습니다. |
| M4.14 · 조명 | [재질 비교](../../tests/e2e/miner-materials.cjs)로 내장 직접광 예제를 컴파일했습니다. 정면의 거칠기·금속성·역광 검사값은 RGBA 52/40/10/0입니다. 기존 게임에서 불투명 표본 5,157개 중 차이 0개로 실패했고 새 셰이더는 윤곽을 유지하며 5,095개가 달라졌습니다. 새 WebGL 경로는 클립·월드 위치, 면 법선, 선형 색상과 재질로 정점당 실수 15개, 삼각형당 180바이트를 사용합니다. M4.5 시점보다 전송량이 늘었으며 FPS 개선을 의미하지 않습니다. |
| M4.11 · 메시 | 최초 구현에서 8조각이 비산한 뒤 1.7초에 사라져 [외부 검사](../../tests/e2e/miner-fragments.cjs)가 잔여 삼각형 0개로 실패했습니다. 이후 독립 검토가 돌출 테두리 관통을 발견해 타일 중심과 테두리 높이를 함께 샘플링하게 했습니다. 90 Hz 경계 상자 근사로 굴곡진 표면 사이에 틈이 남을 수 있습니다. 절단으로 복원한 폐곡선을 메우며 임의의 열린 메시나 비다양체는 검증 범위 밖입니다. |
| M4.11 · 이동 | 따라가기와 네 번 확대 후 56 CSS px에 달했던 발 위치 오차를 수정했습니다. [이동 검사](../../tests/e2e/miner-model.cjs)로 실제 픽셀·포즈·걷기·재시작을 확인합니다. Three.js의 ID 생성과 지뢰 난수 처리를 분리하고 긴 프레임 보정을 로드된 WebGL 루나에만 적용해 기존 1,500 ms 승리 검증을 복구했습니다. GLB와 메시 절단은 루나에 적용하며 미오와 Canvas는 기존 간이 모델을 사용합니다. |

## M4.8–4.9 · miner 실사용 검증 · 2027-01-02

현재 작업 원본은 [miner 예제](../../examples/miner/README.md)입니다. 초기 이전과 규칙·카메라·시인성·쉐이딩 수정은 직접 진행했습니다. 이후 아트 생성과 게임 연결, 네이티브 렌더러 및 루나의 이동 작업은 Agent Idea의 Electron 채팅을 통해 **RESTRICTED** 관리 사본에서 진행했습니다. 검토한 파일만 이전했습니다. 이전 WSL 홈 작업본과 Git 이력은 별도 백업으로 유지했고 과거 등록은 동기화하지 않았습니다.

### 실제 앱에서 확보한 근거

| 경로 | 결과 |
|---|---|
| 대화 → 조율 | 승인된 OpenAIResponsesProvider와 WSL/Xvfb 환경에서 Playwright로 Electron 프로젝트 선택, 입력창과 세션 화면을 조작했습니다. 처음에는 원문이 “Checklist item”으로 바뀌어 문서만 작성하고 통과했습니다. 원본 메시지와 개정을 접수, 배정, 검토까지 연결한 후 같은 흐름에서 게임 자산과 코드가 생성됐습니다. |
| 라이브 내장 기능 5종 | `builtin.file_search`로 경로 확인, `builtin.apply_patch`로 수정, `builtin.web_search`로 접근성 관련 출처 12개 확인, `builtin.code_interpreter`로 대비율 13.37353061 및 13.08303847 계산, `builtin.image_generation` 3회로 1024×1536 투명 초상 2장과 1536×1024 배경 1장을 생성했습니다. 실행자가 스킬과 방법론을 읽었고 원화·대체 그림·오프라인 표시를 검증했습니다. |
| 격리 검증 2종 | `AGENT_IDEA_QEMU_SMOKE=1 corepack pnpm exec vitest run tests/integration/live-tools-and-docs.test.ts`에서 `builtin.workspace_exec`의 환경 변수 제한과 `builtin.qemu_emulator`의 1 MiB 부트 이미지, TCG, q35, COM1 출력 `IDEA-QEMU-OK`를 확인했습니다. 두 기능 모두 제한 모드에서 거부됩니다. 등록 내장 기능 7종 기준이며 전체 앱 및 Live Golden Suite 완료와 구분합니다. |
| 검토 → 보고 | 과거 인수인계 재사용, 변경 없는 편집, 미제출 및 평면형 판정, 근거 없는 완료 처리, 미리보기 초기화를 수정했습니다. 대기 시간 초과를 고친 후 기존 아트·게임 흐름의 두 화면 크기와 두 렌더러를 독립 검토가 43,270 ms에 통과했습니다. 네이티브 및 압축본 확인이 남아 보고자는 INTERMEDIATE / PARTIAL을 유지했습니다. |
| 복합 입력 | Tripo Studio에서 오리지널 모델을 생성하고 이족 뼈대와 걷기 동작을 적용했습니다. Electron에서 `luna.glb`와 `luna-v3.png`를 함께 보냈습니다. 대화 세션이 PNG의 남색 망토와 금색 별·초승달을 확인했습니다. GLB 원본은 로컬에 유지했고 실행자가 [해시](../../tests/e2e/miner-model.cjs)가 같은 217,500바이트를 가져와 텍스처와 뼈대를 연결했습니다. 대화 세션에 NOT_FOUND로 나오던 도구 조회는 실행 권한과 담당 역할을 구분하도록 수정했습니다. |
| 외부 네이티브 검증 | Agent Idea가 [Vulkan 코드와 SPIR-V 빌드](../../examples/miner/native/vulkan/README.md)를 작성했습니다. 제한 세션 외부에서 WSL llvmpipe LLVM 20.1.2, CPU Vulkan 1.4, 검증 레이어 1.3.275로 `make -B check`와 `make evidence`를 실행했습니다. 240×192 두 이미지에서 0·1·2·8번 칸이 바뀌었습니다. 잘못된 대조군 4개를 거부했고 체크섬 11개가 일치했습니다. 검증 오류는 없었습니다. 게임은 브라우저에서 실행되며 물리 GPU, 스왑체인과 상호작용형 Vulkan은 미검증입니다. |

### 회귀 검사

- `live-tools-and-docs.test.ts`는 원문 연결과 권한·중지·철회, 모델 동일성, 원본 비전송, 변경된 세대와 파일, 중복 반입 및 판정을 검사합니다. `desktop-transport.test.ts`는 동일 ID의 동시 요청을 재현합니다. INV-07/11/12 검증을 보강합니다.
- M4.8의 QEMU 포함 20개 파일 99/99개가 129.04초에 통과했습니다. 앞서 라이브 세션과 같이 실행했을 때 작업자·RPC 관련 오류 5건이 발생해 분리했습니다. 미리보기는 무관한 스냅샷 4회에도 상태를 유지하고 명시적 새로고침 시 다시 로드합니다.
- 첫 GLB 검토에서는 소프트웨어 렌더링 중 이동 프레임이 부족했습니다. 시간 처리 수정 뒤 이동은 통과했지만 40번 칸 회귀가 발생했습니다. Edge 확대 화면에서 별도로 배치 오차를 확인했고 Three.js가 전역 난수 호출 횟수를 바꿨습니다. 로딩 성공과 각각 구분합니다. [설계 결정](../DECISIONS.md)과 [M4.9](MILESTONES.md)를 함께 참조합니다.

## M4.1–4.6 라이브 작업 전 기준 · 2027-01-01

**UI와 시인성을 우선합니다.** [마일스톤](MILESTONES.md), [설계 결정 D-4.1–D-4.6](../DECISIONS.md#m4--maintenance-and-the-miner), [게임 실행 절차](../../examples/miner/README.md)를 참고하세요. 현재 작업 원본은 `examples/miner`입니다. 이전 WSL 홈 원본과 더 최근의 관리 작업공간 3D 버전을 각각 보존했습니다. 옛 런타임 프로젝트 등록은 그대로 두었습니다. 이 등록으로 예제 폴더를 동기화하지 마세요.

### 결과

| 범위 | 명령 또는 방법 | 확인 결과 |
|---|---|---|
| 워크스페이스 · WSL, Node 20.20.2, pnpm 10.6.5 | `corepack pnpm -r build`, `corepack pnpm -r typecheck` | 9개 모두 통과. 제한 시간 변경 후 `corepack pnpm --filter @agent-idea/backend build`, `corepack pnpm --filter @agent-idea/backend typecheck`도 통과. 데스크톱 타입 검사는 Electron 대상이며 Vue는 Vite로 빌드 |
| 결정적 회귀 검사 | `corepack pnpm test` | **20개 파일 90/90 통과**, 69.76초. 변경 전 84개. 중간 검사는 89개 통과 후 Vitest 작업자 통신 시간 초과로 종료 코드 1을 반환했습니다. 검사 제한 시간 변경 없이 `corepack pnpm exec vitest run --maxWorkers=3 --minWorkers=1`(113.84초)과 최종 기본 명령 모두 통과 |
| M4.6 · 프로덕션 화면과 모의 IPC | 외부 Playwright와 `UI_BROWSER_CHANNEL=msedge`로 [node tests/e2e/desktop-readability.cjs](../../tests/e2e/desktop-readability.cjs) | 일반·고급·세부 분석을 1024×720 영문 다크, 1280×800 한국어 라이트, 1440×900 한국어 다크에서 검사. 9/9 통과. 측정 영역 가로 넘침 없음. 코드 13px, 명암비 15.51 대 1. 합성 한글 조합 Enter, 키보드 탭 메뉴, 사이드바, 중지·재개 확인 |
| M4.4 · Edge 159.0.4402.78 | 관찰 화면 전환 시 파일 요청과 캔버스 수 검사 | 초기 채팅은 두 시각화 파일을 요청하지 않음. 통합·간소화·그래프·3D·통합 전환 시 3D/차트 캔버스 수는 1/2 → 0/0 → 0/2 → 1/0 → 1/2 |
| M4.2 · `examples/miner`에서 실행 | `node --test`, `GO111MODULE=off GOPROXY=off GOTOOLCHAIN=local go test -v ./desktop` | Node 24/24, Go 2/2 통과. 깃발 음수 카운터, 세 난이도 카메라 범위, 칸 선택, 종료 후 입력과 재시작 정리 포함 |
| M4.2 · ZIP | `python3 desktop/package.py`, `python3 desktop/package.py --check` | 783,309바이트. Windows AMD64 GUI 헤더와 실행 자산 8개 검증. 한글·공백·#·%가 있는 경로에 압축을 풀고 오프라인 Edge에서 HTML에 마우스·터치 에뮬레이션·키보드 입력 |
| M4.3 · 상호작용 | ToolGateway로 `ms-v9-2-preview.html` 번들 생성 후 종료 상태·브라우저 오류·`#out` 확인 | Edge에서 1366×768과 390×844를 WebGL 및 강제 Canvas로 모두 통과. Canvas는 모션 감소 적용. 두 초상화, 카메라, 깃발, 공개, 타이머, 패배·재시도·승리·재시작 검사. 숨김 Electron 검증 창에서 게임 통과와 명시적 실패·2초 대기 초과 처리 확인. 일반 미리보기는 중첩 프레임이 격리되므로 자동 검사는 **검증 및 테스트**에서 실행 |
| M4.5 · 방법론과 셰이딩 | `tests/integration/methodologies.test.ts`, WebGL 셰이더 검사 | 내장 10종, 3/3 통과. [셰이더](../../fixtures/methodologies/3d-game-shading/files/game-shading.glsl) 컴파일과 RGBA 픽셀 (255, 0, 255, 255) 출력 확인 |

### 성능과 검증 범위

- **M4.1** — WSL에서 같은 32 MiB 로컬 바이너리로 `inspectDeliverableAsset`을 1회 예열하고 15회 실행한 중앙값이 17.71ms에서 최종 0.28ms로 감소했습니다. 바이너리 읽기는 2,048바이트입니다. 이 수치는 예열한 단일 파일 검사에 한정됩니다. 전체 형식 검증과 명시된 이미지 제공에는 파일 전체를 읽습니다.
- **M4.4** — Vite 초기 JS는 최소화 기준 2,134.77 → 409.34 kB, gzip 643.35 → 114.73 kB입니다. 지연 로드하는 3D와 차트는 각각 588.79, 589.35 kB로 Vite 경고가 남습니다. 시작 시간과 최대 메모리는 측정하지 않았습니다.
- **M4.5** — 면별 조명 계산과 버퍼 재사용으로 WebGL 정점 전송량을 삼각형당 120바이트에서 84바이트로 줄였습니다. 프레임 속도는 측정하지 않았습니다.
- **불변식** — `multi-domain-verification.test.ts` 8개는 권한 거부, 경로 이탈, 읽기 제한과 잘못된 아카이브를 검사합니다. `methodologies.test.ts`의 읽기 전용 루트·이탈 검사와 함께 `INV-01/07/11`을 보완합니다. `interactive-and-deliverable.test.ts` 7개는 브라우저 증거 부재, 제한 시간 선택, 프레임 경계와 자산 오류를 검사해 `INV-11/12`를 보완합니다. 아래 커널 추적표도 유효합니다.
- **당시 미실행** — 유료 모델과 Electron 실사용 흐름은 이후 수행했습니다. Windows 설치본·격리, miner EXE 직접 실행, 모바일 실기기는 이 기준 검증에서 제외했습니다.

## M4 이전 검증 이력

아래의 개수, 경로, 패키지와 라이브 실행 결과는 이전 버전의 기록입니다.

- **모노레포 빌드 (`corepack pnpm -r build`):** 9개 워크스페이스 패키지(`contracts`, `persistence`, `model-openai`, `workspace`, `capabilities`, `memory`, `runtime`, `backend`, `desktop`) 모두 빌드 성공 (Vite `three` + `echarts` 번들링 포함)
- **데스크톱 타입체크 (`corepack pnpm --filter @agent-idea/desktop typecheck`):** 오류 0건 통과
- **자동화 테스트 스위트 (`corepack pnpm test`):** **20개 테스트 파일, 80/80 테스트 통과** (Phase B Windows 데스크톱 수정 후 `multi-domain-verification.test.ts` 6/6 + `interactive-and-deliverable.test.ts` 3/3 통과 및 직전 전체 20개 파일 79/79 통과 확인). **멀티 도메인 테스트·검증 엔진**(`tests/integration/multi-domain-verification.test.ts`, 6/6 통과: Windows `desktop-gui` 우선 탐지, PE32+ AMD64 GUI 헤더 파싱, `RESTRICTED` 모드 무의존성 ZIP 검증, `mingw64`/`allowNetwork` 프로브 포함), 중첩 `intake.propose` 정규화, `documents.list`/스마트 `documents.read`, 토큰 기반 `MemoryStore.search`, 고아 세션 복구, `plan.propose` 시 구형 `BLOCKED`/`FAILED` 마일스톤 자동 `SUPERSEDED`, 레거시 JSON 체크리스트 자동 정화, `WORKSPACE_SYNC_TO_SOURCE`, 비참여 인스펙터 세션, `workspaceViewMode` 재시작 영속성, 인터랙티브 위젯 및 결과물 미리보기·자동 검증(`__agentAssetMap`), 링크형 **방법론** + `ToolGateway.readMethodologyFile` + 프롬프트 규격 v2.0, 토큰 기반 라이브 도구 검색(`live-tools-and-docs.test.ts`), 턴 내 압축 임계치(`session-compaction.test.ts`), 통합 GFM 마크다운 및 채팅 중복 제거(`markdown-and-dedupe.test.ts`) 회귀 테스트 포함
- **라이브 Electron UI 및 OpenAI 파이프라인 검증 (`miner` 프로젝트):**
  - **라이브 `miner` 웹 → Windows 데스크톱 앱 전환 관찰 및 6가지 개선 반영:**
    - 에이전트 파이프라인이 실제로 **1.73 MB Windows x64 GUI 실행 파일(`Starlight-Minesweeper.exe`, `PE32+ AMD64 Windows GUI`)** 과 오프라인 패키지 `dist/Starlight-Minesweeper-windows-amd64.zip`(`779,483 B`, 11개 항목), `desktop/main_windows.go`, `desktop/path.go`, `desktop/path_test.go`, `desktop/package.py`, `desktop/assets.txt`, `desktop/WINDOWS.md`를 교차 빌드·패키징함(캐시 적중률: `conv` 84.8%, `exec-slot-1` 70%, `exec-slot-2` 68%, `coord` 65%, `rev` 64%). **`/home/jay94ks/miner`에 25개 파일 동기화 완료**
    1. **리뷰 문서 영속화 & 재작업 피드백 전체 전달(`ipc-server.ts`):** 웨이브 리뷰 본문을 `.agent-idea/docs/reviews/wave-<n>-<ts>.md`에 항상 저장하고 `milestone.reviewSummary`에 최대 4,000자 본문+경로를 전달해 140자 제목만 넘어가던 버그 해결
    2. **미작성 HANDOFF 자동 보완(`ipc-server.ts`):** Executor가 `.agent-idea/docs/handoffs/<msId>-<execId>.md`를 누락한 경우 도구 단계와 응답 요약을 포함한 폴백 핸드오프 문서를 자동 생성
    3. **Coordinator 재작성 범위 축소(`ipc-server.ts`):** 열린 체크리스트를 `needsElaboration`과 `alreadyElaborated`로 분리해 이전 `VERIFY` 체크리스트까지 반복 재작성하던 토큰 낭비 차단
    4. **Windows `desktop-gui` 프로파일, PE32+ 헤더 파서, 순수 Node ZIP 검사기(`deliverable-verifier.ts`, `ipc-server.ts`, `types/runtime.ts`):** `desktop-package` 대상(`*.exe`, `*.msi`, `dist/*.zip`, `*_windows.go`, `desktop/package.py`) 탐지, `desktop-gui` 우선순위 부여, `*-preview.html` 픽스처 후순위 정렬, PE32+ COFF/Subsystem 파싱 및 `RESTRICTED` 모드에서도 동작하는 ZIP 엔트리/PE 검사 추가
    5. **Windows 크로스 컴파일 툴체인 & `allowNetwork` 노출(`deliverable-verifier.ts`, `live-tool-runner.ts`, `DeliverablePreviewPane.vue`):** `mingw64`, `mingw64_cpp`, `windres`, `wine`, `makensis`, `zip`, `unzip` 탐지 및 `network: offline|open` 배지 추가
    6. **라이브 UI Control 마일스톤 노출(`ui-control.ts`):** `GET /state`에 `milestones`, `pipelineRunning`, `deliverableVerificationsCount` 추가
    - 전환된 `miner` 라이브 Electron 검증: `GET /state`에서 `milestonesCount: 16`, `deliverableVerificationsCount: 15`; `LIST_DELIVERABLES`에서 `primaryProfile: desktop-gui`, `detectedProfiles: [desktop-gui, web, docs-assets]`, `desktop-package` 3건, `allowNetwork: false`, `mingw64: true`, `unzip: true`; `VERIFY_DELIVERABLE`에서 `dist/Starlight-Minesweeper-windows-amd64.zip`(`Starlight-Minesweeper.exe: PE32+ AMD64 Windows GUI executable`, 11항목) + `Go desktop path unit tests`(`0.004s`) 모두 `PASS`
  - **멀티 도메인 테스트·검증 엔진 (`D-2.5-01`):** `deliverable.inspect`, `deliverable.verify`, `ToolGateway.runCommandWithTelemetry`(`stdin` + 제한된 `timeoutMs`), `DELIVERABLE_ASSET_PREVIEW`, `DeliverablePreviewPane.vue`를 HTML 전용에서 **8개 검증 프로파일**(`web`, `cli`, `api-service`, `library`, `desktop-gui`, `firmware-os`, `data-ml`, `docs-assets`)로 확장
    - 캐시된 툴체인 탐지(`node`, `npm`, `pnpm`, `python3`, `pytest`, `go`, `cargo`, `rustc`, `gcc`, `clang`, `cmake`, `make`, `dotnet`, `java`), 샌드박스 백엔드, 브라우저 검증기 및 QEMU 아키텍처 탐지
    - `RESTRICTED`·`TRUSTED_HOST_EXECUTION` **양쪽 모두**에서 동작하는 비실행 정적/`artifactChecks`(PNG/GIF 해상도, ELF/PE/WASM/PDF/GLB/SQLite/ZIP 매직 바이트, JSON/ipynb 구문, SVG/XML 구조, Markdown 상대 링크, JSONPath 단언, 경로 탈출 차단)
    - 샌드박스 `cliChecks`(`stdin` 파이핑, 종료 코드, stdout/stderr, 정규식, JSONPath, 생성 파일), 에페메랄 인샌드박스 HTTP `serviceCheck`(`linux-unshare -r -n` 내부 루프백 `lo`, `stdin` 설정 전달, `detached: true` 프로세스 그룹 정리, 호스트 포트 미노출), QEMU `emulatorCheck`(바이너리 부재 시 `UNAVAILABLE`/`WARN` 우아한 저하)
    - 라이브 Electron `miner` 검증: `LIST_DELIVERABLES`가 `primaryProfile: web`, `detectedProfiles: [web, docs-assets]`, `sandboxBackend: linux-unshare`, `browserVerifyAvailable: true`, 10개 툴체인(`node`, `npm`, `python3`, `go`, `rustc`, `gcc`, `clang`, `cmake`, `make`, `dotnet`) 탐지; `VERIFY_DELIVERABLE`이 HTML + `artifactChecks`(`explorer-luna.svg` SVG 구조, `README.md` 링크) + `cliChecks`(`node board-renderer.test.js`) 모두 `PASS`; 프리뷰 UI `[data-testid="verification-profile-pill"]` (`Profile: web`) 표시 확인
  - **라이브 3D `miner` 스트레스 테스트로 발견·수정한 실제 버그 7건** (비폭력 게임 수준 애니메이션 기준):
    1. **기억 상실 압축 루프(`session-compactor.ts`, `ipc-server.ts`):** 선택적 `maxHistoryLength`(기본값 `24` 유지, 활성 턴 도구 루프는 `120`) 도입. `Front Desk` 캐시 적중률 **52% → 89.4%(`109,385/122,379` tok)** 개선 및 압축 루프 해소
    2. **`builtin.file_search` / `artifacts.lookup` 토큰 검색(`live-tool-runner.ts`):** 단순 부분문자열 매칭을 점수화된 다중 단어 토큰 검색 + 워크스페이스 파일 목록 폴백으로 교체
    3. **`capabilities.list` / `capabilities.search` 토큰 검색(`live-tool-runner.ts`):** `id`/`name`/`description`/`kind` 전체 토큰 매칭 및 미탐 시 `availableIds` 반환
    4. **실행 모드 배너 & `intake.propose` 후속 유도(`ipc-server.ts`):** `CURRENT_EXECUTION_MODE`가 오래된 보고서/인계 내용을 덮어쓰도록 명시하고 `CHAT_SEND` 내 1회 집중 유도 추가
    5. **`builtin.workspace_exec` 비-0 종료 코드 출력 보존(`live-tool-runner.ts`):** 일반 예외로 `stdout`/`stderr`를 버리던 문제를 `{ exitCode, stdout, stderr }` 반환으로 수정
    6. **`Reviewer` `INV-12` 거짓 `PASS` 차단(`ipc-server.ts`):** `review.submit_verdict` 누락 시 본문의 `Verdict: PASS|PARTIAL|FAIL|STALE|BLOCKED`를 파싱하고 기본값을 안전한 `'PARTIAL'`로 고정
    7. **동적 로컬 이미지 프리뷰 & 깨진 `<img>` 검증(`deliverable-verifier.ts`, `main.ts`):** `window.__agentAssetMap`(최대 30장, 장당 512KB 이하)과 `MutationObserver` + `setAttribute`/`HTMLImageElement.prototype.src` 훅으로 JS 교체 스프라이트(`explorer-luna.svg`, `explorer-mio.svg`) 렌더링 지원 및 Chromium `!img.complete || img.naturalWidth === 0` 실패 판정 추가
  - **채팅 메시지 중복 제거 및 GFM 마크다운 통일:**
    - 백엔드(`apps/backend/src/ipc-server.ts`): `PROJECT_OPEN_FOLDER` 시 `deskSummary` 마크다운(`### Project Ready — ...`)을 영속화; `CHAT_SEND`가 최신 `user` 메시지 기준 1.5초 이내 동일 텍스트 중복 요청을 차단(이미 생성된 응답이 있으면 `deduplicated: true`로 즉시 반환)하고 권위 있는 `assistantMessageId` + `messages` 반환
    - 프런트엔드(`apps/desktop/src/stores/runtime.ts`): `dedupeChatMessages()` 도입 및 백엔드 `messages`를 권위 소스로 반영(전송 중인 `optimistic-u-*`만 유지)
    - 프롬프트·인스펙터(`prompt-composer.ts`, `inspector-agent.ts`): 대인 출력(`conversation`, `reporter`, `inspector`)을 GFM 마크다운(제목·표·목록·코드 블록)으로 표준화
    - 렌더러(`apps/desktop/src/utils/markdown.ts`, `MarkdownContent.vue`): XSS 방지 GFM 마크다운 렌더러(원본 HTML 이스케이프, `javascript:`/`data:` 차단, Novela 라이트/다크 `.md-prose`, 코드 복사 버튼)를 `ChatPane.vue`, `InspectorSessionPane.vue`, `ItemDetailPane.vue`, `MethodologiesSettingsSection.vue`(렌더/원본 토글)에 적용
    - 라이브 Electron `miner` 검증 결과: `ChatPane` **`.md-prose` 22개, `.md-table` 1개, 제목 3개, 코드 블록 37개, 목록 3개, 연속 중복 0건**; `InspectorSessionPane` **`.md-prose` 1개, `.md-table` 6개**
  - **3D `miner` 결과물 재검증 및 동기화:** `index.html` `VERIFY_DELIVERABLE` 결과 `overallStatus: PASS`, 인라인 리소스 8개, `linux-unshare` 내 `node board-renderer.test.js` `PASS`, Chromium DOM 검사(`canvasCount: 2`, `visibleElements: 33`, 콘솔/페이지 오류 0건, `<img>` 포함 어설션 3/3 `PASS`, 600ms). `.agent-idea/docs/previews/preview-1798804805264.png` 육안 확인으로 좌측 패널 `explorer-luna.svg`와 우측 3D 보드·루나 스프라이트 정상 렌더링 확인 및 **`/home/jay94ks/miner`에 15개 파일 동기화 완료**
  - 시스템 프롬프트 규격 v2.0 (`packages/model-openai/src/prompt-spec.ts`): 역할 프롬프트 및 인스펙터 진단 프롬프트를 결정적 번호 섹션(`[01]`–`[08]`)으로 표준화하고 `[04] TOOLING_AND_ACCESS_RULES` 명시 및 `METHODOLOGIES_CATALOG_READONLY` 경량 인덱스화(본문/파일 비인라인, `ToolGateway.readMethodologyFile` 및 샌드박스 `readOnlyMounts` 기반 읽기 전용 접근) 완료
  - 문제 해결 방법론(`MethodologyManager`, `MethodologiesSettingsSection.vue`): **내장 9종**(전체 깨진 링크 0건) 탑재 및 라이브 검증 완료 (`problem-framing-and-decomposition`, `hypothesis-driven-debugging`, `software-engineering-delivery`, `game-development-production`, `3d-renderer-architecture`, `photorealistic-graphics-pbr`, `rendering-techniques-and-optimization`, `stylized-and-visual-expression-techniques`, `image-generation-composition-and-expression`). Electron 실행 시 `import.meta.url` 기준으로 `fixtures/`를 찾도록 수정하고 9종 로드, 링크 파일 읽기(`D_GGX`, `palette60_30_10`, `createFixedLoop`), 앱→프로젝트 상속/재정의(`overridesApp: true`, `policySource: 'project-override'`) 동작 확인
  - 대화·보고서 내 인터랙티브 위젯(`InteractiveWidgetCard.vue`, `ui.render_widget`, ```` ```agent-ui``` ```` / ```` ```interactive-html``` ```` 블록): `html`, `actions`, `metrics`(정렬·필터 테이블), `deliverable-preview` 4종 지원 (`sandbox="allow-scripts"` 전용, `allow-same-origin` 차단)
  - 상단 우측 Provider 배지 바로 오른쪽 3단 워크스페이스 보기 전환기(`일반` / `고급` / `세부 분석`; EN: `Simple` / `Advanced` / `Deep Analysis`) 및 `settings.json` 영속성(`workspaceViewMode`, 기본값 `'deep'`) 라이브 검증 완료
  - 실제 OpenAI 3D 업그레이드 프롬프트 캐시 적중률: **1,429,984 / 2,264,123 입력 토큰 (전체 ~63%; `conv` 72%, `exec-slot-1` 69%, `rep` 68%, `exec-slot-2` 62%, `rev` 61%, `coord` 45%)**
- **수동 / 대기 항목:** [남은 마일스톤](MILESTONES.md) 참고 (`test:live` 및 Windows 호스트 NSIS `build:win`)

## 커널 불변식 추적표

| 불변식 | 설명 | 테스트 파일 / 스위트 | 상태 |
|---|---|---|---|
| `INV-01` | 권한 회수 이후 새로운 중재 효과 발생 금지 | `packages/runtime/src/kernel.test.ts`, `packages/workspace/src/workspace.test.ts` | `PASS` |
| `INV-02` | 폐기된 시도가 현재 의도를 충족할 수 없음 | `packages/runtime/src/kernel.test.ts`, `packages/runtime/src/reanchor.test.ts` | `PASS` |
| `INV-03` | 커밋된 상태 전이는 동일하게 재현됨 | `packages/runtime/src/kernel.test.ts`, `packages/persistence/src/persistence.test.ts`, `packages/runtime/src/m2-resilience.test.ts` | `PASS` |
| `INV-04` | 게시된 후보는 검토 통과 후보와 동일함 | `packages/workspace/src/workspace.test.ts` | `PASS` |
| `INV-05` | 스코프당 단일 소유자 보장 | `packages/runtime/src/kernel.test.ts`, `packages/runtime/src/m2-resilience.test.ts` | `PASS` |
| `INV-06` | 대기 상태가 불필요한 실행 슬롯을 점유하지 않음 | `packages/runtime/src/kernel.test.ts` | `PASS` |
| `INV-07` | 역할이 스스로 권한을 확장할 수 없음 | `packages/runtime/src/kernel.test.ts`, `packages/capabilities/src/capabilities.test.ts` | `PASS` |
| `INV-08` | 메모리가 구속력 있는 의도를 변경할 수 없음 | `packages/memory/src/memory.test.ts`, `packages/model-openai/src/openai-provider.test.ts` | `PASS` |
| `INV-09` | 동시 요청/재시도가 예산 승인을 우회할 수 없음 | `packages/runtime/src/kernel.test.ts` | `PASS` |
| `INV-10` | 구속력 있는 의도는 출처 증거를 가짐 | `packages/runtime/src/semantic.test.ts` | `PASS` |
| `INV-11` | 중재된 공개는 상속된 제약을 보존함 | `packages/workspace/src/workspace.test.ts` | `PASS` |
| `INV-12` | 거짓 완료 보고 금지 | `packages/runtime/src/semantic.test.ts`, `tests/integration/demo-e2e.test.ts` | `PASS` |
