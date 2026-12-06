const { getIntegrations } = require('../config/integrations');
const cron = require('node-cron');
const weatherCache = require('../cache/weatherCache');
const {
  DAILY_AUTO_RESET_CRON,
  AUTO_RESET_THRESHOLD_HOURS,
  AWAY_WARNING_HOURS,
  MONTHLY_BATCH_CRON,
  REMOTE_CHECKOUT_SYNC_PRESENT_DAY_INTERVAL_MS,
  REMOTE_CHECKOUT_SYNC_PRESENT_OFFHOURS_INTERVAL_MS,
  REMOTE_CHECKOUT_SYNC_IDLE_INTERVAL_MS,
  REMOTE_CHECKOUT_SYNC_QUIET_INTERVAL_MS,
  REMOTE_CHECKOUT_SYNC_ERROR_RETRY_MS,
  REMOTE_CHECKOUT_SYNC_QUIET_HOURS_START,
  REMOTE_CHECKOUT_SYNC_QUIET_HOURS_END,
  JST_OFFSET_HOURS,
  LOG_RETENTION_MONTHS,
  AUDIT_LOG_RETENTION_MONTHS,
  STATUS_LOG_ARCHIVE_ENABLED,
  STATUS_LOG_ARCHIVE_DIR,
  MONTHLY_ACHIEVEMENT_RETENTION_MONTHS,
  MONTHLY_ACHIEVEMENT_ARCHIVE_ENABLED,
  MONTHLY_ACHIEVEMENT_ARCHIVE_DIR
} = require('../config/runtime');
const { HOUR_MS, truncateToSecond } = require('../lib/businessTime');
const { archiveStatusLogsBefore } = require('../services/statusLogArchive');
const { archiveMonthlyAchievementsBefore } = require('../services/monthlyAchievementArchive');
const { achievementRegistry, createAchievementContext } = require('../services/achievementRegistry');
const { withTransaction } = require('../db/transaction');

const normalizeHour = (hour, fallback) => {
  if (!Number.isInteger(hour)) {
    return fallback;
  }
  if (hour < 0 || hour > 23) {
    return fallback;
  }
  return hour;
};

const isQuietHour = ({ now, jstOffsetHours, quietStartHour, quietEndHour }) => {
  const safeStartHour = normalizeHour(quietStartHour, 0);
  const safeEndHour = normalizeHour(quietEndHour, 6);

  if (safeStartHour === safeEndHour) {
    return true;
  }

  const jstNow = new Date(now.getTime() + (jstOffsetHours * HOUR_MS));
  const jstHour = jstNow.getUTCHours();

  if (safeStartHour < safeEndHour) {
    return jstHour >= safeStartHour && jstHour < safeEndHour;
  }
  return jstHour >= safeStartHour || jstHour < safeEndHour;
};

const resolveRemoteCheckoutPollingDecision = ({
  now,
  presentUserCount,
  jstOffsetHours,
  presentDayIntervalMs,
  presentOffhoursIntervalMs,
  idleIntervalMs,
  quietIntervalMs,
  quietStartHour,
  quietEndHour
}) => {
  const safePresentDayIntervalMs = Number.isInteger(presentDayIntervalMs) && presentDayIntervalMs > 0
    ? presentDayIntervalMs
    : 60000;
  const safePresentOffhoursIntervalMs = Number.isInteger(presentOffhoursIntervalMs) && presentOffhoursIntervalMs > 0
    ? presentOffhoursIntervalMs
    : 180000;
  const safeIdleIntervalMs = Number.isInteger(idleIntervalMs) && idleIntervalMs > 0 ? idleIntervalMs : 300000;
  const safeQuietIntervalMs = Number.isInteger(quietIntervalMs) && quietIntervalMs > 0 ? quietIntervalMs : 900000;
  const hasPresentUsers = Number.isFinite(presentUserCount) && presentUserCount > 0;
  const quietHour = isQuietHour({
    now,
    jstOffsetHours,
    quietStartHour,
    quietEndHour
  });

  if (hasPresentUsers) {
    return {
      shouldCallGas: true,
      nextDelayMs: quietHour ? safePresentOffhoursIntervalMs : safePresentDayIntervalMs,
      reason: quietHour ? 'has_present_users_offhours' : 'has_present_users_daytime'
    };
  }

  if (quietHour) {
    return {
      shouldCallGas: false,
      nextDelayMs: safeQuietIntervalMs,
      reason: 'quiet_hour_empty_skip'
    };
  }

  return {
    shouldCallGas: false,
    nextDelayMs: safeIdleIntervalMs,
    reason: 'daytime_empty_skip'
  };
};

