# API Specification

ベースURLは同一オリジンを想定します（例: `http://localhost:8080`）。

## 1. 共通仕様

### 1.1 認証

- Public API: 認証不要（LAN の中の打刻端末から使う前提）。ただしカードの打刻（2.4.1）は `X-Reader-Token` ヘッダ（`.env` の `CARD_READER_TOKEN`）が必須
- Admin API: `x-admin-token` ヘッダ必須（`.env` の `ADMIN_PASSWORD`。空なら管理 API は使えない）
- 合言葉の間違いが続くと、接続元ごとに15分のあいだ 429 を返す

### 1.2 レスポンス形式

- 成功時: エンドポイントごとの JSON
- エラー時:

```json
{
  "error": "Human readable message",
  "code": "ERROR_CODE",
  "details": {}
}
```

`details` はバリデーション時のみ含まれる場合があります。

### 1.3 共通エラーコード

| code | HTTP | 説明 |
|---|---:|---|
| `VALIDATION_ERROR` | 400 | 入力値不正 |
| `FORBIDDEN` | 403 | 管理者・リーダーの認証失敗、未設定 |
| `TOO_MANY_REQUESTS` | 429 | 認証の失敗が続いた |
| `NOT_FOUND` | 404 | 対象なし |
| `CONFLICT` | 409 | 競合（同一ステータス再打刻など） |
| `OUTSIDE_RETENTION` | 410 | 保持期間外データへの操作 |
| `INTERNAL_ERROR` | 500 | サーバ内部エラー |

## 2. Public API

### 2.1 ランタイム設定

- `GET /api/runtime-config`
- 主な返却項目:
  - `jst_offset_hours`
  - `business_day_start_hour`
  - `daily_auto_reset_cron`
  - `monthly_batch_cron`
  - `auto_reset_threshold_hours`
  - `overstay_warning_hours`
  - `away_warning_hours`
  - `log_retention_months`
  - `audit_log_retention_months`
  - `current_business_year`
  - `current_business_month`
  - `current_business_day`

### 2.2 SSE ストリーム

- `GET /api/events/stream`
- 主なイベント:
  - `status_changed`
  - `achievement_unlocked`
  - `users_changed`
  - `stats_changed`
  - `linking_mode_changed`
  - `student_id_linked`

### 2.3 ユーザー一覧

- `GET /api/users`
- 返却配列要素の例:

```json
{
  "id": 1,
  "name": "Alice",
  "current_status": "IN",
  "last_updated_at": "2026-04-22T00:00:00.000Z",
  "warnings": ["LATE_NIGHT"],
  "monthly_visit_days": 5,
  "earned_badges": ["MONTHLY_10"]
}
```

### 2.4 ステータス更新

- `POST /api/status`
- body:

```json
{
  "user_id": 1,
  "new_status": "IN"
}
```

- `new_status` は `IN` / `AWAY` / `DARKROOM` / `OUT`
- 成功例:

```json
{
  "success": true,
  "is_last_person": false,
  "unlocked_achievements": ["MONTHLY_START_DASH"]
}
```

### 2.4.1 カードによる自動打刻（カードリーダー向け）

- `POST /api/status/by-card`（別名 `/api/status/by-student-id` も同じ動き）
- header: `X-Reader-Token: <CARD_READER_TOKEN>`
- `CARD_READER_TOKEN` が空なら、この API は無い（404）
- body:

```json
{
  "card_id": "0123456789ABCDEF",
  "timestamp": 1777187653
}
```

- `card_id`（別名 `student_id` も可。20文字まで）は必須。学籍番号・社員番号・IC カードの IDm など、リーダーが読める文字列なら何でもよい。管理画面でメンバーに紐づける
- `timestamp` は任意（UNIX秒）。サーバーの時刻と5分より離れていれば、サーバーの時刻を使う
- リーダーのプログラムは同梱していない。カードを読んで、上の JSON を POST すればよい
- 通常時の挙動:
  - `current_status = IN` の場合は `OUT` へ切替
  - `current_status != IN` の場合は `IN` へ切替
- 成功例（通常トグル）:

```json
{
  "success": true,
  "mode": "toggle",
  "user_id": 1,
  "previous_status": "OUT",
  "new_status": "IN",
  "is_last_person": false,
  "unlocked_achievements": []
}
```

- 成功例（紐づけモード中）:

```json
{
  "success": true,
  "mode": "linking",
  "user_id": 1,
  "new_status": "IN",
  "unlocked_achievements": []
}
```

- エラー:
  - 未登録の `student_id` は `NOT_FOUND` (404)
  - 重複済みカードを紐づけようとした場合は `CONFLICT` (409)

### 2.5 実績一覧

- `GET /api/achievements?user_id=1&year=2026&month=4`
- `year` と `month` は同時指定（片方のみは `VALIDATION_ERROR`）
- 省略時はサーバ計算の当月
- 成功例:

```json
{
  "user_id": 1,
  "target_year": 2026,
  "target_month": 4,
  "achievements": [
    {
      "id": 1,
      "code": "MONTHLY_START_DASH",
      "scope": "MONTHLY",
      "name": "スタートダッシュ",
      "description": "毎月1日から3日までの間に1回以上入室した",
      "is_badge": true,
      "is_hidden": false,
      "unlocked_at": "2026-04-02T01:00:00.000Z",
      "unlocked_count": 2,
      "progress_current": null,
      "progress_target": null
    }
  ]
}
```

### 2.6 月間統計

- `GET /api/stats/monthly?year=2026&month=4`
- 成功例:

```json
{
  "year": 2026,
  "month": 4,
  "is_current_month": true,
  "stats": [
    {
      "user_id": 1,
      "name": "Alice",
      "monthly_achievement_count": 2,
      "monthly_achievements": [
        { "code": "MONTHLY_10", "name": "ブロンズ来室バッジ" }
      ]
    }
  ]
}
```

