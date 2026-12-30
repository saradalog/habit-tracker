/**
 * Habit Tracker GAS Backend
 *
 * Sheets:
 *  - config : key | value
 *  - habits : habit_id | name | color | active | sort_order | created_at
 *  - logs   : date | habit_id | done | updated_at
 *
 * ScriptProperties:
 *  - API_TOKEN : shared secret for GET / POST authentication
 */

const TIMEZONE = 'Asia/Tokyo';
const DEFAULT_DAYS = 30;
const MIN_DAYS = 7;
const MAX_DAYS = 365;

const SHEET_CONFIG = 'config';
const SHEET_HABITS = 'habits';
const SHEET_LOGS = 'logs';

const PROP_API_TOKEN = 'API_TOKEN';

const DEFAULT_CONFIG = [
  ['goal_title', '今年の目標'],
  ['goal_text', '今年の目標を設定してください'],
];

const DEFAULT_HABITS = [
  { id: 'habit1', name: '読書', color: '#38bdf8', sortOrder: 1 },
  { id: 'habit2', name: '英語', color: '#58cc02', sortOrder: 2 },
  { id: 'habit3', name: '運動', color: '#f97316', sortOrder: 3 },
  { id: 'habit4', name: '学習', color: '#a855f7', sortOrder: 4 },
  { id: 'habit5', name: '振り返り', color: '#eab308', sortOrder: 5 },
];

/**
 * 初期セットアップ関数（GASエディタから1回実行してください）
 * - config / habits / logs シートを作成（既存シートは保持）
 * - デフォルトの目標・5習慣を投入（空の場合のみ）
 * - logs の date 列を書式なしテキスト(@)に設定
 * - ScriptProperties の API_TOKEN を未設定時のみ自動生成してログ出力
 */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('コンテナバインドされたスプレッドシートが見つかりません。');
  }

  // スプレッドシートのタイムゾーンを Asia/Tokyo に統一
  if (ss.getSpreadsheetTimeZone() !== TIMEZONE) {
    ss.setSpreadsheetTimeZone(TIMEZONE);
  }

  // 1. config シート
  const configSheet = ensureSheet_(ss, SHEET_CONFIG, ['key', 'value']);
  configSheet.getRange('A:B').setNumberFormat('@');
  if (configSheet.getLastRow() < 2) {
    configSheet.getRange(2, 1, DEFAULT_CONFIG.length, 2).setValues(DEFAULT_CONFIG);
  } else {
    const existingKeys = new Set(
      configSheet
        .getRange(2, 1, configSheet.getLastRow() - 1, 1)
        .getValues()
        .map((r) => String(r[0] || '').trim())
    );
    const missing = DEFAULT_CONFIG.filter(([k]) => !existingKeys.has(k));
    if (missing.length > 0) {
      configSheet
        .getRange(configSheet.getLastRow() + 1, 1, missing.length, 2)
        .setValues(missing);
    }
  }

  // 2. habits シート
  const habitsSheet = ensureSheet_(ss, SHEET_HABITS, [
    'habit_id',
    'name',
    'color',
    'active',
    'sort_order',
    'created_at',
  ]);
  habitsSheet.getRange('A:C').setNumberFormat('@');
  if (habitsSheet.getLastRow() < 2) {
    const nowIso = formatIsoNow_();
    const rows = DEFAULT_HABITS.map((h) => [
      h.id,
      h.name,
      h.color,
      true,
      h.sortOrder,
      nowIso,
    ]);
    habitsSheet.getRange(2, 1, rows.length, 6).setValues(rows);
  }

  // 3. logs シート（date 列を必ず書式なしテキスト @ に設定）
  const logsSheet = ensureSheet_(ss, SHEET_LOGS, ['date', 'habit_id', 'done', 'updated_at']);
  logsSheet.getRange('A:B').setNumberFormat('@');
  logsSheet.getRange('D:D').setNumberFormat('@');

  // 4. API_TOKEN（既存値があれば維持）
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty(PROP_API_TOKEN);
  let generated = false;
  if (!token) {
    token = generateToken_(32);
    props.setProperty(PROP_API_TOKEN, token);
    generated = true;
  }

  Logger.log('=== Habit Tracker setup completed ===');
  Logger.log('Spreadsheet: ' + ss.getName());
  Logger.log('API_TOKEN (' + (generated ? 'newly generated' : 'existing') + '): ' + token);
}

