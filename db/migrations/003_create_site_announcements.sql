-- Migration: create site_announcements table
CREATE TABLE IF NOT EXISTS site_announcements (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  message TEXT NOT NULL,
  deadline_date VARCHAR(10) NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
);

INSERT IGNORE INTO site_announcements (id, message, deadline_date, created_at, updated_at)
VALUES (1, '', NULL, NOW(), NOW());