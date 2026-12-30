(() => {
  'use strict';

  const STORAGE_SETTINGS_KEY = 'habit_tracker_settings_v1';
  const STORAGE_STATE_KEY = 'habit_tracker_state_cache_v1';
  const DEFAULT_DAYS = 30;
  const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'];

  const els = {
    todayLabel: document.getElementById('today-label'),
    summaryPill: document.getElementById('summary-pill'),
    syncDot: document.getElementById('sync-dot'),
    refreshBtn: document.getElementById('refresh-btn'),
    settingsBtn: document.getElementById('settings-btn'),
    goalTitle: document.getElementById('goal-title'),
    goalText: document.getElementById('goal-text'),
    emptyState: document.getElementById('empty-state'),
    emptyOpenSettings: document.getElementById('empty-open-settings'),
    habitsList: document.getElementById('habits-list'),
    settingsModal: document.getElementById('settings-modal'),
    modalCloseBtn: document.getElementById('modal-close-btn'),
    settingsForm: document.getElementById('settings-form'),
    inputGasUrl: document.getElementById('input-gas-url'),
    inputApiToken: document.getElementById('input-api-token'),
    toggleTokenBtn: document.getElementById('toggle-token-btn'),
    settingsStatus: document.getElementById('settings-status'),
    testConnBtn: document.getElementById('test-conn-btn'),
    saveSettingsBtn: document.getElementById('save-settings-btn'),
    toast: document.getElementById('toast'),
  };

  let settings = loadSettings();
  let lastSyncedState = loadCachedState();
  let pendingQueue = [];
  let isFlushing = false;
  let toastTimer = null;
  let nextJobSeq = 1;

  function init() {
    registerServiceWorker();
    bindEvents();

    if (lastSyncedState) {
      render();
    } else {
      els.todayLabel.textContent = formatShortDateJa(getLocalTodayYmd());
    }

    if (!isConfigured(settings)) {
      showEmptyState(true);
      openSettingsModal();
    } else {
      showEmptyState(false);
      fetchState({ silent: Boolean(lastSyncedState) });
    }
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Service Worker未対応・ローカルfile://環境では無視
      });
    }
  }

  function bindEvents() {
    els.refreshBtn.addEventListener('click', () => {
      if (!isConfigured(settings)) {
        openSettingsModal();
        return;
      }
      fetchState({ silent: false });
    });

    els.settingsBtn.addEventListener('click', openSettingsModal);
    els.emptyOpenSettings.addEventListener('click', openSettingsModal);
    els.modalCloseBtn.addEventListener('click', closeSettingsModal);

    els.settingsModal.addEventListener('click', (e) => {
      if (e.target === els.settingsModal) {
        closeSettingsModal();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !els.settingsModal.classList.contains('hidden')) {
        closeSettingsModal();
      }
    });

    els.toggleTokenBtn.addEventListener('click', () => {
      const isHidden = els.inputApiToken.type === 'password';
      els.inputApiToken.type = isHidden ? 'text' : 'password';
      els.toggleTokenBtn.textContent = isHidden ? '隠す' : '表示';
    });

    els.testConnBtn.addEventListener('click', handleTestConnection);
    els.settingsForm.addEventListener('submit', handleSaveSettings);

    // 習慣リスト内のクリックをイベント委譲で処理
    els.habitsList.addEventListener('click', (e) => {
      const todayBtn = e.target.closest('.today-btn');
      if (todayBtn) {
        const habitId = todayBtn.dataset.habitId;
        const date = todayBtn.dataset.date;
        if (habitId && date) {
          handleToggleHabitDate(habitId, date, false);
        }
        return;
      }

      const hmCell = e.target.closest('.hm-cell');
      if (hmCell) {
        const habitId = hmCell.dataset.habitId;
        const date = hmCell.dataset.date;
        const isToday = hmCell.dataset.isToday === '1';
        if (habitId && date) {
          handleToggleHabitDate(habitId, date, !isToday);
        }
      }
    });

    // アプリ復帰時にバックグラウンド再同期
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && isConfigured(settings) && pendingQueue.length === 0) {
        fetchState({ silent: true });
      }
    });
  }

  /* =========================================================
   * 設定モーダル・localStorage
   * ========================================================= */

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
      if (!raw) return { gasUrl: '', apiToken: '' };
      const parsed = JSON.parse(raw);
      return {
        gasUrl: String(parsed.gasUrl || '').trim(),
        apiToken: String(parsed.apiToken || '').trim(),
      };
    } catch (_e) {
      return { gasUrl: '', apiToken: '' };
    }
  }

  function saveSettingsToStorage(next) {
    settings = {
      gasUrl: String(next.gasUrl || '').trim(),
      apiToken: String(next.apiToken || '').trim(),
    };
    localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
  }

  function loadCachedState() {
    try {
      const raw = localStorage.getItem(STORAGE_STATE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.ok && Array.isArray(parsed.habits) ? parsed : null;
    } catch (_e) {
      return null;
    }
  }

  function saveCachedState(state) {
    try {
      localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify(state));
    } catch (_e) {
      // 容量超過時は無視
    }
  }

  function isConfigured(cfg) {
    return Boolean(cfg && cfg.gasUrl && cfg.apiToken);
  }

  function openSettingsModal() {
    els.inputGasUrl.value = settings.gasUrl || '';
    els.inputApiToken.value = settings.apiToken || '';
    els.inputApiToken.type = 'password';
    els.toggleTokenBtn.textContent = '表示';
    setSettingsStatus('', '');
    els.settingsModal.classList.remove('hidden');
  }

  function closeSettingsModal() {
    els.settingsModal.classList.add('hidden');
  }

  function setSettingsStatus(msg, type) {
    els.settingsStatus.textContent = msg;
    els.settingsStatus.classList.remove('is-ok', 'is-err');
    if (type === 'ok') els.settingsStatus.classList.add('is-ok');
    if (type === 'err') els.settingsStatus.classList.add('is-err');
  }

  function readFormSettings() {
    return {
      gasUrl: els.inputGasUrl.value.trim(),
      apiToken: els.inputApiToken.value.trim(),
    };
  }

  async function handleTestConnection() {
    const candidate = readFormSettings();
    if (!candidate.gasUrl || !candidate.apiToken) {
      setSettingsStatus('URL と API_TOKEN を入力してください。', 'err');
      return;
    }
    els.testConnBtn.disabled = true;
    setSettingsStatus('接続確認中...', '');
    try {
      const data = await requestState(candidate, DEFAULT_DAYS);
      const count = Array.isArray(data.habits) ? data.habits.length : 0;
      setSettingsStatus(`接続成功（習慣 ${count} 件を取得）`, 'ok');
    } catch (err) {
      setSettingsStatus(`接続失敗: ${err.message}`, 'err');
    } finally {
      els.testConnBtn.disabled = false;
    }
  }

  async function handleSaveSettings(e) {
    e.preventDefault();
    const candidate = readFormSettings();
    if (!candidate.gasUrl || !candidate.apiToken) {
      setSettingsStatus('URL と API_TOKEN を入力してください。', 'err');
      return;
    }

    els.saveSettingsBtn.disabled = true;
    setSettingsStatus('保存して同期中...', '');
    try {
      const data = await requestState(candidate, DEFAULT_DAYS);
      saveSettingsToStorage(candidate);
      lastSyncedState = data;
      pendingQueue = [];
      saveCachedState(data);
      showEmptyState(false);
      render();
      setSyncDot('synced');
      closeSettingsModal();
      showToast('設定を保存し同期しました', false);
    } catch (err) {
      setSettingsStatus(`同期失敗: ${err.message}`, 'err');
    } finally {
      els.saveSettingsBtn.disabled = false;
    }
  }

  /* =========================================================
   * GAS API 通信
   * ========================================================= */

  async function requestState(cfg, days) {
    const url = new URL(cfg.gasUrl);
    url.searchParams.set('action', 'state');
    url.searchParams.set('days', String(days));
    url.searchParams.set('token', cfg.apiToken);
    url.searchParams.set('_ts', String(Date.now()));

    const res = await fetch(url.toString(), {
      method: 'GET',
      redirect: 'follow',
      cache: 'no-store',
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const data = await res.json();
    if (!data || !data.ok) {
      throw new Error((data && (data.message || data.error)) || 'APIエラー');
    }
    return data;
  }

  async function postSetHabit(cfg, job) {
    const payload = {
      action: 'set',
      token: cfg.apiToken,
      habitId: job.habitId,
      date: job.date,
      done: job.done,
      days: DEFAULT_DAYS,
    };

    // CORSプリフライト回避のため text/plain;charset=utf-8 でJSON文字列を送信
    const res = await fetch(cfg.gasUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(payload),
      redirect: 'follow',
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const data = await res.json();
    if (!data || !data.ok) {
      throw new Error((data && (data.message || data.error)) || '更新エラー');
    }
    return data;
  }

  async function fetchState({ silent }) {
    setSyncDot('syncing');
    try {
      const data = await requestState(settings, DEFAULT_DAYS);
      lastSyncedState = data;
      saveCachedState(data);
      showEmptyState(false);
      render();
      setSyncDot(pendingQueue.length > 0 ? 'syncing' : 'synced');
      if (!silent) {
        showToast('最新状態に更新しました', false);
      }
    } catch (err) {
      setSyncDot('error');
      if (!silent || !lastSyncedState) {
        showToast(`取得失敗: ${err.message}`, true);
      }
    }
  }

  /* =========================================================
   * 楽観的UI・直列送信キュー・ロールバック
   * ========================================================= */

  function handleToggleHabitDate(habitId, date, isPastDate) {
    const displayState = computeDisplayState();
    if (!displayState) return;

    const habit = displayState.habits.find((h) => h.id === habitId);
    if (!habit) return;

    const entry = (habit.history || []).find((item) => item.date === date);
    const currentDone = entry ? Boolean(entry.done) : date === displayState.today ? Boolean(habit.todayDone) : false;
    const nextDone = !currentDone;

    // 同一 (habitId, date) の未送信ジョブが先頭以外にあれば最新意図でまとめる
    const newJob = {
      seq: nextJobSeq++,
      habitId,
      habitName: habit.name,
      date,
      done: nextDone,
      isPastDate,
    };
    pendingQueue.push(newJob);

    // 楽観的UIで即時反映
    render();
    setSyncDot('syncing');

    // 過去日修正（および今日の操作）を明確にトースト表示して誤タップに気づけるようにする
    const statusWord = nextDone ? '完了' : '未完了';
    const dateShort = formatMonthDay(date);
    if (isPastDate) {
      showToast(`${dateShort} ${habit.name} → ${statusWord}`, false);
    } else {
      showToast(`今日(${dateShort}) ${habit.name} → ${statusWord}`, false);
    }

    flushQueue();
  }

  async function flushQueue() {
    if (isFlushing) return;
    isFlushing = true;

    try {
      while (pendingQueue.length > 0) {
        const job = pendingQueue[0];
        setSyncDot('syncing');

        try {
          const serverState = await postSetHabit(settings, job);
          // 先頭ジョブ確定 → サーバー最新状態をベースに更新
          pendingQueue.shift();
          lastSyncedState = serverState;
          saveCachedState(serverState);
          render();
        } catch (err) {
          // 失敗したジョブを取り消して直前の確定状態へロールバック
          pendingQueue.shift();
          // 同一 (habitId, date) の後続ジョブも不整合を防ぐためクリア
          pendingQueue = pendingQueue.filter(
            (q) => !(q.habitId === job.habitId && q.date === job.date)
          );
          render();
          setSyncDot('error');
          showToast(
            `同期失敗（元に戻しました）: ${formatMonthDay(job.date)} ${job.habitName}`,
            true
          );
        }
      }

      if (pendingQueue.length === 0 && !els.syncDot.classList.contains('is-error')) {
        setSyncDot('synced');
      }
    } finally {
      isFlushing = false;
      if (pendingQueue.length > 0) {
        flushQueue();
      }
    }
  }

  /**
   * サーバー確定状態に未送信キューを重ねた表示用Stateを生成
   */
  function computeDisplayState() {
    if (!lastSyncedState) return null;
    if (pendingQueue.length === 0) return lastSyncedState;

    const cloned = cloneState(lastSyncedState);
    const habitById = new Map(cloned.habits.map((h) => [h.id, h]));

    for (const job of pendingQueue) {
      const habit = habitById.get(job.habitId);
      if (!habit || !Array.isArray(habit.history)) continue;
      const item = habit.history.find((d) => d.date === job.date);
      if (item) {
        item.done = job.done;
      }
    }

    let todayDoneTotal = 0;
    const todayStr = cloned.today;

    for (const habit of cloned.habits) {
      const hist = habit.history || [];
      const todayItem = hist.find((d) => d.date === todayStr);
      habit.todayDone = todayItem ? Boolean(todayItem.done) : Boolean(habit.todayDone);
      if (habit.todayDone) todayDoneTotal += 1;

      const doneCount = hist.reduce((acc, d) => acc + (d.done ? 1 : 0), 0);
      habit.doneCount = doneCount;
      habit.completionRate = hist.length > 0 ? Math.round((doneCount / hist.length) * 100) : 0;

      const last7 = hist.slice(-7);
      habit.dots7Array = last7.map((d) => Boolean(d.done));
      habit.dots7 = habit.dots7Array.map((v) => (v ? '●' : '○')).join('');

      habit.streak = calculateLocalStreak(hist, todayStr);
    }

    const total = cloned.habits.length;
    cloned.todaySummary = {
      done: todayDoneTotal,
      total,
      rate: total > 0 ? Math.round((todayDoneTotal / total) * 100) : 0,
      text: `${todayDoneTotal}/${total}`,
    };

    return cloned;
  }

  function calculateLocalStreak(history, todayStr) {
    if (!history || history.length === 0) return 0;
    const doneSet = new Set(history.filter((d) => d.done).map((d) => d.date));
    let cursor = doneSet.has(todayStr) ? todayStr : shiftYmd(todayStr, -1);
    let streak = 0;
    while (doneSet.has(cursor)) {
      streak += 1;
      cursor = shiftYmd(cursor, -1);
    }
    return streak;
  }

  /* =========================================================
   * レンダリング
   * ========================================================= */

  function render() {
    const state = computeDisplayState();
    if (!state) return;

    // Header
    els.todayLabel.textContent = formatShortDateJa(state.today);
    const summaryText = state.todaySummary ? state.todaySummary.text : `0/${state.habits.length}`;
    els.summaryPill.textContent = summaryText;
    const isAllDone =
      state.todaySummary &&
      state.todaySummary.total > 0 &&
      state.todaySummary.done >= state.todaySummary.total;
    els.summaryPill.classList.toggle('is-complete', Boolean(isAllDone));

    // Goal Banner
    if (state.goal) {
      els.goalTitle.textContent = state.goal.title || '今年の目標';
      els.goalText.textContent = state.goal.text || '';
    }

    // Habit Cards
    const habits = Array.isArray(state.habits) ? state.habits : [];
    els.habitsList.style.setProperty('--habit-count', String(Math.max(habits.length, 1)));

    const frag = document.createDocumentFragment();
    for (const habit of habits) {
      frag.appendChild(createHabitCard(habit, state.today));
    }

    els.habitsList.replaceChildren(frag);
  }

  function createHabitCard(habit, todayStr) {
    const card = document.createElement('article');
    card.className = 'habit-card' + (habit.todayDone ? ' is-done' : '');
    card.style.setProperty('--habit-color', habit.color || '#38bdf8');

    // Top row
    const top = document.createElement('div');
    top.className = 'card-top';

    const meta = document.createElement('div');
    meta.className = 'card-meta';

    const nameEl = document.createElement('div');
    nameEl.className = 'habit-name';
    nameEl.textContent = habit.name;

    const statsEl = document.createElement('div');
    statsEl.className = 'habit-stats';

    const streakSpan = document.createElement('span');
    streakSpan.className = 'stat-streak';
    streakSpan.textContent = `🔥 ${habit.streak}日`;

    const rateSpan = document.createElement('span');
    rateSpan.className = 'stat-rate';
    rateSpan.textContent = `${habit.completionRate}%`;

    const dotsSpan = document.createElement('span');
    dotsSpan.className = 'stat-dots7';
    dotsSpan.textContent = habit.dots7 || '';
    dotsSpan.setAttribute('aria-label', `直近7日 ${habit.dots7 || ''}`);

    statsEl.append(streakSpan, rateSpan, dotsSpan);
    meta.append(nameEl, statsEl);

    // One-tap Today Toggle Button
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'today-btn' + (habit.todayDone ? ' is-done' : '');
    btn.dataset.habitId = habit.id;
    btn.dataset.date = todayStr;
    btn.setAttribute('aria-pressed', String(Boolean(habit.todayDone)));
    btn.setAttribute(
      'aria-label',
      `${habit.name} の今日を${habit.todayDone ? '未完了に戻す' : '完了にする'}`
    );
    btn.textContent = habit.todayDone ? '✓ 完了' : '○ 今日';

    top.append(meta, btn);

    // 30-day Heatmap (15 x 2)
    const heatmap = document.createElement('div');
    heatmap.className = 'heatmap-grid';
    heatmap.setAttribute('aria-label', `${habit.name} の直近30日履歴`);

    const history = Array.isArray(habit.history) ? habit.history.slice(-30) : [];
    for (const item of history) {
      const cell = document.createElement('button');
      cell.type = 'button';
      const isToday = item.date === todayStr;
      cell.className =
        'hm-cell' + (item.done ? ' is-done' : '') + (isToday ? ' is-today' : '');
      cell.dataset.habitId = habit.id;
      cell.dataset.date = item.date;
      cell.dataset.isToday = isToday ? '1' : '0';
      const label = `${item.date} ${habit.name}: ${item.done ? '完了' : '未完了'}`;
      cell.title = label;
      cell.setAttribute('aria-label', label);
      heatmap.appendChild(cell);
    }

    card.append(top, heatmap);
    return card;
  }

  function showEmptyState(show) {
    els.emptyState.classList.toggle('hidden', !show);
    els.habitsList.classList.toggle('hidden', show);
  }

  function setSyncDot(mode) {
    els.syncDot.classList.remove('is-idle', 'is-synced', 'is-syncing', 'is-error');
    if (mode === 'synced') {
      els.syncDot.classList.add('is-synced');
      els.syncDot.title = '同期済み';
    } else if (mode === 'syncing') {
      els.syncDot.classList.add('is-syncing');
      els.syncDot.title = '同期中...';
    } else if (mode === 'error') {
      els.syncDot.classList.add('is-error');
      els.syncDot.title = '同期エラー';
    } else {
      els.syncDot.classList.add('is-idle');
      els.syncDot.title = '未同期';
    }
  }

  function showToast(message, isError) {
    els.toast.textContent = message;
    els.toast.classList.toggle('is-error', Boolean(isError));
    els.toast.classList.add('is-visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove('is-visible');
    }, isError ? 3400 : 2200);
  }

  /* =========================================================
   * 日付・ユーティリティ
   * ========================================================= */

  function cloneState(state) {
    return JSON.parse(JSON.stringify(state));
  }

  function getLocalTodayYmd() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function formatShortDateJa(ymd) {
    if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '--/--';
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    const w = WEEKDAYS_JA[dt.getUTCDay()];
    return `${m}/${d} (${w})`;
  }

  function formatMonthDay(ymd) {
    if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '';
    const [, m, d] = ymd.split('-').map(Number);
    return `${m}/${d}`;
  }

  function shiftYmd(ymd, deltaDays) {
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    const yy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
  }

  init();
})();
