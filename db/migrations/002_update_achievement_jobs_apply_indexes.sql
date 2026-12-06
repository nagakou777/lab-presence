-- Migration: alter achievement_jobs to add columns, indexes and adjust defaults
ALTER TABLE achievement_jobs
  ADD COLUMN IF NOT EXISTS last_error TEXT NULL,
  MODIFY COLUMN status ENUM('QUEUED','PROCESSING','COMPLETED','FAILED') NOT NULL DEFAULT 'QUEUED',
  MODIFY COLUMN next_run DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  MODIFY COLUMN updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP;

-- Add indexes if not exists (MySQL doesn't support IF NOT EXISTS for CREATE INDEX pre-8.0, so use DROP/CREATE guarded by existence in application; here we attempt CREATE INDEX and ignore errors at runtime)
CREATE INDEX idx_status_next_run ON achievement_jobs (status, next_run);
CREATE INDEX idx_user_id ON achievement_jobs (user_id);
