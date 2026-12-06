const { getMonthRangeUtc, getBusinessDateKey } = require('../lib/businessTime');

const toNonNegative = (value) => Math.max(0, value);

const getAutoCalculatedDaysMap = async (connection, year, month, userIds = null) => {
  const { startUtc, endUtc } = getMonthRangeUtc(year, month);
  let sql = `
    SELECT
      sl.user_id,
      sl.created_at
    FROM status_logs sl
    WHERE sl.created_at >= ?
      AND sl.created_at < ?
      AND sl.status = 'IN'
      AND sl.deleted_at IS NULL
  `;
  const params = [startUtc, endUtc];

  if (Array.isArray(userIds)) {
    if (userIds.length === 0) {
      return new Map();
    }
    sql += ' AND sl.user_id IN (?)';
    params.push(userIds);
  }

  const [rows] = await connection.query(sql, params);
  const daySetsByUser = new Map();

  rows.forEach((row) => {
    const dayKey = getBusinessDateKey(row.created_at);
    if (!daySetsByUser.has(row.user_id)) {
      daySetsByUser.set(row.user_id, new Set());
    }
    daySetsByUser.get(row.user_id).add(dayKey);
  });

  return new Map(Array.from(daySetsByUser.entries(), ([userId, daySet]) => [userId, daySet.size]));
};

const getAdjustmentDaysMap = async (connection, year, month, userIds) => {
  if (!Array.isArray(userIds) || userIds.length === 0) {
    return new Map();
  }

  const [rows] = await connection.query(
    `
      SELECT user_id, adjustment_days
      FROM monthly_summaries
      WHERE target_year = ?
        AND target_month = ?
        AND user_id IN (?)
    `,
    [year, month, userIds]
  );

  return new Map(rows.map((row) => [row.user_id, Number(row.adjustment_days)]));
};

const upsertMonthlySummaryAutoDays = async (connection, userId, year, month, now = new Date()) => {
  const autoDaysMap = await getAutoCalculatedDaysMap(connection, year, month, [userId]);
  const autoCalculatedDays = autoDaysMap.get(userId) || 0;

  await connection.query(
    `
      INSERT INTO monthly_summaries (
        user_id,
        target_year,
        target_month,
        auto_calculated_days,
        adjustment_days,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, 0, ?, ?)
      ON DUPLICATE KEY UPDATE
        auto_calculated_days = VALUES(auto_calculated_days),
        updated_at = VALUES(updated_at)
    `,
    [userId, year, month, autoCalculatedDays, now, now]
  );

  return autoCalculatedDays;
};

const ensureMonthlySummariesTable = async (pool) => {
  await pool.query(`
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
      CONSTRAINT fk_monthly_summaries_user FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);
};

module.exports = {
  toNonNegative,
  getAutoCalculatedDaysMap,
  getAdjustmentDaysMap,
  upsertMonthlySummaryAutoDays,
  ensureMonthlySummariesTable
};
