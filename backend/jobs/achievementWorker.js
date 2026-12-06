const mysql = require('mysql2/promise');
const { fetchAndLockNext } = require('./achievementQueue');
const { achievementRegistry, createAchievementContext } = require('../services/achievementRegistry');

// Simple achievement job worker
// Usage: const worker = require('./jobs/achievementWorker');
// await worker.start({poolConfig, handleJob});

const DEFAULT_POLL_MS = 1000;
const MAX_ATTEMPTS = 5;

async function claimNextJob(conn) {
  // Atomically claim one queued job using SELECT ... FOR UPDATE inside transaction
  await conn.beginTransaction();
  try {
    const job = await fetchAndLockNext(conn);
    if (!job) {
      await conn.rollback();
      return null;
    }
    await conn.query(
      `UPDATE achievement_jobs
       SET status = 'PROCESSING', attempts = attempts + 1, updated_at = NOW()
       WHERE id = ?`,
      [job.id]
    );
    await conn.commit();
    return {
      ...job,
      status: 'PROCESSING',
      attempts: Number(job.attempts || 0) + 1,
      updated_at: new Date()
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  }
}

async function withUserAchievementLock(connection, userId, callback, { logger = console, timeoutSeconds = 10 } = {}) {
  const lockName = `achievement_eval_user_${userId}`;
  const [lockResult] = await connection.query('SELECT GET_LOCK(?, ?) AS acquired', [lockName, timeoutSeconds]);
  const acquired = Boolean(lockResult?.[0]?.acquired || lockResult?.acquired || lockResult?.[0]?.['GET_LOCK(?, ?)']);

  if (!acquired) {
    throw new Error(`Could not acquire achievement lock for user ${userId}`);
  }

  try {
    return await callback();
  } finally {
    try {
      await connection.query('SELECT RELEASE_LOCK(?)', [lockName]);
    } catch (err) {
      logger.warn?.('Failed to release achievement lock', err?.message || err);
    }
  }
}

async function runAchievementJob({
  connection,
  job,
  writeAuditLog,
  sseHub,
  sendWebhook,
  buildUsersSnapshot,
  registry = achievementRegistry,
  logger = console
}) {
  const payload = job.payload && typeof job.payload === 'string'
    ? JSON.parse(job.payload)
    : (job.payload || {});
  const now = payload.at ? new Date(payload.at) : new Date();
  const newStatus = payload.newStatus || job.new_status;
  const userId = job.user_id;

  await withUserAchievementLock(connection, userId, async () => {
    const unlockedAchievements = await registry.evaluateAll(
      createAchievementContext({
        connection,
        userId,
        newStatus,
        now
      })
    );

    for (const achievement of unlockedAchievements) {
      try {
        sseHub.broadcastSseEvent('achievement_unlocked', {
          user_id: userId,
          achievement: {
            code: achievement.code,
            name: achievement.name,
            description: achievement.description,
            is_badge: Boolean(achievement.is_badge)
          },
          timestamp: now.toISOString()
        });

        await writeAuditLog({
          actorType: 'SYSTEM',
          actorName: 'ACHIEVEMENT_SYSTEM',
          operation: 'ACHIEVEMENT_UNLOCK',
          targetUserId: userId,
          detail: achievement.code,
          at: now
        });
      } catch (err) {
        logger.warn?.('Failed to emit achievement unlock side effect', err?.message || err);
      }
    }

    if (buildUsersSnapshot && sendWebhook) {
      const usersSnapshot = await buildUsersSnapshot(now);
      await sendWebhook({
        event: 'STATUS_UPDATE',
        users: usersSnapshot,
        timestamp: now
      }).catch((err) => logger.error?.('Webhook send error:', err));
    }
  }, { logger });
}

async function markJobCompleted(conn, id) {
  await conn.query(
    `UPDATE achievement_jobs SET status = 'COMPLETED', updated_at = NOW() WHERE id = ?`,
    [id]
  );
}

async function markJobFailed(conn, id, err, attempts) {
  if (attempts >= MAX_ATTEMPTS) {
    await conn.query(
      `UPDATE achievement_jobs SET status = 'FAILED', last_error = ?, updated_at = NOW() WHERE id = ?`,
      [String(err).slice(0, 1000), id]
    );
  } else {
    // simple backoff: schedule next try after attempts^2 minutes
    const backoffMinutes = Math.min(60, attempts * attempts);
    await conn.query(
      `UPDATE achievement_jobs SET status = 'QUEUED', next_run = DATE_ADD(NOW(), INTERVAL ? MINUTE), last_error = ?, updated_at = NOW() WHERE id = ?`,
      [backoffMinutes, String(err).slice(0, 1000), id]
    );
  }
}

function createPool(poolConfig) {
  return mysql.createPool(poolConfig);
}

async function start({poolConfig, handleJob, pollMs = DEFAULT_POLL_MS}) {
  const pool = createPool(poolConfig);
  let stopped = false;

  async function loop() {
    while (!stopped) {
      const conn = await pool.getConnection();
      try {
        const job = await claimNextJob(conn);
        if (!job) {
          conn.release();
          await new Promise((r) => setTimeout(r, pollMs));
          continue;
        }

        try {
          await handleJob(job, conn);
          await markJobCompleted(conn, job.id);
        } catch (err) {
          await markJobFailed(conn, job.id, err, job.attempts);
        }
      } catch (err) {
        console.error('Worker error', err);
      } finally {
        try { conn.release(); } catch (e) {}
      }
    }
  }

  loop().catch((e) => console.error('Worker main loop failed', e));

  return {
    async stop() {
      stopped = true;
      await pool.end();
    }
  };
}

module.exports = { start, claimNextJob, markJobCompleted, markJobFailed, runAchievementJob };
