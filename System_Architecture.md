# System Architecture

## 1. 全体構成

- `db`: MySQL 8.0
- `app`: Node.js / Express API + 静的ファイル配信
- `backup`: DBダンプ用コンテナ（運用補助）

Compose定義は `docker-compose.yml` にあります。

## 2. レイヤ構成

バックエンドは次の責務分離を採用しています。

- Route層:
  - ルーティング定義
  - 認証・バリデーション・共通ハンドラの適用
- Controller層:
  - HTTP入出力の整形
  - Service呼び出し
- Service層:
  - 業務ロジック
  - DBアクセスと副作用（通知など）
- DBユーティリティ層:
  - コネクションプール
  - トランザクション共通化

## 3. 横断的関心事

### 3.1 バリデーション

- `zod` スキーマを `validate` ミドルウェアで適用
- Public/Admin APIともに、入力検証はRoute層の `validate` で統一

### 3.2 エラーハンドリング

- `AppError` 系例外 + 共通 `errorHandler`
- クライアント向けに `code` を含む標準形式で返却

### 3.3 非同期例外

- `asyncHandler` で非同期Routeの例外捕捉を共通化

### 3.4 トランザクション

- `withTransaction` で `begin/commit/rollback/release` を統一管理

## 4. データモデル

主要テーブル:

- `users`: 利用者マスタ（`is_active` で論理無効化、`student_id` はユニーク・NULL許容）
- `status_logs`: 打刻履歴（`deleted_at` で論理削除）
- `audit_logs`: 管理操作など監査ログ
- `monthly_summaries`: 月次集計
- `achievements`: 実績マスタ
- `user_achievements`: ユーザー実績（永久実績の解除履歴）
- `monthly_achievement_logs`: 月次実績の解除履歴（ユーザー x 実績 x 年月）

補足:

- `student_id` カラムは既存DB向けに起動時の安全な存在確認付きALTERで追加される
- 実績の定義（名称、説明、月次/永久、バッジ扱い、隠し実績）は `achievements` テーブルで管理
- 月次実績の「今月の解除状況」は `monthly_achievement_logs` で判定
- 永久実績の解除状況は `user_achievements` で判定
- 「月次実績を通算何回解除したか」は `monthly_achievement_logs` とアーカイブを集計して算出

初期DDLは `db/init.sql` を参照してください。

## 5. バッチ・定期処理

`backend/jobs/scheduler.js` でcron処理を登録します。

- AWAYタイムアウト補正（毎分）:
  - `AWAY_WARNING_HOURS` 超過の `AWAY` ユーザーを `OUT` へ自動補正
  - `users` 更新、`status_logs` 追記、`audit_logs` 追記を同一トランザクションで実施
  - 補正後にSSE (`status_changed`) とWebhook通知を送信
- 日次自動リセット（`DAILY_AUTO_RESET_CRON`）:
  - `AUTO_RESET_THRESHOLD_HOURS` 超過の在室ユーザー（`current_status != 'OUT'`）を `OUT` へ補正
  - `was_auto_reset = TRUE` を設定し、画面側の警告表示に利用
- 外部退室の取り込み（内部ループ）:
  - 遠隔の退出のキュー（`REMOTE_CHECKOUT_URL`、見本は `examples/gas/`）をポーリングして退室要求を取得（URL が空なら何もしない）
  - 同一ユーザーの多重要求は最新要求を採用して `OUT` を反映
  - 在室者数・時間帯に応じてポーリング間隔を動的調整
- 月次バッチ（`MONTHLY_BATCH_CRON`）:
  - 前月の `monthly_summaries` 自動集計値を更新
  - 保持期間超過データをアーカイブ（有効時）し、DB本体から削除
  - 対象は `status_logs`, `audit_logs`, `monthly_achievement_logs`

## 6. 時刻と業務日

- タイムゾーンはJST前提
- 業務日境界は `BUSINESS_DAY_START_HOUR`（例: 04:00）
- 連続日数・日次実績判定・日別統計に影響
- `GET /api/runtime-config` はサーバ計算済みの業務日（`current_business_year/month/day`）を返す
- フロントは `backend/public/shared.js` を通じて業務日・設定取得を共通化し、画面ごとの重複実装を避ける

## 7. 通知

- SSEでフロントエンドへ在室更新を配信
- Webhook通知に対応（`WEBHOOK_URL` を設定したときだけ。空なら送る準備もしない）
- カードの紐づけモードの待機状態はアプリプロセス内メモリで管理（60秒タイムアウト）

主なSSEイベント:

- `status_changed`: 打刻更新、または自動補正による状態変化
- `achievement_unlocked`: 実績解除
- `users_changed`: ユーザー作成/更新/無効化
- `stats_changed`: ログ無効化、実績取り消しなど統計に影響する管理操作
- `linking_mode_changed`: 紐づけモード開始/取消/タイムアウト
- `student_id_linked`: カードの紐づけ完了（カードの番号は送らない）

