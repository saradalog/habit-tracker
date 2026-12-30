# 外部ウィジェット連携ガイド（Android / iPhone・iPad）

GAS Webアプリ（`/exec`）の JSON レスポンスを使い、ホーム画面に **「目標バナー ＋ 5習慣一覧（習慣名・直近7日ドット・連続日数・今日の状態）」** を大きく表示・ワンタップ更新するための設定手順です。

---

## 事前に控える値

| 項目 | 例 |
| --- | --- |
| `GAS_URL` | `https://script.google.com/macros/s/AKfycb.../exec` |
| `API_TOKEN` | `setup()` 実行時に生成された `API_TOKEN` |
| `PWA_URL` | `https://<user>.github.io/<repo>/` |

状態取得用URL（GET）:

```text
https://script.google.com/macros/s/AKfycb.../exec?action=state&days=30&token=YOUR_API_TOKEN
```

初期登録される5習慣の `habitId` と配列インデックス（`sort_order` 順）:

| Index | `habitId` | 習慣名 | カラー |
| :---: | --- | --- | --- |
| `0` | `habit1` | 読書 | `#38bdf8` |
| `1` | `habit2` | 英語 | `#58cc02` |
| `2` | `habit3` | 運動 | `#f97316` |
| `3` | `habit4` | 学習 | `#a855f7` |
| `4` | `habit5` | 振り返り | `#eab308` |

---

## 1. Android（KWGT + HTTP Request Shortcuts）

ホーム画面に **4×4 または 5×4 サイズ** のウィジェットを配置し、各習慣の行をタップするだけでワンタップ更新できる構成です。

### 1.1 必要なアプリ
1. **KWGT Kustom Widget Maker**（Pro推奨）
2. **HTTP Request Shortcuts**（無料・オープンソース）

### 1.2 HTTP Request Shortcuts で5習慣分のトグルを作成

各習慣（5件）ごとにショートカットを作成します。

1. HTTP Request Shortcuts を開き、右下の `+` → **Regular HTTP Request** を選択
2. 以下のように設定:
   - **Name**: 例 `Habit: 読書`（5習慣それぞれ作成）
   - **Method**: `POST`
   - **URL**: `https://script.google.com/macros/s/AKfycb.../exec`
   - **Request Body / Parameters**:
     - **Request Body Type**: `Custom Text`
     - **Content-Type**: `text/plain;charset=utf-8`
     - **Body**:
       ```json
       {"action":"toggle","token":"YOUR_API_TOKEN","habitId":"habit1","days":30}
       ```
       ※ 残り4件は `"habitId"` を `"habit2"` / `"habit3"` / `"habit4"` / `"habit5"` に変更
   - **Response Handling**:
     - **Display Type**: `Show Toast`（または `None`）
     - 実行完了メッセージを確認したい場合は **Scripting → Run on Success** に以下を記述すると便利です:
       ```javascript
       const res = JSON.parse(response.body);
       if (res.ok && res.updated) {
         const state = res.updated.done ? "完了 ✓" : "未完了 ○";
         showToast(`${res.updated.habitId}: ${state} (${res.todaySummary.text})`);
       }
       ```
3. **（任意）更新直後に KWGT を即時リフレッシュする連携**
   - HTTP Request Shortcuts の **Scripting → Run on Success** の末尾に、KWGTの画面更新トリガーを追加するか、KWGT側のタッチアクションを「1. ショートカット起動」＋「2. Kustom Action（Force RSS/Text/XML update）」の2アクションに設定します。
   - **おすすめ設定**: KWGT の各行のタッチ設定に以下の2つを登録:
     1. `Launch Shortcut` → HTTP Request Shortcuts の該当習慣ショートカット
     2. `Kustom Action` → `Force RSS/Text/XML Update`（※ 通信反映までの1〜2秒後に手動タップ再更新したい場合は、ヘッダーの達成数ピルにも `Force RSS/Text/XML Update` を割り当てておくと確実です）

---

### 1.3 KWGT ウィジェットのレイアウト構成（画面一杯表示）

ホーム画面に大きめの KWGT（推奨 **4×4** または **5×4**）を置き、以下を設定します。

#### Step 1: グローバル変数（Globals タブ）
URLを1か所にまとめ、重複通信と編集の手間を減らします。

