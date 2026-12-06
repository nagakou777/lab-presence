# Development Guide

このドキュメントは、このシステムを初めて改修する開発者向けに、全体の開発フローを時系列で説明します。

## 1. 最初の30分でやること

### 1.1 先に読むドキュメント

次の順番で読むと全体像を掴みやすいです。

1. README.md
2. System_Architecture.md
3. API_Specification.md
4. Admin_Guide.md

### 1.2 ローカル起動

```bash
cd lab-presence
cp .env.example .env   # パスワードを書く
docker compose up -d --build
```

見本のデータを入れるときは README の「見本のデータ」。

確認:

- 一般画面: http://localhost:8080
- 管理画面: http://localhost:8080/admin

### 1.3 まず触る画面

1. 一般画面で打刻
2. 実績画面で解除状態確認
3. 統計画面で月次/日次表示確認
4. 管理画面でログ検索と無効化操作確認

## 2. システム全体の実装マップ

### 2.1 バックエンド

- routes: 入口定義、認証、バリデーション適用
- controllers: HTTP入出力整形
- services: 業務ロジックとDB操作
- db: 接続とトランザクション共通化
- jobs: 定期処理

### 2.2 フロントエンド

- 一般画面: backend/public/index.html, backend/public/app.js
- 実績画面: backend/public/achievements.html, backend/public/achievements.js
- 統計画面: backend/public/stats.html, backend/public/stats.js
- 管理画面: backend/public/admin.html, backend/public/admin.js
- 共通: backend/public/shared.js

### 2.3 重要な業務ロジック

- ステータス更新: backend/services/statusService.js
- 実績判定: backend/services/achievements.js
- 管理操作: backend/services/adminService.js
- 公開API集計: backend/services/publicService.js
- 定期処理: backend/jobs/scheduler.js

## 3. 改修の標準フロー

### 3.1 要件整理

- 何を変えるか
- どの画面/APIに影響するか
- データモデル変更が必要か
- 既存定期処理への影響があるか

### 3.2 影響範囲の特定

- Route, Controller, Service, Front, Docs, Test のどこに変更が入るかを先に洗い出す
- 仕様のみ変更か、実装変更も必要かを切り分ける

### 3.3 実装

基本方針:

- Routeは薄く保つ
- 業務ロジックはServiceに集約
- 入力検証は zod スキーマで実施
- 変更が複数テーブルに及ぶ場合はトランザクションを使う

### 3.4 検証

- 変更箇所のユニットテストを追加/更新
- 既存の関連テストを実行
- 画面操作で最小限の手動確認を実施

### 3.5 ドキュメント更新

- 実装と同時に更新
- 差分だけでなく、初見者が理解できる全体記述に寄せる

## 4. 代表的な改修手順

### 4.1 API追加・変更

1. validation/schemas.js にスキーマ追加
2. service に業務処理追加
3. controller にハンドラ追加
4. route に配線
5. API_Specification.md 更新

### 4.2 実績ロジック変更

対象: backend/services/achievements.js

確認観点:

- 月次か永久か
- 判定の時刻境界（JST/業務日境界）
- 同一条件の重複解除防止
- 取り消し時の運用整合

### 4.3 定期処理変更

対象: backend/jobs/scheduler.js

確認観点:

- 実行周期と負荷
- 補正時の監査ログ記録
- SSE/Webhook通知の整合
- 既存ジョブへの副作用

### 4.4 管理画面変更

対象: backend/public/admin.js と backend/services/adminService.js

確認観点:

- 認証要件（x-admin-token）
- 保持期間外データの扱い
- 監査ログへの記録

## 5. テスト運用

### 5.1 実行コマンド

```bash
cd backend
npm test
```

### 5.2 主な既存テスト

- backend/test/transaction.test.js
- backend/test/statusService.test.js
- backend/test/adminService.test.js
- backend/test/remoteCheckoutPollingPolicy.test.js
- backend/test/achievements.test.js

### 5.3 追加時の方針

- 新機能の正常系と異常系を最低1件ずつ
- 仕様境界（時刻、保持期間、重複、競合）を優先して追加
- 定期処理は副作用（DB更新、通知）まで確認

## 6. ドキュメント更新ポリシー

### 6.1 更新対象

- API変更: API_Specification.md
- 管理運用変更: Admin_Guide.md
- 構成/定期処理変更: System_Architecture.md
- 導入/全体概要変更: README.md

### 6.2 仕様の抜け漏れチェック

- エンドポイントのHTTPメソッド、パス、必須パラメータが実装と一致しているか
- リクエスト/レスポンスのフィールド名が実装と一致しているか
- エラーコードとHTTPステータスが実装と一致しているか
- cron/定期処理の挙動が記載されているか
- SSE/Webhook のイベント名と通知契機が記載されているか
- 実績仕様が全件記載されているか（追加分のみになっていないか）
- 管理画面の制約（保持期間外の扱い、認証要件）が記載されているか

## 7. 迷ったときの判断基準

- 仕様の正は実装コードと API_Specification.md の一致で判断
- 運用手順は Admin_Guide.md を優先
- 全体構成や定期処理は System_Architecture.md を優先
- ドキュメントに不足があれば、その場で追加してから作業を終える

## 日時の扱い（直すときの注意）

日時のまちがいは実績・統計の判定のずれになりやすいので、直す前に読んでください。

- `created_at` などの DATETIME には**日本時間がそのまま入っている**（アプリが `TZ=Asia/Tokyo` で、mysql2 は日時をアプリの時刻で書く）。JS の `Date` を渡して比べる。SQL で時差（9時間）を足したり、MySQL の `NOW()`（DB コンテナは UTC）と比べたりしない。
- 日付は業務日（4時区切り、`backend/lib/businessTime.js`）。吸血鬼（0〜6時）だけは暦日で見る。
- DATETIME は秒までで、ミリ秒付きの時刻は MySQL が**秒に丸める**（切り捨てではない）。打刻の時刻は書く前に秒に切り捨てる（`truncateToSecond`）。
- 月次のアーカイブ（`statusLogArchive.js`）は UTC の月ごとに取り、既存のファイルがあれば中身と合わせて書き直す。