/**
 * GET /exec?action=state&days=30&token=...
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const token = String(params.token || '').trim();
    if (!verifyToken_(token)) {
      return jsonResponse_({
        ok: false,
        error: 'UNAUTHORIZED',
        message: 'Invalid API token.',
      });
    }

    const action = String(params.action || 'state').trim().toLowerCase();
    if (action !== 'state') {
      return jsonResponse_({
        ok: false,
        error: 'INVALID_ACTION',
        message: 'Supported GET action is "state".',
      });
    }

    const days = clampDays_(params.days);
    const state = buildState_(days);
    return jsonResponse_(state);
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: 'INTERNAL_ERROR',
      message: err && err.message ? err.message : String(err),
    });
  }
}

/**
 * POST /exec (Content-Type: text/plain;charset=utf-8 の JSON 文字列を受け取る)
 * action: "set" | "toggle"
 */
function doPost(e) {
  let lock = null;
  try {
    const rawBody = e && e.postData && e.postData.contents ? String(e.postData.contents) : '';
    if (!rawBody) {
      return jsonResponse_({
        ok: false,
        error: 'INVALID_PAYLOAD',
        message: 'Request body is empty.',
      });
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch (parseErr) {
      return jsonResponse_({
        ok: false,
        error: 'INVALID_PAYLOAD',
        message: 'Request body must be valid JSON string.',
      });
    }

    const queryToken = e && e.parameter && e.parameter.token ? String(e.parameter.token) : '';
    const token = String(payload.token || queryToken || '').trim();
    if (!verifyToken_(token)) {
      return jsonResponse_({
        ok: false,
        error: 'UNAUTHORIZED',
        message: 'Invalid API token.',
      });
    }

    const action = String(payload.action || '').trim().toLowerCase();
    if (action !== 'set' && action !== 'toggle') {
      return jsonResponse_({
        ok: false,
        error: 'INVALID_ACTION',
        message: 'Supported POST actions are "set" and "toggle".',
      });
    }

    const habitId = String(payload.habitId || '').trim();
    if (!habitId) {
      return jsonResponse_({
        ok: false,
        error: 'INVALID_PAYLOAD',
        message: '"habitId" is required.',
      });
    }

    const todayStr = formatDateYmd_(new Date());
    const dateStr = payload.date ? normalizeDate_(payload.date) : todayStr;
    if (!dateStr) {
      return jsonResponse_({
        ok: false,
        error: 'INVALID_PAYLOAD',
        message: '"date" must be formatted as YYYY-MM-DD.',
      });
    }

    if (action === 'set' && typeof payload.done !== 'boolean') {
      return jsonResponse_({
        ok: false,
        error: 'INVALID_PAYLOAD',
        message: '"done" (boolean) is required for action "set".',
      });
    }

    const days = clampDays_(payload.days);

    lock = LockService.getScriptLock();
    const acquired = lock.tryLock(10000);
    if (!acquired) {
      return jsonResponse_({
        ok: false,
        error: 'LOCK_TIMEOUT',
        message: 'Could not acquire lock. Please retry.',
      });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const habits = readActiveHabits_(ss);
    const habitExists = habits.some((h) => h.id === habitId);
    if (!habitExists) {
      return jsonResponse_({
        ok: false,
        error: 'HABIT_NOT_FOUND',
        message: 'Active habit not found: ' + habitId,
      });
    }

    const updatedDone = upsertLog_(ss, dateStr, habitId, action, payload.done);
    const state = buildState_(days);
    state.updated = {
      habitId: habitId,
      date: dateStr,
      done: updatedDone,
    };

    return jsonResponse_(state);
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: 'INTERNAL_ERROR',
      message: err && err.message ? err.message : String(err),
    });
  } finally {
    if (lock) {
      try {
        lock.releaseLock();
      } catch (_ignore) {
        // ignore release errors
      }
    }
  }
}