// 数分おきの処理（遠隔の退出の取りに行き・在室の様子の送信）。どちらも設定が無ければ、ループ自体を動かさない。
const startRemoteCheckoutSyncLoop = ({ pool, remoteCheckoutSync, buildUsersSnapshot, sendWebhook }) => {
  const remoteCheckoutEnabled = Boolean(remoteCheckoutSync);
  if (!remoteCheckoutEnabled && !sendWebhook) {
    console.log('Remote checkout and webhook are not configured — periodic sync loop is off');
    return () => {};
  }
  let nextTimer = null;
  let inProgress = false;

  const runCycle = async () => {
    if (inProgress) {
      nextTimer = setTimeout(runCycle, REMOTE_CHECKOUT_SYNC_PRESENT_DAY_INTERVAL_MS);
      return;
    }

    inProgress = true;
    let nextDelayMs = REMOTE_CHECKOUT_SYNC_PRESENT_DAY_INTERVAL_MS;

    try {
      // 遠隔の退出が無ければ（通知だけなら）、在室の人数も数えず、決まった間隔で送る。
      if (!remoteCheckoutEnabled) {
        if (sendWebhook) {
          const now0 = new Date();
          await sendWebhook({ event: 'STATUS_UPDATE', users: await buildUsersSnapshot(now0), timestamp: now0 })
            .catch((err) => console.error('Periodic webhook send error:', err));
        }
        return;
      }

      const [rows] = await pool.query(
        `
          SELECT COUNT(*) AS present_count
          FROM users
          WHERE is_active = TRUE
            AND current_status IN ('IN', 'AWAY', 'DARKROOM')
        `
      );

      const presentCount = Number(rows?.[0]?.present_count || 0);
      const now = new Date();
      const decision = resolveRemoteCheckoutPollingDecision({
        now,
        presentUserCount: presentCount,
        jstOffsetHours: JST_OFFSET_HOURS,
        presentDayIntervalMs: REMOTE_CHECKOUT_SYNC_PRESENT_DAY_INTERVAL_MS,
        presentOffhoursIntervalMs: REMOTE_CHECKOUT_SYNC_PRESENT_OFFHOURS_INTERVAL_MS,
        idleIntervalMs: REMOTE_CHECKOUT_SYNC_IDLE_INTERVAL_MS,
        quietIntervalMs: REMOTE_CHECKOUT_SYNC_QUIET_INTERVAL_MS,
        quietStartHour: REMOTE_CHECKOUT_SYNC_QUIET_HOURS_START,
        quietEndHour: REMOTE_CHECKOUT_SYNC_QUIET_HOURS_END
      });
      nextDelayMs = decision.nextDelayMs;

      if (decision.shouldCallGas && remoteCheckoutEnabled) {
        const result = await remoteCheckoutSync.syncRemoteCheckouts();
        if (result.fetchedCount > 0) {
          console.log(
            `Remote checkout sync completed: fetched=${result.fetchedCount}, updated=${result.updatedCount}, acknowledged=${result.processedRequestIds.length}`
          );
        }
      }

      // 数分おきに、在室の様子を送る（WEBHOOK_URL があるときだけ）
      if (sendWebhook) {
        const now2 = new Date();
        const usersSnapshot = await buildUsersSnapshot(now2);
        await sendWebhook({
          event: 'STATUS_UPDATE',
          users: usersSnapshot,
          timestamp: now2
        }).catch((err) => console.error('Periodic webhook send error:', err));
      }
    } catch (err) {
      nextDelayMs = REMOTE_CHECKOUT_SYNC_ERROR_RETRY_MS;
      console.error('Remote checkout sync job failed:', err);
    } finally {
      inProgress = false;
      nextTimer = setTimeout(runCycle, nextDelayMs);
    }
  };

  runCycle().catch((err) => {
    console.error('Remote checkout sync loop bootstrap failed:', err);
  });

  return () => {
    if (nextTimer) {
      clearTimeout(nextTimer);
    }
  };
};

