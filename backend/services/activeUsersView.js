const { getBusinessJstParts } = require('../lib/businessTime');
const {
  toNonNegative,
  getAutoCalculatedDaysMap,
  getAdjustmentDaysMap
} = require('./monthlyStats');

const createActiveUsersViewBuilder = ({ buildUsersView, getUserEarnedBadgesMap }) => {
  return async (connection, now) => {
    const [rows] = await connection.query('SELECT * FROM users WHERE is_active = TRUE');
    const { year, month } = getBusinessJstParts(now);
    const userIds = rows.map((user) => user.id);
    const latestStatusActionByMap = new Map();

    if (userIds.length > 0) {
      const [latestStatusRows] = await connection.query(
        `
          SELECT ranked.user_id, ranked.action_by
          FROM (
            SELECT
              sl.user_id,
              sl.action_by,
              ROW_NUMBER() OVER (PARTITION BY sl.user_id ORDER BY sl.created_at DESC, sl.id DESC) AS rn
            FROM status_logs sl
            WHERE sl.deleted_at IS NULL
              AND sl.user_id IN (?)
          ) ranked
          WHERE ranked.rn = 1
        `,
        [userIds]
      );

      latestStatusRows.forEach((row) => {
        latestStatusActionByMap.set(row.user_id, row.action_by);
      });
    }

    const autoDaysMap = await getAutoCalculatedDaysMap(connection, year, month, userIds);
    const adjustmentDaysMap = await getAdjustmentDaysMap(connection, year, month, userIds);
    const earnedBadgesMap = await getUserEarnedBadgesMap(connection, userIds, year, month);

    const usersWithMonthlyStats = rows.map((user) => {
      const autoDays = autoDaysMap.get(user.id) || 0;
      const adjustmentDays = adjustmentDaysMap.get(user.id) || 0;
      const monthlyVisitDays = toNonNegative(autoDays + adjustmentDays);
      return {
        ...user,
        monthly_visit_days: monthlyVisitDays,
        earned_badges: earnedBadgesMap.get(user.id) || [],
        latest_status_action_by: latestStatusActionByMap.get(user.id) || null
      };
    });

    return buildUsersView(usersWithMonthlyStats, now);
  };
};

module.exports = { createActiveUsersViewBuilder };