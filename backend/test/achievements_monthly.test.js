const test = require('node:test');
const assert = require('node:assert/strict');

const { ACHIEVEMENT_CODES } = require('../services/achievementDefinitions');
const { evaluateMonthly } = require('../services/achievements_monthly');

const jstToUtcDate = (year, month, day, hour, minute = 0) => new Date(Date.UTC(year, month - 1, day, hour - 9, minute, 0, 0));

const createConnection = (rows) => {
  let callCount = 0;
  return {
    query: async () => {
      callCount += 1;
      if (callCount === 1) {
        return [rows, []];
      }
      return [[], []];
    }
  };
};

const createEvaluatorContext = (rows) => {
  const unlockedMonthly = [];
  const unlockedPermanent = [];

  return {
    context: {
      connection: createConnection(rows),
      userId: 1,
      newStatus: 'IN',
      now: new Date('2026-05-20T12:00:00.000Z'),
      jstParts: { year: 2026, month: 5 },
      tryUnlockMonthly: async (code) => {
        unlockedMonthly.push(code);
        return true;
      },
      tryUnlockPermanent: async (code) => {
        unlockedPermanent.push(code);
        return true;
      },
      getWeekdayDateKeysForMonth: () => [],
      getWeekendDateKeysForMonth: () => [],
      getMonthlyAchievementCountMap: async () => new Map()
    },
    unlockedMonthly,
    unlockedPermanent
  };
};

test('monthly 20 badge only counts business days before 04:00 JST as the previous day', async () => {
  const rows = [
    ...Array.from({ length: 19 }, (_, index) => ({ created_at: jstToUtcDate(2026, 5, index + 1, 10, 0) })),
    { created_at: jstToUtcDate(2026, 5, 20, 3, 30) }
  ];

  const { context, unlockedMonthly } = createEvaluatorContext(rows);
  await evaluateMonthly(context);

  assert.ok(!unlockedMonthly.includes(ACHIEVEMENT_CODES.MONTHLY_20));
});

test('monthly 20 badge unlocks when the 20th business day is reached after 04:00 JST', async () => {
  const rows = [
    ...Array.from({ length: 19 }, (_, index) => ({ created_at: jstToUtcDate(2026, 5, index + 1, 10, 0) })),
    { created_at: jstToUtcDate(2026, 5, 20, 10, 0) }
  ];

  const { context, unlockedMonthly } = createEvaluatorContext(rows);
  await evaluateMonthly(context);

  assert.ok(unlockedMonthly.includes(ACHIEVEMENT_CODES.MONTHLY_20));
});