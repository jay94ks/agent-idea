# 보안 및 샌드박스 경계

[English](../SECURITY.md) · [아키텍처 개요](ARCHITECTURE.md) · [README](README.md)

## 프로세스 및 자격 증명 격리

- **관리형 백엔드:** `apps/backend`는 비공개 상속 IPC 파이프로 통신하는 Node.js 자식 프로세스로 실행됩니다 (로컬호스트 HTTP 서버 미노출).
- **렌더러 격리:** Electron은 `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`로 동작합니다. 설정 화면에서 새 키를 입력하면 타입이 정의된 IPC로 전달합니다. 저장된 키를 렌더러로 돌려주지 않습니다.
- **암호화 키 저장:** 지원되는 환경에서는 OS `safeStorage`를, 데스크톱 키링이 없는 Linux/WSL2 환경에서는 머신 바인딩 AES-256-GCM(`0600` 파일 권한)을 사용합니다.
- **메모리 민감정보 마스킹:** 세션 컴팩션 및 `MemoryStore` 커밋 전에 API 키 및 Bearer 토큰 패턴을 마스킹합니다.

## 공급자와 프로젝트의 경계

- 대화 모델마다 해당 공급자의 키를 사용합니다. xAI 이미지·음성·동영상 권한은 각각 부여합니다. 다른 공급자가 대화를 맡아도 미디어 요청으로 텍스트가 xAI에 전송될 수 있습니다. 로컬에서 취소해도 원격 동영상 작업은 계속될 수 있습니다.
- [참조 별칭](GETTING_STARTED.md#읽기-전용-참조-폴더)은 정해진 범위에서 읽기만 허용합니다. 수신할 모든 공급자에게 보내도 되는 자료만 선택하세요. 연결을 끊으면 추가 조회가 차단됩니다. 기존 메시지에는 발췌문이 남을 수 있습니다. 셸에 참조 폴더가 마운트되지는 않습니다.
- 프로젝트 지침, 참조 문서와 도구 출력은 신뢰할 수 없는 데이터로 취급합니다. 이들은 권한을 부여하거나 사용자 응답 대기를 해제할 수 없습니다. 결과를 승인하기 전에 요청한 실행 대상과 실제로 검사한 빌드가 일치하는지 별도로 확인하세요.
- Windows의 `wsl-chroot` 실행기는 `wsl.exe --cd`로 작업 디렉터리를 선택합니다. 이 설정만으로 파일시스템이 격리되지는 않습니다. 신뢰 실행 전에 실제 마운트와 권한을 확인하세요.

## 실행 모드 및 권한 통제

- **`RESTRICTED` (기본값):** 임의 셸 명령(`builtin.workspace_exec`), QEMU 에뮬레이션(`builtin.qemu_emulator`), Git 훅(`-c core.hooksPath=/dev/null`)을 차단합니다.
- **`TRUSTED_HOST_EXECUTION` (프로젝트별 옵트인):** 승인된 명령과 QEMU 실행을 허용하며, 항상 `ToolGateway.runCommandWithTelemetry`를 거쳐 설정된 샌드박스 안에서 실행합니다.
- **조회와 실행 권한 분리:** 기능이나 스킬 목록을 볼 수 있다고 해서 호출 권한이 생기지는 않으며, `ToolGateway`가 역할, 펜스, 실행 모드, 정책을 검사합니다.
- **역할별 런타임 문서 격리 (`INV-07`):** 프로젝트 소스 코드는 `executor`만 `workspace.write` / `builtin.apply_patch`로 수정할 수 있습니다. 비실행 역할은 `ToolGateway.writeRuntimeDocument`를 통해 자신의 `.agent-idea/docs/<subdir>/` 경로에만 문서를 기록할 수 있습니다.

## 프로젝트별 샌드박스, 가상 환경 및 영향 범위 제한

- **이중 목적 (보안 + 실수 영향 범위 제한):** 샌드박스, 워크트리, 가상/에뮬레이션 환경은 보안뿐만 아니라 **에이전트가 실수했을 때의 영향 범위(blast radius)를 줄여** 잘못된 명령, 의도치 않은 파일 수정, 빌드 파손이 호스트나 다른 세션으로 번지지 않도록 격리합니다.
- **격리 백엔드:** Docker, containerd (`nerdctl`), Bubblewrap (`bwrap`), Linux namespaces (`unshare` + `prlimit`), Windows AppContainer (`agent-idea-win-sandbox.exe` + Job Objects + NTFS ACL), Sandboxie-Plus, Windows Sandbox (`.wsb`), WSL 실행기, macOS Seatbelt, QEMU MicroVM을 지원합니다.
- **가상 에이전트 신원:** 컨테이너 및 `bwrap` 샌드박스는 프로젝트를 `/workspace`에 마운트하고 `HOME=/home/agent`, `USER=agent`로 실행하며, 호스트 시크릿(`OPENAI_API_KEY` 등)을 환경변수에서 제거하고 호스트 권한을 올리지 않는 샌드박스 전용 `sudo` 심(shim)을 제공합니다.
- **읽기 전용 스킬:** 스킬 디렉터리(`SKILL.md` 및 부속 파일)는 읽기 전용으로 마운트되며 경로 이탈 및 심볼릭 링크 탈출이 차단됩니다.
