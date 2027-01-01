# 구현 현황 및 불변식 추적표

[English](../IMPLEMENTATION_STATUS.md) · [남은 마일스톤](MILESTONES.md) · [README](README.md)

## 현재 검증 요약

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
