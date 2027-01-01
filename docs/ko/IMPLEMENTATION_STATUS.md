# 구현 현황 및 불변식 추적표

[English](../IMPLEMENTATION_STATUS.md) · [남은 마일스톤](MILESTONES.md) · [README](README.md)

## 현재 검증 요약

- **모노레포 빌드 (`corepack pnpm -r build`):** 9개 워크스페이스 패키지(`contracts`, `persistence`, `model-openai`, `workspace`, `capabilities`, `memory`, `runtime`, `backend`, `desktop`) 모두 빌드 성공 (Vite `three` + `echarts` 번들링 포함)
- **데스크톱 타입체크 (`corepack pnpm --filter @agent-idea/desktop typecheck`):** 오류 0건 통과
- **자동화 테스트 스위트 (`corepack pnpm test`):** **18개 테스트 파일, 70/70 테스트 통과** (`vitest.config.ts` `testTimeout: 30000`; `tests/integration/demo-e2e.test.ts` 단독 실행 6.02초 통과). 중첩 `intake.propose` 정규화, `documents.list`/스마트 `documents.read`, 토큰 기반 `MemoryStore.search`, 고아 세션 복구, `plan.propose` 시 구형 `BLOCKED`/`FAILED` 마일스톤 자동 `SUPERSEDED`, 레거시 JSON 체크리스트 자동 정화, `WORKSPACE_SYNC_TO_SOURCE`, 비참여 인스펙터 세션, `workspaceViewMode` 재시작 영속성, 인터랙티브 위젯 및 결과물 미리보기·자동 검증, 링크형 **방법론** + `ToolGateway.readMethodologyFile` + 프롬프트 규격 v2.0(`tests/integration/methodologies.test.ts`) 회귀 테스트 포함
- **라이브 Electron UI 및 OpenAI 파이프라인 검증 (`miner` 프로젝트):**
  - 시스템 프롬프트 규격 v2.0 (`packages/model-openai/src/prompt-spec.ts`): 역할 프롬프트 및 인스펙터 진단 프롬프트를 결정적 번호 섹션(`[01]`–`[08]`)으로 표준화하고 `[04] TOOLING_AND_ACCESS_RULES` 명시 및 `METHODOLOGIES_CATALOG_READONLY` 경량 인덱스화(본문/파일 비인라인, `ToolGateway.readMethodologyFile` 및 샌드박스 `readOnlyMounts` 기반 읽기 전용 접근) 완료
  - 문제 해결 방법론(`MethodologyManager`, `MethodologiesSettingsSection.vue`): **내장 9종**(전체 깨진 링크 0건) 탑재 및 라이브 검증 완료 (`problem-framing-and-decomposition`, `hypothesis-driven-debugging`, `software-engineering-delivery`, `game-development-production`, `3d-renderer-architecture`, `photorealistic-graphics-pbr`, `rendering-techniques-and-optimization`, `stylized-and-visual-expression-techniques`, `image-generation-composition-and-expression`). Electron 실행 시 `import.meta.url` 기준으로 `fixtures/`를 찾도록 수정하고 9종 로드, 링크 파일 읽기(`D_GGX`, `palette60_30_10`, `createFixedLoop`), 앱→프로젝트 상속/재정의(`overridesApp: true`, `policySource: 'project-override'`) 동작 확인
  - 대화·보고서 내 인터랙티브 위젯(`InteractiveWidgetCard.vue`, `ui.render_widget`, ```` ```agent-ui``` ```` / ```` ```interactive-html``` ```` 블록): `html`, `actions`, `metrics`(정렬·필터 테이블), `deliverable-preview` 4종 지원 (`sandbox="allow-scripts"` 전용, `allow-same-origin` 차단)
  - 결과물 탐색·미리보기·자동 검증 경로(`deliverable.inspect`, `deliverable.verify`, `DeliverablePreviewPane.vue`, 비공개 IPC `HOST_RPC_REQUEST` → 숨겨진 샌드박스 Electron `BrowserWindow`, 외부 `http/https` 차단, 로컬호스트 포트 미개방). `miner` 라이브 검증 결과: `overallStatus: PASS`, 인라인 리소스 4개, `linux-unshare` 내 `node game.test.js` `PASS`, 실제 Chromium DOM 검사(`"별빛 지뢰찾기"`, `visibleElements: 110`, 오류 0건, 어설션 2/2 `PASS`, 543ms), 스크린샷 `.agent-idea/docs/previews/preview-1798801772603.png` 저장 확인
  - 상단 우측 Provider 배지 바로 오른쪽에 3단 워크스페이스 보기 전환기(`일반` / `고급` / `세부 분석`; EN: `Simple` / `Advanced` / `Deep Analysis`) 추가 및 `settings.json` 영속성(`workspaceViewMode`, 기본값 `'deep'`) 라이브 검증 완료: `일반`(`SimpleWorkspaceView.vue`: 간결 헤더, 중앙 `ChatPane`, 진행률 바, 슬라이드오버 `ItemDetailPane`), `고급`(`AdvancedWorkspaceView.vue`: 좌측 `ChatPane` + 우측 관찰 덱 — WebGL/ECharts 3캔버스 `능동 관찰`, `파이프라인`, `프로젝트 기억`, `인스펙터 채팅`, `세션`, `기능 카탈로그`, `결과물 미리보기`, 클릭형 `세부 정보`), `세부 분석`(기존 VS Code 스타일 MDI 다중 탭 + 우측 `InspectorDrawer`)
  - EN 기본 UI, 실시간 KO 전환/영속성, `Active Watch` Three.js `WebGL 3D` + ECharts, 분류별 `Memory`(실제 241건), `Sync to Folder` 버튼, `ChatPane` `STOPPED` 경고 배너/원클릭 `RESUME`, 클릭형 상세 추적 탭(`ItemDetailPane.vue`: 체크리스트·마일스톤·활동), 비참여 읽기 전용 **인스펙터 진단 세션**(`InspectorSessionPane.vue`, `inspect.*` 도구, `.agent-idea/docs/diagnostics/` 코디네이터 전달 — `gpt-6.3-astra` 라이브 검증 완료)
  - `TRUSTED_HOST_EXECUTION` + `EN Think · KO Report` 라이브 완주: 6개 웜 세션 재사용(`exec-slot-1/2` `reuseCount: 2`, `rev` `reuseCount: 2`, `rep` `reuseCount: 3`), 신규 파일 `ms-v3-1.baseline.test.js`(6.7KB) 작성, `Review Verdict: PASS`, `reportKind: FINAL`, **`/home/jay94ks/miner`에 9개 파일 동기화 완료**
  - 실제 OpenAI 프롬프트 캐시 적중률: **357,546 / 730,987 입력 토큰 (전체 ~49%; `conv` 62%, `exec-slot-1` 55%, `exec-slot-2` 54%, `rev` 50%)**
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
