const { fillPlace } = require('../config/lab');
const { getIntegrations } = require('../config/integrations');
const {
  HOUR_MS,
  getBusinessJstParts,
  getBusinessDateKey,
  getMonthRangeUtc,
  getBusinessDayRangeUtc
} = require('../lib/businessTime');
const {
  JST_OFFSET_HOURS,
  AWAY_WARNING_HOURS,
  MONTHLY_ACHIEVEMENT_ARCHIVE_ENABLED,
  MONTHLY_ACHIEVEMENT_ARCHIVE_DIR
} = require('../config/runtime');
const { getArchivedMonthlyAchievementCounts } = require('./monthlyAchievementArchive');
const weatherCache = require('../cache/weatherCache');
const { evaluateMonthly } = require('./achievements_monthly');
const { evaluatePermanent } = require('./achievements_permanent');

const ACHIEVEMENT_CODES = {
  MONTHLY_START_DASH: 'MONTHLY_START_DASH',
  MONTHLY_BEGINNER_VISIT: 'MONTHLY_BEGINNER_VISIT',
  MONTHLY_AWAY_HABIT: 'MONTHLY_AWAY_HABIT',
  WEEKDAY_MASTER: 'WEEKDAY_MASTER',
  MONTHLY_10: 'MONTHLY_10',
  MONTHLY_20: 'MONTHLY_20',
  MONTHLY_MORNING_3: 'MONTHLY_MORNING_3',
  MONTHLY_NIGHT_3: 'MONTHLY_NIGHT_3',
  WEEKEND_MASTER: 'WEEKEND_MASTER',
  STREAK_7: 'STREAK_7',
  THIRTY_DAY_STREAK: 'THIRTY_DAY_STREAK',
  FLUTTER: 'FLUTTER',
  FORGOT_CHECKOUT: 'FORGOT_CHECKOUT',
  CINDERELLA: 'CINDERELLA',
  URASHIMA_TARO: 'URASHIMA_TARO',
  AMANO_IWATO: 'AMANO_IWATO',
  VAMPIRE: 'VAMPIRE',
  MIDDAY_ENTRY: 'MIDDAY_ENTRY',
  MONTHLY_10_X5: 'MONTHLY_10_X5',
  MONTHLY_20_X5: 'MONTHLY_20_X5',
  MONTHLY_MORNING_3_X5: 'MONTHLY_MORNING_3_X5',
  MONTHLY_NIGHT_3_X5: 'MONTHLY_NIGHT_3_X5',
  MONTHLY_START_DASH_X5: 'MONTHLY_START_DASH_X5',
  MONTHLY_BEGINNER_VISIT_X5: 'MONTHLY_BEGINNER_VISIT_X5',
  MONTHLY_AWAY_HABIT_X5: 'MONTHLY_AWAY_HABIT_X5',
  WEEKDAY_MASTER_X5: 'WEEKDAY_MASTER_X5',
  TYPHOON: 'TYPHOON',
  SNOWMAN: 'SNOWMAN',
  HEATWAVE: 'HEATWAVE',
  FULL_HOUSE: 'FULL_HOUSE',
  LONER_10H: 'LONER_10H'
};

const MONTHLY_PROGRESS_ACHIEVEMENTS = [
  { monthlyCode: ACHIEVEMENT_CODES.MONTHLY_10, permanentCode: ACHIEVEMENT_CODES.MONTHLY_10_X5, threshold: 5 },
  { monthlyCode: ACHIEVEMENT_CODES.MONTHLY_20, permanentCode: ACHIEVEMENT_CODES.MONTHLY_20_X5, threshold: 5 },
  { monthlyCode: ACHIEVEMENT_CODES.MONTHLY_MORNING_3, permanentCode: ACHIEVEMENT_CODES.MONTHLY_MORNING_3_X5, threshold: 5 },
  { monthlyCode: ACHIEVEMENT_CODES.MONTHLY_NIGHT_3, permanentCode: ACHIEVEMENT_CODES.MONTHLY_NIGHT_3_X5, threshold: 5 }
];

