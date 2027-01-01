# 시작하기

[English](../GETTING_STARTED.md) · [README](README.md) · [아키텍처](ARCHITECTURE.md)

## 사전 요구사항

- **Node.js:** v20 LTS (`v20.20.2` 및 `better-sqlite3` ABI `115` 기준 검증)
- **패키지 관리자:** `pnpm` (`corepack pnpm`, v10.x)
- **Git:** worktree를 지원하는 `git` 2.40 이상
- **선택 도구:**
  - `better-sqlite3` 네이티브 빌드 도구 (`gcc`, `g++`, `make`, `python3` 또는 Windows Visual Studio Build Tools)
  - Linux/컨테이너 샌드박스용 `docker` / `nerdctl` 또는 `bwrap` / `unshare`
  - 펌웨어/OS 에뮬레이션용 `qemu-system-x86_64`, `qemu-system-riscv64`, `qemu-system-arm`

## 설치, 빌드 및 테스트

```bash
corepack pnpm install
corepack pnpm -r build
corepack pnpm --filter @agent-idea/desktop typecheck
corepack pnpm test
```

## 데스크톱 앱 실행

```bash
./apps/desktop/node_modules/.bin/electron ./apps/desktop --no-sandbox
```

## Live OpenAI API 테스트 (수동 선택 실행)

```bash
OPENAI_API_KEY=sk-... corepack pnpm test:live
```

`OPENAI_API_KEY`가 없으면 모든 자동화 테스트는 `ScriptedTestProvider`와 로컬 모의 픽스처를 사용해 결정적으로 실행됩니다.
