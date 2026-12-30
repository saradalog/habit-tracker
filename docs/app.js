(() => {
  'use strict';

  const STORAGE_SETTINGS_KEY = 'habit_tracker_settings_v1';
  const STORAGE_STATE_KEY = 'habit_tracker_state_cache_v1';
  const STORAGE_VIEW_MODE_KEY = 'habit_tracker_view_mode_v1';

  const DAYS_SHORT = 30;
  const FETCH_DAYS = 365;
  const DEFAULT_DEADLINE = '2027-12-31';
  const DEFAULT_DEADLINE_LABEL = '2027年末まで';
  const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'];

  const els = {
    todayLabel: document.getElementById('today-label'),
    periodSwitch: document.getElementById('period-switch'),
    summaryPill: document.getElementById('summary-pill'),
    syncDot: document.getElementById('sync-dot'),
    refreshBtn: document.getElementById('refresh-btn'),
    settingsBtn: document.getElementById('settings-btn'),
    emptyState: document.getElementById('empty-state'),
    emptyOpenSettings: document.getElementById('empty-open-settings'),
    // Goal Tab
    viewGoal: document.getElementById('view-goal'),
    goalTitle: document.getElementById('goal-title'),
    goalLines: document.getElementById('goal-lines'),
    deadlineLabel: document.getElementById('deadline-label'),
    countdownValue: document.getElementById('countdown-value'),
    deadlineSub: document.getElementById('deadline-sub'),
    annualLabel: document.getElementById('annual-label'),
    annualRateValue: document.getElementById('annual-rate-value'),
    annualSub: document.getElementById('annual-sub'),
    goalTodaySummary: document.getElementById('goal-today-summary'),
    goalProgressFill: document.getElementById('goal-progress-fill'),
    goalTodayDots: document.getElementById('goal-today-dots'),
    goHabitsBtn: document.getElementById('go-habits-btn'),
    // Habits Tab
    viewHabits: document.getElementById('view-habits'),
    monthNav: document.getElementById('month-nav'),
    monthPrevBtn: document.getElementById('month-prev-btn'),
    monthLabel: document.getElementById('month-label'),
    monthNextBtn: document.getElementById('month-next-btn'),
    habitsList: document.getElementById('habits-list'),
    // Bottom Nav
    bottomNav: document.getElementById('bottom-nav'),
    tabBtnGoal: document.getElementById('tab-btn-goal'),
    tabBtnHabits: document.getElementById('tab-btn-habits'),
    // Settings Modal
    settingsModal: document.getElementById('settings-modal'),
    modalCloseBtn: document.getElementById('modal-close-btn'),
    settingsForm: document.getElementById('settings-form'),
    inputGasUrl: document.getElementById('input-gas-url'),
    inputApiToken: document.getElementById('input-api-token'),
    toggleTokenBtn: document.getElementById('toggle-token-btn'),
    inputGoalDeadline: document.getElementById('input-goal-deadline'),
    inputGoalDeadlineLabel: document.getElementById('input-goal-deadline-label'),
    settingsStatus: document.getElementById('settings-status'),
    testConnBtn: document.getElementById('test-conn-btn'),
    saveSettingsBtn: document.getElementById('save-settings-btn'),
    inputAllowPastEdit: document.getElementById('input-allow-past-edit'),
    toast: document.getElementById('toast'),
  };

  let settings = loadSettings();
  let lastSyncedState = loadCachedState();
  // 初期表示は前回のタブ状態を保持せず、毎回必ず「目標」タブを表示する
  let activeTab = 'goal';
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
    updateTabUi();

    if (lastSyncedState) {
      if (!selectedMonth && lastSyncedState.today) {
        selectedMonth = lastSyncedState.today.slice(0, 7);
      }
      render();
    } else {
      const todayYmd = getLocalTodayYmd();
      els.todayLabel.textContent = formatShortDateJa(todayYmd);
      renderCountdown(null, todayYmd);
    }

    if (!isConfigured(settings)) {
      showEmptyState(true);
      openSettingsModal();
    } else {
      showEmptyState(false);
      // 目標タブの年間総合達成率と習慣タブの月別/1年即切替のため初期ロードから365日取得
      fetchState({ silent: Boolean(lastSyncedState), days: FETCH_DAYS });
    }
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;

    const hadController = Boolean(navigator.serviceWorker.controller);
    let swReloaded = false;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || swReloaded) return;
      swReloaded = true;
      window.location.reload();
    });

    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        reg.update().catch(() => {});
      })
      .catch(() => {
        // Service Worker未対応・ローカルfile://環境では無視
      });
  }

  function bindEvents() {
    // Bottom Tab Bar
    if (els.bottomNav) {
      els.bottomNav.addEventListener('click', (e) => {
        const btn = e.target.closest('.bottom-tab-btn');
        if (!btn) return;
        const tab = btn.dataset.tab;
        if (tab === 'goal' || tab === 'habits') {
          switchTab(tab);
        }
      });
    }

    if (els.goHabitsBtn) {
      els.goHabitsBtn.addEventListener('click', () => switchTab('habits'));
    }

    // Period Switch (30d / month / year)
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
      fetchState({ silent: false, days: FETCH_DAYS });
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
          handleToggleHabitDate(habitId, date, false);
        } else {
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
        fetchState({ silent: true, days: FETCH_DAYS });
      }
    });
  }

  /* =========================================================
   * タブ・期間モード管理
   * ========================================================= */

  function switchTab(nextTab) {
    if (nextTab !== 'goal' && nextTab !== 'habits') return;
    if (activeTab === nextTab) return;

    activeTab = nextTab;
    if (activeTab === 'habits' && viewMode === 'year') {
      shouldScrollYearToRight = true;
    }
    updateTabUi();

    if (activeTab === 'habits' && viewMode === 'year') {
      restoreYearScrollPositions();
    }
  }

  function updateTabUi() {
    const configured = isConfigured(settings);
    const isGoal = activeTab === 'goal';

    if (els.tabBtnGoal) {
      els.tabBtnGoal.classList.toggle('is-active', isGoal);
      els.tabBtnGoal.setAttribute('aria-selected', String(isGoal));
    }
    if (els.tabBtnHabits) {
      els.tabBtnHabits.classList.toggle('is-active', !isGoal);
      els.tabBtnHabits.setAttribute('aria-selected', String(!isGoal));
    }

    // ヘッダーの期間切替・サマリピルは「習慣」タブのみ表示
    if (els.periodSwitch) {
      els.periodSwitch.classList.toggle('hidden', isGoal || !configured);
    }
    if (els.summaryPill) {
      els.summaryPill.classList.toggle('hidden', isGoal || !configured);
    }

    if (configured) {
      els.viewGoal.classList.toggle('hidden', !isGoal);
      els.viewHabits.classList.toggle('hidden', isGoal);
    }
  }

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

  function getStateHistoryDays(state) {
    if (!state || !Array.isArray(state.habits)) return 0;
    const declared = Number(state.days) || 0;
    const actual =
      state.habits.length > 0 && Array.isArray(state.habits[0].history)
        ? state.habits[0].history.length
        : 0;
    return Math.max(declared, actual);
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

    // 365日データが未取得だった場合のみフォールバック取得
    if (isConfigured(settings) && getStateHistoryDays(lastSyncedState) < FETCH_DAYS) {
      fetchState({ silent: true, days: FETCH_DAYS });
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
      render();
    }
  }

  /* =========================================================
   * 設定モーダル・localStorage
   * ========================================================= */

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
      if (!raw) {
        return { gasUrl: '', apiToken: '', goalDeadline: '', goalDeadlineLabel: '' };
      }
      const parsed = JSON.parse(raw);
      return {
        gasUrl: String(parsed.gasUrl || '').trim(),
        apiToken: String(parsed.apiToken || '').trim(),
        goalDeadline: normalizeYmdInput(parsed.goalDeadline),
        goalDeadlineLabel: String(parsed.goalDeadlineLabel || '').trim(),
      };
    } catch (_e) {
      return { gasUrl: '', apiToken: '', goalDeadline: '', goalDeadlineLabel: '' };
    }
  }

  function saveSettingsToStorage(next) {
    settings = {
      gasUrl: String(next.gasUrl || '').trim(),
      apiToken: String(next.apiToken || '').trim(),
      goalDeadline: normalizeYmdInput(next.goalDeadline),
      goalDeadlineLabel: String(next.goalDeadlineLabel || '').trim(),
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
    if (els.inputGoalDeadline) {
      els.inputGoalDeadline.value = settings.goalDeadline || '';
    }
    if (els.inputGoalDeadlineLabel) {
      els.inputGoalDeadlineLabel.value = settings.goalDeadlineLabel || '';
    }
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
      goalDeadline: els.inputGoalDeadline ? normalizeYmdInput(els.inputGoalDeadline.value) : '',
      goalDeadlineLabel: els.inputGoalDeadlineLabel ? els.inputGoalDeadlineLabel.value.trim() : '',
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
      const data = await requestState(candidate, FETCH_DAYS);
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
      updateTabUi();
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
      days: FETCH_DAYS,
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
    const targetDays = days || FETCH_DAYS;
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
      updateTabUi();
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

    render();
    setSyncDot('syncing');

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
          pendingQueue.shift();
          lastSyncedState = serverState;
          saveCachedState(serverState);
          render();
        } catch (err) {
          pendingQueue.shift();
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
   * 目標タブの計算・レンダリング
   * ========================================================= */

  /**
   * 目標期日・ラベルを優先順位に従って解決
   * 1. 設定モーダル（localStorage）
   * 2. GAS config / goal レスポンス
   * 3. デフォルト（2027-12-31 / 2027年末まで）
   */
  function resolveGoalDeadline(state) {
    const apiGoal = (state && state.goal) || {};
    const apiConfig = (state && state.config) || {};

    const apiDeadline = normalizeYmdInput(
      apiGoal.deadline || apiGoal.goal_deadline || apiConfig.goal_deadline
    );
    const apiLabel = String(
      apiGoal.deadlineLabel || apiGoal.goal_deadline_label || apiConfig.goal_deadline_label || ''
    ).trim();

    const deadline = settings.goalDeadline || apiDeadline || DEFAULT_DEADLINE;
    let label = settings.goalDeadlineLabel || apiLabel;
    if (!label) {
      label = deadline === DEFAULT_DEADLINE ? DEFAULT_DEADLINE_LABEL : `${deadline}まで`;
    }

    return { deadline, label };
  }

  function renderCountdown(state, todayStr) {
    const { deadline, label } = resolveGoalDeadline(state);
    els.deadlineLabel.textContent = label;

    const diffDays = diffYmdDays(todayStr, deadline);
    els.countdownValue.classList.remove('is-text-only');
    els.countdownValue.replaceChildren();

    if (diffDays > 0) {
      const prefix = document.createElement('span');
      prefix.className = 'metric-unit';
      prefix.textContent = 'あと';
      const num = document.createElement('span');
      num.className = 'metric-value-num';
      num.textContent = String(diffDays);
      const suffix = document.createElement('span');
      suffix.className = 'metric-unit';
      suffix.textContent = '日';
      els.countdownValue.append(prefix, num, suffix);
      els.deadlineSub.textContent = deadline;
    } else if (diffDays === 0) {
      els.countdownValue.classList.add('is-text-only');
      const num = document.createElement('span');
      num.className = 'metric-value-num';
      num.textContent = '今日';
      els.countdownValue.append(num);
      els.deadlineSub.textContent = deadline;
    } else {
      els.countdownValue.classList.add('is-text-only');
      const num = document.createElement('span');
      num.className = 'metric-value-num';
      num.textContent = '達成日経過';
      els.countdownValue.append(num);
      els.deadlineSub.textContent = `${Math.abs(diffDays)}日経過 (${deadline})`;
    }
  }

  /**
   * 当年の年間総合達成率を計算
   * - 当年（現在の西暦年）の「ログが存在する最古の日〜今日（今年ログがなければ今日のみ1日分）」を分母
   * - 今年の総達成数 ÷ (経過日数 × アクティブ習慣数)
   */
  function computeAnnualOverallStats(state) {
    const todayStr = (state && state.today) || getLocalTodayYmd();
    const currentYear = todayStr.slice(0, 4);
    const yearPrefix = currentYear + '-';
    const habits = state && Array.isArray(state.habits) ? state.habits : [];
    const habitCount = habits.length;

    let earliestDoneDate = '';
    for (const habit of habits) {
      const hist = Array.isArray(habit.history) ? habit.history : [];
      for (const item of hist) {
        if (
          item &&
          item.done &&
          typeof item.date === 'string' &&
          item.date.startsWith(yearPrefix) &&
          item.date <= todayStr
        ) {
          if (!earliestDoneDate || item.date < earliestDoneDate) {
            earliestDoneDate = item.date;
          }
        }
      }
    }

    const startDate = earliestDoneDate || todayStr;
    const elapsedDays = Math.max(1, diffYmdDays(startDate, todayStr) + 1);

    let totalDone = 0;
    for (const habit of habits) {
      const hist = Array.isArray(habit.history) ? habit.history : [];
      for (const item of hist) {
        if (
          item &&
          item.done &&
          typeof item.date === 'string' &&
          item.date >= startDate &&
          item.date <= todayStr
        ) {
          totalDone += 1;
        }
      }
    }

    const totalPossible = elapsedDays * habitCount;
    const rate = totalPossible > 0 ? Math.round((totalDone / totalPossible) * 100) : 0;

    return {
      year: currentYear,
      startDate,
      elapsedDays,
      totalDone,
      totalPossible,
      rate,
    };
  }

  function renderGoalTab(state) {
    const todayStr = state.today || getLocalTodayYmd();

    // 1. ヒーローカード（goal_title + goal_text を ／ or / で改行表示）
    const title = (state.goal && state.goal.title) || '今年の目標';
    const rawText = String((state.goal && state.goal.text) || '').trim();
    els.goalTitle.textContent = title;

    const parts = rawText
      .split(/[／/]/)
      .map((s) => s.trim())
      .filter(Boolean);

    els.goalLines.replaceChildren();
    if (parts.length === 0) {
      els.goalLines.classList.remove('has-multiple');
      const p = document.createElement('p');
      p.className = 'goal-hero-line is-placeholder';
      p.textContent = '今年の目標を設定してください';
      els.goalLines.appendChild(p);
    } else {
      els.goalLines.classList.toggle('has-multiple', parts.length > 1);
      for (const part of parts) {
        const p = document.createElement('p');
        p.className = 'goal-hero-line';
        p.textContent = part;
        els.goalLines.appendChild(p);
      }
    }

    // 2. 左カード: 残り日数カウントダウン
    renderCountdown(state, todayStr);

    // 3. 右カード: 年間総合達成率
    const annual = computeAnnualOverallStats(state);
    els.annualLabel.textContent = `${annual.year}年 総合達成率`;
    els.annualRateValue.replaceChildren();
    const rateNum = document.createElement('span');
    rateNum.className = 'metric-value-num';
    rateNum.textContent = String(annual.rate);
    const rateUnit = document.createElement('span');
    rateUnit.className = 'metric-unit';
    rateUnit.textContent = '%';
    els.annualRateValue.append(rateNum, rateUnit);
    els.annualSub.textContent = `今年の累計 ${annual.totalDone} / ${annual.totalPossible}回`;
    els.annualSub.title = `${annual.startDate} 〜 ${todayStr}（${annual.elapsedDays}日間）`;

    // 4. 今日の進捗カード
    const habits = Array.isArray(state.habits) ? state.habits : [];
    const doneToday = state.todaySummary
      ? state.todaySummary.done
      : habits.filter((h) => h.todayDone).length;
    const totalToday = state.todaySummary ? state.todaySummary.total : habits.length;
    const progressPct = totalToday > 0 ? Math.round((doneToday / totalToday) * 100) : 0;

    els.goalTodaySummary.textContent = `${doneToday} / ${totalToday}`;
    els.goalTodaySummary.classList.toggle(
      'is-complete',
      totalToday > 0 && doneToday >= totalToday
    );
    els.goalProgressFill.style.width = `${progressPct}%`;

    const dotsFrag = document.createDocumentFragment();
    for (const h of habits) {
      const chip = document.createElement('span');
      chip.className = 'today-dot-chip' + (h.todayDone ? ' is-done' : '');
      chip.style.setProperty('--habit-color', h.color || '#38bdf8');

      const bullet = document.createElement('span');
      bullet.className = 'today-dot-bullet';
      bullet.setAttribute('aria-hidden', 'true');

      const label = document.createElement('span');
      label.className = 'today-dot-name';
      label.textContent = h.name;

      chip.append(bullet, label);
      dotsFrag.appendChild(chip);
    }
    els.goalTodayDots.replaceChildren(dotsFrag);
  }

  /* =========================================================
   * 全体 & 習慣タブのレンダリング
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

    if (activeTab === 'habits' && viewMode === 'year' && !shouldScrollYearToRight) {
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

    // Tab 1: Goal View
    renderGoalTab(state);

    // Tab 2: Habits View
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

    const habits = Array.isArray(state.habits) ? state.habits : [];
    els.habitsList.style.setProperty('--habit-count', String(Math.max(habits.length, 1)));
    els.habitsList.classList.toggle('is-month-mode', viewMode === 'month');
    els.habitsList.classList.toggle('is-year-mode', viewMode === 'year');

    const frag = document.createDocumentFragment();
    for (const habit of habits) {
      frag.appendChild(createHabitCard(habit, state.today, bounds.earliestDate));
    }

    els.habitsList.replaceChildren(frag);

    if (activeTab === 'habits' && viewMode === 'year') {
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
        detail: `直近${total || FETCH_DAYS}日: ${done}/${total || FETCH_DAYS}日 (${rate}%)`,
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
    const startDow = getUtcDayOfWeek(firstDate);
    const endDow = getUtcDayOfWeek(lastDate);
    const trailingEmpty = 6 - endDow;
    const totalSlots = startDow + history.length + trailingEmpty;
    const weekCount = Math.ceil(totalSlots / 7);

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

    if (!monthLabelsByWeek.has(0) && !monthLabelsByWeek.has(1) && !monthLabelsByWeek.has(2)) {
      const firstMonthNum = Number(firstDate.slice(5, 7));
      monthLabelsByWeek.set(0, `${firstMonthNum}月`);
    }

    const track = document.createElement('div');
    track.className = 'year-track';

    const monthsRow = document.createElement('div');
    monthsRow.className = 'year-months';
    monthsRow.style.setProperty('--week-count', String(weekCount));
    for (let w = 0; w < weekCount; w++) {
      const labelSpan = document.createElement('span');
      labelSpan.className = 'year-month-label';
      labelSpan.textContent = monthLabelsByWeek.get(w) || '';
      monthsRow.appendChild(labelSpan);
    }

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
    if (show) {
      els.viewGoal.classList.add('hidden');
      els.viewHabits.classList.add('hidden');
      if (els.periodSwitch) els.periodSwitch.classList.add('hidden');
      if (els.summaryPill) els.summaryPill.classList.add('hidden');
    } else {
      updateTabUi();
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

  function normalizeYmdInput(val) {
    const s = String(val || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      return '';
    }
    return s;
  }

  function getLocalTodayYmd() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function diffYmdDays(fromYmd, toYmd) {
    const [y1, m1, d1] = fromYmd.split('-').map(Number);
    const [y2, m2, d2] = toYmd.split('-').map(Number);
    const ms1 = Date.UTC(y1, m1 - 1, d1);
    const ms2 = Date.UTC(y2, m2 - 1, d2);
    return Math.round((ms2 - ms1) / 86400000);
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
