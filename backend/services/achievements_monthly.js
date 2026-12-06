// Monthly achievements evaluator (scaffolding)
// This module is intended to contain logic for monthly-scoped achievements.
// Current design: `evaluateMonthly(ctx)` accepts a context object and returns
// an array of unlocked achievement detail objects (may be empty).

const {
  HOUR_MS,
  getBusinessJstParts,
  getBusinessDateKey,
  getMonthRangeUtc
} = require('../lib/businessTime');
const {
  BUSINESS_DAY_BOUNDARY_OFFSET_HOURS,
  JST_OFFSET_HOURS,
  AWAY_WARNING_HOURS
} = require('../config/runtime');
const {
  ACHIEVEMENT_CODES,
  MONTHLY_PROGRESS_ACHIEVEMENTS,
  MONTHLY_FIVE_TIMES_PERMANENT_ACHIEVEMENTS
} = require('./achievementDefinitions');

const getJstCalendarParts = (date = new Date()) => {
  const shifted = new Date(date.getTime() + (JST_OFFSET_HOURS * HOUR_MS));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours()
  };
};

const evaluateMonthly = async (ctx) => {
  const {
    connection,
    userId,
    newStatus,
    now,
    jstParts,
    tryUnlockMonthly,
    tryUnlockPermanent,
    getWeekdayDateKeysForMonth,
    getWeekendDateKeysForMonth,
    getMonthlyAchievementCountMap
  } = ctx;

  const unlocked = [];

  if (newStatus === 'IN') {
    const { year, month } = jstParts;
    const monthRangeUtc = getMonthRangeUtc(year, month);
    const [monthlyInRows] = await connection.query(
      `
        SELECT created_at
        FROM status_logs
        WHERE user_id = ?
          AND status = 'IN'
          AND deleted_at IS NULL
          AND created_at >= ?
          AND created_at < ?
        ORDER BY created_at ASC, id ASC
      `,
      [userId, monthRangeUtc.startUtc, monthRangeUtc.endUtc]
    );

    const monthlyDayMap = new Map();
    monthlyInRows.forEach((row) => {
      const dayKey = getBusinessDateKey(row.created_at);
      const businessPartsForLog = getBusinessJstParts(row.created_at);
      const jstPartsForLog = getJstCalendarParts(row.created_at);
      const dayStats = monthlyDayMap.get(dayKey) || {
        day_key: dayKey,
        has_start_dash: 0,
        has_morning: 0,
        has_night: 0
      };

      if (businessPartsForLog.day >= 1 && businessPartsForLog.day <= 3) {
        dayStats.has_start_dash = 1;
      }

      if (jstPartsForLog.hour >= 6 && jstPartsForLog.hour < 8) {
        dayStats.has_morning = 1;
      }

      if (jstPartsForLog.hour >= 21 || jstPartsForLog.hour < 4) {
        dayStats.has_night = 1;
      }

      monthlyDayMap.set(dayKey, dayStats);
    });

    const monthlyInDayRows = Array.from(monthlyDayMap.values()).sort((left, right) => left.day_key.localeCompare(right.day_key));

    const monthlyDays = monthlyInDayRows.length;

    if (monthlyInDayRows.some((row) => Number(row.has_start_dash) > 0)) {
      const inserted = await tryUnlockMonthly(ACHIEVEMENT_CODES.MONTHLY_START_DASH, year, month, now);
      if (inserted) unlocked.push(ACHIEVEMENT_CODES.MONTHLY_START_DASH);
    }

    if (monthlyDays >= 5) {
      const inserted = await tryUnlockMonthly(ACHIEVEMENT_CODES.MONTHLY_BEGINNER_VISIT, year, month, now);
      if (inserted) unlocked.push(ACHIEVEMENT_CODES.MONTHLY_BEGINNER_VISIT);
    }

    if (monthlyDays >= 10) {
      const inserted = await tryUnlockMonthly(ACHIEVEMENT_CODES.MONTHLY_10, year, month, now);
      if (inserted) unlocked.push(ACHIEVEMENT_CODES.MONTHLY_10);
    }
    if (monthlyDays >= 20) {
      const inserted = await tryUnlockMonthly(ACHIEVEMENT_CODES.MONTHLY_20, year, month, now);
      if (inserted) unlocked.push(ACHIEVEMENT_CODES.MONTHLY_20);
    }

    const morningInDays = monthlyInDayRows.filter((row) => Number(row.has_morning) > 0).length;
    const nightInDays = monthlyInDayRows.filter((row) => Number(row.has_night) > 0).length;

    if (morningInDays >= 3) {
      const inserted = await tryUnlockMonthly(ACHIEVEMENT_CODES.MONTHLY_MORNING_3, year, month, now);
      if (inserted) unlocked.push(ACHIEVEMENT_CODES.MONTHLY_MORNING_3);
    }
    if (nightInDays >= 3) {
      const inserted = await tryUnlockMonthly(ACHIEVEMENT_CODES.MONTHLY_NIGHT_3, year, month, now);
      if (inserted) unlocked.push(ACHIEVEMENT_CODES.MONTHLY_NIGHT_3);
    }

    const weekdayKeys = getWeekdayDateKeysForMonth(year, month);
    if (weekdayKeys.length > 0) {
      const visitedWeekdaySet = new Set(monthlyInDayRows.map((row) => row.day_key));
      const allWeekdaysCovered = weekdayKeys.every((dayKey) => visitedWeekdaySet.has(dayKey));
      if (allWeekdaysCovered) {
        const inserted = await tryUnlockMonthly(ACHIEVEMENT_CODES.WEEKDAY_MASTER, year, month, now);
        if (inserted) unlocked.push(ACHIEVEMENT_CODES.WEEKDAY_MASTER);
      }
    }

    const monthlyAchievementCountMap = await getMonthlyAchievementCountMap(connection, userId);
    for (const achievement of MONTHLY_PROGRESS_ACHIEVEMENTS) {
      const count = monthlyAchievementCountMap.get(achievement.monthlyCode) || 0;
      if (count >= achievement.threshold) {
        const inserted = await tryUnlockPermanent(achievement.permanentCode, now);
        if (inserted) unlocked.push(achievement.permanentCode);
      }
    }

    for (const achievement of MONTHLY_FIVE_TIMES_PERMANENT_ACHIEVEMENTS) {
      const count = monthlyAchievementCountMap.get(achievement.monthlyCode) || 0;
      if (count >= 5) {
        const inserted = await tryUnlockPermanent(achievement.permanentCode, now);
        if (inserted) unlocked.push(achievement.permanentCode);
      }
    }

    const weekendKeys = getWeekendDateKeysForMonth(year, month);
    if (weekendKeys.length > 0) {
      const visitedWeekendSet = new Set(monthlyInDayRows.map((row) => row.day_key));

      const allWeekendsCovered = weekendKeys.every((dayKey) => visitedWeekendSet.has(dayKey));
      if (allWeekendsCovered) {
        const inserted = await tryUnlockPermanent(ACHIEVEMENT_CODES.WEEKEND_MASTER, now);
        if (inserted) unlocked.push(ACHIEVEMENT_CODES.WEEKEND_MASTER);
      }
    }
  }

  if (newStatus === 'IN' || newStatus === 'AWAY' || newStatus === 'OUT' || newStatus === 'DARKROOM') {
    // AWAY habit detection
    // AWAY が AWAY_WARNING_MS 以上続いたら付く。どの月の分かは「AWAY_WARNING_MS に達した時刻」の月（業務月）で決める。
    // 打ち切り（scheduler.js の forceAwayTimeouts）はちょうどその時刻に OUT を書いて判定を通すので、その月の分として付く。
    // 月末の夜に始まった AWAY も数えられるよう、前の月の終わりの打刻から見る。
    const monthRangeUtc = getMonthRangeUtc(jstParts.year, jstParts.month);
    const awayLookbackStart = new Date(monthRangeUtc.startUtc.getTime() - ctx.AWAY_WARNING_MS - (24 * HOUR_MS));
    const [longAwayRows] = await connection.query(
      `
        SELECT 1
        FROM (
          SELECT
            status,
            created_at,
            LEAD(created_at) OVER (ORDER BY created_at ASC, id ASC) AS next_created_at
          FROM status_logs
          WHERE user_id = ?
            AND status IN ('IN', 'AWAY', 'DARKROOM', 'OUT')
            AND deleted_at IS NULL
            AND created_at >= ?
            AND created_at < ?
        ) AS ordered_logs
        WHERE status = 'AWAY'
          AND TIMESTAMPDIFF(SECOND, created_at, COALESCE(next_created_at, ?)) * 1000 >= ?
          AND DATE_ADD(created_at, INTERVAL ? SECOND) >= ?
          AND DATE_ADD(created_at, INTERVAL ? SECOND) < ?
        LIMIT 1
      `,
      [
        userId, awayLookbackStart, monthRangeUtc.endUtc, now, ctx.AWAY_WARNING_MS,
        ctx.AWAY_WARNING_MS / 1000, monthRangeUtc.startUtc,
        ctx.AWAY_WARNING_MS / 1000, monthRangeUtc.endUtc
      ]
    );

    if (longAwayRows.length > 0) {
      const inserted = await tryUnlockMonthly(ACHIEVEMENT_CODES.MONTHLY_AWAY_HABIT, jstParts.year, jstParts.month, now);
      if (inserted) unlocked.push(ACHIEVEMENT_CODES.MONTHLY_AWAY_HABIT);
    }
  }

  return unlocked;
};

module.exports = { evaluateMonthly };
