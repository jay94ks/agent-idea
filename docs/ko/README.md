# Agent Idea — 협업형 에이전트 런타임

[English](../../README.md) · [시작하기](GETTING_STARTED.md) · [아키텍처](ARCHITECTURE.md) · [보안 및 샌드박스](SECURITY.md) · [남은 마일스톤](MILESTONES.md) · [구현 현황](IMPLEMENTATION_STATUS.md)

**Agent Idea**는 코딩 에이전트들이 역할을 나누어 협업할 수 있도록 만든 로컬 우선 데스크톱 및 헤드리스 런타임입니다. 모든 작업을 단일 채팅 창에 몰아넣지 않고 접수, 계획, 실행, 검토, 보고 역할을 분리하며, 프로젝트별 격리 작업영역과 SQLite 영속성, 운영체제 수준의 샌드박스를 제공합니다.

> **설계 명세(영문):** [RUNTIME.md](../../RUNTIME.md) · [ROLE_PROMPTS.md](../../ROLE_PROMPTS.md) · [ADAPTIVE_MEMORY.md](../../ADAPTIVE_MEMORY.md) · [IMPLEMENTATION.md](../../IMPLEMENTATION.md)

---

## Agent Idea의 개발 과정

프로젝트 작성자가 기록한 단계별 개발 이력입니다.

| 단계 | 기여 내용 |
|---|---|
| 아이디어 구체화 | 프로젝트 작성자가 처음 떠올린 아이디어를 **ChatGPT**에 입력하고 대화를 통해 구체화했습니다. |
| 구현 계획 검토 | **Google Gemini Neon**이 적대적 리뷰어로서 구현 계획의 전제와 허점을 검토했습니다. |
| 초기 구현 | **Google Antigravity**가 첫 구현을 진행했습니다. |
| 현재 개발 | **Codex (GPT-6.3 Astra)**가 기능 개선, 추가 개발, 확장과 검증을 진행했습니다. |

## 두 캐릭터 파일로 대전 게임 만들기

