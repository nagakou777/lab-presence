// Shared DB-backed achievement job queue helpers.

const enqueueEvaluation = async (connection, { userId, newStatus, now = new Date() }) => {
  const payload = JSON.stringify({ userId, newStatus, at: now.toISOString() });
  const [result] = await connection.query(
    `INSERT INTO achievement_jobs (user_id, new_status, payload, status, attempts, next_run, created_at, updated_at)
     VALUES (?, ?, ?, 'QUEUED', 0, ?, ?, ?)`,
    [userId, newStatus, payload, now, now, now]
  );
  return result.insertId;
};

const fetchAndLockNext = async (connection, now = new Date()) => {
  const [rows] = await connection.query(
    `SELECT *
     FROM achievement_jobs
     WHERE status = 'QUEUED' AND next_run <= ?
     ORDER BY next_run ASC, created_at ASC
     LIMIT 1
     FOR UPDATE SKIP LOCKED`,
    [now]
  );
  return rows[0] || null;
};

module.exports = { enqueueEvaluation, fetchAndLockNext };
