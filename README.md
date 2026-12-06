# lab-presence（在室管理システム）

研究室・ゼミ室など、少人数の部屋の「いま誰がいるか」を記録・表示する Web アプリです。部屋に置いた端末（タブレットなど）で、自分の名前を押して打刻します。

- 状態は4つ：在室（IN）・一時退出（AWAY）・暗室（DARKROOM。名前は設定で変えられる）・退室（OUT）
- 月ごとの来室の統計、日ごとのタイムテーブル、実績（バッジ）
- 毎朝4時に、長く残っている人を自動で退室に（業務日は4時区切り）
- 管理画面：メンバーの追加・無効化、打刻の取り消し、実績の取り消し、活動レポートの PDF
- 任意の連携：カードリーダーでの打刻、在室の変化の通知（Webhook）、外からの遠隔の退出、最後の人に見せる QR、天気の実績

LAN の中で動かす前提です（打刻の画面には認証がありません。下の「安全のための前提」）。

| 打刻の画面 | 統計 | 管理画面 |
|---|---|---|
| ![打刻の画面](images/main.png) | ![統計](images/stats.png) | ![管理画面](images/admin.png) |

（写真のメンバーは架空です）

## 動かし方

Docker と Docker Compose が要ります。

```bash
cp .env.example .env                       # パスワードなどを書く（下の「設定」）
cp config/lab.example.json config/lab.json # 画面の題・場所の名前など（無ければ見本を使う）
mkdir -p archive backups                   # アプリは uid 1000 で動くので、archive/ は uid 1000 が書けるように
docker compose up -d --build
```

- 打刻の画面 `http://<このPC>:8080/`、統計 `/stats.html`、実績 `/achievements.html`、管理画面 `/admin`
- 止める：`docker compose down`。**`docker compose down -v` は DB ごと消える**ので使わない。
- 毎日のバックアップ（`backup` コンテナ）：`backups/` に `mysqldump` を 30 日分。

### 見本のデータ

架空のメンバー6人と、3週間分の打刻を入れます（試すとき・画面を見るときだけ）。

```bash
docker compose exec -T db sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"' < db/demo_seed.sql
```

## 設定

### `.env`（秘密を含む。Git に入れない）

| 名前 | 中身 |
|---|---|
| `MYSQL_ROOT_PASSWORD`・`MYSQL_PASSWORD` | DB のパスワード（必須） |
| `ADMIN_PASSWORD` | 管理画面のパスワード。**空なら管理画面は使えない** |
| `APP_PORT` | 公開するポート（既定 8080。`127.0.0.1:8080` のようにも書ける） |
| `CARD_READER_TOKEN` | カードリーダーの鍵（下の「連携」）。空ならカードの打刻は使えない |
| `WEBHOOK_URL`・`REMOTE_CHECKOUT_URL`・`LAST_PERSON_QR_URL`・`INTEGRATION_SECRET` | 任意の連携（下の「連携」） |
| `OPENWEATHER_API_KEY` | 天気の実績を使うとき |
| `BUSINESS_DAY_START_HOUR` ほか | 業務日の区切り、自動退室、警告の時間、保持期間など（`.env.example` に既定値） |

### `config/lab.json`（場所ごとの値。秘密ではない。Git に入れない）

| 名前 | 中身 |
|---|---|
| `app_title` | 画面の題（例：「研究室在室管理システム」） |
| `place_name` | 実績の説明に入る場所の名前（例：「氷点下の中、**研究室**に到達」） |
| `darkroom_label` | 4つめの状態（DARKROOM）の表示（例：「暗室 (ANECHOIC)」「実験室」） |
| `weather.lat`・`weather.lon` | 天気の実績に使う緯度・経度（使わなければ `null`） |

直したら `docker compose restart app`。

## 連携（どれも任意。設定しなければ動かない）