/**
 * 全アクティブ習慣の最新 state を構築
 */
function buildState_(days) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const config = readConfig_(ss);
  const habits = readActiveHabits_(ss);
  const logMapByHabit = readLogMapByHabit_(ss);

  const now = new Date();
  const todayStr = formatDateYmd_(now);
  const dateList = buildDateSequence_(todayStr, days);
  const last7Dates = dateList.slice(-7);

  let todayDoneTotal = 0;

  const habitStates = habits.map((habit) => {
    const doneDatesSet = logMapByHabit.get(habit.id) || new Set();
    const history = dateList.map((d) => ({
      date: d,
      done: doneDatesSet.has(d),
    }));

    const todayDone = doneDatesSet.has(todayStr);
    if (todayDone) {
      todayDoneTotal += 1;
    }

    const doneCount = history.reduce((acc, item) => acc + (item.done ? 1 : 0), 0);
    const completionRate = days > 0 ? Math.round((doneCount / days) * 100) : 0;
    const dots7Array = last7Dates.map((d) => doneDatesSet.has(d));
    const dots7 = dots7Array.map((v) => (v ? '●' : '○')).join('');
    const streak = calculateCurrentStreak_(doneDatesSet, todayStr);
    const bestStreak = calculateBestStreak_(doneDatesSet);

    return {
      id: habit.id,
      name: habit.name,
      color: habit.color,
      sortOrder: habit.sortOrder,
      todayDone: todayDone,
      streak: streak,
      bestStreak: bestStreak,
      doneCount: doneCount,
      completionRate: completionRate,
      dots7: dots7,
      dots7Array: dots7Array,
      history: history,
    };
  });

  const totalHabits = habitStates.length;
  const summaryRate = totalHabits > 0 ? Math.round((todayDoneTotal / totalHabits) * 100) : 0;

  return {
    ok: true,
    generatedAt: formatIsoNow_(now),
    timezone: TIMEZONE,
    today: todayStr,
    days: days,
    goal: {
      title: config.goal_title || '今年の目標',
      text: config.goal_text || '',
    },
    todaySummary: {
      done: todayDoneTotal,
      total: totalHabits,
      rate: summaryRate,
      text: todayDoneTotal + '/' + totalHabits,
    },
    habits: habitStates,
  };
}

/**
 * logs シートの該当 (date, habit_id) を更新または追記
 */
function upsertLog_(ss, dateStr, habitId, action, explicitDone) {
  const sheet = ensureSheet_(ss, SHEET_LOGS, ['date', 'habit_id', 'done', 'updated_at']);
  const lastRow = sheet.getLastRow();
  const nowIso = formatIsoNow_();

  let targetRow = -1;
  let currentDone = false;

  if (lastRow >= 2) {
    const values = sheet.getRange(2, 1, lastRow - 1, 3).getValues();
    for (let i = 0; i < values.length; i++) {
      const rowDate = normalizeDate_(values[i][0]);
      const rowHabitId = String(values[i][1] || '').trim();
      if (rowDate === dateStr && rowHabitId === habitId) {
        targetRow = i + 2;
        currentDone = normalizeBool_(values[i][2]);
      }
    }
  }

  const nextDone = action === 'toggle' ? !currentDone : Boolean(explicitDone);

  if (targetRow > 0) {
    const rowRange = sheet.getRange(targetRow, 1, 1, 4);
    sheet.getRange(targetRow, 1, 1, 2).setNumberFormat('@');
    sheet.getRange(targetRow, 4, 1, 1).setNumberFormat('@');
    rowRange.setValues([[dateStr, habitId, nextDone, nowIso]]);
  } else {
    const nextRow = lastRow + 1;
    sheet.getRange(nextRow, 1, 1, 2).setNumberFormat('@');
    sheet.getRange(nextRow, 4, 1, 1).setNumberFormat('@');
    sheet.getRange(nextRow, 1, 1, 4).setValues([[dateStr, habitId, nextDone, nowIso]]);
  }

  SpreadsheetApp.flush();
  return nextDone;
}

