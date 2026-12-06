const ensureAuditLogsTable = async (pool) => {
  await pool.query(`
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
    )
  `);
};

const writeAuditLog = async (pool, { actorType, actorUserId = null, actorName = null, operation, targetUserId = null, detail = null, at = new Date() }) => {
  try {
    await pool.query(
      'INSERT INTO audit_logs (actor_type, actor_user_id, actor_name, operation, target_user_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [actorType, actorUserId, actorName, operation, targetUserId, detail, at]
    );
  } catch (err) {
    console.error('Failed to write audit log:', err);
  }
};

module.exports = {
  ensureAuditLogsTable,
  writeAuditLog
};
