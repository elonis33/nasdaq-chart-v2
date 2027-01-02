'use strict';
// 게임 기록 백업 알림.
// 마지막 백업 뒤 게임을 10개 더 했거나 백업한 지 30일이 지나면 게임·기록 화면 위에 조용한 안내를 띄운다.
// 기존 저장 키(trade-simulation-* 등)는 그대로 두고, 알림 상태만 새 키(nasdaq-v3-backup-reminder)에 적는다.
window.BackupReminder = (() => {
  const KEY = 'nasdaq-v3-backup-reminder',
    HISTORIES = ['trade-simulation-v1-history', 'trade-simulation-excel-v2-history'],
    MANY_GAMES = 10,
    MANY_DAYS = 30,
    DAY = 86400000,
    SNOOZE_DAYS = 7,
    SNOOZE_GAMES = 5,
    BACKUP_KEY = /^(spy-(?!history-incomplete)|dual-wr-smi-(?!binance-backoff)|smi-slider-|trade-simulation-|nq2-)/,
    mounted = new Set();

  const now = () => Date.now();
  const emptyState = () => ({ v: 1, lastBackupAt: null, snoozedAt: null, snoozedGames: 0 });

  function readState() {
    try {
      const value = JSON.parse(localStorage.getItem(KEY) || 'null');
      return value && typeof value === 'object' ? { ...emptyState(), ...value } : emptyState();
    } catch {
      return emptyState();
    }
  }
  function writeState(state) {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {}
    return state;
  }
  // 게임 기록 한 건을 '언제 끝났는지'로 본다. 아주 오래된 기록에는 completedAt이 없을 수 있다.
  function recordTime(record) {
    for (const field of ['completedAt', 'startedAt', 'start']) {
      const value = record?.[field];
      if (value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))) return Number(value);
    }
    return null;
  }
  function histories() {
    const records = [];
    for (const key of HISTORIES) {
      try {
        const rows = JSON.parse(localStorage.getItem(key) || '[]');
        if (Array.isArray(rows)) for (const record of rows) if (record && typeof record === 'object') records.push(record);
      } catch {}
    }
    return records;
  }
  function status() {
    const saved = readState(),
      records = histories(),
      times = records.map(recordTime).filter(Number.isFinite).sort((a, b) => a - b),
      lastBackupAt = Number.isFinite(saved.lastBackupAt) ? Number(saved.lastBackupAt) : null,
      // 아직 한 번도 백업하지 않았으면 가장 오래된 기록이 생긴 때부터 센다.
      anchor = lastBackupAt ?? (times.length ? times[0] : null),
      games = lastBackupAt === null ? records.length : records.filter((r) => (recordTime(r) ?? 0) > lastBackupAt).length,
      days = anchor === null ? 0 : Math.max(0, (now() - anchor) / DAY),
      gamesDue = records.length > 0 && games >= MANY_GAMES,
      daysDue = records.length > 0 && days >= MANY_DAYS,
      due = gamesDue || daysDue,
      snoozed =
        Number.isFinite(saved.snoozedAt) &&
        now() - Number(saved.snoozedAt) < SNOOZE_DAYS * DAY &&
        games < Number(saved.snoozedGames || 0) + SNOOZE_GAMES;
    return { lastBackupAt, records: records.length, games, days, gamesDue, daysDue, due, show: due && !snoozed };
  }
  function message(state = status()) {
    const parts = [];
    if (state.gamesDue)
      parts.push(
        state.lastBackupAt === null
          ? `게임 기록 ${state.records}개가 아직 백업되지 않았습니다.`
          : `마지막 백업 뒤 게임 기록 ${state.games}개가 쌓였습니다.`,
      );
    if (state.daysDue)
      parts.push(
        state.lastBackupAt === null
          ? `기록을 시작한 지 ${Math.floor(state.days)}일이 지났습니다.`
          : `마지막 백업 뒤 ${Math.floor(state.days)}일이 지났습니다.`,
      );
    return parts.join(' ');
  }
  function isBackupKey(key) {
    return BACKUP_KEY.test(key);
  }
  function backupPayload() {
    const settings = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (isBackupKey(key)) settings[key] = localStorage.getItem(key);
    }
    return { format: 'nasdaq-chart-backup', version: 2, settings };
  }
  function markBackedUp(when = now()) {
    const state = readState();
    state.v = 1;
    state.lastBackupAt = when;
    state.snoozedAt = null;
    state.snoozedGames = 0;
    writeState(state);
    refresh();
    return state;
  }
  function snooze() {
    const current = status(),
      state = readState();
    state.v = 1;
    state.snoozedAt = now();
    state.snoozedGames = current.games;
    writeState(state);
    refresh();
    return state;
  }
  function downloadBackup() {
    const blob = new Blob([JSON.stringify(backupPayload(), null, 1)], { type: 'application/json;charset=utf-8' }),
      url = URL.createObjectURL(blob),
      a = document.createElement('a');
    a.href = url;
    a.download = '차트-백업-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    markBackedUp();
    return true;
  }
  const pad = (n) => String(n).padStart(2, '0');
  function stamp(t) {
    const d = new Date(t + 9 * 3600000);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  }
  function describe(state = status()) {
    if (!state.records) return '저장된 게임 기록이 아직 없습니다.';
    const last = state.lastBackupAt === null ? '백업한 적 없음' : `마지막 백업 ${stamp(state.lastBackupAt)}`,
      after = state.lastBackupAt === null ? `게임 기록 ${state.records}개` : `그 뒤 게임 ${state.games}개`;
    return `${last} · ${after}${state.due ? ' · 백업할 때가 되었습니다.' : ''}`;
  }
  function paint(el, state) {
    if (!el) return;
    if (!state.show || el.dataset.suppressed === '1') {
      if (!el.hidden) {
        el.hidden = true;
        el.replaceChildren();
        el.dataset.sig = '';
      }
      return;
    }
    const sig = [state.records, state.games, Math.floor(state.days), state.lastBackupAt ?? ''].join('|');
    el.hidden = false;
    if (el.dataset.sig === sig && el.childElementCount) return;
    el.dataset.sig = sig;
    const text = document.createElement('div'),
      title = document.createElement('b'),
      body = document.createElement('span'),
      actions = document.createElement('div'),
      backup = document.createElement('button'),
      later = document.createElement('button');
    text.className = 'backup-notice-text';
    title.textContent = '게임 기록 백업';
    body.textContent = message(state) + ' 백업 파일로 저장해 두면 다른 기기에서도 이어서 볼 수 있습니다.';
    text.append(title, body);
    actions.className = 'backup-notice-actions';
    backup.type = 'button';
    backup.className = 'backup-now';
    backup.textContent = '지금 백업';
    backup.addEventListener('click', () => downloadBackup());
    later.type = 'button';
    later.textContent = '나중에';
    later.addEventListener('click', () => snooze());
    actions.append(backup, later);
    el.replaceChildren(text, actions);
  }
  function refresh() {
    const state = status();
    for (const el of mounted) paint(el, state);
    for (const el of document.querySelectorAll('[data-backup-status]')) {
      el.textContent = describe(state);
      el.dataset.due = state.due ? '1' : '';
    }
    return state;
  }
  function banner(el) {
    if (!el) return () => {};
    mounted.add(el);
    refresh();
    return () => mounted.delete(el);
  }

  addEventListener('storage', (e) => {
    if (!e.key || e.key === KEY || HISTORIES.includes(e.key)) refresh();
  });
  addEventListener('focus', () => refresh());

  return { KEY, HISTORIES, status, message, describe, isBackupKey, backupPayload, markBackedUp, snooze, downloadBackup, refresh, banner };
})();