const startWeatherFetchLoop = () => {
  const axios = require('axios');
  const API_KEY = process.env.OPENWEATHER_API_KEY;
  const { weather } = require('../config/lab').getLabConfig();
  const LAT = weather.lat;
  const LON = weather.lon;
  const THREE_HOURS_MS = 3 * 60 * 60 * 1000;

  if (!API_KEY || !LAT || !LON) {
    console.warn('Weather API not configured (OPENWEATHER_API_KEY in .env, weather.lat/lon in config/lab.json) — skipping weather fetch loop');
    return () => {};
  }

  let nextTimer = null;

  const fetchWeather = async () => {
    const url = `https://api.openweathermap.org/data/2.5/weather?lat=${LAT}&lon=${LON}&appid=${API_KEY}&units=metric`;
    try {
      const res = await axios.get(url, { timeout: 5000 });
      const data = res.data;
      const weatherId = (data.weather && data.weather[0] && data.weather[0].id) || null;
      const temp = (data.main && typeof data.main.temp === 'number') ? data.main.temp : null;
      const fetchedAt = Math.floor(Date.now() / 1000);

      await weatherCache.set({ weatherId, temp, fetchedAt });
      console.info('[Weather] Cache updated', { weatherId, temp, fetchedAt });
    } catch (err) {
      console.warn('[Weather] Fetch failed:', err.message);
    }
  };

  const runCycle = async () => {
    try {
      await fetchWeather();
    } catch (err) {
      console.error('[Weather] Loop error:', err);
    } finally {
      nextTimer = setTimeout(runCycle, THREE_HOURS_MS);
    }
  };

  fetchWeather().catch((err) => {
    console.error('[Weather] Bootstrap failed:', err);
  });
  nextTimer = setTimeout(runCycle, THREE_HOURS_MS);

  return () => {
    if (nextTimer) {
      clearTimeout(nextTimer);
    }
  };
};

// --- 自動退室のあとの実績の判定 ---
// 自動退室（毎朝4時のリセット・AWAY の6時間打ち切り）も、手で OUT を押したときと同じ判定を、
// 退室させた一人ずつに、自動退室の時刻で通す。OUT を書くだけで判定を通さないと、
// 離席常習犯（月をまたぐと消える）・天の岩戸・ぼっち（48時間より後の打刻）を取りこぼす。
// 通知（SSE の achievement_unlocked）は出さない。深夜に一覧の画面でトーストと音が続けて出るのを避けるため。
// 付いた実績は監査ログ（ACHIEVEMENT_UNLOCK、detail に「(auto out)」）に残り、次に画面を読み込めば一覧に出る。
// 通知を出したくなったら、この関数の中で sseHub.broadcastSseEvent を呼ぶ。
const evaluateAchievementsAfterAutoOut = async ({ pool, userIds, now, registry = achievementRegistry }) => {
  const unlockedByUser = new Map();
  for (const userId of userIds) {
    try {
      await withTransaction(pool, async (connection) => {
        const lockName = `achievement_eval_user_${userId}`;
        const [lockResult] = await connection.query('SELECT GET_LOCK(?, ?) AS acquired', [lockName, 10]);
        const acquired = Boolean(lockResult?.[0]?.acquired);
        if (!acquired) {
          console.warn(`Could not acquire achievement lock for user ${userId} (auto out)`);
        }
        try {
          const unlocked = await registry.evaluateAll(
            createAchievementContext({ connection, userId, newStatus: 'OUT', now })
          );
          if (unlocked.length > 0) {
            const auditRows = unlocked.map((achievement) => ['SYSTEM', null, 'ACHIEVEMENT_SYSTEM', 'ACHIEVEMENT_UNLOCK', userId, `${achievement.code} (auto out)`, now]);
            await connection.query(
              'INSERT INTO audit_logs (actor_type, actor_user_id, actor_name, operation, target_user_id, detail, created_at) VALUES ?',
              [auditRows]
            );
            unlockedByUser.set(userId, unlocked.map((achievement) => achievement.code));
          }
        } finally {
          if (acquired) {
            await connection.query('SELECT RELEASE_LOCK(?)', [lockName]).catch(() => {});
          }
        }
      });
    } catch (err) {
      console.error(`Achievement evaluation after auto out failed for user ${userId}:`, err);
    }
  }
  return unlockedByUser;
};