const MONTHLY_FIVE_TIMES_PERMANENT_ACHIEVEMENTS = [
  { monthlyCode: ACHIEVEMENT_CODES.MONTHLY_START_DASH, permanentCode: ACHIEVEMENT_CODES.MONTHLY_START_DASH_X5, name: 'スタートダッシュ継続', description: 'スタートダッシュを通算5回獲得' },
  { monthlyCode: ACHIEVEMENT_CODES.MONTHLY_BEGINNER_VISIT, permanentCode: ACHIEVEMENT_CODES.MONTHLY_BEGINNER_VISIT_X5, name: 'ビギナー来室継続', description: 'ビギナー来室バッジを通算5回獲得' },
  { monthlyCode: ACHIEVEMENT_CODES.MONTHLY_AWAY_HABIT, permanentCode: ACHIEVEMENT_CODES.MONTHLY_AWAY_HABIT_X5, name: '離席常習継続', description: '離席常習犯を通算5回獲得' },
  { monthlyCode: ACHIEVEMENT_CODES.WEEKDAY_MASTER, permanentCode: ACHIEVEMENT_CODES.WEEKDAY_MASTER_X5, name: '平日コンプリート継続', description: '平日コンプリートを通算5回獲得' }
];

const MONTHLY_CUMULATIVE_ACHIEVEMENT_CODES = [
  ACHIEVEMENT_CODES.MONTHLY_START_DASH,
  ACHIEVEMENT_CODES.MONTHLY_BEGINNER_VISIT,
  ACHIEVEMENT_CODES.MONTHLY_AWAY_HABIT,
  ACHIEVEMENT_CODES.WEEKDAY_MASTER,
  ...MONTHLY_PROGRESS_ACHIEVEMENTS.map((item) => item.monthlyCode)
];

const MONTHLY_PROGRESS_CODE_SET = new Set(MONTHLY_PROGRESS_ACHIEVEMENTS.map((item) => item.monthlyCode));
const MONTHLY_PROGRESS_BY_PERMANENT_CODE = new Map(MONTHLY_PROGRESS_ACHIEVEMENTS.map((item) => [item.permanentCode, item]));
const MONTHLY_ACHIEVEMENT_DISPLAY_ORDER = new Map([
  [ACHIEVEMENT_CODES.MONTHLY_BEGINNER_VISIT, 0],
  [ACHIEVEMENT_CODES.MONTHLY_10, 1],
  [ACHIEVEMENT_CODES.MONTHLY_20, 2],
  [ACHIEVEMENT_CODES.MONTHLY_MORNING_3, 3],
  [ACHIEVEMENT_CODES.MONTHLY_NIGHT_3, 4],
  [ACHIEVEMENT_CODES.WEEKDAY_MASTER, 5],
  [ACHIEVEMENT_CODES.MONTHLY_START_DASH, 6]
]);

const PERMANENT_ACHIEVEMENT_DISPLAY_ORDER = new Map([
  [ACHIEVEMENT_CODES.FORGOT_CHECKOUT, 0],
  [ACHIEVEMENT_CODES.CINDERELLA, 1],
  [ACHIEVEMENT_CODES.URASHIMA_TARO, 2],
  [ACHIEVEMENT_CODES.AMANO_IWATO, 3],
  [ACHIEVEMENT_CODES.VAMPIRE, 4],
  [ACHIEVEMENT_CODES.MIDDAY_ENTRY, 5],
  [ACHIEVEMENT_CODES.MONTHLY_10_X5, 6],
  [ACHIEVEMENT_CODES.MONTHLY_20_X5, 7],
  [ACHIEVEMENT_CODES.MONTHLY_MORNING_3_X5, 8],
  [ACHIEVEMENT_CODES.MONTHLY_NIGHT_3_X5, 9],
  [ACHIEVEMENT_CODES.MONTHLY_START_DASH_X5, 10],
  [ACHIEVEMENT_CODES.MONTHLY_BEGINNER_VISIT_X5, 11],
  [ACHIEVEMENT_CODES.MONTHLY_AWAY_HABIT_X5, 12],
  [ACHIEVEMENT_CODES.WEEKDAY_MASTER_X5, 13],
  [ACHIEVEMENT_CODES.THIRTY_DAY_STREAK, 14],
  [ACHIEVEMENT_CODES.STREAK_7, 15],
  [ACHIEVEMENT_CODES.FLUTTER, 16],
  [ACHIEVEMENT_CODES.WEEKEND_MASTER, 17],
  [ACHIEVEMENT_CODES.TYPHOON, 18],
  [ACHIEVEMENT_CODES.SNOWMAN, 19],
  [ACHIEVEMENT_CODES.HEATWAVE, 20],
  [ACHIEVEMENT_CODES.FULL_HOUSE, 21],
  [ACHIEVEMENT_CODES.LONER_10H, 22]
]);

const FIVE_MINUTES_MS = 5 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * HOUR_MS;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const AWAY_WARNING_MS = AWAY_WARNING_HOURS * HOUR_MS;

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

