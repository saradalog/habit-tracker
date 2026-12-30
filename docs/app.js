(() => {
  'use strict';

  const STORAGE_SETTINGS_KEY = 'habit_tracker_settings_v1';
  const STORAGE_STATE_KEY = 'habit_tracker_state_cache_v1';
  const STORAGE_VIEW_MODE_KEY = 'habit_tracker_view_mode_v1';
  const DAYS_SHORT = 30;
  const DAYS_LONG = 365;
  const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'];

  const els = {
    todayLabel: document.getElementById('today-label'),
    periodSwitch: document.getElementById('period-switch'),
    summaryPill: document.getElementById('summary-pill'),
    syncDot: document.getElementById('sync-dot'),
    refreshBtn: document.getElementById('refresh-btn'),
    settingsBtn: document.getElementById('settings-btn'),
    goalTitle: document.getElementById('goal-title'),
    goalText: document.getElementById('goal-text'),
    monthNav: document.getElementById('month-nav'),
    monthPrevBtn: document.getElementById('month-prev-btn'),
    monthLabel: document.getElementById('month-label'),
    monthNextBtn: document.getElementById('month-next-btn'),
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
    inputAllowPastEdit: document.getElementById('input-allow-past-edit'),
    toast: document.getElementById('toast'),
  };

  let settings = loadSettings();
  let lastSyncedState = loadCachedState();
  let viewMode = loadViewMode();
  let selectedMonth = '';
  // 過去日の編集許可フラグ（メモリ保持のみ・ページ再読込で必ずOFFに戻る）
  let allowPastEdit = false;
  let pendingQueue = [];
  let isFlushing = false;
  let toastTimer = null;
  let nextJobSeq = 1;
  let yearScrollPositions = new Map();
  let shouldScrollYearToRight = true;

  function init() {
    registerServiceWorker();
    bindEvents();
    updatePeriodSwitchUi();

    if (lastSyncedState) {
      if (!selectedMonth && lastSyncedState.today) {
        selectedMonth = lastSyncedState.today.slice(0, 7);
      }
      render();
    } else {
      els.todayLabel.textContent = formatShortDateJa(getLocalTodayYmd());
    }

    if (!isConfigured(settings)) {
      showEmptyState(true);
      openSettingsModal();
    } else {
      showEmptyState(false);
      fetchState({
        silent: Boolean(lastSyncedState),
        days: getRequiredDays(viewMode),
      });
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
    if (els.periodSwitch) {
      els.periodSwitch.addEventListener('click', (e) => {
        const btn = e.target.closest('.period-btn');
        if (!btn) return;
        const mode = btn.dataset.mode;
        if (mode) {
          setViewMode(mode);
        }
      });
    }

    if (els.monthPrevBtn) {
      els.monthPrevBtn.addEventListener('click', () => shiftSelectedMonth(-1));
    }
    if (els.monthNextBtn) {
      els.monthNextBtn.addEventListener('click', () => shiftSelectedMonth(1));
    }

    els.refreshBtn.addEventListener('click', () => {
      if (!isConfigured(settings)) {
        openSettingsModal();
        return;
      }
      fetchState({ silent: false, days: getRequiredDays(viewMode) });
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

    if (els.inputAllowPastEdit) {
      els.inputAllowPastEdit.addEventListener('change', () => {
        allowPastEdit = Boolean(els.inputAllowPastEdit.checked);
        showToast(
          allowPastEdit
            ? '過去日の編集を一時許可しました（再読込でOFF）'
            : '過去日の編集をロックしました',
          false
        );
      });
    }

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
        if (hmCell.disabled || hmCell.dataset.disabled === '1') return;
        const habitId = hmCell.dataset.habitId;
        const date = hmCell.dataset.date;
        const isToday = hmCell.dataset.isToday === '1';
        if (!habitId || !date) return;

        if (isToday) {
          // 今日のマスは従来どおりワンタップ切替可
          handleToggleHabitDate(habitId, date, false);
        } else {
          // 過去日セル: デフォルト閲覧専用 / 一時許可ON時のみ確認ダイアログ付きで変更可
          handlePastCellClick(habitId, date);
        }
      }
    });

    // アプリ復帰時にバックグラウンド再同期
    document.addEventListener('visibilitychange', () => {
      if (
        document.visibilityState === 'visible' &&
        isConfigured(settings) &&
        pendingQueue.length === 0
      ) {
        fetchState({ silent: true, days: getRequiredDays(viewMode) });
      }
    });
  }

  /* =========================================================
   * 期間モード管理・localStorage
   * ========================================================= */

  function loadViewMode() {
    try {
      const saved = localStorage.getItem(STORAGE_VIEW_MODE_KEY);
      if (saved === '30d' || saved === 'month' || saved === 'year') {
        return saved;
      }
      return '30d';
    } catch (_e) {
      return '30d';
    }
  }

  function saveViewMode(mode) {
    try {
      localStorage.setItem(STORAGE_VIEW_MODE_KEY, mode);
    } catch (_e) {
      // ignore storage errors
    }
  }

  function getRequiredDays(mode) {
    return mode === '30d' ? DAYS_SHORT : DAYS_LONG;
  }

  function getStateHistoryDays(state) {
    if (!state || !Array.isArray(state.habits)) return 0;
    const declared = Number(state.days) || 0;
    const actual =
      state.habits.length > 0 && Array.isArray(state.habits[0].history)
        ? state.habits[0].history.length
        : 0;
    return Math.max(declared, actual);
  }

  function hasRequiredDays(state, requiredDays) {
    return getStateHistoryDays(state) >= requiredDays;
  }

  function updatePeriodSwitchUi() {
    if (!els.periodSwitch) return;
    const btns = els.periodSwitch.querySelectorAll('.period-btn');
    btns.forEach((btn) => {
      const active = btn.dataset.mode === viewMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
  }

  function setViewMode(nextMode) {
    if (nextMode !== '30d' && nextMode !== 'month' && nextMode !== 'year') return;
    if (viewMode === nextMode) return;

    viewMode = nextMode;
    saveViewMode(viewMode);
    updatePeriodSwitchUi();

    if (viewMode === 'year') {
      shouldScrollYearToRight = true;
      yearScrollPositions.clear();
    }

    if (viewMode === 'month' && lastSyncedState && !selectedMonth) {
      selectedMonth = lastSyncedState.today.slice(0, 7);
    }

    render();

    const requiredDays = getRequiredDays(viewMode);
    if (isConfigured(settings) && !hasRequiredDays(lastSyncedState, requiredDays)) {
      fetchState({ silent: true, days: requiredDays });
    }
  }

  function shiftSelectedMonth(deltaMonths) {
    const state = computeDisplayState();
    if (!state) return;
    const bounds = getMonthBounds(state);
    const current = clampMonthYm(selectedMonth || bounds.maxMonth, bounds.minMonth, bounds.maxMonth);
    const next = addMonthsYm(current, deltaMonths);
    const clamped = clampMonthYm(next, bounds.minMonth, bounds.maxMonth);
    if (clamped !== selectedMonth) {
      selectedMonth = clamped;
      // 365日データを既に保持していれば再通信せず即描画
      render();
    }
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
    if (els.inputAllowPastEdit) {
      els.inputAllowPastEdit.checked = allowPastEdit;
    }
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
      const data = await requestState(candidate, DAYS_SHORT);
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
      const data = await requestState(candidate, getRequiredDays(viewMode));
      saveSettingsToStorage(candidate);
      lastSyncedState = data;
      pendingQueue = [];
      if (data.today) {
        selectedMonth = data.today.slice(0, 7);
      }
      if (viewMode === 'year') {
        shouldScrollYearToRight = true;
      }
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
      days: getRequiredDays(viewMode),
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

  async function fetchState({ silent, days }) {
    const targetDays = days || getRequiredDays(viewMode);
    const prevDays = getStateHistoryDays(lastSyncedState);
    setSyncDot('syncing');
    try {
      const data = await requestState(settings, targetDays);
      lastSyncedState = data;
      saveCachedState(data);
      if (viewMode === 'year' && getStateHistoryDays(data) !== prevDays) {
        shouldScrollYearToRight = true;
      }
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
   * 過去日セルの閲覧・一時許可付き編集
   * ========================================================= */

  function handlePastCellClick(habitId, date) {
    const displayState = computeDisplayState();
    if (!displayState) return;
    if (displayState.today && date > displayState.today) return;

    const habit = displayState.habits.find((h) => h.id === habitId);
    if (!habit) return;

    const entry = (habit.history || []).find((item) => item.date === date);
    const currentDone = entry ? Boolean(entry.done) : false;

    if (!allowPastEdit) {
      const stateLabel = currentDone ? '達成' : '未達成';
      showToast(`${date}：${stateLabel}（${habit.name}）`, false);
      return;
    }

    const nextLabel = currentDone ? '未達成' : '達成';
    const confirmed = window.confirm(
      `${date}「${habit.name}」を「${nextLabel}」に変更しますか？`
    );
    if (!confirmed) return;

    handleToggleHabitDate(habitId, date, true);
  }

  /* =========================================================
   * 楽観的UI・直列送信キュー・ロールバック
   * ========================================================= */

  function handleToggleHabitDate(habitId, date, isPastDate) {
    const displayState = computeDisplayState();
    if (!displayState) return;

    // 未来日ガード
    if (displayState.today && date > displayState.today) return;

    const habit = displayState.habits.find((h) => h.id === habitId);
    if (!habit) return;

    const entry = (habit.history || []).find((item) => item.date === date);
    const currentDone = entry
      ? Boolean(entry.done)
      : date === displayState.today
        ? Boolean(habit.todayDone)
        : false;
    const nextDone = !currentDone;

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

  function captureYearScrollPositions() {
    const scrollers = els.habitsList.querySelectorAll('.year-scroll[data-habit-id]');
    scrollers.forEach((el) => {
      yearScrollPositions.set(el.dataset.habitId, el.scrollLeft);
    });
  }

  function restoreYearScrollPositions() {
    const scrollers = els.habitsList.querySelectorAll('.year-scroll[data-habit-id]');
    if (scrollers.length === 0) return;

    requestAnimationFrame(() => {
      scrollers.forEach((el) => {
        const habitId = el.dataset.habitId;
        if (shouldScrollYearToRight || !yearScrollPositions.has(habitId)) {
          el.scrollLeft = el.scrollWidth;
          yearScrollPositions.set(habitId, el.scrollLeft);
        } else {
          el.scrollLeft = yearScrollPositions.get(habitId);
        }
      });
      shouldScrollYearToRight = false;
    });
  }

  function render() {
    const state = computeDisplayState();
    if (!state) return;

    if (viewMode === 'year' && !shouldScrollYearToRight) {
      captureYearScrollPositions();
    }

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

    // Month Navigator (Monthly mode only)
    const bounds = getMonthBounds(state);
    if (viewMode === 'month') {
      selectedMonth = clampMonthYm(selectedMonth || bounds.maxMonth, bounds.minMonth, bounds.maxMonth);
      els.monthNav.classList.remove('hidden');
      els.monthLabel.textContent = formatMonthYmJa(selectedMonth);
      els.monthPrevBtn.disabled = selectedMonth <= bounds.minMonth;
      els.monthNextBtn.disabled = selectedMonth >= bounds.maxMonth;
    } else {
      els.monthNav.classList.add('hidden');
    }

    // Habit Cards
    const habits = Array.isArray(state.habits) ? state.habits : [];
    els.habitsList.style.setProperty('--habit-count', String(Math.max(habits.length, 1)));
    els.habitsList.classList.toggle('is-month-mode', viewMode === 'month');
    els.habitsList.classList.toggle('is-year-mode', viewMode === 'year');

    const frag = document.createDocumentFragment();
    for (const habit of habits) {
      frag.appendChild(createHabitCard(habit, state.today, bounds.earliestDate));
    }

    els.habitsList.replaceChildren(frag);

    if (viewMode === 'year') {
      restoreYearScrollPositions();
    }
  }

  function createHabitCard(habit, todayStr, earliestDate) {
    const card = document.createElement('article');
    card.className =
      'habit-card' +
      (habit.todayDone ? ' is-done' : '') +
      (viewMode === 'year' ? ' is-year-card' : '');
    card.style.setProperty('--habit-color', habit.color || '#38bdf8');

    const history = Array.isArray(habit.history) ? habit.history : [];
    const rateInfo = computeDisplayRate(habit, history, todayStr, earliestDate);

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
    rateSpan.textContent = `${rateInfo.rate}%`;
    rateSpan.title = rateInfo.detail;
    rateSpan.setAttribute('aria-label', rateInfo.detail);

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

    // Heatmap area by viewMode
    let heatmapEl;
    if (viewMode === 'month') {
      heatmapEl = createMonthHeatmap(habit, history, todayStr, earliestDate, selectedMonth);
    } else if (viewMode === 'year') {
      heatmapEl = createYearHeatmap(habit, history, todayStr);
    } else {
      heatmapEl = create30DayHeatmap(habit, history, todayStr);
    }

    card.append(top, heatmapEl);
    return card;
  }

  function computeDisplayRate(habit, history, todayStr, earliestDate) {
    if (viewMode === 'month' && selectedMonth) {
      const doneMap = new Map(history.map((item) => [item.date, Boolean(item.done)]));
      const { year, month } = parseYm(selectedMonth);
      const totalDaysInMonth = getDaysInMonth(year, month);
      let elapsed = 0;
      let done = 0;

      for (let day = 1; day <= totalDaysInMonth; day++) {
        const ymd = formatYmdParts(year, month, day);
        if (ymd > todayStr) continue;
        if (earliestDate && ymd < earliestDate) continue;
        elapsed += 1;
        if (doneMap.get(ymd)) done += 1;
      }

      const rate = elapsed > 0 ? Math.round((done / elapsed) * 100) : 0;
      return {
        rate,
        detail: `${formatMonthYmJa(selectedMonth)}: ${done}/${elapsed}日 (${rate}%)`,
      };
    }

    if (viewMode === 'year') {
      const total = history.length;
      const done = history.reduce((acc, item) => acc + (item.done ? 1 : 0), 0);
      const rate = total > 0 ? Math.round((done / total) * 100) : Number(habit.completionRate) || 0;
      return {
        rate,
        detail: `直近${total || DAYS_LONG}日: ${done}/${total || DAYS_LONG}日 (${rate}%)`,
      };
    }

    // 30d mode
    const recent30 = history.slice(-DAYS_SHORT);
    const total = recent30.length;
    const done = recent30.reduce((acc, item) => acc + (item.done ? 1 : 0), 0);
    const rate = total > 0 ? Math.round((done / total) * 100) : Number(habit.completionRate) || 0;
    return {
      rate,
      detail: `直近${total || DAYS_SHORT}日: ${done}/${total || DAYS_SHORT}日 (${rate}%)`,
    };
  }

  /**
   * 30日モード: 15列×2行
   */
  function create30DayHeatmap(habit, history, todayStr) {
    const heatmap = document.createElement('div');
    heatmap.className = 'heatmap-grid';
    heatmap.setAttribute('aria-label', `${habit.name} の直近30日履歴`);

    const items = history.slice(-DAYS_SHORT);
    for (const item of items) {
      const cell = createCellButton(habit, item.date, Boolean(item.done), item.date === todayStr, false, false);
      heatmap.appendChild(cell);
    }
    return heatmap;
  }

  /**
   * 月別モード: 選択月の1日〜末日（16列×2行）
   */
  function createMonthHeatmap(habit, history, todayStr, earliestDate, ym) {
    const heatmap = document.createElement('div');
    heatmap.className = 'heatmap-grid is-month';
    heatmap.setAttribute('aria-label', `${habit.name} の${formatMonthYmJa(ym)}履歴`);

    const doneMap = new Map(history.map((item) => [item.date, Boolean(item.done)]));
    const { year, month } = parseYm(ym);
    const totalDays = getDaysInMonth(year, month);

    for (let day = 1; day <= totalDays; day++) {
      const ymd = formatYmdParts(year, month, day);
      const isFuture = ymd > todayStr;
      const isBeforeRange = Boolean(earliestDate && ymd < earliestDate);
      const isToday = ymd === todayStr;
      const done = !isFuture && !isBeforeRange && Boolean(doneMap.get(ymd));
      const cell = createCellButton(habit, ymd, done, isToday, isFuture, isBeforeRange);
      heatmap.appendChild(cell);
    }
    return heatmap;
  }

  /**
   * 1年モード: GitHubの草スタイル（7行［曜日］× 横スクロール＋月区切りラベル）
   */
  function createYearHeatmap(habit, history, todayStr) {
    const scroll = document.createElement('div');
    scroll.className = 'year-scroll';
    scroll.dataset.habitId = habit.id;
    scroll.setAttribute('aria-label', `${habit.name} の年間履歴`);

    if (history.length === 0) {
      return scroll;
    }

    const firstDate = history[0].date;
    const lastDate = history[history.length - 1].date;
    const startDow = getUtcDayOfWeek(firstDate); // 0=日 .. 6=土
    const endDow = getUtcDayOfWeek(lastDate);
    const trailingEmpty = 6 - endDow;
    const totalSlots = startDow + history.length + trailingEmpty;
    const weekCount = Math.ceil(totalSlots / 7);

    // 各週列に表示する月ラベルを算出（月初1日を含む週列に配置）
    const monthLabelsByWeek = new Map();
    for (let i = 0; i < history.length; i++) {
      const ymd = history[i].date;
      const dayNum = Number(ymd.slice(8, 10));
      const weekIdx = Math.floor((startDow + i) / 7);
      if (dayNum === 1) {
        const monthNum = Number(ymd.slice(5, 7));
        monthLabelsByWeek.set(weekIdx, `${monthNum}月`);
      }
    }

    // 先頭列(0)にラベルがなく、1〜2列目にもすぐ翌月が来ない場合のみ開始月を表示
    if (!monthLabelsByWeek.has(0) && !monthLabelsByWeek.has(1) && !monthLabelsByWeek.has(2)) {
      const firstMonthNum = Number(firstDate.slice(5, 7));
      monthLabelsByWeek.set(0, `${firstMonthNum}月`);
    }

    const track = document.createElement('div');
    track.className = 'year-track';

    // 上部: 月ラベル行
    const monthsRow = document.createElement('div');
    monthsRow.className = 'year-months';
    monthsRow.style.setProperty('--week-count', String(weekCount));
    for (let w = 0; w < weekCount; w++) {
      const labelSpan = document.createElement('span');
      labelSpan.className = 'year-month-label';
      labelSpan.textContent = monthLabelsByWeek.get(w) || '';
      monthsRow.appendChild(labelSpan);
    }

    // 下部: 7行×週列の草グリッド
    const grid = document.createElement('div');
    grid.className = 'year-grid';

    for (let i = 0; i < startDow; i++) {
      const sp = document.createElement('span');
      sp.className = 'hm-spacer';
      sp.setAttribute('aria-hidden', 'true');
      grid.appendChild(sp);
    }

    for (const item of history) {
      const isToday = item.date === todayStr;
      const cell = createCellButton(habit, item.date, Boolean(item.done), isToday, false, false);
      grid.appendChild(cell);
    }

    for (let i = 0; i < trailingEmpty; i++) {
      const sp = document.createElement('span');
      sp.className = 'hm-spacer';
      sp.setAttribute('aria-hidden', 'true');
      grid.appendChild(sp);
    }

    track.append(monthsRow, grid);
    scroll.appendChild(track);
    return scroll;
  }

  function createCellButton(habit, ymd, done, isToday, isFuture, isBeforeRange) {
    const cell = document.createElement('button');
    cell.type = 'button';
    const disabled = isFuture || isBeforeRange;

    let cls = 'hm-cell';
    if (done) cls += ' is-done';
    if (isToday) cls += ' is-today';
    if (isFuture) cls += ' is-future';
    if (isBeforeRange) cls += ' is-unavailable';
    cell.className = cls;

    if (disabled) {
      cell.disabled = true;
      cell.dataset.disabled = '1';
      cell.tabIndex = -1;
      const reason = isFuture ? '未来日' : '取得期間外';
      const label = `${ymd} ${habit.name}: ${reason}`;
      cell.title = label;
      cell.setAttribute('aria-label', label);
    } else {
      cell.dataset.habitId = habit.id;
      cell.dataset.date = ymd;
      cell.dataset.isToday = isToday ? '1' : '0';
      const label = `${ymd} ${habit.name}: ${done ? '完了' : '未完了'}`;
      cell.title = label;
      cell.setAttribute('aria-label', label);
    }

    return cell;
  }

  function showEmptyState(show) {
    els.emptyState.classList.toggle('hidden', !show);
    els.habitsList.classList.toggle('hidden', show);
    if (show && els.monthNav) {
      els.monthNav.classList.add('hidden');
    }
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
   * 日付・月計算ユーティリティ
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

  function getUtcDayOfWeek(ymd) {
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  }

  function parseYm(ym) {
    const [y, m] = ym.split('-').map(Number);
    return { year: y, month: m };
  }

  function formatYmdParts(year, month, day) {
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  function getDaysInMonth(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
  }

  function addMonthsYm(ym, delta) {
    const { year, month } = parseYm(ym);
    const dt = new Date(Date.UTC(year, month - 1 + delta, 1));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  function clampMonthYm(ym, minYm, maxYm) {
    if (ym < minYm) return minYm;
    if (ym > maxYm) return maxYm;
    return ym;
  }

  function formatMonthYmJa(ym) {
    if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return '----年--月';
    const { year, month } = parseYm(ym);
    return `${year}年${month}月`;
  }

  function getMonthBounds(state) {
    const todayStr = (state && state.today) || getLocalTodayYmd();
    const maxMonth = todayStr.slice(0, 7);
    let earliestDate = '';

    if (state && Array.isArray(state.habits)) {
      for (const h of state.habits) {
        if (Array.isArray(h.history) && h.history.length > 0 && h.history[0].date) {
          if (!earliestDate || h.history[0].date < earliestDate) {
            earliestDate = h.history[0].date;
          }
        }
      }
    }

    const minMonth = earliestDate ? earliestDate.slice(0, 7) : maxMonth;
    return { earliestDate, minMonth, maxMonth };
  }

  init();
})();
