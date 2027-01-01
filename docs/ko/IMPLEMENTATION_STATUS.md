# 구현 현황 및 불변식 추적표

[English](../IMPLEMENTATION_STATUS.md) · [남은 마일스톤](MILESTONES.md) · [README](README.md)

## 현재 검증 요약

- **모노레포 빌드 (`corepack pnpm -r build`):** 9개 워크스페이스 패키지(`contracts`, `persistence`, `model-openai`, `workspace`, `capabilities`, `memory`, `runtime`, `backend`, `desktop`) 모두 빌드 성공 (Vite `three` + `echarts` 번들링 포함)
- **데스크톱 타입체크 (`corepack pnpm --filter @agent-idea/desktop typecheck`):** 오류 0건 통과
- **자동화 테스트 스위트 (`corepack pnpm test`):** **15개 테스트 파일, 57/57 테스트 통과** (병렬 15초 한도에서 56/57 통과 및 `tests/integration/demo-e2e.test.ts` 단독 10.0초 통과; WSL `/mnt/c` I/O 환경을 위해 `vitest.config.ts` `testTimeout: 30000` 설정). `ScriptedTestProvider`, 실제 SQLite, 임시 Git, stdio/HTTP MCP, 시스템 샌드박스, Windows 어댑터, QEMU 에뮬레이터, GPT-6 카탈로그, `MemoryStore` 스냅샷 영속화, 세션 컴팩션, `RUNTIME_EVENT` 실시간 푸시, EN 기본/KO UI i18n, 영문 사고/프로젝트 언어 보고 정책, 웜 세션 재사용·프롬프트 캐시 텔레메트리, 분류별 `memorySummary` 검증 포함
- **라이브 Electron UI 검증 (`AGENT_IDEA_UI_CONTROL=1`):** EN 기본 UI(`Active Watch`, `Memory`, `Settings (App-Wide)`), 실시간 KO 전환 및 재시작 영속성, `Active Watch` Three.js `WebGL 3D` 토폴로지 + ECharts 듀얼 차트 마운트, 분류별 `Memory` 탐색기(실제 프로젝트 기억 134건 카테고리 분류) 확인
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