| 名前 | 種別 | 値 |
| --- | --- | --- |
| `api_url` | Text | `https://script.google.com/macros/s/AKfycb.../exec?action=state&days=30&token=YOUR_API_TOKEN` |
| `bg_card` | Color | `#FF121827` |
| `bg_done` | Color | `#FF1A2838` |
| `text_main` | Color | `#FFF1F5F9` |
| `text_sub` | Color | `#FF94A3B8` |

※ KWGT本体の設定 → **Network Refresh** を `30分`〜`1時間` に設定し、バッテリー消費を抑えつつ最新状態を維持してください。

#### Step 2: 階層構造（Items タブ）
`Stack Group（縦積み / Vertical Left）` 1つの中に **上部バナー + 5行の習慣カード** を配置します。

```text
Root
├── Shape (背景角丸矩形: 色 #FF0B0F19, 角丸 28, ウィジェット全面)
└── Stack Group (Vertical, Padding 20, Margin 10)
    ├── Overlap Group [ヘッダー & 目標バナー]
    │   ├── Shape (角丸背景 #FF162238, 枠線 #4438BDF8)
    │   └── Stack Group (Vertical, Padding 14)
    │       ├── Stack Group (Horizontal: 目標タイトル + 今日達成数)
    │       └── Text (目標本文)
    ├── Overlap Group [習慣行 0: habit1]  ← Touch: ショートカット(読書)
    ├── Overlap Group [習慣行 1: habit2]  ← Touch: ショートカット(英語)
    ├── Overlap Group [習慣行 2: habit3]  ← Touch: ショートカット(運動)
    ├── Overlap Group [習慣行 3: habit4]  ← Touch: ショートカット(学習)
    └── Overlap Group [習慣行 4: habit5]  ← Touch: ショートカット(振り返り)
```

#### Step 3: 上部「目標バナー」と今日サマリの数式

- **目標タイトル（Text）**:
  ```text
  $wg(gv(api_url), json, .goal.title)$
  ```
- **今日の日付 & 達成サマリ（Text）**:
  ```text
  $wg(gv(api_url), json, .today)$  [$wg(gv(api_url), json, .todaySummary.text)$]
  ```
- **目標本文（Text）**:
  ```text
  $wg(gv(api_url), json, .goal.text)$
  ```
- **ヘッダータッチアクション**: `Kustom Action` → `Force RSS/Text/XML Update`（手動リフレッシュボタン兼用）

#### Step 4: 各習慣行（インデックス `i = 0, 1, 2, 3, 4`）の数式

各習慣行（`Overlap Group`）の中に、背景角丸矩形＋左アクセントバー＋テキスト群＋右端ステータスバッジを配置します。
以下は **0番目（`habit1`）** の例です。1〜4番目は `.habits[0]` を `.habits[1]` 〜 `.habits[4]` に書き換えて複製してください。

- **行背景の塗り色（Paint → Color 数式）**:
  ```text
  $if(wg(gv(api_url), json, .habits[0].todayDone)=true, gv(bg_done), gv(bg_card))$
  ```
- **左端カラーバーの塗り色（Paint → Color 数式）**:
  ```text
  $wg(gv(api_url), json, .habits[0].color)$
  ```
- **習慣名（Text）**:
  ```text
  $wg(gv(api_url), json, .habits[0].name)$
  ```
- **直近7日ドット ＋ 連続日数 ＋ 達成率（Text）**:
  ```text
  $wg(gv(api_url), json, .habits[0].dots7)$   🔥$wg(gv(api_url), json, .habits[0].streak)$日  $wg(gv(api_url), json, .habits[0].completionRate)$%
  ```
- **右端：今日の状態バッジ文字（Text）**:
  ```text
  $if(wg(gv(api_url), json, .habits[0].todayDone)=true, "✓ 完了", "○ 未")$
  ```
- **右端：今日の状態バッジ背景色（Paint → Color 数式）**:
  ```text
  $if(wg(gv(api_url), json, .habits[0].todayDone)=true, wg(gv(api_url), json, .habits[0].color), "#FF243047")$
  ```
- **右端：今日の状態バッジ文字色（Paint → Color 数式）**:
  ```text
  $if(wg(gv(api_url), json, .habits[0].todayDone)=true, "#FF08101C", "#FFCBD5E1")$
  ```
- **行全体のタッチアクション（Touch タブ）**:
  - `Launch Shortcut` → HTTP Request Shortcuts の該当習慣ショートカットを選択

---

## 2. iPad / iPhone（Scriptable — Large ウィジェット想定）

App Store から **Scriptable**（無料）をインストールし、新規スクリプトとして下記コードを貼り付けます。

