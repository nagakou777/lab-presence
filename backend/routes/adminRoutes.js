const express = require('express');
const { adminAuth } = require('../middleware/adminAuth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { validate } = require('../middleware/validate');
const {
  adminInvalidateStatusLogSchema,
  adminStatusLogsQuerySchema,
  adminCreateUserSchema,
  adminUpdateUserSchema,
  adminLinkingModeStartSchema,
  adminDeactivateUserSchema,
  adminUserActivityReportSchema,
  adminRevokeAchievementSchema,
  adminSiteAnnouncementUpdateSchema,
  adminSiteAnnouncementSlotUpdateSchema,
  adminSiteAnnouncementSlotIndexSchema
} = require('../validation/schemas');

const createAdminRoutes = ({
  listHelpDocs,
  getHelpDoc,
  getStatusLogs,
  createUser,
  updateUser,
  listUsers,
  deactivateUser,
  startLinkingMode,
  cancelLinkingMode,
  revokeAchievement,
  invalidateStatusLog,
  exportUserActivityReportPdf,
  getAnnouncement,
  updateAnnouncement,
  clearAnnouncement
  ,
  updateAnnouncementSlot,
  clearAnnouncementSlot
}) => {
  const router = express.Router();

  router.get('/api/admin/help/docs', adminAuth, asyncHandler(listHelpDocs));

  router.get('/api/admin/help/docs/:docId', adminAuth, asyncHandler(getHelpDoc));

  router.get('/api/admin/status-logs', adminAuth, validate(adminStatusLogsQuerySchema), asyncHandler(getStatusLogs));

  router.get('/api/admin/site-announcement', adminAuth, asyncHandler(getAnnouncement));

  router.put('/api/admin/site-announcement', adminAuth, validate(adminSiteAnnouncementUpdateSchema), asyncHandler(updateAnnouncement));

  router.put('/api/admin/site-announcement/:index', adminAuth, validate(adminSiteAnnouncementSlotUpdateSchema), asyncHandler(updateAnnouncementSlot));

  router.delete('/api/admin/site-announcement/:index', adminAuth, validate(adminSiteAnnouncementSlotIndexSchema), asyncHandler(clearAnnouncementSlot));

  router.delete('/api/admin/site-announcement', adminAuth, asyncHandler(clearAnnouncement));

  router.post('/api/admin/users', adminAuth, validate(adminCreateUserSchema), asyncHandler(createUser));

  router.put('/api/admin/users/:id', adminAuth, validate(adminUpdateUserSchema), asyncHandler(updateUser));

  router.get('/api/admin/users', adminAuth, asyncHandler(listUsers));

  router.post('/api/admin/users/:id/linking-mode', adminAuth, validate(adminLinkingModeStartSchema), asyncHandler(startLinkingMode));

  router.delete('/api/admin/linking-mode', adminAuth, asyncHandler(cancelLinkingMode));

  router.put('/api/admin/users/:id/deactivate', adminAuth, validate(adminDeactivateUserSchema), asyncHandler(deactivateUser));

  router.get(
    '/api/admin/users/:id/activity-report.pdf',
    adminAuth,
    validate(adminUserActivityReportSchema),
    asyncHandler(exportUserActivityReportPdf)
  );

  router.delete(
    '/api/admin/status-logs/:id',
    adminAuth,
    validate(adminInvalidateStatusLogSchema),
    asyncHandler(invalidateStatusLog)
  );

  router.post('/api/admin/achievements/revoke', adminAuth, validate(adminRevokeAchievementSchema), asyncHandler(revokeAchievement));

  return router;
};

module.exports = { createAdminRoutes };