const getJstDayRangeUtc = (year, month, day) => ({
  startUtc: new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0) - (JST_OFFSET_HOURS * HOUR_MS)),
  endUtc: new Date(Date.UTC(year, month - 1, day + 1, 0, 0, 0, 0) - (JST_OFFSET_HOURS * HOUR_MS))
});

const DEFAULT_ACHIEVEMENTS = require('./achievementDefinitions').DEFAULT_ACHIEVEMENTS;

const ACTIVE_CODE_SET = new Set(DEFAULT_ACHIEVEMENTS.map((item) => item.code));

const getMonthlyAchievementDisplayOrder = (code) => {
  if (MONTHLY_ACHIEVEMENT_DISPLAY_ORDER.has(code)) {
    return MONTHLY_ACHIEVEMENT_DISPLAY_ORDER.get(code);
  }
  return Number.MAX_SAFE_INTEGER;
};

const getPermanentAchievementDisplayOrder = (code) => {
  if (PERMANENT_ACHIEVEMENT_DISPLAY_ORDER.has(code)) {
    return PERMANENT_ACHIEVEMENT_DISPLAY_ORDER.get(code);
  }
  return Number.MAX_SAFE_INTEGER;
};

const compareAchievementDisplayOrder = (left, right) => {
  if (left.scope !== right.scope) {
    return left.scope === 'MONTHLY' ? -1 : 1;
  }

  if (left.scope === 'MONTHLY') {
    const leftOrder = getMonthlyAchievementDisplayOrder(left.code);
    const rightOrder = getMonthlyAchievementDisplayOrder(right.code);
    if (leftOrder !== rightOrder) {
      return leftOrder - rightOrder;
    }
  } else {
    const leftOrder = getPermanentAchievementDisplayOrder(left.code);
    const rightOrder = getPermanentAchievementDisplayOrder(right.code);
    if (leftOrder !== rightOrder) {
      return leftOrder - rightOrder;
    }
  }

  return left.id - right.id;
};

