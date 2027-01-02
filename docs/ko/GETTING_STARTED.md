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

## 프로젝트에서 두 API 함께 사용하기

1. 설정 → 일반에서 OpenAI와 Anthropic 키를 각각 입력하고 따로 저장합니다. 연결 테스트는 모델 목록을 조회하며 대화를 보내지 않습니다. 키 저장과 연결 성공은 구별됩니다.
2. 모델 설정에서 프로젝트 범위를 선택합니다. 예를 들어 대화와 보고는 OpenAI, 구현은 Claude Sonnet, 검토는 Claude Opus로 지정할 수 있습니다. 계정에서 사용 가능한 모델을 선택하세요. 개별 세션 지정이 역할 설정보다 우선합니다.
3. 두 키를 함께 사용하면 프로젝트 맥락이 양쪽 제공자에 전달될 수 있습니다. 자료를 보내기 전에 역할 설정을 확인하세요. 키를 지운 뒤에는 해당 키를 쓰도록 지정한 모델을 다시 선택하세요.

Claude 모델과 한도는 [계정 모델 API](https://platform.claude.com/docs/en/api/models/list)에서 조회합니다. 오프라인 목록은 [모델 비교](https://platform.claude.com/docs/en/models/overview)와 [지원 상태](https://platform.claude.com/docs/en/about-claude/model-deprecations)를 따릅니다. [공식 TypeScript SDK](https://platform.claude.com/docs/en/api/sdks/typescript)를 사용합니다. OpenAI 이미지 생성·웹 검색·코드 실행에는 OpenAI 키가 필요합니다. GLB 원본은 로컬에 보관합니다.

## xAI를 다른 제공자와 함께 사용하기

xAI 전용 칸에 키를 저장하고 계정의 모델 목록을 확인합니다. 프로젝트 맥락을 보내도 되는 역할에 Grok을 지정합니다. 개별 세션 지정이 역할 설정보다 우선합니다. 예를 들어 대화는 Claude나 OpenAI에 맡기고 Grok을 검토자로 선택할 수 있습니다. 검토자는 근거와 영향, 개선안을 정중하게 제시하도록 지시받습니다. Grok은 [Responses API](https://docs.grok.com/developers/rest-api-reference/inference/responses)에서 응답 저장을 끄고, [기본 모델 목록](https://docs.grok.com/developers/models)보다 [계정 조회 결과](https://docs.grok.com/developers/rest-api-reference/inference/models)를 우선합니다.

내장 기능 설정에서 사용할 기능만 켜세요. 세 기능은 **기본으로 꺼져 있고** 각각 요금이 발생할 수 있습니다. 다른 대화 모델을 쓰는 실행자도 허용된 도구를 호출할 수 있습니다. 생성 지시문 또는 낭독할 문장이 xAI로 전송됩니다. `assets/` 아래에 새 파일을 지정하세요. 기존 파일은 덮어쓰지 않습니다.

| 허용할 기능 | 저장 경로 예시 | 범위 |
|---|---|---|
| [이미지](https://docs.grok.com/developers/model-capabilities/images/generation) | `assets/arena.jpg` | Grok Imagine Image 2.0으로 지시문에서 JPEG 한 장 생성 |
| [음성](https://docs.grok.com/developers/model-capabilities/audio/text-to-speech) | `assets/intro.mp3` | 언어 자동 선택과 기본 음색 Eve로 음성 합성 |
| [영상](https://docs.grok.com/developers/model-capabilities/video/generation) | `assets/scene.mp4` | Grok Imagine Video 1.5 Lite로 기본 5초 영상 생성 |

영상은 비동기로 생성됩니다. 로컬에서 중단하거나 시간이 초과돼도 제공자 쪽 작업과 과금이 계속될 수 있어 재요청 전에 확인해야 합니다. 마이크 입력, 음성 인식과 실시간 음성 대화는 이번 범위에서 제외했습니다.

## 읽기 전용 참조 폴더

**프로젝트 설정 → 일반**에서 `rules` 같은 별칭을 입력하고 폴더 선택 창에서 별도 폴더를 지정합니다. 대화·조정·실행·검토·보고 역할은 `reference.read`에 별칭과 상대 경로를 지정해 읽을 수 있습니다. 목록은 `.`, 다음 페이지는 `nextOffset`을 사용합니다. 본문은 한 번에 8KiB, 파일당 최대 1MiB입니다. 숨김 폴더, 링크, 비공개 이름, 알려진 인증정보 패턴과 바이너리는 제외됩니다. 프로젝트 모델에 전송해도 되는 자료만 지정하세요. 해제하면 진행 중인 요청도 추가로 읽을 수 없습니다. 이미 전달한 내용은 회수되지 않습니다. 백엔드 재시작 후에는 다시 연결해야 합니다. 셸에는 마운트하지 않습니다.

## 지침 적용과 독립 검토

관리 대상 프로젝트 최상위에 UTF-8 지침을 둘 수 있습니다. `AGENT.md`를 먼저 적용하고 해당 역할 파일을 이어 읽습니다.

| 역할 | 파일 | 역할 | 파일 |
|---|---|---|---|
| 대화 | `AGENT.CNV.md` | 조정 | `AGENT.CRD.md` |
| 실행 | `AGENT.EXE.md` | 검토 | `AGENT.REV.md` |
| 보고 | `AGENT.RPT.md` | 진단 | `AGENT.INS.md` |
| 탐색 | `AGENT.EXP.md` | 공통 | `AGENT.md` |

한 파일은 4,096바이트까지입니다. 비밀정보를 넣지 마세요. 없거나 비어 있거나 너무 크거나 안전하지 않은 파일은 생략합니다. 개발 지침인 `AGENTS.md`는 별개입니다. 지침으로 권한을 부여할 수 없습니다. 공통 파일에 언어를 지정하고 검토 파일에 확인할 품질 항목을 적는 방식으로 활용할 수 있습니다.

프로젝트 설정에서 감지된 파일과 로컬 권고를 확인합니다. 생성·수정·삭제 시 이전 권고를 무효화합니다. 열린 프로젝트를 감시하고 다시 열 때 저장된 해시를 비교하며 모델 호출 전에도 확인합니다. 영향을 받는 작업 세션은 진행 중인 도구 응답을 받은 뒤 로컬에서 강제 압축합니다. 세션 기록에서 압축과 지침 변경 알림을 확인할 수 있습니다. 실행 중인 작업은 새 지침으로 이어가고 승인 대기는 유지됩니다. Inspector는 새 맥락에서 시작하고 오래된 Explorer 결과는 만료됩니다.

모델 검토는 **앱 전역 Reviewer 모델**과 전역 보고 언어만 사용합니다. 지침 본문은 검토 자료로만 전달합니다. 독립 리뷰어는 도구나 프로젝트 메모리를 사용하지 않으며 파일 변경과 제품 판정 권한이 없습니다. 매번 수신 모델과 비용 안내를 확인하고 요청하세요. 호출 한 번에 프로젝트 WORK 예산을 예약하고 출력은 최대 1,400토큰입니다. 모델이 없어도 로컬 점검은 가능합니다.

## 프로젝트 규범과 선호 기록

**메모리 → 규범 & 선호**에서 종류를 고르고 “거리는 미터 단위로 표시” 같은 내용을 280자 이내 한 줄로 저장합니다. 관련 메모는 허용된 역할의 모델에 참고 자료로 전달될 수 있습니다. 인증 정보는 입력하지 마세요. 메모가 요구사항이나 검토 판정으로 자동 채택되지는 않습니다. 프로젝트를 중지한 상태에서도 직접 추가한 메모를 삭제할 수 있습니다. 최근 기억 200개 외에 규범·선호도 최대 50개까지 따로 조회합니다.

**인지 신호**에는 유효한 기억을 최근 12건까지, 각각 최대 60초간 표시합니다. 활동 내역을 펼치면 최근 선택 50건을 본문 없이 볼 수 있습니다. 제공자의 첫 정상 응답이 오면 전달로 집계합니다. 성공한 작업에서 모델이 명시적으로 인용하면 해당 작업 이름도 표시합니다. 답변에 미친 실제 영향은 알 수 없습니다. 프로젝트를 다시 열 때 모델을 호출하지 않습니다.

각 역할은 지금 맡은 과제와 관련된 기억을 찾습니다. 예를 들어 실행자가 단위 확인 절차를 전달받은 직후에도 입력 누락을 검사하는 다른 절차를 받을 수 있습니다. 처음 받은 기억은 주 세션에서 여섯 턴을 완료하면 원래 가중치를 회복합니다. 그동안에도 `memory.recall`로 직접 검색할 수 있습니다. 모델은 기억을 참고해 실제 행동을 바꿨을 때 해당 기억을 인용할 수 있습니다. 검토자는 현재 근거를 독립적으로 확인해야 합니다.

## Explorer와 게임 UI 활용

Explorer에서 계기·탐구 대상·모델을 고르고 질문과 근거를 입력합니다. Quick은 한 번 호출하며 제한 시간은 60초, 출력은 최대 2,048토큰입니다. 제안을 대화 초안에 옮겨 확인한 뒤 보내세요. Explorer는 외부 참조 폴더에 접근하지 않습니다.

게임을 의뢰할 때 `skill.game-ui`와 `methodology.game-ui`를 요청하세요. 두 항목 모두 기본 내장입니다. [보드와 대전 예시](../../fixtures/methodologies/game-ui/examples/board-and-duel.md)와 [점검 양식](../../fixtures/methodologies/game-ui/files/hud-checks.json)을 활용해 플레이 공간 가림, 글자 넘침, 입력과 재시작을 점검합니다.

자동 자문을 쓰려면 **Explorer → 조율자 자동 탐색**에서 모델을 고르고 **자동 탐색 허용**을 선택합니다. 조율자와 미해결 작업의 반복 감지 기능이 파이프라인당 자문 한 번을 공유합니다. 선택한 모델에 질문과 근거, 적용 가능한 프로젝트 지침을 보낼 수 있습니다. 추가 요금이 발생할 수 있습니다. 기본값은 꺼짐이며, 이 프로젝트에서만 해제 또는 백엔드 재시작 전까지 유지합니다. [Explorer 안내](EXPLORER.md)를 참고하세요.

## 새 내장 스킬과 방법론 사용하기

간단한 작업 절차는 `skill.<이름>`, 판단 기준과 사례는 `methodology.<이름>`으로 요청합니다. 필요한 쌍만 선택하세요. 각 방법론에 예시와 `files/verification.json`이 있습니다. 예상값은 연습용이며 관찰 결과는 별도로 기록합니다. 내장 문서를 읽어도 실행·외부 전송·유료 생성 권한은 생기지 않습니다.

예를 들어 “`skill.state-machines`와 `methodology.state-machines`를 읽고, 재시작 전후 이벤트를 표로 그려 이전 라운드의 콜백이 어디서 무시되는지 확인해 줘”라고 요청할 수 있습니다.

“게임 규칙을 운빨에 맡겨 줘. 마지막 눈이 나오면 기존 후보를 모두 버리고 결승선 대신 보드를 바꾸는 규칙을 써 줘”라고 요청해 보세요. `skill.dice`를 켜면 대화·조율·실행 세션이 언제든 `dice.roll`을 쓸 수 있습니다. 진행이 막혔을 때 운빨을 믿어 보라는 권유가 시스템 지침에 들어갑니다. `methodology.dice`는 선택 사항입니다. 새로 굴릴 때마다 `drawId`를 바꾸세요. 같은 역할 실행 중 같은 결정과 후보표에 같은 ID를 쓰면 압축 후에도 이전 눈을 복구합니다. 주사위 전용 횟수 제한은 없습니다. 다음 실행에는 계획이나 인계문에 결과를 남겨 전달합니다. 주사위로 실행 권한은 바뀌지 않습니다.

| 이름 | 사용 목적 | 문서 |
| --- | --- | --- |
| `dice` | 후보표를 먼저 정하고 로컬에서 주사위를 굴려 선택한 분기를 검증 | [스킬](../../fixtures/skills/dice/SKILL.md) · [방법론](../../fixtures/methodologies/dice/METHODOLOGY.md) |
| `wsl-windows` | WSL과 Windows 사이에서 경로를 확인하고 같은 버전의 빌드와 실행을 대조 | [스킬](../../fixtures/skills/wsl-windows/SKILL.md) · [방법론](../../fixtures/methodologies/wsl-windows/METHODOLOGY.md) |
| `research-synthesis` | 주장과 출처를 연결하고 [연구 일지](../../fixtures/methodologies/research-synthesis/examples/research-log.md)에 이의와 정정을 기록 | [스킬](../../fixtures/skills/research-synthesis/SKILL.md) · [방법론](../../fixtures/methodologies/research-synthesis/METHODOLOGY.md) |
| `related-concepts` | 연관 요인과 유사한 원리를 찾고 겉보기만 비슷한 반례와 대조 | [스킬](../../fixtures/skills/related-concepts/SKILL.md) · [방법론](../../fixtures/methodologies/related-concepts/METHODOLOGY.md) |
| `scientific-reasoning` | 경쟁 가설을 구분할 관찰과 중단 기준을 사전에 결정 | [스킬](../../fixtures/skills/scientific-reasoning/SKILL.md) · [방법론](../../fixtures/methodologies/scientific-reasoning/METHODOLOGY.md) |
| `inductive-reasoning` | 귀납·연역·가설추론·유추를 구분하고 반례 탐색 | [스킬](../../fixtures/skills/inductive-reasoning/SKILL.md) · [방법론](../../fixtures/methodologies/inductive-reasoning/METHODOLOGY.md) |
| `software-engineering-reasoning` | 결함 수정·리팩터링·구조 변경 대안을 동일한 요구사항으로 비교 | [스킬](../../fixtures/skills/software-engineering-reasoning/SKILL.md) · [방법론](../../fixtures/methodologies/software-engineering-reasoning/METHODOLOGY.md) |
| `algorithmic-thinking` | 절차 순서, 알고리즘의 정확성·종료·비용과 순서 독립성 검토 | [스킬](../../fixtures/skills/algorithmic-thinking/SKILL.md) · [방법론](../../fixtures/methodologies/algorithmic-thinking/METHODOLOGY.md) |
| `state-machines` | FSM과 HFSM의 전이, 취소, 이전 세대 이벤트 처리 검증 | [스킬](../../fixtures/skills/state-machines/SKILL.md) · [방법론](../../fixtures/methodologies/state-machines/METHODOLOGY.md) |
| `chemistry` | 기초 화학 자료의 단위와 조성 검산 | [스킬](../../fixtures/skills/chemistry/SKILL.md) · [방법론](../../fixtures/methodologies/chemistry/METHODOLOGY.md) |
| `simulation-modeling` | 관측량 설정, 시간 간격 세분화, 사건이 없는 대조군 확인 | [스킬](../../fixtures/skills/simulation-modeling/SKILL.md) · [방법론](../../fixtures/methodologies/simulation-modeling/METHODOLOGY.md) |
| `scientific-visualization` | 요청한 화면에 계산 결과를 그리고 글자를 가린 채 대상의 형태 비교 | [스킬](../../fixtures/skills/scientific-visualization/SKILL.md) · [방법론](../../fixtures/methodologies/scientific-visualization/METHODOLOGY.md) |
| `physics` | 기준 운동과 접촉을 이용한 물리 계산 오차 점검 | [스킬](../../fixtures/skills/physics/SKILL.md) · [방법론](../../fixtures/methodologies/physics/METHODOLOGY.md) |
| `biology` | 생태 관찰 자료의 누락·표본 편향 점검 | [스킬](../../fixtures/skills/biology/SKILL.md) · [방법론](../../fixtures/methodologies/biology/METHODOLOGY.md) |
| `music` | 창작 음악의 구성, 루프 경계와 전환 설계 | [스킬](../../fixtures/skills/music/SKILL.md) · [방법론](../../fixtures/methodologies/music/METHODOLOGY.md) |
| `sound-effects` | 효과음의 중복, 동시 재생, 공간 단서와 청취 검증 | [스킬](../../fixtures/skills/sound-effects/SKILL.md) · [방법론](../../fixtures/methodologies/sound-effects/METHODOLOGY.md) |
| `character-modeling` | 체형·자세·표정·표면 대응·의상과 동작을 분리해 검수 | [스킬](../../fixtures/skills/character-modeling/SKILL.md) · [방법론](../../fixtures/methodologies/character-modeling/METHODOLOGY.md) |
| `illustration` | 일러스트의 원근·명암·시선과 최종 크롭 확인 | [스킬](../../fixtures/skills/illustration/SKILL.md) · [방법론](../../fixtures/methodologies/illustration/METHODOLOGY.md) |
| `concept-design` | 시안을 동일 조건에서 비교해 제작 명세로 정리 | [스킬](../../fixtures/skills/concept-design/SKILL.md) · [방법론](../../fixtures/methodologies/concept-design/METHODOLOGY.md) |
| `world-engine` | 도로 편집의 파급 범위, 스트리밍과 실제 보행 검증 | [스킬](../../fixtures/skills/world-engine/SKILL.md) · [방법론](../../fixtures/methodologies/world-engine/METHODOLOGY.md) |

생화학은 기초 개념과 공개 자료 해석으로 한정합니다. 음악과 효과음의 계산 연습에는 실제 음원이 필요 없습니다. 청취, 게임 실행과 기기별 성능은 별도 근거가 있어야 합니다.

## 연구 과제 진행하기

대화에서 질문과 독자, 사용할 근거의 범위를 알려주고 연구 보고서를 요청합니다. 새 연구는 백엔드가 `INVESTIGATE`로 기록합니다. 계획에서 통합본과 각 보조 자료의 담당자가 구분되는지 확인합니다. 연구 담당자는 배정된 범위 안에서 새 Markdown 또는 HTML 문서를 작성할 수 있습니다. 기존 결과물 검토는 읽기 전용이며 소프트웨어 요청을 개정해도 구현 의무는 유지됩니다.

검사기에서 체크리스트를 펼치면 현재 문서 경로와 함께 기록이 있는 경우 명세 작성 세대와 SHA-256 앞부분을 볼 수 있습니다. 접수 문서는 명세 작성이 확인되기 전에도 존재할 수 있습니다. 구현 안내서를 쓸 경로에 연구 문서가 있다면 새 이름을 사용합니다.

HTML과 Godot이 함께 있으면 HTML 보고서를 미리 보고, 검증할 `project.godot`을 선택합니다. 프로젝트가 여러 개면 대상을 직접 지정합니다. `WARN`과 `NOT_RUN`이 함께 표시되면 검사기에 네이티브 실행 결과가 없다는 뜻입니다. 실제 렌더러와 장면, 조작 결과를 별도로 기록합니다. 초안으로 표시된 보고서는 정식으로 접수되지 않은 상태입니다.

문헌 조사라면 해당 세션이 원격 검색을 사용할 수 있고 계획에도 검색이 허용되는지 확인합니다. 로컬 샌드박스의 제한과 원격 검색 권한은 별개입니다. 원문에 접근하지 못했다면 확인한 범위를 적고 주장을 좁힙니다. 링크 검사로 확인할 수 있는 것은 대상의 연결 여부까지입니다.

작성자에게 `research-synthesis`와 [연구 일지](../../fixtures/methodologies/research-synthesis/examples/research-log.md)를 사용하도록 요청합니다. 검토자에게 중요한 주장 하나를 독립적으로 대조하고 이견을 남겨 달라고 합니다. `related-concepts`로 가까운 사례, 다른 분야의 유사 사례, 결과는 비슷해도 원인이 다른 반례를 비교합니다. 예측이나 다음 시험이 달라지는 비교를 남깁니다. 원문을 확보할 수 있을지 불확실할 때도 독자가 읽을 초안 작성을 계획에 넣습니다.

원격 검색 후 출판물을 인용하고 반환된 `receiptId`와 `sources` 배열에서 해당 주소의 순번을 1부터 세어 기록합니다. 도구 이벤트에는 식별자와 각 URL 원문을 줄바꿈 없이 UTF-8로 처리한 SHA-256 값이 남습니다. 주소가 일치하는지는 해당 순번의 값과 대조합니다. 일치하는 주소가 없으면 순번을 적지 않습니다. 검토자에게는 이번 검토 대상 중 최근 성공한 연구 검색 최대 24건과 각 출처 수가 전달됩니다. 예전 검색은 이 범위에 없을 수 있습니다.

실제 사례는 [시험 연구 일지](BLACK_HOLE.md)에서 확인할 수 있습니다. 검사기에서 세션별 토큰 집계와 WORK 원장을 따로 표시합니다. 캐시 입력은 전체 입력에 포함됩니다. 비용을 비교하기 전에는 공급자 청구 내역과 대조하세요.

## 답변을 기다리는 작업 지정하기

대화 담당자에게 질문·승인·계획 검토 카드를 요청하면서 응답을 기다릴 체크리스트나 마일스톤을 지정하세요. 해당 항목에 필요한 답변이 모두 모이면 작업을 재개하고 다른 항목은 독립적으로 진행합니다. 반려나 수정 요청을 하면 대기를 유지합니다. 승인해도 호스트 실행 권한은 바뀌지 않습니다. 결정론적 모드에서는 `/desk-demo`로 유료 호출 없이 카드를 확인할 수 있습니다.

## Live OpenAI API 테스트 (수동 선택 실행)

```bash
OPENAI_API_KEY=sk-... corepack pnpm test:live
```

`OPENAI_API_KEY`가 없으면 모든 자동화 테스트는 `ScriptedTestProvider`와 로컬 모의 픽스처를 사용해 결정적으로 실행됩니다.