const forceAwayTimeouts = async ({ pool, buildUsersView, sendAutoResetWebhook, sseHub, now: requestedAt = new Date() }) => {
  const connection = await pool.getConnection();
  try {
    const now = truncateToSecond(requestedAt);
    const awayTimeoutThreshold = new Date(now.getTime() - (AWAY_WARNING_HOURS * HOUR_MS));
    await connection.beginTransaction();
    const [users] = await connection.query(
      `
        SELECT id, name, current_status
        FROM users
        WHERE is_active = TRUE
          AND current_status = 'AWAY'
          AND last_updated_at <= ?
      `,
      [awayTimeoutThreshold]
    );

    if (users.length === 0) {
      await connection.commit();
      return { count: 0 };
    }

    const userIds = users.map((user) => user.id);

    await connection.query(
      "UPDATE users SET current_status = 'OUT', last_updated_at = ?, was_auto_reset = TRUE WHERE id IN (?)",
      [now, userIds]
    );

    const logs = userIds.map((id) => [id, 'OUT', 'SYSTEM_AUTO', now]);
    await connection.query(
      'INSERT INTO status_logs (user_id, status, action_by, created_at) VALUES ? ',
      [logs]
    );

    const auditRows = userIds.map((id) => ['SYSTEM', null, 'SYSTEM_AUTO', 'AUTO_FORCE_OUT_FROM_AWAY', id, 'away timeout auto force', now]);
    await connection.query(
      'INSERT INTO audit_logs (actor_type, actor_user_id, actor_name, operation, target_user_id, detail, created_at) VALUES ? ',
      [auditRows]
    );

    await connection.commit();

    await evaluateAchievementsAfterAutoOut({ pool, userIds, now });

    sseHub.broadcastSseEvent('status_changed', {
      action: 'bulk_auto_force_out_from_away',
      count: users.length,
      timestamp: now.toISOString()
    });

    if (sendAutoResetWebhook) {
      const [activeUsers] = await pool.query('SELECT * FROM users WHERE is_active = TRUE');
      sendAutoResetWebhook({
        users: buildUsersView(activeUsers, now),
        timestamp: now
      }).catch((err) => console.error('Auto force-out webhook send error:', err));
    }

    return { count: users.length };
  } catch (err) {
    await connection.rollback().catch(() => {});
    console.error('Away timeout force-out job failed:', err);
    return { count: 0, error: err };
  } finally {
    connection.release();
  }
};

