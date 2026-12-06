const createAdminController = ({ adminService }) => {
  const listHelpDocs = async (req, res) => {
    const docs = await adminService.listHelpDocs();
    res.json({ docs });
  };

  const getHelpDoc = async (req, res) => {
    const { docId } = req.params;
    const doc = await adminService.getHelpDoc({ docId });
    res.json(doc);
  };

  const getStatusLogs = async (req, res) => {
    const { date: dateText, user_id: userId } = req.validated.query;
    const result = await adminService.getStatusLogs({ dateText, userId });
    res.json(result);
  };

  const getAnnouncement = async (req, res) => {
    const result = await adminService.getAnnouncement();
    res.json(result);
  };

  const createUser = async (req, res) => {
    const {
      name,
      student_id: studentId
    } = req.validated.body;
    const result = await adminService.createUser({ name, studentId, now: new Date() });
    res.json(result);
  };

  const updateUser = async (req, res) => {
    const userId = req.validated.params.id;
    const {
      name,
      student_id: studentId
    } = req.validated.body;
    const result = await adminService.updateUser({ userId, name, studentId, now: new Date() });
    res.json(result);
  };

  const listUsers = async (req, res) => {
    const rows = await adminService.listUsers();
    res.json(rows);
  };

  const deactivateUser = async (req, res) => {
    const userId = req.validated.params.id;
    const result = await adminService.deactivateUser({ userId, now: new Date() });
    res.json(result);
  };

  const startLinkingMode = async (req, res) => {
    const userId = req.validated.params.id;
    const result = await adminService.startLinkingMode({ userId, now: new Date() });
    res.json(result);
  };

  const cancelLinkingMode = async (req, res) => {
    const result = await adminService.cancelLinkingMode({ now: new Date() });
    res.json(result);
  };

  const revokeAchievement = async (req, res) => {
    const {
      user_id: userId,
      achievement_code: code,
      target_year: targetYear,
      target_month: targetMonth
    } = req.validated.body;
    const result = await adminService.revokeAchievement({
      userId,
      code,
      targetYear,
      targetMonth,
      now: new Date()
    });
    res.json(result);
  };

  const invalidateStatusLog = async (req, res) => {
    const logId = req.validated.params.id;
    const result = await adminService.invalidateStatusLog({ logId, now: new Date() });
    res.json(result);
  };

  const exportUserActivityReportPdf = async (req, res) => {
    const userId = req.validated.params.id;
    const { fileName, buffer } = await adminService.exportUserActivityReportPdf({ userId, now: new Date() });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  };

  const updateAnnouncement = async (req, res) => {
    const { announcements } = req.validated.body;
    const result = await adminService.updateAnnouncement({ announcements, now: new Date() });
    res.json(result);
  };

  const clearAnnouncement = async (req, res) => {
    const result = await adminService.clearAnnouncement({ now: new Date() });
    res.json(result);
  };

  const updateAnnouncementSlot = async (req, res) => {
    const index = Number.parseInt(req.validated.params.index, 10);
    const { message, deadline_date: deadlineDate } = req.validated.body;
    const result = await adminService.updateAnnouncementSlot({ index, message, deadlineDate, now: new Date() });
    res.json(result);
  };

  const clearAnnouncementSlot = async (req, res) => {
    const index = Number.parseInt(req.validated.params.index, 10);
    const result = await adminService.clearAnnouncementSlot({ index, now: new Date() });
    res.json(result);
  };

  return {
    listHelpDocs,
    getHelpDoc,
    getStatusLogs,
    getAnnouncement,
    createUser,
    updateUser,
    listUsers,
    deactivateUser,
    startLinkingMode,
    cancelLinkingMode,
    revokeAchievement,
    invalidateStatusLog,
    exportUserActivityReportPdf,
    updateAnnouncement,
    clearAnnouncement
    ,
    updateAnnouncementSlot,
    clearAnnouncementSlot
  };
};

module.exports = { createAdminController };