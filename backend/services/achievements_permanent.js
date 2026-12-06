// Permanent achievements evaluator
// Evaluates all permanent-scoped achievements (those that are not limited to a calendar month)

const {
  HOUR_MS,
  getBusinessJstParts,
  getBusinessDateKey,
  getBusinessDayRangeUtc
} = require('../lib/businessTime');
const {
  JST_OFFSET_HOURS,
  AWAY_WARNING_HOURS
} = require('../config/runtime');
const {
  ACHIEVEMENT_CODES,
  MONTHLY_PROGRESS_ACHIEVEMENTS,
  MONTHLY_FIVE_TIMES_PERMANENT_ACHIEVEMENTS
} = require('./achievementDefinitions');

const FIVE_MINUTES_MS = 5 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * HOUR_MS;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const AWAY_WARNING_MS = AWAY_WARNING_HOURS * HOUR_MS;
const TEN_HOURS_MS = 10 * 60 * 60 * 1000;

const getJstCalendarParts = (date = new Date()) => {
  const shifted = new Date(date.getTime() + (JST_OFFSET_HOURS * HOUR_MS));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds()
  };
};

const evaluatePermanent = async (ctx) => {
  const {
    connection,
    userId,
    newStatus,
    now,
    jstParts,
    tryUnlockPermanent,
    getMonthlyAchievementCountMap,
    permanentUnlockedCodeSet
  } = ctx;

  const unlocked = [];

  const tryUnlock = async (code) => {
    if (permanentUnlockedCodeSet.has(code)) {
      return;
    }
    const [result] = await connection.query(
      `
        INSERT INTO user_achievements (user_id, achievement_id, unlocked_at)
        SELECT ?, a.id, ?
        FROM achievements a
        WHERE a.code = ?
          AND a.scope = 'PERMANENT'
        ON DUPLICATE KEY UPDATE unlocked_at = unlocked_at
      `,
      [userId, now, code]
    );
    if (result.affectedRows === 1) {
      permanentUnlockedCodeSet.add(code);
      unlocked.push(code);
    }
  };

  // CINDERELLA: status change between 23:55 and 23:59
  const currentJstParts = getJstCalendarParts(now);
  if (currentJstParts.hour === 23 && currentJstParts.minute >= 55) {
    await tryUnlock(ACHIEVEMENT_CODES.CINDERELLA);
  }

  // MONTHLY_*_X5 and WEEKDAY_MASTER_X5: check count thresholds for all monthly X5 achievements
  const monthlyAchievementCountMap = await getMonthlyAchievementCountMap(connection, userId);
  
  for (const achievement of MONTHLY_PROGRESS_ACHIEVEMENTS) {
    const count = monthlyAchievementCountMap.get(achievement.monthlyCode) || 0;
    if (count >= achievement.threshold) {
      await tryUnlock(achievement.permanentCode);
    }
  }

  for (const achievement of MONTHLY_FIVE_TIMES_PERMANENT_ACHIEVEMENTS) {
    const count = monthlyAchievementCountMap.get(achievement.monthlyCode) || 0;
    if (count >= 5) {
      await tryUnlock(achievement.permanentCode);
    }
  }

  // WEEKEND_MASTER（土日制覇）は achievements_monthly.js で判定する（ここには置かない）。

  // STREAK_7 and THIRTY_DAY_STREAK: check consecutive visit days
  // 日付は他の判定と同じく、JS 側で業務日（4時区切り）のキーにする。
  // created_at は日本時間のまま入っているので、SQL で時差を足さない。
  if (newStatus === 'IN') {
    const [streakRows] = await connection.query(
      `
        SELECT created_at
        FROM status_logs
        WHERE user_id = ?
          AND status = 'IN'
          AND deleted_at IS NULL
          AND created_at >= DATE_SUB(?, INTERVAL 61 DAY)
          AND created_at <= ?
      `,
      [userId, now, now]
    );

    const streakSet = new Set(streakRows.map((row) => getBusinessDateKey(row.created_at)));
    let streak = 0;
    const cursor = getBusinessDayRangeUtc(jstParts.year, jstParts.month, jstParts.day).startUtc;

    while (streak < 60) {
      const dayKey = getBusinessDateKey(cursor);
      if (!streakSet.has(dayKey)) {
        break;
      }
      streak += 1;
      cursor.setUTCDate(cursor.getUTCDate() - 1);
    }

    if (streak >= 7) {
      await tryUnlock(ACHIEVEMENT_CODES.STREAK_7);
    }

    if (streak >= 30) {
      await tryUnlock(ACHIEVEMENT_CODES.THIRTY_DAY_STREAK);
    }
  }

  // URASHIMA_TARO: 30+ days since prior IN
  if (newStatus === 'IN') {
    const [previousInRows] = await connection.query(
      `
        SELECT created_at
        FROM status_logs
        WHERE user_id = ?
          AND status = 'IN'
          AND deleted_at IS NULL
          AND created_at < ?
        ORDER BY created_at DESC
        LIMIT 2
      `,
      [userId, now]
    );

    const priorInRow = previousInRows[0] || null;
    if (priorInRow) {
      const elapsedMs = now.getTime() - new Date(priorInRow.created_at).getTime();
      if (elapsedMs >= THIRTY_DAYS_MS) {
        await tryUnlock(ACHIEVEMENT_CODES.URASHIMA_TARO);
      }
    }
  }

  // AMANO_IWATO: 6+ hours in DARKROOM before IN/OUT
  if (newStatus === 'IN' || newStatus === 'OUT') {
    const [previousStatusRows] = await connection.query(
      `
        SELECT status, created_at
        FROM status_logs
        WHERE user_id = ?
          AND deleted_at IS NULL
          AND created_at < ?
        ORDER BY created_at DESC
        LIMIT 1
      `,
      [userId, now]
    );

    const previousStatusRow = previousStatusRows[0] || null;
    if (previousStatusRow && previousStatusRow.status === 'DARKROOM') {
      const elapsedMs = now.getTime() - new Date(previousStatusRow.created_at).getTime();
      if (elapsedMs >= SIX_HOURS_MS) {
        await tryUnlock(ACHIEVEMENT_CODES.AMANO_IWATO);
      }
    }
  }

  // FORGOT_CHECKOUT: OUT within 5 minutes of IN
  if (newStatus === 'OUT') {
    const [lastInRows] = await connection.query(
      `
        SELECT created_at
        FROM status_logs
        WHERE user_id = ?
          AND status = 'IN'
          AND deleted_at IS NULL
          AND created_at < ?
        ORDER BY created_at DESC
        LIMIT 1
      `,
      [userId, now]
    );

    const lastInRow = lastInRows[0] || null;
    if (lastInRow) {
      const elapsedMs = now.getTime() - new Date(lastInRow.created_at).getTime();
      if (elapsedMs <= FIVE_MINUTES_MS) {
        await tryUnlock(ACHIEVEMENT_CODES.FORGOT_CHECKOUT);
      }
    }
  }

  // MIDDAY_ENTRY and VAMPIRE: check daily status patterns
  // 吸血鬼は「0時〜6時だけの滞在日」なので、業務日（4時区切り）ではなく暦日（0時区切り）で見る。
  // jstParts（業務日）を使うと、0〜4時の打刻で前の日を見てしまい、今の打刻が範囲に入らない。
  if (newStatus === 'IN' || newStatus === 'AWAY' || newStatus === 'OUT' || newStatus === 'DARKROOM') {
    const { startUtc, endUtc } = (() => {
      const jstDay = currentJstParts;
      return {
        startUtc: new Date(Date.UTC(jstDay.year, jstDay.month - 1, jstDay.day, 0, 0, 0, 0) - (JST_OFFSET_HOURS * HOUR_MS)),
        endUtc: new Date(Date.UTC(jstDay.year, jstDay.month - 1, jstDay.day + 1, 0, 0, 0, 0) - (JST_OFFSET_HOURS * HOUR_MS))
      };
    })();

    const [dailyRows] = await connection.query(
      `
        SELECT status, created_at
        FROM status_logs
        WHERE user_id = ?
          AND deleted_at IS NULL
          AND created_at >= ?
          AND created_at < ?
        ORDER BY created_at ASC, id ASC
      `,
      [userId, startUtc, endUtc]
    );

    const allNightOnly = dailyRows.length > 0 && dailyRows.every((row) => {
      const parts = getJstCalendarParts(row.created_at);
      return parts.hour >= 0 && parts.hour < 6;
    });

    let hasMiddayEntry = false;
    if (newStatus === 'IN') {
      const nowParts = getJstCalendarParts(now);
      hasMiddayEntry = nowParts.hour >= 10 && nowParts.hour < 14;
    } else if (newStatus === 'OUT') {
      hasMiddayEntry = dailyRows.some((row) => {
        if (row.status !== 'IN' || !row.created_at) return false;
        const parts = getJstCalendarParts(row.created_at);
        return parts.hour >= 10 && parts.hour < 14 && new Date(row.created_at).getTime() < now.getTime();
      });
    }

    if (hasMiddayEntry) {
      await tryUnlock(ACHIEVEMENT_CODES.MIDDAY_ENTRY);
    }

    // 吸血鬼は、その滞在が終わったとき（OUT。自動退室も含む）にだけ判定する。
    // IN のときにも見ると、その時点では今の IN しか無いので、0〜6時に来ただけで付いてしまう（5:30 に来て夕方まで居ても付く）。
    const hasInLog = dailyRows.some((row) => row.status === 'IN');
    if (newStatus === 'OUT' && allNightOnly && hasInLog) {
      await tryUnlock(ACHIEVEMENT_CODES.VAMPIRE);
    }
  }

  // FLUTTER: IN/AWAY alternating transitions 5+ times within 1 hour
  if (newStatus === 'IN' || newStatus === 'AWAY') {
    const [rows] = await connection.query(
      `
        SELECT status, created_at
        FROM status_logs
        WHERE user_id = ?
          AND deleted_at IS NULL
          AND created_at >= DATE_SUB(?, INTERVAL 1 HOUR)
        ORDER BY created_at ASC, id ASC
      `,
      [userId, now]
    );

    const recentStatuses = rows.map((row) => row.status);
    let previousStatus = null;
    let alternatingTransitions = 0;

    for (let i = 0; i < recentStatuses.length; i += 1) {
      const status = recentStatuses[i];
      if (status !== 'IN' && status !== 'AWAY') {
        previousStatus = null;
        alternatingTransitions = 0;
        continue;
      }

      if (previousStatus === null) {
        previousStatus = status;
        continue;
      }

      if (status === previousStatus) {
        previousStatus = status;
        alternatingTransitions = 0;
        continue;
      }

      if ((previousStatus === 'IN' && status === 'AWAY') || (previousStatus === 'AWAY' && status === 'IN')) {
        alternatingTransitions += 1;
      }

      previousStatus = status;
    }

    if (alternatingTransitions >= 5) {
      await tryUnlock(ACHIEVEMENT_CODES.FLUTTER);
    }
  }

  if (unlocked.length === 0) {
    return [];
  }

  const [details] = await connection.query(
    `
      SELECT id, code, scope, name, description, is_badge, is_hidden
      FROM achievements
      WHERE code IN (?)
    `,
    [unlocked]
  );

  return details;
};

module.exports = { evaluatePermanent };
