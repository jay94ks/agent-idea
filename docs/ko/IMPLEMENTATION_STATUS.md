# 구현 현황 및 불변식 추적표

[English](../IMPLEMENTATION_STATUS.md) · [남은 마일스톤](MILESTONES.md) · [README](README.md)

## 현재 검증 요약

- **모노레포 빌드 (`corepack pnpm -r build`):** 9개 워크스페이스 패키지(`contracts`, `persistence`, `model-openai`, `workspace`, `capabilities`, `memory`, `runtime`, `backend`, `desktop`) 모두 빌드 성공
- **데스크톱 타입체크 (`corepack pnpm --filter @agent-idea/desktop typecheck`):** 오류 0건 통과
- **자동화 테스트 스위트 (`corepack pnpm test`):** **15개 테스트 파일, 54/54 테스트 통과** (`ScriptedTestProvider`, 실제 SQLite, 임시 Git, stdio/HTTP MCP, 시스템 샌드박스, Windows 어댑터, QEMU 에뮬레이터, GPT-6 카탈로그 및 장단점, `MemoryStore` 스냅샷 영속화, 세션 컨텍스트 컴팩션, `RUNTIME_EVENT` 실시간 푸시, 역할별 런타임 문서, 실제 `apply_patch` / 샌드박스 `workspace_exec` 검증 포함)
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
