// リーダーが送る時刻（UNIX 秒）は、サーバーの時刻から前後 READER_CLOCK_TOLERANCE_SEC 秒の内だけ使う。
// 外れていれば（時計のずれ・古い打刻の送り直し）サーバーの時刻にする。
const READER_CLOCK_TOLERANCE_SEC = 5 * 60;
const readerTimeOrNow = (timestamp, serverNow) => {
  if (!Number.isInteger(timestamp)) {
    return serverNow;
  }
  const readerTime = new Date(timestamp * 1000);
  const diffSec = Math.abs(readerTime.getTime() - serverNow.getTime()) / 1000;
  return diffSec <= READER_CLOCK_TOLERANCE_SEC ? readerTime : serverNow;
};

const createPublicController = ({ statusService, publicService }) => {
  const getUsers = async (req, res) => {
    const result = await publicService.getUsers({ now: new Date() });
    res.json(result);
  };

  const getAchievements = async (req, res) => {
    const {
      user_id: userId,
      year,
      month
    } = req.validated.query;
    const result = await publicService.getAchievements({ userId, year, month, now: new Date() });
    res.json(result);
  };

  const getMonthlyStats = async (req, res) => {
    const { year, month } = req.validated.query;
    const result = await publicService.getMonthlyStats({ year, month, now: new Date() });
    res.json(result);
  };

  const getCalendarStats = async (req, res) => {
    const { year, month } = req.validated.query;
    const result = await publicService.getCalendarStats({ year, month, now: new Date() });
    res.json(result);
  };

  const getTimetableStats = async (req, res) => {
    const { date: dateText } = req.validated.query;
    const result = await publicService.getTimetableStats({ dateText, now: new Date() });
    res.json(result);
  };

  const getRecentStatusLogs = async (req, res) => {
    const result = await publicService.getRecentStatusLogs();
    res.json(result);
  };

  const getDoorCheckQr = async (req, res) => {
    const result = await publicService.getDoorCheckQr();
    res.json(result);
  };

  const getAnnouncement = async (req, res) => {
    const result = await publicService.getAnnouncement();
    res.json(result);
  };

  const postStatus = async (req, res) => {
    const { user_id: userId, new_status: newStatus } = req.validated.body;
    const result = await statusService.updateStatus({ userId, newStatus, now: new Date() });
    res.json(result);
  };

  const postStatusByStudentId = async (req, res) => {
    const { card_id: cardId, student_id: legacyStudentId, timestamp } = req.validated.body;
    const studentId = cardId || legacyStudentId;
    const now = readerTimeOrNow(timestamp, new Date());

    const result = await statusService.updateStatusByStudentId({
      studentId,
      now
    });
    res.json(result);
  };

  return {
    getUsers,
    getAchievements,
    getMonthlyStats,
    getCalendarStats,
    getTimetableStats,
    getRecentStatusLogs,
    getDoorCheckQr,
    getAnnouncement,
    postStatus,
    postStatusByStudentId
  };
};

module.exports = {
  readerTimeOrNow, createPublicController };