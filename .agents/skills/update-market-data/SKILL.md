---
name: update-market-data
description: 바이낸스 QQQUSDT·SPYUSDT 저장 봉 데이터를 최신으로 갱신할 때 사용한다. 화면 수정이나 모델 재학습에는 사용하지 않는다.
---

# 데이터 갱신
1. `node scripts/update-data.mjs --dry`로 몇 봉이 늘어나는지 확인한다.
2. 오류가 없으면 `node scripts/update-data.mjs`를 실행한다. `js/hub.js`의 `DATA_VERSION`은 자동으로 바뀐다.
3. `node scripts/check.mjs`가 모두 통과하는지 본다.
4. 바뀐 파일은 `data/QQQUSDT.json.gz`, `data/SPYUSDT.json.gz`, `js/hub.js` 세 개여야 한다.

- 한 달에 한 번이면 충분하다. 그 사이 봉은 브라우저가 직접 받는다. 커밋마다 약 1.5MB가 저장소에 쌓이므로 매일 하지 않는다.
- HTTP 429/418: 15분 이상 기다린다. 반복 실행하지 않는다. HTTP 451: 접속 지역이 막힌 것이다(해외 서버에서 돌리는 GitHub Actions 포함).
- "저장된 마지막 봉과 거래소 값이 다릅니다": 덮어쓰지 말고 사용자에게 알린다.
- 데이터만 갱신해도 기존 모델은 그대로 동작한다. 재학습은 `$ml-experiment`를 따른다.
