const express = require('express');
const path = require('path');
const { pool } = require('./db/pool');
const { ensureAuditLogsTable, writeAuditLog } = require('./services/audit');
const { ensureMonthlySummariesTable, getAutoCalculatedDaysMap, upsertMonthlySummaryAutoDays } = require('./services/monthlyStats');
const {
  ensureAchievementsTable,
  evaluateAndUnlockAchievements,
  evaluateWeatherDependentAchievements,
  evaluateRelativeAchievements,
  getUserAchievements,
  getUserEarnedBadgesMap,
  getMonthlyAchievementStatusByUsers
} = require('./services/achievements');
const { buildUsersView } = require('./services/userView');
const { createActiveUsersViewBuilder } = require('./services/activeUsersView');
const { createStatusService } = require('./services/statusService');
const { createPublicService } = require('./services/publicService');
const { createAdminService } = require('./services/adminService');
const { ensureUsersStudentIdColumn } = require('./services/userStudentIdSchema');
const { createStudentIdLinkingMode } = require('./services/studentIdLinkingMode');
const { createPublicController } = require('./controllers/publicController');
const { createAdminController } = require('./controllers/adminController');
const { createSseHub } = require('./services/sse');
const webhook = require('./services/webhook');
const { getIntegrations } = require('./config/integrations');
// 設定の無い連携は、処理を渡さない（null）。呼ぶ側は null なら何もしない（在室の一覧も作らない）。
const integrations = getIntegrations();
const sendWebhook = integrations.webhook ? webhook.sendWebhook : null;
const sendAutoResetWebhook = integrations.webhook ? webhook.sendAutoResetWebhook : null;
console.log(`Integrations: ${Object.entries(integrations).map(([k, v]) => `${k}=${v ? 'on' : 'off'}`).join(', ')}`);
const { createGasQueueClient } = require('./services/gasQueueClient');
const { createRemoteCheckoutSync } = require('./services/remoteCheckoutSync');
const { ensureSiteAnnouncementTable } = require('./services/siteAnnouncement');
const { createPublicRoutes } = require('./routes/publicRoutes');
const { createAdminRoutes } = require('./routes/adminRoutes');
const { registerCronJobs } = require('./jobs/scheduler');
const { start: startAchievementWorker, runAchievementJob } = require('./jobs/achievementWorker');
const { errorHandler } = require('./middleware/errorHandler');
const { STATUS_VALUES } = require('./config/runtime');

const app = express();
const sseHub = createSseHub();

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});
app.get('/admin/help', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin-help.html'));
});

const writeAudit = (entry) => writeAuditLog(pool, entry);
const buildActiveUsersViewWithBadges = createActiveUsersViewBuilder({ buildUsersView, getUserEarnedBadgesMap });
const studentIdLinkingMode = createStudentIdLinkingMode({
  onExpired: ({ userId, expiredAt }) => {
    sseHub.broadcastSseEvent('linking_mode_changed', {
      action: 'expired',
      user_id: userId,
      timestamp: expiredAt.toISOString()
    });
    writeAudit({
      actorType: 'SYSTEM',
      actorName: 'LINKING_MODE_TIMER',
      operation: 'ADMIN_LINKING_MODE_TIMEOUT',
      targetUserId: userId,
      detail: 'expired=true',
      at: expiredAt
    }).catch((err) => {
      console.error('Failed to write linking mode timeout audit:', err);
    });
  }
});

const statusService = createStatusService({
  pool,
  statusValues: STATUS_VALUES,
  evaluateAndUnlockAchievements,
  evaluateWeatherDependentAchievements,
  evaluateRelativeAchievements,
  writeAuditLog: writeAudit,
  sseHub,
  sendWebhook,
  buildUsersSnapshot: (now) => buildActiveUsersViewWithBadges(pool, now),
  studentIdLinkingMode
});

const publicService = createPublicService({
  pool,
  buildUsersSnapshot: (now) => buildActiveUsersViewWithBadges(pool, now),
  getUserAchievements,
  getMonthlyAchievementStatusByUsers
});

const adminService = createAdminService({
  pool,
  upsertMonthlySummaryAutoDays,
  writeAuditLog: writeAudit,
  sseHub,
  studentIdLinkingMode
});

const remoteCheckoutSync = integrations.remoteCheckout
  ? createRemoteCheckoutSync({ gasQueueClient: createGasQueueClient(), statusService })
  : null;

const publicController = createPublicController({ statusService, publicService });
const adminController = createAdminController({ adminService });

const DB_INIT_RETRY_LIMIT = Number.parseInt(process.env.DB_INIT_RETRY_LIMIT || '20', 10);
const DB_INIT_RETRY_DELAY_MS = Number.parseInt(process.env.DB_INIT_RETRY_DELAY_MS || '3000', 10);