const ensureAchievementsTable = async (pool) => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS achievements (
      id INT AUTO_INCREMENT PRIMARY KEY,
      code VARCHAR(50) NOT NULL UNIQUE,
      scope ENUM('MONTHLY', 'PERMANENT') NOT NULL DEFAULT 'PERMANENT',
      name VARCHAR(100) NOT NULL,
      description VARCHAR(255) NOT NULL,
      is_badge BOOLEAN NOT NULL DEFAULT FALSE,
      is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_achievements (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      achievement_id INT NOT NULL,
      unlocked_at DATETIME NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (achievement_id) REFERENCES achievements(id),
      UNIQUE KEY uniq_user_achievement (user_id, achievement_id)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS monthly_achievement_logs (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      achievement_id INT NOT NULL,
      target_year INT NOT NULL,
      target_month INT NOT NULL,
      unlocked_at DATETIME NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (achievement_id) REFERENCES achievements(id),
      UNIQUE KEY uniq_user_achievement_month (user_id, achievement_id, target_year, target_month),
      INDEX idx_monthly_achievement_target (target_year, target_month),
      INDEX idx_monthly_achievement_user (user_id, target_year, target_month)
    )
  `);

  const [scopeColumnRows] = await pool.query(
    `
      SELECT COUNT(*) AS column_count
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'achievements'
        AND COLUMN_NAME = 'scope'
    `
  );

  if (Number(scopeColumnRows[0]?.column_count || 0) === 0) {
    await pool.query("ALTER TABLE achievements ADD COLUMN scope ENUM('MONTHLY', 'PERMANENT') NOT NULL DEFAULT 'PERMANENT' AFTER code");
  }

  const values = DEFAULT_ACHIEVEMENTS.map((item) => [
    item.code,
    item.scope,
    item.name,
    fillPlace(item.description),
    item.is_badge,
    item.is_hidden
  ]);

  if (values.length > 0) {
    await pool.query(
      `
        INSERT INTO achievements (code, scope, name, description, is_badge, is_hidden)
        VALUES ?
        ON DUPLICATE KEY UPDATE
          scope = VALUES(scope),
          name = VALUES(name),
          description = VALUES(description),
          is_badge = VALUES(is_badge),
          is_hidden = VALUES(is_hidden)
      `,
      [values]
    );
  }
};

const getPermanentUnlockedCodeSet = async (connection, userId) => {
  const [rows] = await connection.query(
    `
      SELECT a.code
      FROM user_achievements ua
      INNER JOIN achievements a ON a.id = ua.achievement_id
      WHERE ua.user_id = ?
        AND a.scope = 'PERMANENT'
    `,
    [userId]
  );

  return new Set(rows.map((row) => row.code).filter((code) => ACTIVE_CODE_SET.has(code)));
};

const unlockPermanentAchievementCode = async (connection, userId, code, now) => {
  const [existingRows] = await connection.query(
    `
      SELECT 1
      FROM user_achievements ua
      INNER JOIN achievements a ON a.id = ua.achievement_id
      WHERE ua.user_id = ?
        AND a.code = ?
        AND a.scope = 'PERMANENT'
      LIMIT 1
    `,
    [userId, code]
  );

  if (existingRows.length > 0) {
    return false;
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

  return result.affectedRows === 1;
};

const unlockMonthlyAchievementCode = async (connection, userId, code, year, month, now) => {
  const [existingRows] = await connection.query(
    `
      SELECT 1
      FROM monthly_achievement_logs mal
      INNER JOIN achievements a ON a.id = mal.achievement_id
      WHERE mal.user_id = ?
        AND mal.target_year = ?
        AND mal.target_month = ?
        AND a.code = ?
        AND a.scope = 'MONTHLY'
      LIMIT 1
    `,
    [userId, year, month, code]
  );

  if (existingRows.length > 0) {
    return false;
  }

  const [result] = await connection.query(
    `
      INSERT INTO monthly_achievement_logs (user_id, achievement_id, target_year, target_month, unlocked_at)
      SELECT ?, a.id, ?, ?, ?
      FROM achievements a
      WHERE a.code = ?
        AND a.scope = 'MONTHLY'
      ON DUPLICATE KEY UPDATE unlocked_at = unlocked_at
    `,
    [userId, year, month, now, code]
  );

  return result.affectedRows === 1;
};

const getMonthlyUnlockedCodeSet = async (connection, userId, year, month) => {
  const [rows] = await connection.query(
    `
      SELECT a.code
      FROM monthly_achievement_logs mal
      INNER JOIN achievements a ON a.id = mal.achievement_id
      WHERE mal.user_id = ?
        AND mal.target_year = ?
        AND mal.target_month = ?
        AND a.scope = 'MONTHLY'
    `,
    [userId, year, month]
  );
  return new Set(rows.map((row) => row.code).filter((code) => ACTIVE_CODE_SET.has(code)));
};

const getMonthlyAchievementCountMap = async (connection, userId) => {
  const countMap = new Map(MONTHLY_CUMULATIVE_ACHIEVEMENT_CODES.map((code) => [code, 0]));

  if (MONTHLY_CUMULATIVE_ACHIEVEMENT_CODES.length === 0) {
    return countMap;
  }

  const monthlyCodes = MONTHLY_CUMULATIVE_ACHIEVEMENT_CODES;
  const [dbRows] = await connection.query(
    `
      SELECT a.code, COUNT(*) AS unlocked_count
      FROM monthly_achievement_logs mal
      INNER JOIN achievements a ON a.id = mal.achievement_id
      WHERE mal.user_id = ?
        AND a.scope = 'MONTHLY'
        AND a.code IN (?)
      GROUP BY a.code
    `,
    [userId, monthlyCodes]
  );

  dbRows.forEach((row) => {
    countMap.set(row.code, Number(row.unlocked_count));
  });

  if (MONTHLY_ACHIEVEMENT_ARCHIVE_ENABLED) {
    const archivedCounts = await getArchivedMonthlyAchievementCounts({
      archiveDir: MONTHLY_ACHIEVEMENT_ARCHIVE_DIR,
      userId,
      achievementCodes: monthlyCodes
    });

    monthlyCodes.forEach((code) => {
      countMap.set(code, (countMap.get(code) || 0) + (archivedCounts.get(code) || 0));
    });
  }

  return countMap;
};

const getWeekendDateKeysForMonth = (year, month) => {
  const result = [];
  const endDate = new Date(Date.UTC(year, month, 0));
  const daysInMonth = endDate.getUTCDate();

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dt = new Date(Date.UTC(year, month - 1, day));
    const dow = dt.getUTCDay();
    if (dow === 0 || dow === 6) {
      result.push(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
    }
  }

  return result;
};

const getWeekdayDateKeysForMonth = (year, month) => {
  const result = [];
  const endDate = new Date(Date.UTC(year, month, 0));
  const daysInMonth = endDate.getUTCDate();

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dt = new Date(Date.UTC(year, month - 1, day));
    const dow = dt.getUTCDay();
    if (dow >= 1 && dow <= 5) {
      result.push(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
    }
  }

  return result;
};

const evaluateAndUnlockAchievements = async ({ connection, userId, newStatus, now }) => {
  const jstParts = getBusinessJstParts(now);
  const permanentUnlockedCodeSet = await getPermanentUnlockedCodeSet(connection, userId);
  const monthlyUnlockedCodeSet = await getMonthlyUnlockedCodeSet(connection, userId, jstParts.year, jstParts.month);

  const tryUnlockPermanent = async (code) => {
    if (permanentUnlockedCodeSet.has(code)) {
      return false;
    }

    const inserted = await unlockPermanentAchievementCode(connection, userId, code, now);
    if (inserted) {
      permanentUnlockedCodeSet.add(code);
    }
    return inserted;
  };

  const tryUnlockMonthly = async (code, year, month) => {
    if (monthlyUnlockedCodeSet.has(code)) {
      return false;
    }

    const inserted = await unlockMonthlyAchievementCode(connection, userId, code, year, month, now);
    if (inserted) {
      monthlyUnlockedCodeSet.add(code);
    }
    return inserted;
  };

  const monthlyCodes = await evaluateMonthly({
    connection,
    userId,
    newStatus,
    now,
    jstParts,
    tryUnlockMonthly,
    tryUnlockPermanent,
    getWeekdayDateKeysForMonth,
    getWeekendDateKeysForMonth,
    getMonthlyAchievementCountMap,
    AWAY_WARNING_MS: AWAY_WARNING_HOURS * HOUR_MS
  });

  const permanentDetails = await evaluatePermanent({
    connection,
    userId,
    newStatus,
    now,
    jstParts,
    tryUnlockPermanent,
    getMonthlyAchievementCountMap,
    permanentUnlockedCodeSet
  });

  if (monthlyCodes.length === 0 && permanentDetails.length === 0) {
    return [];
  }

  const monthlyDetails = monthlyCodes.length > 0
    ? (await connection.query(
        `
          SELECT id, code, scope, name, description, is_badge, is_hidden
          FROM achievements
          WHERE code IN (?)
        `,
        [monthlyCodes]
      ))[0]
    : [];

  const merged = [...monthlyDetails, ...permanentDetails];
  const deduped = [];
  const seenCodes = new Set();
  const unlockSequenceOrder = new Map([
    [ACHIEVEMENT_CODES.CINDERELLA, 0],
    [ACHIEVEMENT_CODES.MONTHLY_START_DASH, 1],
    [ACHIEVEMENT_CODES.MONTHLY_BEGINNER_VISIT, 2],
    [ACHIEVEMENT_CODES.MONTHLY_10, 3],
    [ACHIEVEMENT_CODES.MONTHLY_20, 4],
    [ACHIEVEMENT_CODES.MONTHLY_MORNING_3, 5],
    [ACHIEVEMENT_CODES.MONTHLY_NIGHT_3, 6],
    [ACHIEVEMENT_CODES.WEEKDAY_MASTER, 7],
    [ACHIEVEMENT_CODES.MONTHLY_10_X5, 8],
    [ACHIEVEMENT_CODES.MONTHLY_20_X5, 9],
    [ACHIEVEMENT_CODES.MONTHLY_MORNING_3_X5, 10],
    [ACHIEVEMENT_CODES.MONTHLY_NIGHT_3_X5, 11],
    [ACHIEVEMENT_CODES.MONTHLY_START_DASH_X5, 12],
    [ACHIEVEMENT_CODES.MONTHLY_BEGINNER_VISIT_X5, 13],
    [ACHIEVEMENT_CODES.MONTHLY_AWAY_HABIT_X5, 14],
    [ACHIEVEMENT_CODES.WEEKDAY_MASTER_X5, 15],
    [ACHIEVEMENT_CODES.WEEKEND_MASTER, 16],
    [ACHIEVEMENT_CODES.STREAK_7, 17],
    [ACHIEVEMENT_CODES.THIRTY_DAY_STREAK, 18],
    [ACHIEVEMENT_CODES.URASHIMA_TARO, 19],
    [ACHIEVEMENT_CODES.MONTHLY_AWAY_HABIT, 20],
    [ACHIEVEMENT_CODES.AMANO_IWATO, 21],
    [ACHIEVEMENT_CODES.FORGOT_CHECKOUT, 22],
    [ACHIEVEMENT_CODES.MIDDAY_ENTRY, 23],
    [ACHIEVEMENT_CODES.VAMPIRE, 24],
    [ACHIEVEMENT_CODES.FLUTTER, 25],
    [ACHIEVEMENT_CODES.TYPHOON, 26],
    [ACHIEVEMENT_CODES.SNOWMAN, 27],
    [ACHIEVEMENT_CODES.HEATWAVE, 28],
    [ACHIEVEMENT_CODES.FULL_HOUSE, 29],
    [ACHIEVEMENT_CODES.LONER_10H, 30]
  ]);

  for (const achievement of merged) {
    if (!achievement || seenCodes.has(achievement.code)) {
      continue;
    }
    seenCodes.add(achievement.code);
    deduped.push(achievement);
  }

  return deduped.sort((left, right) => {
    const leftOrder = unlockSequenceOrder.get(left.code) ?? Number.MAX_SAFE_INTEGER;
    const rightOrder = unlockSequenceOrder.get(right.code) ?? Number.MAX_SAFE_INTEGER;
    return leftOrder - rightOrder;
  });
};

const getUserAchievements = async (connection, userId, year = null, month = null, now = new Date()) => {
  const target = (Number.isInteger(year) && Number.isInteger(month) && month >= 1 && month <= 12)
    ? { year, month }
    : getBusinessJstParts(now);

  const [rows] = await connection.query(
    `
      SELECT id, code, scope, name, description, is_badge, is_hidden
      FROM achievements
      WHERE code IN (?)
      ORDER BY id ASC
    `,
    [Array.from(ACTIVE_CODE_SET)]
  );

  const [permanentRows] = await connection.query(
    `
      SELECT ua.achievement_id, ua.unlocked_at
      FROM user_achievements ua
      INNER JOIN achievements a ON a.id = ua.achievement_id
      WHERE ua.user_id = ?
        AND a.scope = 'PERMANENT'
    `,
    [userId]
  );

  const [monthlyRows] = await connection.query(
    `
      SELECT mal.achievement_id, mal.unlocked_at
      FROM monthly_achievement_logs mal
      INNER JOIN achievements a ON a.id = mal.achievement_id
      WHERE mal.user_id = ?
        AND mal.target_year = ?
        AND mal.target_month = ?
        AND a.scope = 'MONTHLY'
    `,
    [userId, target.year, target.month]
  );

  const monthlyAchievementCountMap = await getMonthlyAchievementCountMap(connection, userId);

  const permanentMap = new Map(permanentRows.map((row) => [row.achievement_id, row.unlocked_at]));
  const monthlyMap = new Map(monthlyRows.map((row) => [row.achievement_id, row.unlocked_at]));

  return rows
    .sort(compareAchievementDisplayOrder)
    .map((row) => ({
    ...row,
    unlocked_at: row.scope === 'MONTHLY' ? (monthlyMap.get(row.id) || null) : (permanentMap.get(row.id) || null),
    unlocked_count: row.scope === 'MONTHLY' ? (monthlyAchievementCountMap.get(row.code) || 0) : null,
    progress_current: MONTHLY_PROGRESS_BY_PERMANENT_CODE.has(row.code)
      ? (monthlyAchievementCountMap.get(MONTHLY_PROGRESS_BY_PERMANENT_CODE.get(row.code).monthlyCode) || 0)
      : null,
    progress_target: MONTHLY_PROGRESS_BY_PERMANENT_CODE.has(row.code)
      ? MONTHLY_PROGRESS_BY_PERMANENT_CODE.get(row.code).threshold
      : null
    }));
};

const getMonthlyAchievementStatusByUsers = async (connection, userIds, year, month) => {
  if (!Array.isArray(userIds) || userIds.length === 0) {
    return new Map();
  }

  const [rows] = await connection.query(
    `
      SELECT
        mal.user_id,
        a.code,
        a.name
      FROM monthly_achievement_logs mal
      INNER JOIN achievements a ON a.id = mal.achievement_id
      WHERE mal.user_id IN (?)
        AND mal.target_year = ?
        AND mal.target_month = ?
        AND a.scope = 'MONTHLY'
      ORDER BY a.id ASC
    `,
    [userIds, year, month]
  );

  const result = new Map();
  userIds.forEach((id) => result.set(id, []));
  rows.forEach((row) => {
    const list = result.get(row.user_id) || [];
    list.push({ code: row.code, name: row.name });
    result.set(row.user_id, list);
  });
  result.forEach((list) => {
    list.sort((left, right) => getMonthlyAchievementDisplayOrder(left.code) - getMonthlyAchievementDisplayOrder(right.code));
  });
  return result;
};

const getUserEarnedBadgesMap = async (connection, userIds, year, month) => {
  if (!Array.isArray(userIds) || userIds.length === 0) {
    return new Map();
  }

  const [monthlyRows] = await connection.query(
    `
      SELECT mal.user_id, a.code
      FROM monthly_achievement_logs mal
      INNER JOIN achievements a ON a.id = mal.achievement_id
      WHERE mal.user_id IN (?)
        AND mal.target_year = ?
        AND mal.target_month = ?
        AND a.is_badge = TRUE
        AND a.scope = 'MONTHLY'
      ORDER BY mal.unlocked_at ASC
    `,
    [userIds, year, month]
  );

  const [permanentRows] = await connection.query(
    `
      SELECT ua.user_id, a.code
      FROM user_achievements ua
      INNER JOIN achievements a ON a.id = ua.achievement_id
      WHERE ua.user_id IN (?)
        AND a.is_badge = TRUE
        AND a.scope = 'PERMANENT'
      ORDER BY ua.unlocked_at ASC
    `,
    [userIds]
  );

  const result = new Map();
  userIds.forEach((id) => result.set(id, []));

  [...monthlyRows, ...permanentRows].forEach((row) => {
    const list = result.get(row.user_id) || [];
    list.push(row.code);
    result.set(row.user_id, list);
  });

  return result;
};

// --- Weather-dependent & relative achievements ---

const evaluateWeatherDependentAchievements = async ({ connection, userId, newStatus, now }) => {
  if (newStatus !== 'IN') return [];
  if (!getIntegrations().weather) return []; // 天気の設定が無ければ見ない
  try {
    const cache = await weatherCache.get();
    if (!cache) return [];
    const { weatherId, temp } = cache;
    const unlocked = [];

    if (typeof weatherId === 'number' && (weatherId >= 200 && weatherId < 600)) {
      const inserted = await unlockPermanentAchievementCode(connection, userId, 'TYPHOON', now);
      if (inserted) unlocked.push('TYPHOON');
    }

    if (typeof temp === 'number' && temp < 0.0) {
      const inserted = await unlockPermanentAchievementCode(connection, userId, 'SNOWMAN', now);
      if (inserted) unlocked.push('SNOWMAN');
    }

    if (typeof temp === 'number' && temp >= 30.0) {
      const inserted = await unlockPermanentAchievementCode(connection, userId, 'HEATWAVE', now);
      if (inserted) unlocked.push('HEATWAVE');
    }

    if (unlocked.length === 0) return [];

    const [details] = await connection.query(
      `SELECT id, code, scope, name, description, is_badge, is_hidden FROM achievements WHERE code IN (?)`,
      [unlocked]
    );
    return details;
  } catch (err) {
    console.warn('Weather achievement evaluation failed:', err.message);
    return [];
  }
};

const evaluateRelativeAchievements = async ({ connection, userId, newStatus, now }) => {
  const unlockedDetails = [];

  if (newStatus === 'IN') {
    const [totalRows] = await connection.query(`SELECT COUNT(*) AS total_active FROM users WHERE is_active = TRUE`);
    const totalActive = Number(totalRows?.[0]?.total_active || 0);
    if (totalActive > 0) {
      const [inRows] = await connection.query(`SELECT COUNT(*) AS current_in FROM users WHERE is_active = TRUE AND current_status IN ('IN', 'DARKROOM')`);
      const currentIn = Number(inRows?.[0]?.current_in || 0);
      if (currentIn / totalActive >= 0.8) {
        // 通知（achievement_unlocked）は、打刻した本人が今回はじめて取ったときだけ出す。
        const [ownedRows] = await connection.query(
          `SELECT 1 FROM user_achievements ua INNER JOIN achievements a ON a.id = ua.achievement_id
           WHERE ua.user_id = ? AND a.code = 'FULL_HOUSE' LIMIT 1`,
          [userId]
        );
        const alreadyOwned = ownedRows.length > 0;

        await connection.query(
          `INSERT INTO user_achievements (user_id, achievement_id, unlocked_at)
           SELECT u.id, a.id, ?
           FROM users u CROSS JOIN achievements a
           WHERE u.is_active = TRUE
             AND u.current_status IN ('IN', 'DARKROOM')
             AND a.code = 'FULL_HOUSE'
           ON DUPLICATE KEY UPDATE unlocked_at = unlocked_at`,
          [now]
        );

        if (!alreadyOwned) {
          const [rows] = await connection.query(`SELECT id, code, scope, name, description, is_badge, is_hidden FROM achievements WHERE code = 'FULL_HOUSE'`);
          if (rows.length > 0) unlockedDetails.push(rows[0]);
        }
      }
    }
  }

  const longestAloneMs = await getLongestAloneMsInLookback(connection, userId, now);
  if (longestAloneMs >= LONER_MIN_ALONE_MS) {
    const inserted = await unlockPermanentAchievementCode(connection, userId, 'LONER_10H', now);
    if (inserted) {
      const [rows] = await connection.query(`SELECT id, code, scope, name, description, is_badge, is_hidden FROM achievements WHERE code = 'LONER_10H'`);
      if (rows.length > 0) unlockedDetails.push(rows[0]);
    }
  }

  return unlockedDetails;
};

// --- ぼっち（LONER_10H）：一人きりの時間が連続10時間 ---
// 判定の決まり：
// - 「在室」は IN と DARKROOM。AWAY（一時退出）は自分も他人も在室外（自分が AWAY になると一人きりの時間は途切れる）。
// - 自分が在室中で、他の在室者（is_active の人）が0人の時間が、連続で10時間以上あれば付ける。
//   滞在の最初に誰かいても、その後10時間一人きりなら付く。
// - 打刻のたびに直近 LONER_LOOKBACK_MS を見返すので、毎朝4時の自動リセットで退室になった晩の分も、次の打刻で付く。
// 「最後の IN から OUT まで」で数えると、途中で一時退出・暗室から戻るたびに数え直しになり、ほとんど取れない。
// 決まりを変えたいときは LONER_PRESENT_STATUSES と getLongestAloneMs を直す。
const LONER_MIN_ALONE_MS = 10 * HOUR_MS;
const LONER_LOOKBACK_MS = 48 * HOUR_MS;
const LONER_PRESENT_STATUSES = new Set(['IN', 'DARKROOM']);

// 全員の打刻（時刻順）を流して、userId が一人きりだった連続時間の最大を返す（DB に触らない計算だけ）。
// initialStatusByUser: windowStart の時点の各人のステータス、logs: [{ user_id, status, created_at }]（windowStart 以降、時刻順）
const getLongestAloneMs = ({ userId, initialStatusByUser, logs, windowStart, windowEnd }) => {
  const presentUsers = new Set();
  initialStatusByUser.forEach((status, id) => {
    if (LONER_PRESENT_STATUSES.has(status)) presentUsers.add(id);
  });

  const isAlone = () => presentUsers.size === 1 && presentUsers.has(userId);
  let aloneSince = isAlone() ? windowStart : null;
  let longestMs = 0;

  const closeAloneRun = (at) => {
    if (aloneSince !== null) {
      longestMs = Math.max(longestMs, at.getTime() - aloneSince.getTime());
      aloneSince = null;
    }
  };

  logs.forEach((log) => {
    const at = new Date(log.created_at);
    if (LONER_PRESENT_STATUSES.has(log.status)) {
      presentUsers.add(log.user_id);
    } else {
      presentUsers.delete(log.user_id);
    }
    if (isAlone()) {
      if (aloneSince === null) aloneSince = at;
    } else {
      closeAloneRun(at);
    }
  });

  closeAloneRun(windowEnd);
  return longestMs;
};

const getLongestAloneMsInLookback = async (connection, userId, now) => {
  const windowStart = new Date(now.getTime() - LONER_LOOKBACK_MS);

  const [initialRows] = await connection.query(
    `
      SELECT user_id, status
      FROM (
        SELECT
          sl.user_id,
          sl.status,
          ROW_NUMBER() OVER (PARTITION BY sl.user_id ORDER BY sl.created_at DESC, sl.id DESC) AS rn
        FROM status_logs sl
        INNER JOIN users u ON u.id = sl.user_id AND u.is_active = TRUE
        WHERE sl.deleted_at IS NULL
          AND sl.created_at < ?
      ) AS latest
      WHERE rn = 1
    `,
    [windowStart]
  );

  const [logs] = await connection.query(
    `
      SELECT sl.user_id, sl.status, sl.created_at
      FROM status_logs sl
      INNER JOIN users u ON u.id = sl.user_id AND u.is_active = TRUE
      WHERE sl.deleted_at IS NULL
        AND sl.created_at >= ?
        AND sl.created_at <= ?
      ORDER BY sl.created_at ASC, sl.id ASC
    `,
    [windowStart, now]
  );

  return getLongestAloneMs({
    userId,
    initialStatusByUser: new Map(initialRows.map((row) => [row.user_id, row.status])),
    logs,
    windowStart,
    windowEnd: now
  });
};

module.exports = {
  ACHIEVEMENT_CODES,
  ensureAchievementsTable,
  evaluateAndUnlockAchievements,
  evaluateWeatherDependentAchievements,
  evaluateRelativeAchievements,
  getUserAchievements,
  getUserEarnedBadgesMap,
  getMonthlyAchievementStatusByUsers,
  getLongestAloneMs
};