## 7.1 実績仕様（要点）

このシステムの実績は「月次実績」と「永久実績」の2系統です。

月次実績（毎月判定）:

- `ビギナー来室バッジ`: 当月に5日来室
- `ブロンズ来室バッジ`: 当月に10日来室
- `シルバー来室バッジ`: 当月に20日来室
- `朝活マスター`: 当月に06:00-08:00の `IN` 日を3日達成
- `夜活マスター`: 当月に21:00以降（業務日境界考慮）の `IN` 日を3日達成
- `平日コンプリート`: 当月の平日全日来室
- `スタートダッシュ`: 毎月1日から3日までに1回以上 `IN`
- `離席常習犯`: 当月に `AWAY` を6時間以上（`AWAY_WARNING_HOURS`）継続した区間が1回以上ある

永久実績（通算判定）:

- `忘れ物？`: `IN` から5分以内に `OUT`
- `シンデレラ`: 23:55から23:59の間に任意のステータス変更
- `浦島太郎`: 前回 `IN` から30日以上空けて `IN`
- `天の岩戸`: `DARKROOM` 6時間以上の直後に `IN` または `OUT`
- `吸血鬼`: その日の打刻が00:00-05:59のみで、かつ `IN` を含む
- `昼活`: 10:00-13:59に `IN`
- `連続来室30日`: 30日連続で来室
- `継続王`: `ブロンズ来室バッジ` を通算5回獲得
- `継続王 銀`: `シルバー来室バッジ` を通算5回獲得
- `朝活継続王`: `朝活マスター` を通算5回獲得
- `夜活継続王`: `夜活マスター` を通算5回獲得
- `スタートダッシュ継続王`: `スタートダッシュ` を通算5回獲得
- `ビギナー来室継続王`: `ビギナー来室バッジ` を通算5回獲得
- `離席常習継続王`: `離席常習犯` を通算5回獲得
- `平日コンプリート継続王`: `平日コンプリート` を通算5回獲得
- `猛暑日`: 気温30度以上のときに到達（場所の名前は `config/lab.json`）
- `土日制覇`: その月の全土日に来室
- `連続来室7日`: 7日連続で来室
- `反復横跳び`: 1時間以内に `IN` と `AWAY` を3往復

実装上の注意:

- 実績判定は打刻更新時に `backend/services/achievements.js` で実施
- 月次実績は対象年月ごとに `monthly_achievement_logs` へ記録
- 永久実績は `user_achievements` へ記録
- 一部実績は隠し実績（未解除時に名称/説明を伏せる）

## 8. 保持期間とアーカイブ

- `status_logs` と `monthly_achievement_logs` は保持期間超過で削除
- 削除前に圧縮CSVへ退避可能
- 保持期間外データに対する管理操作は制限される
- 月次実績アーカイブは `*.counts.json` インデックスを併用し、累計回数参照時の毎回CSV全走査を避ける
- アプリプロセス内ではインデックス読込結果をメモリキャッシュし、同一ファイルの再解凍を抑制する
- `status_logs` アーカイブ読み込みもファイル単位キャッシュを持ち、統計APIの同一月再参照で再解凍を抑制する

## 9. フロント統計更新方針

- 統計画面のSSE自動再読込は当月表示中のみ実行する
- 過去月表示中は高コスト再読込を抑制し、手動更新に任せる
- 統計API呼び出しはin-flight制御で多重実行を避ける

## 10. 活動レポートPDFアーキテクチャ

管理者向け全期間活動レポートは次の構成で生成されます。

- API: `GET /api/admin/users/:id/activity-report.pdf`
- 認証: `x-admin-token`
- 実装層:
  - Route: `backend/routes/adminRoutes.js`
  - Controller: `backend/controllers/adminController.js`
  - Service(集計/監査): `backend/services/adminService.js`
  - Service(PDF描画): `backend/services/activityReportPdf.js`

### 10.1 集計データソース

- 近傍データ: `status_logs`（`status='IN'`, `deleted_at IS NULL`）
- 保持期間外: 月次アーカイブCSV（`archive/status_logs_YYYY-MM.csv.gz`）
- これらを統合して「来室日の集合」を構築

### 10.2 レイアウト方針

- A4縦1ページ
- KPIカード + 年別集計 + 永久実績名 + ドットマップ
- ドットマップはレイアウト解像度（列×行）を動的計算

### 10.3 フォント要件

- PDFKitで日本語描画するため、コンテナ内にTTF/OTFフォントが必要
- 現行は `backend/Dockerfile` で日本語フォントを導入
- フォント未解決時は文字化け回避のため生成を失敗させる（HTTP 500）
