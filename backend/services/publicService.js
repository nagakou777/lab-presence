const QRCode = require('qrcode');
const {
  AUTO_RESET_THRESHOLD_HOURS,
  RECENT_LOG_WINDOW_HOURS,
  RECENT_LOG_LIMIT,
  STATUS_LOG_ARCHIVE_ENABLED,
  STATUS_LOG_ARCHIVE_DIR
} = require('../config/runtime');
const {
  getBusinessJstParts,
  getMonthRangeUtc,
  getBusinessDayRangeUtc,
  getBusinessDateKey,
  parseIsoDateParts,
  isCurrentJstMonth
} = require('../lib/businessTime');
const { readArchivedStatusLogsInRange } = require('./statusLogArchive');
const { ValidationError } = require('../errors/AppError');
const { getSiteAnnouncement } = require('./siteAnnouncement');

const createPublicService = ({
  pool,
  buildUsersSnapshot,
  getUserAchievements,
  getMonthlyAchievementStatusByUsers
}) => {
  const getUsers = async ({ now = new Date() }) => buildUsersSnapshot(now);

  const getAchievements = async ({ userId, year, month, now = new Date() }) => {
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new ValidationError('Invalid user_id');
    }
    if ((year !== null || month !== null) && (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12)) {
      throw new ValidationError('Invalid year or month');
    }

    const rows = await getUserAchievements(pool, userId, year, month, now);
    const list = rows.map((row) => ({
      id: row.id,
      code: row.code,
      scope: row.scope,
      name: row.unlocked_at || !row.is_hidden ? row.name : '???',
      description: row.unlocked_at || !row.is_hidden ? row.description : '???',
      is_badge: Boolean(row.is_badge),
      is_hidden: Boolean(row.is_hidden),
      unlocked_at: row.unlocked_at,
      unlocked_count: row.unlocked_count,
      progress_current: row.progress_current,
      progress_target: row.progress_target
    }));
    const target = (Number.isInteger(year) && Number.isInteger(month)) ? { year, month } : getBusinessJstParts(now);

    return {
      user_id: userId,
      target_year: target.year,
      target_month: target.month,
      achievements: list
    };
  };

  const getMonthlyStats = async ({ year, month, now = new Date() }) => {
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
      throw new ValidationError('Invalid year or month');
    }

    const [users] = await pool.query('SELECT id, name FROM users WHERE is_active = TRUE');
    const userIds = users.map((user) => user.id);
    const monthlyAchievementMap = await getMonthlyAchievementStatusByUsers(pool, userIds, year, month);

    const statsRows = users.map((user) => {
      const monthlyAchievements = monthlyAchievementMap.get(user.id) || [];
      return {
        user_id: user.id,
        name: user.name,
        monthly_achievement_count: monthlyAchievements.length,
        monthly_achievements: monthlyAchievements
      };
    });

    statsRows.sort((a, b) => {
      if (b.monthly_achievement_count !== a.monthly_achievement_count) {
        return b.monthly_achievement_count - a.monthly_achievement_count;
      }
      return a.name.localeCompare(b.name, 'ja');
    });

    return {
      year,
      month,
      is_current_month: isCurrentJstMonth(year, month, now),
      stats: statsRows
    };
  };

  const getCalendarStats = async ({ year, month, now = new Date() }) => {
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
      throw new ValidationError('Invalid year or month');
    }

    const { startUtc, endUtc } = getMonthRangeUtc(year, month);
    const [dbRows] = await pool.query(
      `
        SELECT
          sl.user_id,
          sl.status,
          sl.created_at
        FROM status_logs sl
        WHERE sl.created_at >= ?
          AND sl.created_at < ?
          AND sl.deleted_at IS NULL
        ORDER BY sl.created_at ASC, sl.id ASC
      `,
      [startUtc, endUtc]
    );

    let archivedRows = [];
    let archiveUsed = false;
    if (STATUS_LOG_ARCHIVE_ENABLED) {
      const archiveResult = await readArchivedStatusLogsInRange({
        archiveDir: STATUS_LOG_ARCHIVE_DIR,
        startUtc,
        endUtc,
        includeDeleted: false
      });
      archivedRows = archiveResult.rows;
      archiveUsed = archiveResult.usedFiles.length > 0;
    }

    const mergedMap = new Map();
    [...dbRows, ...archivedRows].forEach((row) => {
      const key = `${row.user_id}_${new Date(row.created_at).toISOString()}_${row.status}`;
      if (!mergedMap.has(key)) {
        mergedMap.set(key, row);
      }
    });
    const rows = Array.from(mergedMap.values()).sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

    const dayMap = new Map();
    rows.forEach((row) => {
      const dayKey = getBusinessDateKey(row.created_at);
      const dayStats = dayMap.get(dayKey) || {
        status_changes: 0,
        unique_users: new Set(),
        status_counts: {
          IN: 0,
          AWAY: 0,
          DARKROOM: 0,
          OUT: 0
        }
      };

      dayStats.status_changes += 1;
      dayStats.unique_users.add(row.user_id);
      if (dayStats.status_counts[row.status] !== undefined) {
        dayStats.status_counts[row.status] += 1;
      }
      dayMap.set(dayKey, dayStats);
    });

    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const days = [];
    for (let day = 1; day <= daysInMonth; day += 1) {
      const dayKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const dayStats = dayMap.get(dayKey) || {
        status_changes: 0,
        unique_users: new Set(),
        status_counts: { IN: 0, AWAY: 0, DARKROOM: 0, OUT: 0 }
      };
      const uniqueUsers = dayStats.unique_users instanceof Set ? dayStats.unique_users.size : Number(dayStats.unique_users) || 0;

      days.push({
        day,
        date: dayKey,
        ...dayStats,
        unique_users: uniqueUsers
      });
    }

    return {
      year,
      month,
      is_current_month: isCurrentJstMonth(year, month, now),
      data_source: archiveUsed ? (dbRows.length > 0 ? 'mixed' : 'archive') : 'db',
      days
    };
  };

  const getTimetableStats = async ({ dateText, now = new Date() }) => {
    const parsed = parseIsoDateParts(dateText);
    if (!parsed) {
      throw new ValidationError('Invalid date. Use YYYY-MM-DD');
    }

    const { year, month, day } = parsed;
    const { startUtc, endUtc } = getBusinessDayRangeUtc(year, month, day);
    const effectiveEndUtc = endUtc < now ? endUtc : now;
    const [users] = await pool.query('SELECT id, name FROM users WHERE is_active = TRUE ORDER BY name ASC');

    const lookbackHours = Math.max(48, AUTO_RESET_THRESHOLD_HOURS + 24);
    const lookbackStartUtc = new Date(startUtc.getTime() - (lookbackHours * 60 * 60 * 1000));

    const [dbLogs] = await pool.query(
      `
        SELECT user_id, status, created_at
        FROM status_logs
        WHERE deleted_at IS NULL
          AND created_at >= ?
          AND created_at < ?
        ORDER BY created_at ASC, id ASC
      `,
      [lookbackStartUtc, endUtc]
    );

    let archivedLogs = [];
    let archiveUsed = false;
    if (STATUS_LOG_ARCHIVE_ENABLED) {
      const archiveResult = await readArchivedStatusLogsInRange({
        archiveDir: STATUS_LOG_ARCHIVE_DIR,
        startUtc: lookbackStartUtc,
        endUtc,
        includeDeleted: false
      });
      archivedLogs = archiveResult.rows;
      archiveUsed = archiveResult.usedFiles.length > 0;
    }

    const mergedMap = new Map();
    [...dbLogs, ...archivedLogs].forEach((log) => {
      const key = `${log.user_id}_${new Date(log.created_at).toISOString()}_${log.status}`;
      if (!mergedMap.has(key)) {
        mergedMap.set(key, log);
      }
    });

    const mergedLogs = Array.from(mergedMap.values()).sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    const logsByUser = new Map();
    mergedLogs.forEach((log) => {
      if (!logsByUser.has(log.user_id)) {
        logsByUser.set(log.user_id, []);
      }
      logsByUser.get(log.user_id).push(log);
    });

    const rows = users.map((user) => {
      const userLogs = logsByUser.get(user.id) || [];
      const beforeLogs = userLogs.filter((log) => new Date(log.created_at) < startUtc);
      const logs = userLogs.filter((log) => new Date(log.created_at) >= startUtc && new Date(log.created_at) < endUtc);

      let currentStatus = beforeLogs.length > 0 ? beforeLogs[beforeLogs.length - 1].status : 'OUT';
      let cursor = new Date(startUtc);
      const segments = [];

      logs.forEach((log) => {
        const changedAt = new Date(log.created_at);
        if (currentStatus !== 'OUT' && changedAt > cursor) {
          segments.push({
            status: currentStatus,
            start_at: cursor.toISOString(),
            end_at: changedAt.toISOString()
          });
        }
        currentStatus = log.status;
        cursor = changedAt;
      });

      if (currentStatus !== 'OUT' && cursor < effectiveEndUtc) {
        segments.push({
          status: currentStatus,
          start_at: cursor.toISOString(),
          end_at: effectiveEndUtc.toISOString()
        });
      }

      return {
        user_id: user.id,
        user_name: user.name,
        segments
      };
    });

    return {
      date: dateText,
      range_start_utc: startUtc.toISOString(),
      range_end_utc: endUtc.toISOString(),
      data_source: archiveUsed ? (dbLogs.length > 0 ? 'mixed' : 'archive') : 'db',
      rows
    };
  };

  const getRecentStatusLogs = async ({ now = new Date() } = {}) => {
    // created_at は日本時間で入っている。MySQL の NOW() は DB コンテナの時刻（UTC）なので、
    // NOW() と比べると窓が9時間ずれる。基準の時刻はアプリから渡す。
    const windowStart = new Date(now.getTime() - (RECENT_LOG_WINDOW_HOURS * 60 * 60 * 1000));
    const [rows] = await pool.query(
      `
        SELECT
          sl.id,
          sl.user_id,
          u.name,
          sl.status,
          sl.action_by,
          sl.created_at
        FROM status_logs sl
        INNER JOIN users u ON u.id = sl.user_id
        WHERE sl.created_at >= ?
          AND sl.deleted_at IS NULL
        ORDER BY sl.created_at DESC
        LIMIT ${RECENT_LOG_LIMIT}
      `,
      [windowStart]
    );
    return rows;
  };

  const getDoorCheckQr = async () => {
    // 最後の人が退出したときに見せる QR の URL（任意。戸締まりの確認のページ・遠隔の退出のページなど）。
    // LAST_PERSON_QR_URL（別名 DOOR_CHECK_URL）。空なら QR は出さない。
    const doorCheckUrl = process.env.LAST_PERSON_QR_URL || process.env.DOOR_CHECK_URL;
    if (!doorCheckUrl) {
      throw new ValidationError('Door check URL not configured');
    }

    const qrCodeDataUrl = await QRCode.toDataURL(doorCheckUrl, {
      errorCorrectionLevel: 'H',
      type: 'image/png',
      width: 300,
      margin: 1,
      color: {
        dark: '#000000',
        light: '#FFFFFF'
      }
    });

    return { qrcode: qrCodeDataUrl, url: doorCheckUrl };
  };

  const getAnnouncement = async () => getSiteAnnouncement(pool);

  return {
    getUsers,
    getAchievements,
    getMonthlyStats,
    getCalendarStats,
    getTimetableStats,
    getRecentStatusLogs,
    getDoorCheckQr,
    getAnnouncement
  };
};

module.exports = { createPublicService };