// 毎朝4時の自動リセット：OUT 以外で、最後の打刻から AUTO_RESET_THRESHOLD_HOURS 以上たった人を OUT にする。
const runDailyAutoReset = async ({ pool, buildUsersView, sendAutoResetWebhook, sseHub, now: requestedAt = new Date() }) => {
  const connection = await pool.getConnection();
  try {
    const now = truncateToSecond(requestedAt);
    const autoResetThreshold = new Date(now.getTime() - (AUTO_RESET_THRESHOLD_HOURS * HOUR_MS));
    await connection.beginTransaction();
    const [users] = await connection.query(
      `
        SELECT id, name, current_status
        FROM users
        WHERE is_active = TRUE
          AND current_status != 'OUT'
          AND last_updated_at <= ?
      `,
      [autoResetThreshold]
    );

    if (users.length > 0) {
      const userIds = users.map((u) => u.id);

      await connection.query(
        "UPDATE users SET current_status = 'OUT', last_updated_at = ?, was_auto_reset = TRUE WHERE id IN (?)",
        [now, userIds]
      );

      const logs = userIds.map((id) => [id, 'OUT', 'SYSTEM_AUTO', now]);
      await connection.query(
        'INSERT INTO status_logs (user_id, status, action_by, created_at) VALUES ?',
        [logs]
      );

      const auditRows = userIds.map((id) => ['SYSTEM', null, 'SYSTEM_AUTO', 'AUTO_RESET_TO_OUT', id, 'daily auto reset', now]);
      await connection.query(
        'INSERT INTO audit_logs (actor_type, actor_user_id, actor_name, operation, target_user_id, detail, created_at) VALUES ?',
        [auditRows]
      );
    }

    await connection.commit();

    if (users.length > 0) {
      await evaluateAchievementsAfterAutoOut({ pool, userIds: users.map((u) => u.id), now });
    }

    sseHub.broadcastSseEvent('status_changed', {
      action: 'bulk_auto_reset',
      count: users.length,
      timestamp: now.toISOString()
    });

    if (sendAutoResetWebhook) {
      const [activeUsers] = await pool.query('SELECT * FROM users WHERE is_active = TRUE');
      sendAutoResetWebhook({
        users: buildUsersView(activeUsers, now),
        timestamp: now
      }).catch((err) => console.error('Auto reset webhook send error:', err));
    }
  } catch (err) {
    await connection.rollback();
    console.error('Cron Job Error:', err);
  } finally {
    connection.release();
  }
};

const subtractUtcMonths = (date, months) => {
  const shifted = new Date(Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth() - months,
    1,
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
    date.getUTCMilliseconds()
  ));
  const daysInTargetMonth = new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 0)).getUTCDate();
  shifted.setUTCDate(Math.min(date.getUTCDate(), daysInTargetMonth));
  return shifted;
};

