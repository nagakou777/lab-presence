const { DEFAULT_ACHIEVEMENTS, ACHIEVEMENT_CODES } = require('./achievementDefinitions');
const {
  evaluateAndUnlockAchievements,
  evaluateWeatherDependentAchievements,
  evaluateRelativeAchievements
} = require('./achievements');

const CORE_CODES = new Set([
  ACHIEVEMENT_CODES.MONTHLY_START_DASH,
  ACHIEVEMENT_CODES.MONTHLY_BEGINNER_VISIT,
  ACHIEVEMENT_CODES.MONTHLY_AWAY_HABIT,
  ACHIEVEMENT_CODES.WEEKDAY_MASTER,
  ACHIEVEMENT_CODES.MONTHLY_10,
  ACHIEVEMENT_CODES.MONTHLY_20,
  ACHIEVEMENT_CODES.MONTHLY_MORNING_3,
  ACHIEVEMENT_CODES.MONTHLY_NIGHT_3,
  ACHIEVEMENT_CODES.WEEKEND_MASTER,
  ACHIEVEMENT_CODES.STREAK_7,
  ACHIEVEMENT_CODES.THIRTY_DAY_STREAK,
  ACHIEVEMENT_CODES.FLUTTER,
  ACHIEVEMENT_CODES.FORGOT_CHECKOUT,
  ACHIEVEMENT_CODES.CINDERELLA,
  ACHIEVEMENT_CODES.URASHIMA_TARO,
  ACHIEVEMENT_CODES.AMANO_IWATO,
  ACHIEVEMENT_CODES.VAMPIRE,
  ACHIEVEMENT_CODES.MIDDAY_ENTRY,
  ACHIEVEMENT_CODES.MONTHLY_10_X5,
  ACHIEVEMENT_CODES.MONTHLY_20_X5,
  ACHIEVEMENT_CODES.MONTHLY_MORNING_3_X5,
  ACHIEVEMENT_CODES.MONTHLY_NIGHT_3_X5,
  ACHIEVEMENT_CODES.MONTHLY_START_DASH_X5,
  ACHIEVEMENT_CODES.MONTHLY_BEGINNER_VISIT_X5,
  ACHIEVEMENT_CODES.MONTHLY_AWAY_HABIT_X5,
  ACHIEVEMENT_CODES.WEEKDAY_MASTER_X5
]);

const WEATHER_CODES = new Set([
  ACHIEVEMENT_CODES.TYPHOON,
  ACHIEVEMENT_CODES.SNOWMAN,
  ACHIEVEMENT_CODES.HEATWAVE
]);

const RELATIVE_CODES = new Set([
  ACHIEVEMENT_CODES.FULL_HOUSE,
  ACHIEVEMENT_CODES.LONER_10H
]);

const createAchievementContext = ({
  connection,
  userId,
  newStatus,
  now = new Date(),
  helpers = {}
}) => ({
  connection,
  userId,
  newStatus,
  now,
  ...helpers
});

const achievementRegistryEntries = [
  {
    key: 'core',
    metadata: DEFAULT_ACHIEVEMENTS.filter((achievement) => CORE_CODES.has(achievement.code)),
    evaluate: evaluateAndUnlockAchievements
  },
  {
    key: 'weather',
    metadata: DEFAULT_ACHIEVEMENTS.filter((achievement) => WEATHER_CODES.has(achievement.code)),
    evaluate: evaluateWeatherDependentAchievements
  },
  {
    key: 'relative',
    metadata: DEFAULT_ACHIEVEMENTS.filter((achievement) => RELATIVE_CODES.has(achievement.code)),
    evaluate: evaluateRelativeAchievements
  }
];

const createAchievementRegistry = (entries = achievementRegistryEntries) => ({
  entries,
  evaluateAll: async (context) => {
    const unlocked = [];
    for (const entry of entries) {
      const result = await entry.evaluate(context);
      if (Array.isArray(result) && result.length > 0) {
        unlocked.push(...result);
      }
    }
    return unlocked;
  }
});

const achievementRegistry = createAchievementRegistry();

module.exports = {
  createAchievementContext,
  createAchievementRegistry,
  achievementRegistry,
  achievementRegistryEntries,
  CORE_CODES,
  WEATHER_CODES,
  RELATIVE_CODES
};
