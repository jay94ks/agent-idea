# Agent Idea — 협업형 에이전트 런타임

[English](../../README.md) · [시작하기](GETTING_STARTED.md) · [아키텍처](ARCHITECTURE.md) · [보안 및 샌드박스](SECURITY.md) · [남은 마일스톤](MILESTONES.md) · [구현 현황](IMPLEMENTATION_STATUS.md)

**Agent Idea**는 코딩 에이전트들이 역할을 나누어 협업할 수 있도록 만든 로컬 우선 데스크톱 및 헤드리스 런타임입니다. 모든 작업을 단일 채팅 창에 몰아넣지 않고 접수, 계획, 실행, 검토, 보고 역할을 분리하며, 프로젝트별 격리 작업영역과 SQLite 영속성, 운영체제 수준의 샌드박스를 제공합니다.

> **설계 명세(영문):** [RUNTIME.md](../../RUNTIME.md) · [ROLE_PROMPTS.md](../../ROLE_PROMPTS.md) · [ADAPTIVE_MEMORY.md](../../ADAPTIVE_MEMORY.md) · [IMPLEMENTATION.md](../../IMPLEMENTATION.md)

---

## 주요 기능

- **5가지 역할 분담 구조:** Front Desk(대화), Coordinator(계획/조율), Executor(구현), Reviewer(독립 검토), Reporter(보고)가 메모리 내 라우터와 DAG 스케줄러 위에서 동작하며, 작업이 끝나면 세션이 자동으로 생성·보관됩니다.
- **데스크톱 워크스페이스 (Electron + Vue 3):** 좌측 프로젝트 전환, 빈 폴더/기존 Git 폴더 자동 판별 온보딩, 프로젝트별 VS Code 스타일 분할 탭(MDI), 실시간 Session Observer 타임라인, 좌측 메뉴형 App-Wide/Project-Wide 설정 다이얼로그를 제공합니다.
- **OpenAI Live 연동 및 프롬프트 캐싱:** OpenAI API 모델 카탈로그를 실시간 조회하고 역할별·세션별 모델 지정, `prompt_cache_key` 기반 프롬프트 캐싱, OS `safeStorage` 및 Linux/WSL2용 AES-256-GCM 로컬 키 암호화 저장을 지원합니다.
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