const ensureWithRetry = async (label, ensureFn) => {
  for (let attempt = 1; attempt <= DB_INIT_RETRY_LIMIT; attempt += 1) {
    try {
      await ensureFn(pool);
      if (attempt > 1) {
        console.log(`Ensure ${label} succeeded on attempt ${attempt}.`);
      }
      return;
    } catch (err) {
      const isLastAttempt = attempt >= DB_INIT_RETRY_LIMIT;
      console.error(`Failed to ensure ${label} (attempt ${attempt}/${DB_INIT_RETRY_LIMIT}):`, err);

      if (isLastAttempt) {
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, DB_INIT_RETRY_DELAY_MS));
    }
  }
};

void ensureWithRetry('audit_logs table', ensureAuditLogsTable);
void ensureWithRetry('users student_id schema', ensureUsersStudentIdColumn);
void ensureWithRetry('monthly_summaries table', ensureMonthlySummariesTable);
void ensureWithRetry('achievements tables', ensureAchievementsTable);
void ensureWithRetry('site_announcements table', ensureSiteAnnouncementTable);

app.use(createPublicRoutes({
  sseHub,
  getUsers: publicController.getUsers,
  getAchievements: publicController.getAchievements,
  getMonthlyStats: publicController.getMonthlyStats,
  getCalendarStats: publicController.getCalendarStats,
  getTimetableStats: publicController.getTimetableStats,
  getRecentStatusLogs: publicController.getRecentStatusLogs,
  getDoorCheckQr: publicController.getDoorCheckQr,
  getAnnouncement: publicController.getAnnouncement,
  postStatus: publicController.postStatus,
  postStatusByStudentId: publicController.postStatusByStudentId,
}));

app.use(createAdminRoutes({
  listHelpDocs: adminController.listHelpDocs,
  getHelpDoc: adminController.getHelpDoc,
  getStatusLogs: adminController.getStatusLogs,
  getAnnouncement: adminController.getAnnouncement,
  createUser: adminController.createUser,
  updateUser: adminController.updateUser,
  listUsers: adminController.listUsers,
  deactivateUser: adminController.deactivateUser,
  startLinkingMode: adminController.startLinkingMode,
  cancelLinkingMode: adminController.cancelLinkingMode,
  exportUserActivityReportPdf: adminController.exportUserActivityReportPdf,
  updateAnnouncement: adminController.updateAnnouncement,
  clearAnnouncement: adminController.clearAnnouncement,
  revokeAchievement: adminController.revokeAchievement,
  invalidateStatusLog: adminController.invalidateStatusLog
  ,
  updateAnnouncementSlot: adminController.updateAnnouncementSlot,
  clearAnnouncementSlot: adminController.clearAnnouncementSlot
}));

app.use(errorHandler);

registerCronJobs({
  pool,
  getAutoCalculatedDaysMap,
  buildUsersView,
  sendAutoResetWebhook,
  sendWebhook,
  buildUsersSnapshot: (now) => buildActiveUsersViewWithBadges(pool, now),
  remoteCheckoutSync,
  sseHub
});

const ACHIEVEMENTS_ASYNC = process.env.ACHIEVEMENTS_ASYNC === 'true';
let achievementWorkerController = null;

if (ACHIEVEMENTS_ASYNC) {
  const workerPoolConfig = {
    host: process.env.DB_HOST || 'db',
    user: process.env.DB_USER || 'lab_user',
    password: process.env.DB_PASSWORD || 'lab_password',
    database: process.env.DB_NAME || 'lab_status',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
  };

  startAchievementWorker({
    poolConfig: workerPoolConfig,
    handleJob: async (job, connection) => runAchievementJob({
      connection,
      job,
      evaluateAndUnlockAchievements,
      evaluateWeatherDependentAchievements,
      evaluateRelativeAchievements,
      writeAuditLog: writeAudit,
      sseHub,
      sendWebhook,
      buildUsersSnapshot: (now) => buildActiveUsersViewWithBadges(pool, now),
      logger: console
    }),
    pollMs: 1000
  }).then((controller) => {
    achievementWorkerController = controller;
    console.log('Achievement worker started.');
  }).catch((err) => {
    console.error('Failed to start achievement worker:', err);
  });
}

const PORT = process.env.PORT || 8080;
const server = app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

let isShuttingDown = false;

const onSignalTerminate = async () => {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  console.log('Received termination signal, initiating graceful shutdown...');

  const shutdownTimeout = setTimeout(() => {
    console.error('Graceful shutdown timeout (10s) exceeded, forcing termination.');
    process.exit(1);
  }, 10000);

  try {
    sseHub.closeAllClients();
    console.log('All SSE connections closed.');

    await new Promise((resolve) => {
      server.close(() => {
        console.log('HTTP server closed, no longer accepting connections.');
        resolve();
      });
    });

    if (achievementWorkerController) {
      await achievementWorkerController.stop();
      console.log('Achievement worker stopped.');
    }

    await pool.end();
    console.log('Database connection pool closed.');

    clearTimeout(shutdownTimeout);
    console.log('Graceful shutdown completed successfully.');
    process.exit(0);
  } catch (err) {
    console.error('Error during graceful shutdown:', err);
    clearTimeout(shutdownTimeout);
    process.exit(1);
  }
};

process.on('SIGTERM', onSignalTerminate);
process.on('SIGINT', onSignalTerminate);