### 2.1 セットアップ手順
1. Scriptable アプリを開き、右上の `+` で新規スクリプトを作成（名前例: `HabitTrackerWidget`）
2. 下のコードを貼り付け、先頭の `GAS_URL` / `API_TOKEN` / `PWA_URL` をご自身の環境に合わせて書き換える
3. 一度再生ボタン `▶` で実行し、Large ウィジェットのプレビュー表示を確認
4. ホーム画面長押し → `+` → **Scriptable** → **Large** サイズを追加
5. ウィジェット長押し → **ウィジェットを編集** → `Script` に `HabitTrackerWidget` を選択、`When Interacting` を `Open URL`（または `Run Script`）に設定

### 2.2 Scriptable ウィジェットコード（Largeサイズ対応）

```javascript
// =====================================================
// Habit Tracker Widget for Scriptable (Large)
// 上部: 目標バナー + 今日サマリ
// 下部: 5習慣一覧（習慣名・直近7日ドット・連続日数・今日の状態）
// =====================================================

const GAS_URL = "https://script.google.com/macros/s/YOUR_DEPLOY_ID/exec";
const API_TOKEN = "YOUR_API_TOKEN";
const PWA_URL = "https://YOUR_GITHUB_USER.github.io/YOUR_REPO/";
const DAYS = 30;

// オフライン時のキャッシュ保存先
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), "habit_tracker_widget_cache.json");

async function fetchState() {
  const url = `${GAS_URL}?action=state&days=${DAYS}&token=${encodeURIComponent(API_TOKEN)}&_ts=${Date.now()}`;
  const req = new Request(url);
  req.timeoutInterval = 15;
  try {
    const json = await req.loadJSON();
    if (json && json.ok) {
      fm.writeString(cachePath, JSON.stringify(json));
      return { data: json, cached: false };
    }
    throw new Error((json && json.message) || "API error");
  } catch (err) {
    if (fm.fileExists(cachePath)) {
      const cachedJson = JSON.parse(fm.readString(cachePath));
      return { data: cachedJson, cached: true };
    }
    throw err;
  }
}

function buildWidget(state, isCached) {
  const widget = new ListWidget();
  widget.backgroundColor = new Color("#0b0f19");
  widget.setPadding(12, 13, 12, 13);
  widget.spacing = 6;
  if (PWA_URL && PWA_URL.startsWith("http")) {
    widget.url = PWA_URL;
  }

  // --- 上部: 目標バナー ---
  const goalBox = widget.addStack();
  goalBox.layoutVertically();
  goalBox.backgroundColor = new Color("#141e33");
  goalBox.cornerRadius = 10;
  goalBox.borderColor = new Color("#38bdf8", 0.35);
  goalBox.borderWidth = 1;
  goalBox.setPadding(7, 10, 7, 10);
  goalBox.spacing = 3;

  const goalHeader = goalBox.addStack();
  goalHeader.layoutHorizontally();
  goalHeader.centerAlignContent();

  const goalTitle = goalHeader.addText((state.goal && state.goal.title) || "今年の目標");
  goalTitle.font = Font.boldSystemFont(11);
  goalTitle.textColor = new Color("#7dd3fc");

  goalHeader.addSpacer();

  const summaryStr = state.todaySummary ? state.todaySummary.text : "";
  const dateShort = state.today ? state.today.slice(5).replace("-", "/") : "";
  const headerRight = goalHeader.addText(
    `${dateShort}  ${summaryStr}${isCached ? " (cache)" : ""}`
  );
  headerRight.font = Font.boldSystemFont(11);
  const allDone =
    state.todaySummary &&
    state.todaySummary.total > 0 &&
    state.todaySummary.done >= state.todaySummary.total;
  headerRight.textColor = allDone ? new Color("#4ade80") : new Color("#cbd5e1");

  const goalBody = goalBox.addText((state.goal && state.goal.text) || "");
  goalBody.font = Font.boldSystemFont(12);
  goalBody.textColor = new Color("#f8fafc");
  goalBody.lineLimit = 2;

  // --- 下部: 5習慣一覧 ---
  const habits = Array.isArray(state.habits) ? state.habits.slice(0, 5) : [];

  for (const h of habits) {
    const accent = new Color(h.color || "#38bdf8");

    const row = widget.addStack();
    row.layoutHorizontally();
    row.centerAlignContent();
    row.backgroundColor = h.todayDone ? new Color("#162336") : new Color("#121827");
    row.cornerRadius = 10;
    row.borderColor = h.todayDone ? new Color(h.color || "#38bdf8", 0.45) : new Color("#94a3b8", 0.16);
    row.borderWidth = 1;
    row.setPadding(6, 9, 6, 9);
    row.spacing = 8;

    // 左端カラーバー
    const bar = row.addStack();
    bar.size = new Size(4, 30);
    bar.cornerRadius = 2;
    bar.backgroundColor = accent;

    // 中央: 習慣名 + 直近7日ドット + 連続日数・達成率
    const mid = row.addStack();
    mid.layoutVertically();
    mid.spacing = 3;

    const nameText = mid.addText(h.name || h.id);
    nameText.font = Font.boldSystemFont(13);
    nameText.textColor = new Color("#f1f5f9");
    nameText.lineLimit = 1;

    const subRow = mid.addStack();
    subRow.layoutHorizontally();
    subRow.centerAlignContent();
    subRow.spacing = 6;

    // 直近7日ドット（色分け描画）
    const dotsStack = subRow.addStack();
    dotsStack.layoutHorizontally();
    dotsStack.spacing = 2;
    const arr = Array.isArray(h.dots7Array) ? h.dots7Array : [];
    for (const done of arr) {
      const dot = dotsStack.addText(done ? "●" : "○");
      dot.font = Font.systemFont(9);
      dot.textColor = done ? accent : new Color("#64748b");
    }

    const statsText = subRow.addText(`🔥${h.streak}日  ${h.completionRate}%`);
    statsText.font = Font.mediumSystemFont(11);
    statsText.textColor = new Color("#94a3b8");
    statsText.lineLimit = 1;

    row.addSpacer();

    // 右端: 今日の状態バッジ
    const badge = row.addStack();
    badge.centerAlignContent();
    badge.backgroundColor = h.todayDone ? accent : new Color("#1e293b");
    badge.cornerRadius = 7;
    badge.setPadding(4, 8, 4, 8);

    const badgeText = badge.addText(h.todayDone ? "✓ 完了" : "○ 未");
    badgeText.font = Font.boldSystemFont(11);
    badgeText.textColor = h.todayDone ? new Color("#08101c") : new Color("#cbd5e1");
  }

  // 次回更新目安（15分後）
  const nextRefresh = new Date(Date.now() + 15 * 60 * 1000);
  widget.refreshAfterDate = nextRefresh;

  return widget;
}

function buildErrorWidget(message) {
  const widget = new ListWidget();
  widget.backgroundColor = new Color("#0b0f19");
  widget.setPadding(16, 16, 16, 16);
  const title = widget.addText("Habit Tracker");
  title.font = Font.boldSystemFont(15);
  title.textColor = new Color("#f87171");
  widget.addSpacer(6);
  const msg = widget.addText(String(message));
  msg.font = Font.systemFont(12);
  msg.textColor = new Color("#cbd5e1");
  return widget;
}

async function main() {
  let widget;
  try {
    const { data, cached } = await fetchState();
    widget = buildWidget(data, cached);
  } catch (err) {
    widget = buildErrorWidget(err.message || err);
  }

  if (config.runsInWidget) {
    Script.setWidget(widget);
  } else {
    await widget.presentLarge();
  }
  Script.complete();
}

await main();
```

### 2.3 iOS / iPadOS でホーム画面からワンタップ更新したい場合（Apple ショートカット併用）
iOS のウィジェットは OS 仕様上、タップでアプリ/URLを開く動作が基本ですが、Apple 標準の **ショートカット** アプリで各習慣のトグルを作ることもできます。

1. 「ショートカット」アプリで新規ショートカットを作成（例: `読書を完了`）
2. アクション **「URLの内容を取得」** を追加:
   - URL: `https://script.google.com/macros/s/YOUR_DEPLOY_ID/exec`
   - 方法: `POST`
   - ヘッダ: `Content-Type` = `text/plain;charset=utf-8`
   - 本文: ファイル（またはテキスト変数）として以下を送信:
     ```json
     {"action":"toggle","token":"YOUR_API_TOKEN","habitId":"habit1","days":30}
     ```
3. 続けて Scriptable の **「Run Script」** アクション（`HabitTrackerWidget`）を追加すると、更新後にウィジェットキャッシュも最新化されます。
4. ホーム画面にショートカットウィジェットを並べるか、PWA（Safari → 共有 → ホーム画面に追加）から全5習慣をワンタップ更新できます。