[Fighter](../../examples/fighter/README.md)는 루나와 소라가 한 판을 겨루는 3D 격투 게임입니다. Agent Idea에 Tripo Studio에서 만든 골격 포함 GLB 두 개를 전달하고 다섯 역할을 모두 Claude에 맡겼습니다. 아래 화면은 처음 보낸 첨부 파일과 메시 절단 작업을 마친 시점의 상태를 함께 보여 줍니다. 첫 시도는 파일을 가져온 직후 중단됐습니다. 수정과 독립 검토 과정은 [세대별 관찰 기록](IMPLEMENTATION_STATUS.md#세대별-관찰)에서 볼 수 있습니다.

![Fighter의 두 GLB 첨부 파일과 다섯 역할의 작업 상태](../screenshots/fighter-pipeline.png)

Windows에서 5세대 결과물을 Godot 4.8과 Vulkan으로 실행해 촬영했습니다. 훈련 중 루나가 약공격에 이어 발차기를 성공시키자 소라의 체력이 100에서 84로 줄었습니다.

![루나가 연속기의 두 번째 공격으로 발차기를 적중시키는 장면](../screenshots/fighter-combat.png)

<details>
<summary>선택형 피니시와 재대전 확인 · 유혈 및 신체 절단 표현 포함</summary>

상대 체력이 0이 된 뒤 E를 누르면 당시 포즈의 메시가 14조각으로 나뉩니다. 모두 바닥에 정착했고 R을 누르자 파편이 사라지고 두 캐릭터가 복원됐습니다. B로 효과를 줄였을 때는 절단이 생략됐습니다. 결정타 프레임은 세 번의 반복 검사에서 258~330ms 걸렸습니다.

| 결정타 순간 | 파편이 정착한 뒤 |
|---|---|
| ![피니시 도중 메시가 분리되는 장면](../screenshots/fighter-execution.png) | ![파편이 바닥에 정착하고 재대전 안내가 표시된 장면](../screenshots/fighter-settled.png) |

</details>

## 두 게임을 결합한 지뢰 링

[Quick Explorer](EXPLORER.md)가 지뢰 추리를 밀치기에 연결하는 규칙을 제안했습니다. [Fusion](../../examples/fusion/README.md)에서는 E5의 숫자를 보고 소라를 F6으로 밀어 지뢰를 밟게 할 시점을 판단합니다. Agent Idea가 두 게임을 읽기 전용으로 참조하고 캐릭터 두 명을 첨부로 받았습니다. 대화·실행·보고는 Claude가, 조정과 검토는 OpenAI 모델이 맡았습니다. 실시간 버전을 본 사용자가 각자 비공개로 행동을 정하고 함께 이동하는 방식을 제안했습니다. Agent Idea는 기존 조작을 유지하면서 동시 턴 모드를 추가했습니다.

| 실시간 반격 | 동시 이동 |
| --- | --- |
| ![밀치기 직전 E5의 숫자 4가 보이는 화면](../screenshots/fusion-readability.png) | ![네 번째 턴에 두 캐릭터가 동시에 지뢰를 밟은 화면](../screenshots/fusion-simultaneous.png) |

Godot 4.8에서 프로젝트를 열고 F5로 실행합니다. **M**으로 모드를 전환하고 동시 이동에서는 방향을 고른 뒤 **Enter**로 확정합니다. 매번 동작이 끝난 뒤 D와 Enter를 네 번 반복하면 동시 피격을 재현할 수 있습니다. **R**로 다시 시작합니다. 저장된 버전은 [외부 Windows Vulkan 검사](IMPLEMENTATION_STATUS.md#fusion--2027-01-02)를 통과했습니다. Agent Idea의 제한된 세션에서는 Godot을 실행하지 못해 내부 판정은 PARTIAL로 유지했습니다.

## 주요 기능

- **프로젝트 문맥.** 철회 가능한 읽기 전용 참조 폴더와 프로젝트·역할별 지침을 지정합니다. [지침 변경](GETTING_STARTED.md#지침-적용과-독립-검토) 시 안전하게 압축하고 알립니다. 별도 검토자가 지침 자체의 개선을 권고할 수 있습니다.
- **내장 작업 절차.** 총 스킬 24개, 방법론 28개입니다. [추가된 15쌍](GETTING_STARTED.md#새-내장-스킬과-방법론-사용하기)은 실습 예제를 포함합니다. [조직 설계](ORGANIZATION.md)와 [저속 모드](BATCH_MODE.md) 문서는 구현된 기능과 제안을 구분합니다.

- **5가지 역할 분담 구조:** Front Desk(대화), Coordinator(계획/조율), Executor(구현), Reviewer(독립 검토), Reporter(보고)가 메모리 내 라우터와 DAG 스케줄러 위에서 동작하며, 작업이 끝나면 세션이 자동으로 생성·보관됩니다.
- **데스크톱 워크스페이스 (Electron + Vue 3):** 좌측 프로젝트 전환, 빈 폴더/기존 Git 폴더 자동 판별 온보딩, 프로젝트별 VS Code 스타일 분할 탭(MDI), 실시간 Session Observer 타임라인, 좌측 메뉴형 App-Wide/Project-Wide 설정 다이얼로그를 제공합니다.
- **OpenAI·Anthropic·xAI**를 한 프로젝트에서 역할과 세션별로 함께 사용합니다. 키를 각각 저장하고 [xAI 이미지·음성·영상 생성](GETTING_STARTED.md#xai를-다른-제공자와-함께-사용하기)을 기능별로 허용합니다.
- **대화 카드**로 질문에 답하고 승인·거부하거나 계획에 의견을 남길 수 있습니다. 카드에 연결한 체크리스트나 마일스톤은 필요한 응답을 기다리고, 독립된 작업은 계속 진행됩니다.
- **프로젝트별 독립 샌드박스:**
  - **Linux 및 컨테이너:** Docker, containerd(`nerdctl`), Bubblewrap(`bwrap`), 비권한 네임스페이스(`unshare` + `prlimit`)를 지원하며 `/workspace` 고정 마운트, 전용 `agent` 계정, 샌드박스 내부 전용 `sudo`, 컨테이너 네트워크 튜닝(`none`, `allowlist`, `bridge`, `host`, 커스텀 DNS)을 제공합니다.
  - **Windows:** 직접 크로스 컴파일한 네이티브 **AppContainer + Job Object** 러너(`agent-idea-win-sandbox.exe`), **Sandboxie-Plus** 박스 설정, **Windows Sandbox(`.wsb`)**, **WSL/chroot**를 지원합니다.
  - **펌웨어 및 운영체제 개발:** 아키텍처별(`x86_64`, `riscv64`, `arm`, `aarch64`) 기본 설정과 이미지 레지스트리를 갖춘 **QEMU / KVM / Hypervisor** 에뮬레이터를 내장하고 있습니다.
- **스킬 및 Built-in 기능 관리:** 저수준 런타임 기능(`image_generation`, `web_search`, `code_interpreter`, `file_search`, `apply_patch`, `workspace_exec`, `qemu_emulator`)과 기본 워크플로우 스킬(`imagegen`, `web-research`, `patch-and-verify`, `qemu-firmware-emulator`, `api-contract-testing`)을 구분하여 관리하며, 스킬 문서는 읽기 전용으로만 접근할 수 있습니다.

## 빠른 시작

```bash
corepack pnpm install
corepack pnpm -r build
corepack pnpm test
./apps/desktop/node_modules/.bin/electron ./apps/desktop --no-sandbox
```

자세한 사전 요구사항과 실행 방법은 [시작하기](GETTING_STARTED.md) 문서를 참고하세요.
