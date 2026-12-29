---
name: release-site
description: 검증이 끝난 변경을 커밋하고 GitHub Pages에 배포할 때 사용한다. 사용자가 배포나 푸시를 요청했을 때만 사용한다.
---

# 배포
1. `git status`와 `git diff --stat`으로 의도한 파일만 바뀌었는지 본다. `.ml-cache/`는 올리지 않는다.
2. `node scripts/check.mjs`와 `$verify-site`를 통과했는지 확인한다.
3. 토큰, 이메일, 개인 경로가 들어갔는지 검색한다.
4. 바뀐 이유가 드러나는 한국어 메시지로 커밋하고 main에 푸시한다. 강제 푸시는 하지 않는다.
5. 1~2분 뒤 https://elonis33.github.io/nasdaq-chart-v2/ 를 열어 바뀐 내용이 보이는지 확인한다. JS가 이전 것으로 보이면 강력 새로고침(Ctrl+F5)을 안내한다.
6. 문제가 있으면 `git revert <커밋>` 후 푸시해 되돌린다.
