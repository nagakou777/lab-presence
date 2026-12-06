const express = require('express');
const { asyncHandler } = require('../middleware/asyncHandler');
const { validate } = require('../middleware/validate');
const { readerAuth } = require('../middleware/readerAuth');
const {
  statusUpdateSchema,
  statusByStudentIdSchema,
  publicAchievementsQuerySchema,
  publicYearMonthQuerySchema,
  publicTimetableQuerySchema
} = require('../validation/schemas');
const {
  JST_OFFSET_HOURS,
  BUSINESS_DAY_START_HOUR,
  DAILY_AUTO_RESET_CRON,
  MONTHLY_BATCH_CRON,
  AUTO_RESET_THRESHOLD_HOURS,
  RECENT_LOG_WINDOW_HOURS,
  RECENT_LOG_LIMIT,
  OVERSTAY_WARNING_HOURS,
  AWAY_WARNING_HOURS,
  LOG_RETENTION_MONTHS,
  AUDIT_LOG_RETENTION_MONTHS
} = require('../config/runtime');
const { getBusinessJstParts } = require('../lib/businessTime');
const { getLabConfig } = require('../config/lab');
const { getIntegrations } = require('../config/integrations');

const createPublicRoutes = ({
  sseHub,
  getUsers,
  getAchievements,
  getMonthlyStats,
  getCalendarStats,
  getTimetableStats,
  getRecentStatusLogs,
  getDoorCheckQr,
  getAnnouncement,
  postStatus,
  postStatusByStudentId,
}) => {
  const router = express.Router();

  router.get('/api/runtime-config', (req, res) => {
    const businessNow = getBusinessJstParts(new Date());
    const lab = getLabConfig();
    const integrations = getIntegrations();
    res.json({
      jst_offset_hours: JST_OFFSET_HOURS,
      business_day_start_hour: BUSINESS_DAY_START_HOUR,
      daily_auto_reset_cron: DAILY_AUTO_RESET_CRON,
      monthly_batch_cron: MONTHLY_BATCH_CRON,
      auto_reset_threshold_hours: AUTO_RESET_THRESHOLD_HOURS,
      recent_log_window_hours: RECENT_LOG_WINDOW_HOURS,
      recent_log_limit: RECENT_LOG_LIMIT,
      overstay_warning_hours: OVERSTAY_WARNING_HOURS,
      away_warning_hours: AWAY_WARNING_HOURS,
      log_retention_months: LOG_RETENTION_MONTHS,
      audit_log_retention_months: AUDIT_LOG_RETENTION_MONTHS,
      current_business_year: businessNow.year,
      current_business_month: businessNow.month,
      current_business_day: businessNow.day,
      app_title: lab.app_title,
      place_name: lab.place_name,
      darkroom_label: lab.darkroom_label,
      // 画面が、設定の無い連携のボタン・問い合わせを出さないため
      integrations: {
        card_reader: integrations.cardReader,
        last_person_qr: integrations.lastPersonQr
      }
    });
  });

  router.get('/api/events/stream', (req, res) => {
    sseHub.attachEventStream(req, res);
  });

  router.get('/api/users', asyncHandler(getUsers));

  router.get('/api/achievements', validate(publicAchievementsQuerySchema), asyncHandler(getAchievements));

  router.get('/api/stats/monthly', validate(publicYearMonthQuerySchema), asyncHandler(getMonthlyStats));

  router.get('/api/stats/calendar', validate(publicYearMonthQuerySchema), asyncHandler(getCalendarStats));

  router.get('/api/stats/timetable', validate(publicTimetableQuerySchema), asyncHandler(getTimetableStats));

  router.get('/api/status-logs/recent', asyncHandler(getRecentStatusLogs));

  router.get('/api/site-announcement', asyncHandler(getAnnouncement));

  router.post('/api/status', validate(statusUpdateSchema), asyncHandler(postStatus));

  const enabled = getIntegrations();

  // カードリーダーからの打刻。鍵（X-Reader-Token）が要る。/by-student-id は別名（同じ動き）。
  // CARD_READER_TOKEN が空なら、道そのものを作らない（404）。
  if (enabled.cardReader) {
    router.post('/api/status/by-card', readerAuth, validate(statusByStudentIdSchema), asyncHandler(postStatusByStudentId));
    router.post('/api/status/by-student-id', readerAuth, validate(statusByStudentIdSchema), asyncHandler(postStatusByStudentId));
  }

  // 最後の人に見せる QR。URL が空なら道を作らない。
  if (enabled.lastPersonQr) {
    router.get('/api/qrcode/door-check', asyncHandler(getDoorCheckQr));
  }

  return router;
};

module.exports = { createPublicRoutes };