### 2.7 カレンダー統計

- `GET /api/stats/calendar?year=2026&month=4`
- 成功例:

```json
{
  "year": 2026,
  "month": 4,
  "is_current_month": true,
  "data_source": "db",
  "days": [
    {
      "day": 1,
      "date": "2026-04-01",
      "status_changes": 12,
      "unique_users": 5,
      "status_counts": { "IN": 5, "AWAY": 3, "DARKROOM": 1, "OUT": 3 }
    }
  ]
}
```

### 2.8 タイムテーブル統計

- `GET /api/stats/timetable?date=2026-04-22`
- 成功例:

```json
{
  "date": "2026-04-22",
  "range_start_utc": "2026-04-21T19:00:00.000Z",
  "range_end_utc": "2026-04-22T19:00:00.000Z",
  "data_source": "db",
  "rows": [
    {
      "user_id": 1,
      "user_name": "Alice",
      "segments": [
        {
          "status": "IN",
          "start_at": "2026-04-22T00:00:00.000Z",
          "end_at": "2026-04-22T03:00:00.000Z"
        }
      ]
    }
  ]
}
```

### 2.9 直近ステータスログ

- `GET /api/status-logs/recent`
- 返却: `status_logs` の直近データ配列（削除済み除外）

### 2.10 最後の人に見せる QR

- `GET /api/qrcode/door-check`
- `.env` の `LAST_PERSON_QR_URL` の QR を返す。空なら、この API は無い（404。画面は問い合わせない）
- 成功例:

```json
{
  "qrcode": "data:image/png;base64,...",
  "url": "https://example.com/door-check"
}
```

## 3. Admin API

全エンドポイントで `x-admin-token` が必要です。

### 3.1 ヘルプドキュメント一覧

- `GET /api/admin/help/docs`
- 成功例:

```json
{
  "docs": [
    {
      "id": "api-specification",
      "title": "API仕様",
      "file_name": "API_Specification.md",
      "updated_at": "2026-04-22T00:00:00.000Z"
    }
  ]
}
```

### 3.2 ヘルプドキュメント本文

- `GET /api/admin/help/docs/:docId`

### 3.3 打刻ログ一覧（日付 x ユーザー）

- `GET /api/admin/status-logs?date=2026-04-22&user_id=1`
- `date` は `YYYY-MM-DD`
- 返却:

```json
{
  "date": "2026-04-22",
  "user_id": 1,
  "logs": []
}
```

### 3.4 ユーザー作成

- `POST /api/admin/users`
- body:

```json
{
  "name": "Alice",
  "student_id": "24A1234"
}
```

- `student_id` は任意（`null` 許容）、重複不可

- 成功例:

```json
{
  "success": true
}
```

### 3.5 ユーザー一覧

- `GET /api/admin/users`
- `student_id` を含むユーザー配列を返します

### 3.6 ユーザー更新

- `PUT /api/admin/users/:id`
- body（`name` または `student_id` の少なくとも片方が必須）:

```json
{
  "name": "Alice",
  "student_id": "24A1234"
}
```

- `student_id` は `null` を指定すると解除されます
- 重複 `student_id` は `CONFLICT` (409)

### 3.7 カードの紐づけモード開始

- `POST /api/admin/users/:id/linking-mode`
- 指定ユーザーを60秒の紐づけ待機状態にします
- 成功例:

```json
{
  "success": true,
  "user_id": 1,
  "started_at": "2026-04-26T10:00:00.000Z",
  "expires_at": "2026-04-26T10:01:00.000Z",
  "timeout_seconds": 60
}
```

### 3.8 カードの紐づけモードキャンセル

- `DELETE /api/admin/linking-mode`
- 成功例:

```json
{
  "success": true,
  "canceled": true
}
```

### 3.9 ユーザー無効化

- `PUT /api/admin/users/:id/deactivate`
- 成功例:

```json
{
  "success": true
}
```

### 3.10 ステータスログ無効化

- `DELETE /api/admin/status-logs/:id`
- 成功例:

```json
{
  "success": true,
  "invalidated_log_id": 100,
  "user_id": 1,
  "user_name": "Alice",
  "target_year": 2026,
  "target_month": 4
}
```

### 3.11 実績取り消し

- `POST /api/admin/achievements/revoke`
- body:

```json
{
  "user_id": 1,
  "achievement_code": "MONTHLY_START_DASH",
  "target_year": 2026,
  "target_month": 4
}
```

- `target_year` と `target_month` は月次実績の対象月指定時のみ使用
- 成功例:

```json
{
  "success": true,
  "revoked": true,
  "target_year": 2026,
  "target_month": 4
}
```

### 3.12 全期間活動レポート PDF

- `GET /api/admin/users/:id/activity-report.pdf`
- path param:

| name | type | required | 説明 |
|---|---|---:|---|
| `id` | number | yes | ユーザーID |

- 成功時:
  - HTTP 200
  - `Content-Type: application/pdf`
  - `Content-Disposition: attachment; filename="activity_report_<user>_<yyyy-mm-dd>.pdf"`
  - body はバイナリ PDF

## 4. 運用仕様に関わる補足

- `AWAY_WARNING_HOURS` を超えて `AWAY` が継続したユーザーは、定期ジョブにより `OUT` へ自動補正されます。
- 自動補正時は `was_auto_reset = TRUE` となり、クライアント警告に反映されます。
- 1日の境界は `BUSINESS_DAY_START_HOUR`（デフォルト 04:00）です。

## 5. バリデーション補足

- 入力検証は `zod` ベースの共通ミドルウェアで実施します。
- 不正入力時は `VALIDATION_ERROR` を返却します。
