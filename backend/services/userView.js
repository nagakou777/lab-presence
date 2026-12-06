const { HOUR_MS } = require('../lib/businessTime');
const {
  JST_OFFSET_HOURS,
  BUSINESS_DAY_START_HOUR,
  OVERSTAY_WARNING_HOURS,
  AWAY_WARNING_HOURS
} = require('../config/runtime');

const buildUserView = (user, now) => {
  const warnings = [];
  const lastUpdated = new Date(user.last_updated_at);
  const diffMs = now - lastUpdated;
  const diffHours = diffMs / (1000 * 60 * 60);

  if (user.current_status === 'IN' && diffHours >= OVERSTAY_WARNING_HOURS) warnings.push('OVERSTAY_EXTENDED');
  if (user.current_status === 'AWAY' && diffHours >= AWAY_WARNING_HOURS) warnings.push('AWAY_EXTENDED');
  if (user.current_status === 'OUT' && user.latest_status_action_by === 'GAS') warnings.push('REMOTE_CHECKOUT_REQUEST');

  const currentHour = new Date(now.getTime() + (JST_OFFSET_HOURS * HOUR_MS)).getUTCHours();
  if (user.current_status === 'IN' && currentHour >= 0 && currentHour < BUSINESS_DAY_START_HOUR) warnings.push('LATE_NIGHT');
  if (user.was_auto_reset) warnings.push('FORGOT_CHECKOUT');

  return {
    id: user.id,
    name: user.name,
    current_status: user.current_status,
    last_updated_at: user.last_updated_at,
    latest_status_action_by: user.latest_status_action_by || null,
    warnings,
    monthly_visit_days: user.monthly_visit_days,
    earned_badges: Array.isArray(user.earned_badges) ? user.earned_badges : []
  };
};

const buildUsersView = (rows, now = new Date()) => rows.map((user) => buildUserView(user, now));

module.exports = {
  buildUserView,
  buildUsersView
};
