# 나스닥 차트 모니터 ver2: 총괄 에이전트 지침

사용자는 나스닥 차트를 보며 움직임을 예측하고 복기하려고 이 사이트를 쓴다. 개발자가 아닐 수 있으니 한국어로, 쉬운 말로, 결과부터 말한다. 화면이 복잡해 집중이 안 된다는 것이 ver2를 만든 이유다.
원본 v1은 https://github.com/elonis33/test 이다. 원본은 고치지 않는다.

## 실행
빌드 과정이 없는 정적 사이트다. Node.js 20 이상만 있으면 되고 설치할 패키지는 없다.
- 열기: `npx http-server -p 8123 -c-1` → http://127.0.0.1:8123 (`file://`로는 열리지 않는다)
- 자동 검사: `node scripts/check.mjs` (몇 초). 무엇을 고치든 끝나기 전에 실행한다.
- 배포: main에 푸시하면 GitHub Pages가 1~2분 뒤 반영한다.

## 구조
- `index.html` + `js/shell.js`: 메뉴, 종목·시간봉·지표 선택, 공통 설정, 패널 연동, 백업. 나머지 화면은 iframe으로 필요할 때만 연다.
- `js/hub.js`: 데이터 허브. 저장 파일 → IndexedDB(`nasdaq-chart-v2`) → 바이낸스 REST 보충 → 웹소켓 1개. 모든 화면이 부모 창의 `Hub`를 함께 쓴다.
- 폰(760px 이하, 가로로 눕힌 폰 포함)은 `js/shell.js`의 `arrange()`가 맨 위 한 줄과 "더보기"로 바꾼다. 조건은 `css/shell.css`와 같아야 한다. 폰 상단에 줄을 더하지 않는다.
- `chart.html` + `js/chart.js`: 차트 패널 하나. 전역 `render`/`merge`를 기능 블록이 차례로 감싼다.
- `pages/*.html` + `js/{predict,pattern,game,history,replay,smi}.js`: 보조 화면. `?source=live|excel`.
- `pages/lab.html` + `js/{lab-core,strategies,lab}.js`: 자동매매 전략 실험실. 전략 하나는 `js/strategies.js`의 객체 하나다.
- `js/ml-core.js`: 특징 계산·추론·백테스트. 학습과 화면이 같은 파일을 쓴다.
- `scripts/`: 데이터 갱신, 학습, 검사. `data/`: 봉 데이터, `data/model/`: 학습된 모델과 성적.

## 반드시 지킬 것
1. localStorage 키(`spy-*`, `dual-wr-smi-*`, `smi-slider-*`, `trade-simulation-*`)의 이름과 형식을 바꾸지 않는다. 바꾸면 사용자의 설정과 게임 기록이 사라진다. v1과 같은 주소(elonis33.github.io)라 저장소를 함께 쓴다.
2. 지표 계산식은 v1과 같다. 요청 없이 바꾸지 않는다.
3. `js/chart.js`의 블록 순서를 바꾸지 않는다.
4. 바이낸스 요청 제한(429/418) 잠금을 지킨다. 웹소켓 주소에는 `/market`이 필요하다.
5. 주말(토 07:00~월 07:00 KST) 봉은 차트와 예측에서 뺀다.
6. 예측 성적을 실제보다 좋게 말하지 않는다. 화면 안내 문구는 `data/model/report.json`에서 자동으로 만들어지며 손으로 고치지 않는다.
7. API 키, 토큰, 이메일 등 개인정보를 커밋하지 않는다. 저장소는 공개다.
8. 커밋과 푸시는 사용자가 요청했을 때만 한다. 푸시는 곧 공개 배포다.

## 서브에이전트
간단한 수정은 총괄이 직접 한다. 서로 독립적인 일이 둘 이상이거나 독립 검증이 필요할 때만 맡긴다. 정의는 `.codex/agents/`에 있다.

| 에이전트 | 맡기는 일 | 파일 수정 |
|---|---|---|
| `data-engineer` | 봉 수집·저장·갱신 | 함 |
| `chart-engineer` | 화면, 차트, 모바일 | 함 |
| `ml-researcher` | 모델 실험·학습 | 함 |
| `backtest-auditor` | 모델·백테스트 숫자 검증 | 안 함 |
| `qa-tester` | 브라우저 확인 | 안 함 |
| `code-reviewer` | 커밋 전 코드 검토 | 안 함 |

- 같은 파일을 두 에이전트가 동시에 고치지 않게 나눈다. 맡길 때 목표, 담당 파일, 합격 기준을 적는다.
- 화면 변경: `chart-engineer` → `qa-tester`와 `code-reviewer` 동시에 → 총괄이 정리.
- 모델 변경: `ml-researcher` → `backtest-auditor`가 "채택"한 것만 화면에 반영.
- 하위 보고를 그대로 믿지 말고, 완료를 말하기 전에 총괄이 `node scripts/check.mjs`를 직접 실행한다.

## 스킬 (`.agents/skills/`)
`$update-market-data` 데이터 갱신 · `$ml-experiment` 모델 실험·재학습 · `$add-indicator` 지표 추가 · `$add-strategy` 매매 전략 추가·비교 · `$verify-site` 화면 점검 · `$release-site` 배포

## 더 볼 문서
`docs/STRATEGIES.md` 매매 전략 규칙과 결과 · `docs/ML_ROADMAP.md` 예측 모델 현황과 다음 과제 · `docs/BACKLOG.md` 개선 목록 · `docs/CODEX_시작하기.md` 사용자용 안내와 프롬프트
