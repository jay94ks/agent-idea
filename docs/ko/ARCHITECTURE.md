# 아키텍처 개요

[English](../ARCHITECTURE.md) · [README](README.md) · [보안 및 샌드박스](SECURITY.md)

Agent Idea는 `packages/*`와 `apps/*`로 구성된 TypeScript 기반 모듈식 모놀리스입니다.

## 요청에서 판정까지

대화 담당이 요청을 받고 조율자가 작업을 계획합니다. 실행자가 변경하면 검토자가 근거를 확인하고 보고자가 결과를 정리합니다. [사용자 결정 카드](../../packages/runtime/src/desk-requests.ts)는 응답이 올 때까지 연결된 마일스톤이나 체크리스트 항목을 보류할 수 있습니다. [Quick Explorer](EXPLORER.md)의 제안은 사용자가 대화로 옮길 수 있습니다. 선택 사항인 [지침 검토자](../../apps/backend/src/guidance-review.ts)는 앱 설정과 프로젝트 예산을 사용합니다. 별도 세션에서 프로젝트 지침을 따르지 않고 도구와 기억에 접근하지 않습니다.

백엔드는 공통 지침과 역할별 지침을 감시하고 안전하게 문맥을 압축할 수 있는 시점에 변경을 반영합니다. 실행자는 현재 배정에서 성공한 최근 변경 12건을 요약과 별도로 보관합니다. 변경마다 최대 192자의 경로를 8개까지 기록하고 생략한 수를 표시합니다. 검토에는 해당 후보 버전에서 얻은 근거가 필요합니다. [Fusion 사례와 설계 결정](../DECISIONS.md#d-433--preserve-write-receipts-through-executor-compaction)을 참고하세요.

## 핵심 패키지

- **`packages/contracts`:** 공통 Zod 스키마, `LiveEvent`, `SessionEnvelope`, `Clock`/`FakeClock`, 제안 DTO(`IntakeProposal`, `PlanProposal`, `ReviewVerdict`, `AssignmentBrief`), `MilestoneRecord`(`assignedModel`, `modelSelectionRationale`, `sandboxProfile` 포함), `StatusProjection`
- **`packages/persistence`:** 로컬 SQLite 저널 및 스냅샷 (`SqliteStore` WAL 모드, 제한된 큐와 연속 ACK를 갖춘 `PersistenceWorker`)
- **`packages/runtime`:** 인메모리 결정적 런타임 (`ProjectRuntime`, `RecoveryManager`, `MessageRouter`, `DagScheduler`, `HierarchicalBudgetAllocator`, `EffectGateway`, 접수/검토/피드백 엔진, `evaluateReanchor`)
- **`packages/model-openai`:** [공급자 선택기](../../packages/model-openai/src/provider-factory.ts)가 세션별 모델에 따라 OpenAI Responses, Anthropic Messages 또는 xAI Responses로 요청을 보냅니다. 모델 카탈로그와 `composeRolePrompt`도 관리합니다. [배치 모드](BATCH_MODE.md)는 연구 제안 단계입니다.
- **`packages/workspace`:** Git worktree 관리자(`GitWorkspaceManager`), 단일 비행 `IntegrationQueue`, `ToolGateway`(하위 폴더 자동 생성 `writeWorkspaceFile`, `.agent-idea/docs/` 역할별 제한 `writeRuntimeDocument`, 샌드박스 경유 `runCommandWithTelemetry`), OS 샌드박스 러너(`sandbox.ts`, `windows-sandbox.ts`, 네이티브 `win-appcontainer-sandbox.c`), QEMU/KVM 에뮬레이터 러너(`qemu-emulator.ts`)
- **`packages/capabilities`:** `CapabilityRegistry`, stdio/HTTP MCP 클라이언트(`McpClientManager`), 파일시스템에서 패키지를 읽기 전용으로 제공하는 `SkillManager`와 `MethodologyManager`, Built-in 기능 카탈로그(`builtin-features.ts`)
- **`packages/memory`:** 역할별 버전 관리 메모리 컴패니언(`<appDataRoot>/memory/<projectId>.json` 스냅샷 영속화 지원 `MemoryStore`), 역할 비대칭 허용 목록, 2단계 회상(`RecallEngine`), 전이적 망각

## 애플리케이션

- **`apps/backend`:** 비공개 상속 IPC 파이프로 통신하는 관리형 Node.js 자식 프로세스(`ipc-server.ts`, `onboarding.ts`, `live-tool-runner.ts`, `session-compactor.ts`). 제한된 재시도와 스코프드 REFORM을 지원하는 DAG 병렬 마일스톤 스케줄러, 세션별 컨텍스트 컴팩션 및 기억 회고, 실제 `builtin.apply_patch` / 샌드박스 `builtin.workspace_exec` / `builtin.qemu_emulator` / `builtin.web_search` / `builtin.code_interpreter` / `builtin.image_generation`, 단조 증가 `RUNTIME_EVENT` 실시간 푸시를 수행합니다.
- **`apps/desktop`:** Electron 메인/프리로드(`contextIsolation: true`, `nodeIntegration: false`, `runtime:event` 푸시 중계) 및 모듈화된 Vue 3 + Pinia UI(`App.vue`, `SidebarProjects.vue`, `TopMenuBar.vue`, `ChatPane.vue`, `ActiveWatchPane.vue` / `능동 관찰`, `PipelinePane.vue`, `SessionObserverPane.vue`, `CapabilitiesPane.vue`, `SettingsPane.vue`, `InspectorDrawer.vue`, `ModalsOverlay.vue`)
