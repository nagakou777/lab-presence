const test = require('node:test');
const assert = require('node:assert/strict');

const { createActiveUsersViewBuilder } = require('../services/activeUsersView');
const { buildUsersView } = require('../services/userView');

test('activeUsersView attaches GAS checkout warning to OUT users', async () => {
  const queryCalls = [];
  const connection = {
    query: async (sql, params) => {
      queryCalls.push({ sql, params });

      if (sql.includes('SELECT * FROM users WHERE is_active = TRUE')) {
        return [[{
          id: 1,
          name: 'Alice',
          current_status: 'OUT',
          last_updated_at: '2026-04-01T03:00:00.000Z',
          was_auto_reset: false
        }]];
      }

      if (sql.includes('ROW_NUMBER() OVER (PARTITION BY sl.user_id ORDER BY sl.created_at DESC, sl.id DESC)')) {
        return [[{ user_id: 1, action_by: 'GAS' }]];
      }

      if (sql.includes('FROM status_logs sl') && sql.includes("sl.status = 'IN'")) {
        return [[]];
      }

      if (sql.includes('FROM monthly_summaries')) {
        return [[]];
      }

      return [[]];
    }
  };

  const buildView = createActiveUsersViewBuilder({
    buildUsersView,
    getUserEarnedBadgesMap: async () => new Map()
  });

  const result = await buildView(connection, new Date('2026-04-01T12:00:00.000Z'));

  assert.equal(result.length, 1);
  assert.equal(result[0].id, 1);
  assert.deepEqual(result[0].warnings, ['REMOTE_CHECKOUT_REQUEST']);
  assert.equal(result[0].latest_status_action_by, 'GAS');
  assert.ok(queryCalls.some((call) => call.sql.includes('ROW_NUMBER() OVER')));
});