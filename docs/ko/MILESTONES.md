# 남은 마일스톤 및 향후 작업

[English](../../MILESTONES.md) · [구현 현황](IMPLEMENTATION_STATUS.md)

이미 완료 및 검증된 Phase 1(`M1A`–`M1D`)과 Phase 2(`M2.1`–`M2.3`) 마일스톤은 이 목록에서 제거했습니다. 현재 12개 테스트 스위트(41개 테스트)와 전체 모노레포 빌드가 모두 통과한 상태입니다.

아래 항목은 앞으로 진행할 수 있는 남은 작업입니다.

---

## M3.1 — Windows 네이티브 패키징 및 스모크 테스트

**목표:** 실제 Windows x64 환경에서 설치 패키지와 네이티브 AppContainer 러너를 빌드하고 검증합니다.

- Windows x64 호스트에서 `apps/desktop/electron-builder.yml`을 사용해 `corepack pnpm build:win` 실행
- 실제 Windows AppContainer 격리 환경에서 `agent-idea-win-sandbox.exe` 동작 확인 (`--writable`, `--ro-mount`, `--allow-network`)
- Windows 11에서 `windows-hypervisor`(`.wsb`) 및 `sandboxie-plus` 실행 검증

## M3.2 — Live OpenAI 골든 스위트 (`test:live`) 실행

**목표:** [IMPLEMENTATION.md §13.1](../../IMPLEMENTATION.md#131-live-golden-suite)의 8개 시나리오를 실제 OpenAI Responses API로 검증합니다.

- 예산 승인 후 `OPENAI_API_KEY=sk-... corepack pnpm test:live` 실행
- 실제 토큰 사용량, 프롬프트 캐시 적중률(`cachedTokens / inputTokens`), 도구 호출 지연 시간을 [구현 현황](IMPLEMENTATION_STATUS.md)에 기록

## M3.3 — 데스크톱 UI 자동화 테스트 (Playwright)

**목표:** Electron UI의 주요 사용자 흐름을 자동으로 검증하는 테스트를 추가합니다.

- 빈 폴더 및 기존 Git 저장소 프로젝트 열기 흐름 테스트
- 설정 다이얼로그에서 API 키, Application-Wide 기본값, Project-Wide 오버라이드 변경 및 재시작 후 복원 검증
- MDI 탭 전환/분할, Session Observer 타임라인 확인, Stop/Resume 제어 테스트

## M3.4 — 컨테이너 외부 네트워크 방화벽 강제

**목표:** Docker 및 containerd 샌드박스에서 허용 호스트 목록(`allowedHosts`)을 커널/소켓 수준에서 차단합니다.

- `networkMode: 'allowlist'` 사용 시 아웃바운드 프록시 또는 컨테이너 네임스페이스 내부 `iptables`/`nftables` 규칙을 결합해 미허용 호스트 접속을 네트워크 계층에서 직접 차단

## M3.5 — 실시간 적응형 메모리 컴패니언 백엔드/UI 연동

**목표:** `packages/memory` 엔진을 실제 백엔드 세션 루프와 데스크톱 UI에 연결합니다.

- `apps/backend`의 `CHAT_SEND` 및 세션 생명주기에 `MemoryStore`, `CompanionScheduler`, `RecallEngine`을 연결해 프로젝트별 기억 회상/패치 영속화 적용
- `apps/desktop` 인스펙터에 읽기 전용 메모리 컴패니언 기록 및 `memory.dismiss` / `memory.search` 제어 추가
