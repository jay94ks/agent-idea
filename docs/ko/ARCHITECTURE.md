# 아키텍처 개요

[English](../ARCHITECTURE.md) · [README](README.md) · [보안 및 샌드박스](SECURITY.md)

Agent Idea는 `packages/*`와 `apps/*`로 구성된 TypeScript 모듈러 모노레포입니다.

## 핵심 패키지

- **`packages/contracts`:** 공통 Zod 스키마, `LiveEvent`, `SessionEnvelope`, `Clock`/`FakeClock`, 제안 DTO(`IntakeProposal`, `PlanProposal`, `ReviewVerdict`, `AssignmentBrief`), `MilestoneRecord`(`assignedModel`, `modelSelectionRationale`, `sandboxProfile` 포함), `StatusProjection`
- **`packages/persistence`:** 로컬 SQLite 저널 및 스냅샷 (`SqliteStore` WAL 모드, 제한된 큐와 연속 ACK를 갖춘 `PersistenceWorker`)
- **`packages/runtime`:** 인메모리 결정적 런타임 (`ProjectRuntime`, `RecoveryManager`, `MessageRouter`, `DagScheduler`, `HierarchicalBudgetAllocator`, `EffectGateway`, 접수/검토/피드백 엔진, `evaluateReanchor`)
- **`packages/model-openai`:** OpenAI Responses API 스트리밍 어댑터(`OpenAIResponsesProvider`), 최신 GPT-6 모델 카탈로그 및 세대 기반 자동 선택기(`DEFAULT_MODEL_ID='gpt-6.2-sol'`, `DEFAULT_ROLE_MODELS`, 1.05M 컨텍스트, 코디네이터용 모델 장단점 가이드), 도구 정렬 및 `prompt_cache_key`를 적용한 `composeRolePrompt`
- **`packages/workspace`:** Git worktree 관리자(`GitWorkspaceManager`), 단일 비행 `IntegrationQueue`, `ToolGateway`(하위 폴더 자동 생성 `writeWorkspaceFile`, `.agent-idea/docs/` 역할별 제한 `writeRuntimeDocument`, 샌드박스 경유 `runCommandWithTelemetry`), OS 샌드박스 러너(`sandbox.ts`, `windows-sandbox.ts`, 네이티브 `win-appcontainer-sandbox.c`), QEMU/KVM 에뮬레이터 러너(`qemu-emulator.ts`)
- **`packages/capabilities`:** `CapabilityRegistry`, stdio/HTTP MCP 클라이언트(`McpClientManager`), 파일시스템 기반 `SkillManager`, Built-in 기능 카탈로그(`builtin-features.ts`)
- **`packages/memory`:** 역할별 버전 관리 메모리 컴패니언(`<appDataRoot>/memory/<projectId>.json` 스냅샷 영속화 지원 `MemoryStore`), 역할 비대칭 허용 목록, 2단계 회상(`RecallEngine`), 전이적 망각

## 애플리케이션

- **`apps/backend`:** 비공개 상속 IPC 파이프로 통신하는 관리형 Node.js 자식 프로세스(`ipc-server.ts`, `onboarding.ts`, `live-tool-runner.ts`, `session-compactor.ts`). 제한된 재시도와 스코프드 REFORM을 지원하는 DAG 병렬 마일스톤 스케줄러, 세션별 컨텍스트 컴팩션 및 기억 회고, 실제 `builtin.apply_patch` / 샌드박스 `builtin.workspace_exec` / `builtin.qemu_emulator` / `builtin.web_search` / `builtin.code_interpreter` / `builtin.image_generation`, 단조 증가 `RUNTIME_EVENT` 실시간 푸시를 수행합니다.
- **`apps/desktop`:** Electron 메인/프리로드(`contextIsolation: true`, `nodeIntegration: false`, `runtime:event` 푸시 중계) 및 모듈화된 Vue 3 + Pinia UI(`App.vue`, `SidebarProjects.vue`, `TopMenuBar.vue`, `ChatPane.vue`, `ActiveWatchPane.vue` / `능동 관찰`, `PipelinePane.vue`, `SessionObserverPane.vue`, `CapabilitiesPane.vue`, `SettingsPane.vue`, `InspectorDrawer.vue`, `ModalsOverlay.vue`)
