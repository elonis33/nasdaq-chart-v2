# 나스닥 차트 모니터 ver2: 작업 인계 문서

원본(v1, Codex 제작): https://github.com/elonis33/test · 원본은 고치지 않는다. 사용자와는 한국어로 대화한다.
빌드 과정이 없는 정적 사이트다. 파일을 고치면 바로 반영된다. `file://`로는 열리지 않으므로 `npx http-server -p 8123 -c-1`로 띄워 확인한다.

## 구조
- `index.html` + `js/shell.js`: 메뉴, 종목·시간봉·지표 선택, 공통 설정, 패널 연동, 백업. 나머지 화면은 iframe으로 필요할 때만 연다.
- `js/hub.js`: 데이터 허브. 저장 파일 → IndexedDB(`nasdaq-chart-v2`) → 바이낸스 REST 보충 → 웹소켓 1개. 모든 화면이 부모 창의 `Hub`를 함께 쓴다.
- `chart.html` + `js/chart.js`: 차트 패널 하나. 전역 `render`/`merge`를 기능 블록이 차례로 감싸므로 **블록 순서를 바꾸지 않는다**. 지표 계산식은 v1과 같다(50개 열 표본 비교에서 전부 일치).
- `pages/*.html` + `js/{predict,pattern,game,history,replay,smi}.js`: 보조 화면. `?source=live|excel`.
- `data/*.json.gz`: 압축 봉 데이터. `node scripts/pack-data.mjs <v1 저장소 경로>`로 만든다.

## 지킬 것
- localStorage 키(`spy-*`, `dual-wr-smi-*`, `smi-slider-*`, `trade-simulation-*`)는 v1과 같다. 이름을 바꾸면 사용자의 설정과 게임 기록이 사라진다.
- 바이낸스 429/418 잠금 키 `dual-wr-smi-binance-backoff`를 지킨다. 웹소켓 주소에는 `/market`이 필요하다.
- 주말(토 07:00~월 07:00 KST) 봉은 차트와 예측에서 제외한다.

## 예측 모델
- `js/ml-core.js`: 특징 계산·추론·백테스트(학습과 화면이 공유). 특징을 바꾸면 `FEATURE_VERSION`을 올리고 다시 학습한다.
- `scripts/learners.mjs`(알고리즘), `scripts/train.mjs fit`(달×예측 시간별 학습, 몇 분, 결과는 `.ml-cache/`), `scripts/report.mjs`(보정·선택·시험 → `data/model/`).
- 매달 그 이전 자료로만 학습(walk-forward)한다. 2026-02~09로 모델을 고르고 2026-10~12는 최종 시험이다. **최종 시험 결과를 보고 모델을 다시 고르면 그 숫자는 더 이상 믿을 수 없다.** 다시 고를 때는 이후 새 달을 시험 기간으로 쓴다.
- 데이터를 새로 받으면 `pack-data` → `hub.js`의 `DATA_VERSION` 변경 → `train.mjs`의 `FOLDS`에 달 추가 → 재학습.

### 2026-12-29 학습 결과
- 알고리즘 11종과 조합 3종 비교. 최종 시험(10~12월) 구분력(AUC) 95% 범위가 모든 예측 시간에서 0.5를 포함한다: 방향 예측력이 확인되지 않았다.
- 비용 0.14%(왕복)를 빼면 거래가 있었던 모든 백테스트가 손실이다. 화면의 안내 문구는 이 결과에서 자동으로 만들어진다. 좋게 보이도록 고치지 않는다.
- 다음에 해볼 만한 것: 방향 대신 움직임의 크기(변동성) 예측, 거래량·체결 델타 특징(바이낸스 자료에만 있음), 더 긴 기간의 자료.