設定が空の連携は、処理も定期のループも画面のボタンも、最初から動きません（軽くなります）。起動のログに `Integrations: cardReader=off, webhook=off, ...` と出ます。判定は `backend/config/integrations.js` の1か所です。

| 連携 | 動かすのに要る設定 | 空のとき |
|---|---|---|
| カードリーダー | `CARD_READER_TOKEN` | 打刻の API が無い（404）、管理画面に「カードを紐づける」が出ない |
| 在室の変化の通知 | `WEBHOOK_URL` | 送らない。在室の一覧も作らない |
| 遠隔の退出 | `REMOTE_CHECKOUT_URL` | 外に問い合わせない（通知も無ければ、数分おきの処理自体が動かない） |
| 最後の人の QR | `LAST_PERSON_QR_URL` | 戸締まりの声かけだけ出し、QR は作らない |
| 天気の実績 | `OPENWEATHER_API_KEY` と `config/lab.json` の緯度経度 | 天気を取りに行かず、天気の実績は判定しない |

### カードリーダーでの打刻

カード（学生証・社員証・交通系 IC など）を読む装置から、次を POST すると「在室なら退室、それ以外なら在室」に切り替わります。リーダーのプログラムは同梱していません。

```
POST /api/status/by-card
X-Reader-Token: <CARD_READER_TOKEN>
Content-Type: application/json

{"card_id": "0123456789ABCDEF", "timestamp": 1777187653}
```

- `card_id`：20文字までの文字列（学籍番号、カードの IDm など）。管理画面の「カードを紐づける」を押して60秒以内にかざすと、そのメンバーに紐づきます（手で入力もできる）。
- `timestamp`（任意、UNIX 秒）：サーバーの時刻と5分より離れていれば、サーバーの時刻を使います。

### 在室の変化の通知（`WEBHOOK_URL`）

打刻のたびと、数分おきに、次の JSON を POST します（Teams・Slack への中継、スプレッドシートなど）。

```json
{"event": "STATUS_UPDATE", "timestamp": "2026-12-06T01:00:00.000Z",
 "users": [{"id": 1, "name": "青木 一郎", "current_status": "IN", "last_updated_at": "..."}],
 "secret": "<INTEGRATION_SECRET を設定したとき>"}
```

毎朝の自動退室では `event` が `AUTO_RESET` になります。`WEBHOOK_URL` が空なら、送る準備（在室の一覧づくり）もしません。

### 遠隔の退出（`REMOTE_CHECKOUT_URL`）と、最後の人の QR（`LAST_PERSON_QR_URL`）

打刻を忘れて帰った人を、外（スマートフォン）から退室にするしくみです。アプリが LAN の中にあっても使えるように、外のサービスに「退出したい」をためておき、アプリが数分おきに取りに行きます。

- アプリ → 外：`{"action": "FETCH_QUEUE"}` → `{"ok": true, "queue": [{"request_id": "...", "user_id": 1, "user_name": "...", "requested_at": "..."}]}`
- 処理したら：`{"action": "MARK_PROCESSED", "processed_request_ids": ["..."]}` → `{"ok": true}`
- どちらも `INTEGRATION_SECRET` を設定すると `secret` が入ります。
- 見本：`examples/gas/`（Google Apps Script とスプレッドシート。在室の人の一覧と「退出」ボタンの画面つき）。置き方はファイルの先頭。
- `LAST_PERSON_QR_URL` を設定すると、最後の人が退室したときに、その URL の QR を出します（遠隔の退出の画面、戸締まりの確認のフォームなど）。

### 天気の実績

`OPENWEATHER_API_KEY`（`.env`）と `weather.lat`・`weather.lon`（`config/lab.json`）を設定すると、3時間ごとに天気を取り、「台風の目」「雪男」「猛暑日」の実績が付くようになります。

## 安全のための前提