const registerCronJobs = ({
  pool,
  getAutoCalculatedDaysMap,
  buildUsersView,
  sendAutoResetWebhook,
  sendWebhook,
  buildUsersSnapshot,
  remoteCheckoutSync,
  sseHub
}) => {
  cron.schedule('* * * * *', async () => {
    await forceAwayTimeouts({ pool, buildUsersView, sendAutoResetWebhook, sseHub });
  }, {
    timezone: 'Asia/Tokyo'
  });

  cron.schedule(DAILY_AUTO_RESET_CRON, async () => {
    await runDailyAutoReset({ pool, buildUsersView, sendAutoResetWebhook, sseHub });
  }, {
    timezone: 'Asia/Tokyo'
  });

  startRemoteCheckoutSyncLoop({ pool, remoteCheckoutSync, buildUsersSnapshot, sendWebhook });

  if (getIntegrations().weather) {
    startWeatherFetchLoop();
  }

  cron.schedule(MONTHLY_BATCH_CRON, async () => {
    const connection = await pool.getConnection();
    try {
      const now = new Date();
      const jstNow = new Date(now.getTime() + (JST_OFFSET_HOURS * HOUR_MS));
      const currentMonthIndex = jstNow.getUTCMonth() + 1;
      const targetMonth = currentMonthIndex === 1 ? 12 : currentMonthIndex - 1;
      const targetYear = currentMonthIndex === 1 ? jstNow.getUTCFullYear() - 1 : jstNow.getUTCFullYear();

      await connection.beginTransaction();

      const autoDaysMap = await getAutoCalculatedDaysMap(connection, targetYear, targetMonth, null);
      const summaryValues = Array.from(autoDaysMap.entries()).map(([userId, autoCalculatedDays]) => [
        userId,
        targetYear,
        targetMonth,
        autoCalculatedDays,
        now,
        now
      ]);

      const statusLogRetentionMonths = Number.isInteger(LOG_RETENTION_MONTHS) && LOG_RETENTION_MONTHS > 0
        ? LOG_RETENTION_MONTHS
        : 3;
      const statusLogPurgeBefore = subtractUtcMonths(now, statusLogRetentionMonths);

      const auditLogRetentionMonths = Number.isInteger(AUDIT_LOG_RETENTION_MONTHS) && AUDIT_LOG_RETENTION_MONTHS > 0
        ? AUDIT_LOG_RETENTION_MONTHS
        : 6;
      const auditLogPurgeBefore = subtractUtcMonths(now, auditLogRetentionMonths);

      const monthlyAchievementRetentionMonths = Number.isInteger(MONTHLY_ACHIEVEMENT_RETENTION_MONTHS) && MONTHLY_ACHIEVEMENT_RETENTION_MONTHS > 0
        ? MONTHLY_ACHIEVEMENT_RETENTION_MONTHS
        : 24;
      const monthlyAchievementPurgeBefore = subtractUtcMonths(now, monthlyAchievementRetentionMonths);

      await connection.beginTransaction();
      if (summaryValues.length > 0) {
        await connection.query(
          `
            INSERT INTO monthly_summaries (
              user_id,
              target_year,
              target_month,
              auto_calculated_days,
              created_at,
              updated_at
            ) VALUES ?
            ON DUPLICATE KEY UPDATE
              auto_calculated_days = VALUES(auto_calculated_days),
              updated_at = VALUES(updated_at)
          `,
          [summaryValues]
        );
      }
      await connection.commit();

      if (STATUS_LOG_ARCHIVE_ENABLED) {
        const archiveResult = await archiveStatusLogsBefore(connection, statusLogPurgeBefore, STATUS_LOG_ARCHIVE_DIR);
        console.log(
          `Status log archive completed: files=${archiveResult.archivedFiles}, rows=${archiveResult.archivedRows}, dir=${STATUS_LOG_ARCHIVE_DIR}`
        );
      }

      await connection.beginTransaction();
      await connection.query(
        'DELETE FROM status_logs WHERE created_at < ?',
        [statusLogPurgeBefore]
      );
      await connection.query(
        'DELETE FROM audit_logs WHERE created_at < ?',
        [auditLogPurgeBefore]
      );
      await connection.commit();

      if (MONTHLY_ACHIEVEMENT_ARCHIVE_ENABLED) {
        const archiveResult = await archiveMonthlyAchievementsBefore(connection, monthlyAchievementPurgeBefore, MONTHLY_ACHIEVEMENT_ARCHIVE_DIR);
        console.log(
          `Monthly achievement archive completed: files=${archiveResult.archivedFiles}, rows=${archiveResult.archivedRows}, dir=${MONTHLY_ACHIEVEMENT_ARCHIVE_DIR}`
        );
      }

      await connection.beginTransaction();
      await connection.query(
        `
          DELETE FROM monthly_achievement_logs
          WHERE STR_TO_DATE(CONCAT(target_year, '-', LPAD(target_month, 2, '0'), '-01'), '%Y-%m-%d') < DATE_FORMAT(?, '%Y-%m-01')
        `,
        [monthlyAchievementPurgeBefore]
      );
      await connection.commit();

      console.log(`Monthly batch completed: purged status_logs older than ${statusLogRetentionMonths} months, audit_logs older than ${auditLogRetentionMonths} months`);
    } catch (err) {
      await connection.rollback().catch(() => {});
      console.error('Monthly summary and purge job failed:', err);
    } finally {
      connection.release();
    }
  }, {
    timezone: 'Asia/Tokyo'
  });
};

module.exports = {
  registerCronJobs,
  startRemoteCheckoutSyncLoop,
  resolveRemoteCheckoutPollingDecision,
  isQuietHour,
  forceAwayTimeouts,
  runDailyAutoReset,
  evaluateAchievementsAfterAutoOut
};
