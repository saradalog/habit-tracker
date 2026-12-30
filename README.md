# Habit Tracker（PWA + Google Sheets / GAS + 外部ウィジェット）

ビルド不要の **PWA（GitHub Pages）** と **Googleスプレッドシート（Apps Script Web API）**、さらに **Android（KWGT + HTTP Request Shortcuts）** / **iOS・iPadOS（Scriptable）** ウィジェットを連携した習慣トラッカーです。

## 特徴

- **目標バナーを常時表示**: `config` シートで管理する目標（初期値: `今年の目標` / `今年の目標を設定してください`）をPWAヘッダー直下とウィジェット上部に常に表示。
- **5習慣を1画面（`100dvh`）に一覧表示**: 初期5習慣（読書・英語・運動・学習・振り返り、`habits` シートで自由に変更可）のカードと30日ヒートマップ（15列×2行）をダークUIの1画面に凝縮。
- **楽観的UI + 直列送信キュー + 自動ロールバック**: タップ直後に即時反映し、裏でGASへ直列送信。失敗時は直前の確定状態へ自動復元。
- **過去日修正対応**: 30日ヒートマップ上の過去日セルをタップして修正可能（日付と習慣名をトースト表示して誤タップに気づきやすく設計）。
- **認証情報はコード非直書き**: GAS URL と `API_TOKEN` は設定モーダルから端末の `localStorage` にのみ保存。

## ファイル構成

```text
.
├── README.md
├── gas/
│   └── Code.gs                  # GASバックエンド（setup / doGet / doPost）
└── docs/                        # GitHub Pages 公開用ディレクトリ
    ├── index.html
    ├── styles.css
    ├── app.js
    ├── manifest.webmanifest
    ├── sw.js
    ├── WIDGET_SETUP.md          # Android(KWGT) / iOS(Scriptable) 設定手順
    └── icons/
        ├── icon-192.png
        └── icon-512.png
```

## セットアップ手順

### 1. Googleスプレッドシート & GAS バックエンド
1. 新規 Google スプレッドシートを作成し、メニュー **拡張機能 → Apps Script** を開く。
2. `gas/Code.gs` の内容をすべて貼り付けて保存する。
3. 上部メニューの実行関数に **`setup`** を選択して1回実行（初回は権限承認が必要）。
   - `config` / `habits` / `logs` シートと初期データが自動作成されます。
   - 実行ログに表示された **`API_TOKEN`** を控えます（後から確認する場合は「プロジェクトの設定 → スクリプト プロパティ」を参照）。
4. 右上の **デプロイ → 新しいデプロイ** をクリック:
   - 種類: **ウェブアプリ**
   - 次のユーザーとして実行: **自分**
   - アクセスできるユーザー: **全員**
5. 発行された **ウェブアプリ URL（末尾 `/exec`）** を控えます。

### 2. PWA の公開（GitHub Pages）
1. このリポジトリを GitHub に push します。
2. リポジトリの **Settings → Pages** を開きます。
3. **Source** を `Deploy from a branch`、ブランチの公開フォルダを **`/docs`** に設定して保存します。
4. 公開された URL（`https://<user>.github.io/<repo>/`）をスマホのブラウザで開き、初回表示される設定モーダルに **GAS WebアプリURL** と **`API_TOKEN`** を入力して「保存して同期」を押します。
5. ブラウザメニューから「ホーム画面に追加」で PWA としてインストールできます。

### 3. 外部ウィジェット連携
Android（KWGT + HTTP Request Shortcuts）および iPad / iPhone（Scriptable）の詳しい設定手順・数式・コードは [`docs/WIDGET_SETUP.md`](./docs/WIDGET_SETUP.md) を参照してください。

## API 仕様概要

### `GET /exec?action=state&days=30&token=<API_TOKEN>`
全アクティブ習慣の今日の進捗・連続日数・達成率・直近7日ドット・30日履歴・目標を一括返却します。

### `POST /exec`
CORSプリフライト回避のため、`Content-Type: text/plain;charset=utf-8` で JSON 文字列を送信します（`LockService` による排他制御あり）。

- **`action: "set"`**（PWAから使用）:
  ```json
  { "action": "set", "token": "<API_TOKEN>", "habitId": "habit1", "date": "2026-12-29", "done": true, "days": 30 }
  ```
- **`action: "toggle"`**（外部ウィジェット・ショートカットから使用）:
  ```json
  { "action": "toggle", "token": "<API_TOKEN>", "habitId": "habit1", "days": 30 }
  ```