- **LAN の中だけで使う**ことを前提にしています。打刻の画面と打刻の API（`POST /api/status`）には認証がなく、同じネットワークの人は誰でも、だれの状態でも変えられます。インターネットに直接出さないでください。
- 管理画面は `ADMIN_PASSWORD`、カードの打刻は `CARD_READER_TOKEN` で守ります。間違いが続くと、15分のあいだ 429 を返します（接続元ごとに10回、全体で100回）。Docker のポートの転送のしかたによっては、全員が同じ接続元に見えるので、そのときは1人の間違いで全員が15分待つことになります。
- HTTP のまま動きます。管理画面のパスワードは、ブラウザのタブを閉じるまで sessionStorage に残ります。
- 遠隔の退出の見本（GAS）は「全員」が開けるウェブアプリです。URL を知っている人は、在室の人の名前を見て、退出を申請できます。

## 試験

- `backend/` で `npm test`（`node --test`）。Docker で動かすなら `docker run --rm -v "$PWD/backend":/app -v "$PWD/config":/config:ro -w /app node:22-alpine sh -c "npm ci && node --test"`
- `backend/test/db_achievements.test.js`：実際の MySQL 8.4 で日付・時刻まわりの判定を確かめる。`DAKOKU_DB_TEST=1` のときだけ動く（使い方はファイルの先頭。本番の DB には向けない）。

## 主要運用仕様（抜粋）

- 一時退出（`AWAY`）が `AWAY_WARNING_HOURS` を超えて継続した場合は、定期ジョブで `OUT` に自動補正されます。このときも手で `OUT` を押したときと同じ実績の判定を通します（離席常習犯はこれで付く）。
- 月次実績には `ビギナー来室バッジ`、`ブロンズ来室バッジ`、`シルバー来室バッジ`、`朝活マスター`、`夜活マスター`、`平日コンプリート`、`スタートダッシュ`、`離席常習犯` を含みます。
- 永久実績には `忘れ物？`、`シンデレラ`、`浦島太郎`、`天の岩戸`、`吸血鬼`、`昼活`、`連続来室30日`、`継続王` 系、`平日コンプリート継続王` 系、`猛暑日` を含みます。隠し実績は `土日制覇`、`連続来室7日`、`反復横跳び` です。
- カードID は1人1つまで（重複不可・空でもよい）。DB の列名は `student_id`。
- `POST /api/status/by-card`（鍵が要る）で、カードによる自動打刻を受け付けます（上の「連携」）。
- 管理画面では、手入力編集に加えて「カードを紐づける」操作（60秒待機）で対面登録が可能です。

## 既知の課題・仕様

- 実績の判定は、打刻のときと自動退室（毎朝4時のリセット・一時退出の打ち切り）のときに動く。自動退室で付いた実績は通知（トースト・音）を出さず、監査ログにだけ残す。判定の決まりを変えても、過去の打刻の分は付け直さない。
- 反復横跳びは、説明が「3往復」だが、コードは「切り替え5回」（2.5往復）で判定している。
- 打刻ログを無効化しても、その打刻で付いた実績は残る（管理画面で個別に取り消す）。平日コンプリートは祝日も平日として数える。
- `/api/achievements` を `year`・`month` なしで呼ぶと 400（`undefined` と `null` の取り違え）。画面は必ず付けて呼ぶので実害なし。

## 使用技術

- バックエンド：Node.js 22, Express
- データベース：MySQL 8.4
- フロントエンド：HTML / CSS / JavaScript（フレームワークなし）
- インフラ：Docker, Docker Compose

## 文書

- [Admin_Guide.md](Admin_Guide.md)：管理者向けの運用手順
- [API_Specification.md](API_Specification.md)：API
- [System_Architecture.md](System_Architecture.md)：設計・内部仕様
- [Development_Guide.md](Development_Guide.md)：開発の手順（日時の扱いの注意もここ）

## ライセンス

MIT（[LICENSE](LICENSE)）

## Issue・Pull Request

Issue（不具合の報告・要望）は歓迎します。Pull Request は、そのままマージせず、内容を手元で取り込んでから次の版で反映します。