/**
 * config シート読み込み
 */
function readConfig_(ss) {
  const sheet = ss.getSheetByName(SHEET_CONFIG);
  const result = {};
  if (!sheet || sheet.getLastRow() < 2) {
    return result;
  }
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
  for (let i = 0; i < values.length; i++) {
    const key = String(values[i][0] || '').trim();
    if (!key) continue;
    result[key] = String(values[i][1] == null ? '' : values[i][1]).trim();
  }
  return result;
}

/**
 * habits シートからアクティブ習慣を sort_order 昇順で読み込み
 */
function readActiveHabits_(ss) {
  const sheet = ss.getSheetByName(SHEET_HABITS);
  if (!sheet || sheet.getLastRow() < 2) {
    return [];
  }
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 6).getValues();
  const habits = [];
  for (let i = 0; i < values.length; i++) {
    const id = String(values[i][0] || '').trim();
    if (!id) continue;
    const active = normalizeBool_(values[i][3]);
    if (!active) continue;
    const name = String(values[i][1] || id).trim();
    const color = String(values[i][2] || '#22c55e').trim() || '#22c55e';
    const sortOrderNum = Number(values[i][4]);
    const sortOrder = isNaN(sortOrderNum) ? i + 1 : sortOrderNum;
    habits.push({
      id: id,
      name: name,
      color: color,
      sortOrder: sortOrder,
      rowIndex: i,
    });
  }

  habits.sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.rowIndex - b.rowIndex;
  });

  return habits;
}

/**
 * logs シートを読み込み、habitId -> Set<YYYY-MM-DD (done=true)> に正規化
 * 同一 (date, habit_id) が複数行ある場合は下の行を優先
 */
function readLogMapByHabit_(ss) {
  const sheet = ss.getSheetByName(SHEET_LOGS);
  const map = new Map();
  if (!sheet || sheet.getLastRow() < 2) {
    return map;
  }

  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getValues();
  for (let i = 0; i < values.length; i++) {
    const dateStr = normalizeDate_(values[i][0]);
    const habitId = String(values[i][1] || '').trim();
    if (!dateStr || !habitId) continue;

    const done = normalizeBool_(values[i][2]);
    if (!map.has(habitId)) {
      map.set(habitId, new Set());
    }
    const set = map.get(habitId);
    if (done) {
      set.add(dateStr);
    } else {
      set.delete(dateStr);
    }
  }
  return map;
}

/**
 * 連続達成日数を計算
 * - 今日が完了していれば今日から遡る
 * - 今日が未完了であれば昨日から遡る（タップ前に途切れて見えない仕様）
 */
function calculateCurrentStreak_(doneDatesSet, todayStr) {
  if (!doneDatesSet || doneDatesSet.size === 0) return 0;
  let cursor = doneDatesSet.has(todayStr) ? todayStr : shiftDateYmd_(todayStr, -1);
  let streak = 0;
  while (doneDatesSet.has(cursor)) {
    streak += 1;
    cursor = shiftDateYmd_(cursor, -1);
  }
  return streak;
}

/**
 * 過去最大の連続達成日数を計算
 */
function calculateBestStreak_(doneDatesSet) {
  if (!doneDatesSet || doneDatesSet.size === 0) return 0;
  const sorted = Array.from(doneDatesSet).sort();
  let best = 0;
  let current = 0;
  let prev = null;

  for (let i = 0; i < sorted.length; i++) {
    const d = sorted[i];
    if (prev && shiftDateYmd_(prev, 1) === d) {
      current += 1;
    } else {
      current = 1;
    }
    if (current > best) best = current;
    prev = d;
  }
  return best;
}

