# 보안 및 샌드박스 경계

[English](../SECURITY.md) · [아키텍처](ARCHITECTURE.md) · [README](README.md)

## 프로세스 및 자격 증명 격리

- **백엔드 격리:** `apps/backend`는 비공개 상속 IPC 채널을 사용하는 독립 Node.js 자식 프로세스로 실행됩니다(미인증 localhost HTTP 서버를 열지 않음).
- **렌더러 격리:** Electron 렌더러는 `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`로 실행되며 API 키 원문에 접근할 수 없습니다.
- **암호화된 키 저장:** 가능한 경우 OS `safeStorage`를 사용하고, 키링이 없는 Linux/WSL2 환경에서는 머신 고유 키 기반 AES-256-GCM 로컬 암호화(`0600` 권한)로 저장합니다.

## 실행 모드 및 권한 경계

- **`RESTRICTED` (기본값):** 임의의 셸 명령 실행과 Git 훅(`-c core.hooksPath=/dev/null`)을 차단합니다.
- **`TRUSTED_HOST_EXECUTION` (프로젝트별 선택):** 승인된 명령과 QEMU 에뮬레이터 실행을 허용하되, 모든 호출은 `ToolGateway`를 거쳐 프로젝트에 설정된 샌드박스 내부에서 실행됩니다.
- **조회와 실행 권한 분리:** 기능이나 스킬 목록을 조회하더라도 호출 권한은 자동으로 부여되지 않으며, `ToolGateway`가 역할·펜스·정책을 검사합니다.

## 프로젝트별 샌드박스 및 가상 환경

- **지원 백엔드:** Docker, containerd(`nerdctl`), Bubblewrap(`bwrap`), Linux 네임스페이스(`unshare` + `prlimit`), Windows AppContainer(`agent-idea-win-sandbox.exe` + Job Object + NTFS ACL), Sandboxie-Plus, Windows Sandbox(`.wsb`), WSL/chroot, macOS Seatbelt, QEMU MicroVM
- **가상 에이전트 환경:** 컨테이너 및 `bwrap` 백엔드는 작업 폴더를 `/workspace`로, 홈을 `/home/agent`로 매핑하고 `USER=agent`와 호스트 비밀 환경 변수 제거를 적용하며, 호스트 권한 상승 없이 네임스페이스 내부에서만 동작하는 `sudo` 심을 제공합니다.
- **읽기 전용 스킬 경계:** 스킬 디렉터리(`SKILL.md` 및 관련 문서)는 읽기 전용(`/skills/...` 또는 읽기 전용 ACL)으로만 마운트되며 경로 탈출 및 심볼릭 링크 탈출을 차단합니다.
