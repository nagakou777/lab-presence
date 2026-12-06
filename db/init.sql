CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(50) NOT NULL,
  student_id VARCHAR(20) NULL,
  current_status ENUM('IN', 'AWAY', 'DARKROOM', 'OUT') NOT NULL DEFAULT 'OUT',
  last_updated_at DATETIME NOT NULL,
  was_auto_reset BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE KEY uniq_users_student_id (student_id)
);

CREATE TABLE IF NOT EXISTS status_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  status ENUM('IN', 'AWAY', 'DARKROOM', 'OUT') NOT NULL,
  action_by VARCHAR(20) NOT NULL,
  created_at DATETIME NOT NULL,
  deleted_at DATETIME NULL DEFAULT NULL,
  INDEX idx_status_logs_created_at (created_at),
  INDEX idx_status_logs_user_created_at (user_id, created_at),
  INDEX idx_status_logs_search (user_id, deleted_at, created_at),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  actor_type ENUM('USER', 'ADMIN', 'SYSTEM') NOT NULL,
  actor_user_id INT NULL,
  actor_name VARCHAR(50) NULL,
  operation VARCHAR(50) NOT NULL,
  target_user_id INT NULL,
  detail VARCHAR(255) NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_audit_created_at (created_at),
  INDEX idx_audit_target_user_id (target_user_id)
);

CREATE TABLE IF NOT EXISTS monthly_summaries (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  target_year INT NOT NULL,
  target_month INT NOT NULL,
  auto_calculated_days INT NOT NULL DEFAULT 0,
  adjustment_days INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uniq_user_month (user_id, target_year, target_month),
  INDEX idx_month_target (target_year, target_month),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS achievements (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(50) NOT NULL UNIQUE,
  scope ENUM('MONTHLY', 'PERMANENT') NOT NULL DEFAULT 'PERMANENT',
  name VARCHAR(100) NOT NULL,
  description VARCHAR(255) NOT NULL,
  is_badge BOOLEAN NOT NULL DEFAULT FALSE,
  is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS user_achievements (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  achievement_id INT NOT NULL,
  unlocked_at DATETIME NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (achievement_id) REFERENCES achievements(id),
  UNIQUE KEY uniq_user_achievement (user_id, achievement_id)
);

CREATE TABLE IF NOT EXISTS monthly_achievement_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  achievement_id INT NOT NULL,
  target_year INT NOT NULL,
  target_month INT NOT NULL,
  unlocked_at DATETIME NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (achievement_id) REFERENCES achievements(id),
  UNIQUE KEY uniq_user_achievement_month (user_id, achievement_id, target_year, target_month),
  INDEX idx_monthly_achievement_target (target_year, target_month),
  INDEX idx_monthly_achievement_user (user_id, target_year, target_month)
);

CREATE TABLE IF NOT EXISTS site_announcements (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  message TEXT NOT NULL,
  deadline_date VARCHAR(10) NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
);

INSERT IGNORE INTO site_announcements (id, message, deadline_date, created_at, updated_at)
VALUES (1, '', NULL, NOW(), NOW());

INSERT INTO achievements (code, scope, name, description, is_badge, is_hidden)
VALUES
  ('MONTHLY_10', 'MONTHLY', 'ブロンズ来室バッジ', '当月に10日来室した', TRUE, FALSE),
  ('MONTHLY_20', 'MONTHLY', 'シルバー来室バッジ', '当月に20日来室した', TRUE, FALSE),
  ('MONTHLY_MORNING_3', 'MONTHLY', '朝活マスター', '当月に06:00-08:00の入室を3回達成', FALSE, FALSE),
  ('MONTHLY_NIGHT_3', 'MONTHLY', '夜活マスター', '当月に21時以降の入室を3回達成', FALSE, FALSE),
  ('WEEKEND_MASTER', 'PERMANENT', '土日制覇', '当月のすべての土日に入室した', FALSE, TRUE),
  ('STREAK_7', 'PERMANENT', '連続来室7日', '7日連続で来室した', FALSE, TRUE),
  ('FLUTTER', 'PERMANENT', '反復横跳び', '1時間以内にINとAWAYを3往復した', FALSE, TRUE),
  ('MONTHLY_10_X5', 'PERMANENT', '継続王', '来室10日バッジを通算5回獲得した', FALSE, TRUE),
  ('MONTHLY_20_X5', 'PERMANENT', '継続王 銀', '来室20日バッジを通算5回獲得した', FALSE, TRUE),
  ('MONTHLY_MORNING_3_X5', 'PERMANENT', '朝活継続王', '朝活マスターを通算5回獲得した', FALSE, TRUE),
  ('MONTHLY_NIGHT_3_X5', 'PERMANENT', '夜活継続王', '夜活マスターを通算5回獲得した', FALSE, TRUE),
  ('TYPHOON', 'PERMANENT', '台風の目', '悪天候の中、{place}に到達した証', FALSE, FALSE),
  ('SNOWMAN', 'PERMANENT', '雪男', '氷点下の中、{place}に到達した証', FALSE, FALSE),
  ('FULL_HOUSE', 'PERMANENT', '満員御礼', 'アクティブメンバーの8割以上が同時滞在した証', FALSE, FALSE),
  ('LONER_10H', 'PERMANENT', 'ぼっち', '10時間連続で一人きりで{place}に滞在した証', FALSE, FALSE)
ON DUPLICATE KEY UPDATE
  scope = VALUES(scope),
  name = VALUES(name),
  description = VALUES(description),
  is_badge = VALUES(is_badge),
  is_hidden = VALUES(is_hidden);