# 아키텍처 개요

[English](../ARCHITECTURE.md) · [README](README.md) · [보안 및 샌드박스](SECURITY.md)

Agent Idea는 `packages/*`와 `apps/*`로 구성된 TypeScript 모듈러 모노레포입니다.

## 핵심 패키지

- **`packages/contracts`:** 공통 Zod 스키마, `LiveEvent`, `SessionEnvelope`, `Clock`/`FakeClock`, 제안 DTO(`IntakeProposal`, `PlanProposal`, `ReviewVerdict`, `AssignmentBrief`), `StatusProjection`
- **`packages/persistence`:** 로컬 SQLite 저널 및 스냅샷 (`SqliteStore` WAL 모드, 제한된 큐와 연속 ACK를 갖춘 `PersistenceWorker`)
- **`packages/runtime`:** 인메모리 결정적 런타임 (`ProjectRuntime`, `RecoveryManager`, `MessageRouter`, `DagScheduler`, `HierarchicalBudgetAllocator`, `EffectGateway`, 접수/검토/피드백 엔진, `evaluateReanchor`)
- **`packages/model-openai`:** OpenAI Responses API 스트리밍 어댑터(`OpenAIResponsesProvider`), 실시간 모델 카탈로그 조회, 도구 정렬 및 `prompt_cache_key`를 적용한 `composeRolePrompt`
- **`packages/workspace`:** Git worktree 관리자(`GitWorkspaceManager`), 단일 비행 `IntegrationQueue`, `ToolGateway`, OS 샌드박스 러너(`sandbox.ts`, `windows-sandbox.ts`, 네이티브 `win-appcontainer-sandbox.c`), QEMU/KVM 에뮬레이터 러너(`qemu-emulator.ts`)
- **`packages/capabilities`:** `CapabilityRegistry`, stdio/HTTP MCP 클라이언트(`McpClientManager`), 파일시스템 기반 `SkillManager`, Built-in 기능 카탈로그(`builtin-features.ts`)
- **`packages/memory`:** 역할별 버전 관리 메모리 컴패니언, 역할 비대칭 허용 목록, 2단계 회상, 전이적 망각

## 애플리케이션

- **`apps/backend`:** 비공개 상속 IPC 파이프로 통신하는 관리형 Node.js 자식 프로세스(`ipc-server.ts`, `onboarding.ts`, `live-tool-runner.ts`), `projects.json` 및 `settings.json` 영속화 담당
- **`apps/desktop`:** Electron 메인/프리로드(`contextIsolation: true`, `nodeIntegration: false`) 및 모듈화된 Vue 3 + Pinia UI(`App.vue`, `SidebarProjects.vue`, `TopMenuBar.vue`, `ChatPane.vue`, `SessionObserverPane.vue`, `CapabilitiesPane.vue`, `SettingsPane.vue`, `InspectorDrawer.vue`, `ModalsOverlay.vue`)
