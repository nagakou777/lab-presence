SET NAMES utf8mb4;
-- 見本のデータ（架空のメンバー6人と、ここ3週間の打刻）。画面を試す・写真を撮るためだけに使う。
-- 運用している DB には入れない。入れ方は README の「見本のデータ」。
-- 時刻は日本時間で入れる（アプリと同じ。UTC_TIMESTAMP() + 9時間）。

INSERT INTO users (name, student_id, current_status, last_updated_at)
VALUES
  ('青木 一郎', 'DEMO0001', 'OUT', DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR)),
  ('井上 花子', 'DEMO0002', 'OUT', DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR)),
  ('上田 次郎', NULL,       'OUT', DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR)),
  ('江藤 美咲', 'DEMO0004', 'OUT', DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR)),
  ('大野 健',   NULL,       'OUT', DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR)),
  ('加藤 さくら', 'DEMO0006', 'OUT', DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR));

-- 過去20日：人と日によって来る・来ないを変え、9〜11時に入室、17〜21時に退室（昼に一時退出する人もいる）。
INSERT INTO status_logs (user_id, status, action_by, created_at)
WITH RECURSIVE days (d) AS (
  SELECT 1 UNION ALL SELECT d + 1 FROM days WHERE d < 20
),
base AS (
  SELECT u.id AS uid, d,
         DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR)) - INTERVAL d DAY AS day0
  FROM users u CROSS JOIN days
  WHERE u.name IN ('青木 一郎', '井上 花子', '上田 次郎', '江藤 美咲', '大野 健', '加藤 さくら')
    AND MOD(u.id * 7 + d * 3, 5) <> 0
)
SELECT uid, 'IN', 'USER', day0 + INTERVAL (9 + MOD(uid + d, 3)) HOUR + INTERVAL MOD(uid * 13 + d * 7, 60) MINUTE FROM base
UNION ALL
SELECT uid, 'AWAY', 'USER', day0 + INTERVAL 12 HOUR + INTERVAL MOD(uid * 5 + d, 30) MINUTE FROM base WHERE MOD(uid + d, 2) = 0
UNION ALL
SELECT uid, 'IN', 'USER', day0 + INTERVAL 13 HOUR + INTERVAL MOD(uid * 3 + d, 20) MINUTE FROM base WHERE MOD(uid + d, 2) = 0
UNION ALL
SELECT uid, 'OUT', 'USER', day0 + INTERVAL (17 + MOD(uid * 2 + d, 5)) HOUR + INTERVAL MOD(uid * 11 + d * 5, 60) MINUTE FROM base;

-- 今日：3人が在室・一時退出・暗室にいる。
INSERT INTO status_logs (user_id, status, action_by, created_at)
SELECT id, 'IN', 'USER', DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR) - INTERVAL 2 HOUR FROM users WHERE name IN ('青木 一郎', '井上 花子', '江藤 美咲');
UPDATE users SET current_status = 'IN',       last_updated_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR) - INTERVAL 2 HOUR WHERE name = '青木 一郎';
UPDATE users SET current_status = 'AWAY',     last_updated_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR) - INTERVAL 20 MINUTE WHERE name = '井上 花子';
UPDATE users SET current_status = 'DARKROOM', last_updated_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR) - INTERVAL 40 MINUTE WHERE name = '江藤 美咲';
INSERT INTO status_logs (user_id, status, action_by, created_at)
SELECT id, current_status, 'USER', last_updated_at FROM users WHERE name IN ('井上 花子', '江藤 美咲');
