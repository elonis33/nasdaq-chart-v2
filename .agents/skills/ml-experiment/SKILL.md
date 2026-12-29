---
name: ml-experiment
description: 구간 예측 모델이나 백테스트를 실험, 개선, 재학습, 평가할 때 사용한다. 화면 배치만 고칠 때는 사용하지 않는다.
---

# 예측 모델 실험
먼저 `docs/ML_ROADMAP.md`를 읽는다. 현재 결론은 "방향 예측력은 확인되지 않았고, 움직임의 폭은 예측된다"이다.

## 새 실험
1. `docs/ML_ROADMAP.md`의 실험 기록에 가설, 지표, 합격 기준, 사용할 기간을 **실행 전에** 적는다.
2. `scripts/experiments/<이름>.mjs`로 따로 만든다. `scripts/experiments/volatility.mjs`가 본보기다. `build()`, `FOLDS`, `HOLDOUT`을 가져다 쓴다.
3. 1분 안에 끝나는 작은 실험부터 한다. 기준선(상승 비율만, 최근 변동성만)과 반드시 비교한다.
4. 결과를 성공이든 실패든 기록한다.
5. 합격하면 `backtest-auditor`에게 독립 검증을 맡긴다. "채택"이 나온 뒤에만 본 파이프라인에 넣는다.

## 기간 규칙
- 2026-02~09: 선택용. 2026-10~12: **이미 본 기간**이라 새 모델의 최종 시험으로 쓸 수 없다.
- 새 최종 시험은 2027-01 이후 자료로 한다. 시험 기간은 모델을 확정한 뒤 한 번만 본다.

## 재학습
1. `$update-market-data`로 자료를 갱신한다.
2. `scripts/train.mjs`의 `FOLDS` 길이를 새 달까지 늘리고 `HOLDOUT`을 새 시험 시작 달로 옮긴다. `js/predict.js`와 `pages/predict.html`에 글자로 적힌 기간(2~9월, 10~12월)도 고친다.
3. 특징을 바꿨으면 `js/ml-core.js`의 `FEATURE_VERSION`을 올린다.
4. `node scripts/train.mjs fit` (12스레드 PC에서 약 10분, 메모리 약 2GB) → `node --max-old-space-size=6000 scripts/report.mjs` → `node scripts/check.mjs`.
   한 건만 시험할 때: `node scripts/train.mjs fit 12,1` (달 번호, 예측 시간 번호).

## 지킬 것
- 무작위 분할 금지. 학습 라벨이 끝나는 시각이 시험 시작보다 앞서야 한다.
- 화면 추론은 `Float32Array` 특징을 쓴다. 트리 기준값은 반올림하지 않는다(화면과 학습 결과가 달라진 적이 있다).
- 구분력(AUC)은 달마다 따로 재서 평균한다. 달을 섞으면 상승 비율 변화 때문에 왜곡된다.
- AUC가 0.55를 넘거나 백테스트가 갑자기 좋아지면 누출부터 찾는다.
