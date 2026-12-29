---
name: add-strategy
description: 전략 실험실에 매매 전략을 추가, 삭제하거나 성적을 비교할 때 사용한다. "이런 조건으로 사고파는 전략 넣어줘", "전략 시험해줘" 같은 요청.
---
1. `docs/STRATEGIES.md`와 `js/strategies.js` 머리말을 읽는다. 쓸 수 있는 값과 비교는 `js/lab-core.js`의 `METRICS`, `OPS`에 있다.
2. 성적을 보기 전에 근거(why), 약점(weak), 모든 숫자를 정해 `js/strategies.js`에 객체 하나로 넣는다. `id`는 새로 짓는다. 삭제는 객체를 지운다.
3. 같은 정보를 보는 지표(Williams와 SMI 등)를 여러 개 겹쳐 근거가 많은 것처럼 쓰지 않는다.
4. 새 지표가 필요하면 `METRICS`와 `prepare`에 추가한다. i번째 값에 i 이후 봉을 쓰지 않는다. 매도 조건을 뒤집는 방법(`mirror`)도 정한다.
5. `node scripts/check.mjs`를 실행하고, 실험실의 "전체 기간 성적" 탭에서 비용 전·후, 거래 수, 95% 범위, 그냥 보유를 함께 보고한다.
6. 결과가 나빠도 숫자를 고쳐 맞추지 않는다. 좋으면 두 종목 모두에서 그런지, 지금까지 시험한 전략이 몇 개인지 말하고 `backtest-auditor`에게 확인을 맡긴다. 결과는 `docs/STRATEGIES.md`에 적는다.