/**
 * todayStr を最終日とする連続 days 日間の YYYY-MM-DD 配列を作成
 */
function buildDateSequence_(todayStr, days) {
  const list = [];
  for (let offset = -(days - 1); offset <= 0; offset++) {
    list.push(shiftDateYmd_(todayStr, offset));
  }
  return list;
}

/**
 * YYYY-MM-DD を日単位でシフト（UTC基準で安全に加減算）
 */
function shiftDateYmd_(ymd, deltaDays) {
  const parts = ymd.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const dt = new Date(Date.UTC(year, month, day + deltaDays));
  const y = dt.getUTCFullYear();
  const m = ('0' + (dt.getUTCMonth() + 1)).slice(-2);
  const d = ('0' + dt.getUTCDate()).slice(-2);
  return y + '-' + m + '-' + d;
}

/**
 * スプレッドシートセル値を YYYY-MM-DD（Asia/Tokyo）へ正規化
 * Date / シリアル値 / YYYY-MM-DD / YYYY/M/D / ISO文字列に対応
 */
function normalizeDate_(value) {
  if (value === null || value === undefined || value === '') return '';

  if (Object.prototype.toString.call(value) === '[object Date]') {
    if (isNaN(value.getTime())) return '';
    return Utilities.formatDate(value, TIMEZONE, 'yyyy-MM-dd');
  }

  if (typeof value === 'number' && !isNaN(value)) {
    // Google Sheets serial date (1899-12-30 origin, date part only)
    const epochMs = Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000;
    const dt = new Date(epochMs);
    const y = dt.getUTCFullYear();
    const m = ('0' + (dt.getUTCMonth() + 1)).slice(-2);
    const d = ('0' + dt.getUTCDate()).slice(-2);
    return y + '-' + m + '-' + d;
  }

  const str = String(value).trim();
  if (!str) return '';

  // YYYY-MM-DD or YYYY/MM/DD (with optional time suffix)
  const match = str.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:$|[\sT])/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return '';
    const dt = new Date(Date.UTC(year, month - 1, day));
    if (
      dt.getUTCFullYear() !== year ||
      dt.getUTCMonth() !== month - 1 ||
      dt.getUTCDate() !== day
    ) {
      return '';
    }
    return (
      String(year) +
      '-' +
      ('0' + month).slice(-2) +
      '-' +
      ('0' + day).slice(-2)
    );
  }

  return '';
}

function normalizeBool_(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value === 1;
  const s = String(value || '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes' || s === 'done';
}

function formatDateYmd_(date) {
  return Utilities.formatDate(date || new Date(), TIMEZONE, 'yyyy-MM-dd');
}

function formatIsoNow_(date) {
  return Utilities.formatDate(date || new Date(), TIMEZONE, "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function clampDays_(rawDays) {
  const n = parseInt(rawDays, 10);
  if (isNaN(n)) return DEFAULT_DAYS;
  return Math.max(MIN_DAYS, Math.min(MAX_DAYS, n));
}

function ensureSheet_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0 && headers && headers.length > 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function verifyToken_(token) {
  const expected = PropertiesService.getScriptProperties().getProperty(PROP_API_TOKEN);
  if (!expected || !token) return false;
  return timingSafeEqual_(token, expected);
}

function timingSafeEqual_(a, b) {
  const sa = String(a);
  const sb = String(b);
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function generateToken_(length) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    Utilities.getUuid() + ':' + new Date().getTime() + ':' + Math.random()
  );
  let out = '';
  for (let i = 0; i < length; i++) {
    const b = bytes[i % bytes.length];
    const idx = ((b < 0 ? b + 256 : b) + Math.floor(Math.random() * 256)) % chars.length;
    out += chars.charAt(idx);
  }
  return out;
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
