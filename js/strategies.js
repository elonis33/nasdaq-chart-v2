'use strict';
// 기본 전략 목록. 전략 하나 = 객체 하나다. 추가하려면 객체를 더 넣고, 없애려면 지우면 된다. 다른 파일은 고칠 필요가 없다.
//   entry: 모두 만족하면 진입 / exit: 하나라도 만족하면 청산. 조건은 [값, 비교, 숫자 또는 다른 값]이고 매수 기준으로 적는다(매도는 자동으로 뒤집는다).
//   값과 비교의 종류는 js/lab-core.js의 METRICS, OPS에 있다. stopAtr·targetAtr는 진입 때 ATR(평균 봉 크기)의 배수이고 targetAtr 0은 익절 없음이다.
// 조건 숫자는 2026-12-29에 성적을 보기 전에 정했다. 성적을 보고 숫자를 바꾸면 과거에만 맞는 전략이 되므로, 바꿀 때는 새 전략으로 추가한다.
(typeof window === 'undefined' ? globalThis : window).STRATEGIES = [
  {
    id: 'trend-pullback', name: '추세 눌림목', tf: 10, direction: 'both',
    entry: [['ema100', '>', 'ema200'], ['close', '>', 'ema200'], ['wr1', 'up', -80]], exit: [['wr1', 'down', -20], ['ema100', '<', 'ema200']], stopAtr: 3, targetAtr: 0, maxBars: 144,
    idea: '오르는 흐름에서 잠깐 밀렸다가 다시 고개를 들 때 삽니다.',
    why: '추세 중의 하락은 새로운 매도보다 차익 실현인 경우가 많다고 봅니다. EMA로 큰 방향을, Williams %R로 단기 눌림을 봐서 서로 다른 정보를 씁니다. 떨어지는 중이 아니라 과매도에서 벗어나는 순간에 들어갑니다.',
    weak: '추세가 끝나는 첫 하락도 똑같이 눌림목으로 보입니다.',
  },
  {
    id: 'range-reversal', name: '횡보장 되돌림', tf: 10, direction: 'both',
    entry: [['gapAbs', '<', 2], ['smiSum', 'up', -120]], exit: [['smiSum', '>', 0]], stopAtr: 3, targetAtr: 0, maxBars: 144,
    idea: '방향이 없는 장에서 한쪽으로 지나치게 밀리면 가운데로 돌아오는 것을 노립니다.',
    why: '과매도 신호는 강한 추세에서 계속 틀립니다. 그래서 EMA 100과 200이 붙어 있어 추세가 약할 때만 SMI 합산을 믿습니다. 목표도 반대쪽 끝이 아니라 중간까지만 잡습니다.',
    weak: '횡보가 끝나고 추세가 시작되는 순간에 반대로 들어가 크게 잃을 수 있습니다.',
  },
  {
    id: 'trend-birth', name: '추세 전환 + 체결 확인', tf: 20, direction: 'both',
    entry: [['gap', 'up', 0], ['close', '>', 'ema50'], ['cvd', '>', 0]], exit: [['close', 'down', 'ema100']], stopAtr: 4, targetAtr: 0, maxBars: 360,
    idea: 'EMA 100이 200을 넘고, 실제로 시장가 매수가 더 많을 때만 따라갑니다.',
    why: '이동평균 교차는 가격만 보므로 거짓 신호가 많습니다. 체결 델타는 가격과 다른 자료라서 교차를 따로 확인해 줍니다. 자주 틀려도 큰 추세 몇 번으로 버는 방식이라 익절 없이 길게 둡니다.',
    weak: '교차는 늦게 나옵니다. 횡보장에서는 작은 손실이 여러 번 쌓입니다.',
  },
  {
    id: 'strong-stays-strong', name: '강한 흐름 지속', tf: 20, direction: 'both',
    entry: [['smi2', 'up', 40], ['smi1', '>', 'smi2']], exit: [['smi1', 'down', 'smi2']], stopAtr: 3, targetAtr: 0, maxBars: 216,
    idea: 'SMI가 높아지는 것을 과매수가 아니라 힘으로 보고 따라갑니다.',
    why: '큰 자금은 나눠서 사기 때문에 강한 움직임이 이어질 수 있습니다. 짧은 SMI가 긴 SMI보다 위에 있으면 힘이 아직 커지는 중으로 봅니다. 횡보장 되돌림과 정반대 가설이라 시장이 어느 쪽인지 비교할 수 있습니다.',
    weak: '이미 많이 오른 뒤에 들어가므로 꼭대기에서 살 수 있습니다.',
  },
  {
    id: 'absorption', name: '매도 흡수 반등', tf: 5, direction: 'both',
    entry: [['absorb', '>', 0], ['wr1', '<', -70], ['mfi', '<', 50]], exit: [['wr1', '>', -40]], stopAtr: 2, targetAtr: 4, maxBars: 144,
    idea: '저점 근처에서 시장가 매도가 쏟아지는데도 가격이 버티면 삽니다.',
    why: '많이 파는데 안 떨어진다면 누군가 지정가로 받아 주고 있다는 뜻일 수 있습니다. 파는 힘이 다하면 반등하기 쉽다고 봅니다. 손절 2, 익절 4로 두어 절반 넘게 틀려도 버틸 수 있게 했습니다.',
    weak: '받아 주던 물량이 사라지면 급락합니다. 5분봉이라 움직임에 비해 수수료 부담이 큽니다.',
  },
];
