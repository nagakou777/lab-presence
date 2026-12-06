const { getIntegrations } = require('../config/integrations');
const { withTransaction } = require('../db/transaction');
const fs = require('fs/promises');
const path = require('path');
const { getBusinessJstParts, getBusinessDayRangeUtc, getMonthRangeUtc, isCurrentJstMonth } = require('../lib/businessTime');
const { readArchivedStatusLogsInRange } = require('./statusLogArchive');
const { createActivityReportPdf } = require('./activityReportPdf');
const { LOG_RETENTION_MONTHS, STATUS_LOG_ARCHIVE_ENABLED, STATUS_LOG_ARCHIVE_DIR } = require('../config/runtime');
const { ValidationError, NotFoundError, ConflictError, AppError } = require('../errors/AppError');
const { ERROR_CODES } = require('../errors/errorCodes');
const { getSiteAnnouncement, upsertSiteAnnouncement } = require('./siteAnnouncement');

const HELP_DOC_TITLES = {
  'README.md': 'README',
  'Admin_Guide.md': '管理者向け運用手順',
  'API_Specification.md': 'API仕様',
  'System_Architecture.md': 'システム設計・内部仕様',
  'Development_Guide.md': '開発者向け拡張手順',
  'adminmemo.md': '管理メモ'
};

const getStatusLogRetentionMonths = () => (Number.isInteger(LOG_RETENTION_MONTHS) && LOG_RETENTION_MONTHS > 0 ? LOG_RETENTION_MONTHS : 3);

const isOutsideStatusLogRetention = (date) => {
  const cutoff = new Date();
  cutoff.setUTCMonth(cutoff.getUTCMonth() - getStatusLogRetentionMonths());
  return date < cutoff;
};

const isMonthFullyOutsideStatusLogRetention = (year, month) => {
  const { endUtc } = getMonthRangeUtc(year, month);
  const cutoff = new Date();
  cutoff.setUTCMonth(cutoff.getUTCMonth() - getStatusLogRetentionMonths());
  return endUtc <= cutoff;
};

const parseMonthTag = (tag) => {
  const matched = String(tag || '').match(/^status_logs_(\d{4})-(\d{2})\.csv\.gz$/);
  if (!matched) {
    return null;
  }
  const year = Number.parseInt(matched[1], 10);
  const month = Number.parseInt(matched[2], 10);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return null;
  }
  return { year, month };
};

const listArchiveMonths = async (archiveDir) => {
  let entries = [];
  try {
    entries = await fs.readdir(archiveDir, { withFileTypes: true });
  } catch {
    return [];
  }

  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => parseMonthTag(entry.name))
    .filter(Boolean)
    .sort((a, b) => {
      if (a.year !== b.year) {
        return a.year - b.year;
      }
      return a.month - b.month;
    });
};

const createAdminService = ({
  pool,
  upsertMonthlySummaryAutoDays,
  writeAuditLog,
  sseHub,
  studentIdLinkingMode = null
}) => {
  const helpDocsBaseDir = path.resolve(process.env.HELP_DOCS_BASE_DIR || path.resolve(__dirname, '../..'));

  const toHelpDocId = (fileName) => fileName
    .replace(/\.md$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const resolveHelpDocPath = (fileName) => {
    const absolutePath = path.resolve(helpDocsBaseDir, fileName);
    const baseWithSep = helpDocsBaseDir.endsWith(path.sep) ? helpDocsBaseDir : `${helpDocsBaseDir}${path.sep}`;
    if (absolutePath !== helpDocsBaseDir && !absolutePath.startsWith(baseWithSep)) {
      throw new NotFoundError('Document not found');
    }
    return absolutePath;
  };

  const listHelpDocs = async () => {
    let dirEntries = [];
    try {
      dirEntries = await fs.readdir(helpDocsBaseDir, { withFileTypes: true });
    } catch {
      return [];
    }

    const markdownFiles = dirEntries
      .filter((entry) => entry.isFile() && /\.md$/i.test(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, 'ja'));

    const docs = await Promise.all(
      markdownFiles.map(async (fileName) => {
        const absolutePath = resolveHelpDocPath(fileName);
        const stats = await fs.stat(absolutePath);
        return {
          id: toHelpDocId(fileName),
          title: HELP_DOC_TITLES[fileName] || fileName.replace(/\.md$/i, ''),
          file_name: fileName,
          updated_at: stats.mtime.toISOString()
        };
      })
    );

    return docs.filter(Boolean);
  };

  const getHelpDoc = async ({ docId }) => {
    const docs = await listHelpDocs();
    const target = docs.find((doc) => doc.id === docId);
    if (!target) {
      throw new NotFoundError('Document not found');
    }

    const absolutePath = resolveHelpDocPath(target.file_name);
    let content;
    let stats;
    try {
      [content, stats] = await Promise.all([
        fs.readFile(absolutePath, 'utf8'),
        fs.stat(absolutePath)
      ]);
    } catch {
      throw new NotFoundError('Document not found');
    }

    return {
      id: target.id,
      title: target.title,
      file_name: target.file_name,
      updated_at: stats.mtime.toISOString(),
      content
    };
  };

  const getStatusLogs = async ({ dateText, userId }) => {
    const dateMatched = dateText.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!dateMatched) {
      throw new ValidationError('Invalid date. Use YYYY-MM-DD');
    }
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new ValidationError('Invalid user_id');
    }

    const year = Number.parseInt(dateMatched[1], 10);
    const month = Number.parseInt(dateMatched[2], 10);
    const day = Number.parseInt(dateMatched[3], 10);
    const { startUtc, endUtc } = getBusinessDayRangeUtc(year, month, day);

    if (isOutsideStatusLogRetention(startUtc)) {
      throw new AppError(
        `指定日はDB保存期間外です。status_logs は ${getStatusLogRetentionMonths()} ヶ月保持のため、無効化操作はできません。アーカイブを確認してください。`,
        410,
        ERROR_CODES.OUTSIDE_RETENTION
      );
    }

    const [rows] = await pool.query(
      `
        SELECT
          sl.id,
          sl.user_id,
          u.name,
          sl.status,
          sl.action_by,
          sl.created_at,
          sl.deleted_at
        FROM status_logs sl
        INNER JOIN users u ON u.id = sl.user_id
        WHERE sl.user_id = ?
          AND sl.created_at >= ?
          AND sl.created_at < ?
        ORDER BY sl.created_at ASC, sl.id ASC
      `,
      [userId, startUtc, endUtc]
    );

    return {
      date: dateText,
      user_id: userId,
      logs: rows
    };
  };

  const getAnnouncement = async () => getSiteAnnouncement(pool);
  const updateAnnouncement = async ({ announcements, now = new Date() }) => {
    if (!Array.isArray(announcements) || announcements.length === 0) {
      throw new ValidationError('Invalid announcements array');
    }

    const normalized = announcements.slice(0, 3).map((it) => ({
      message: typeof it?.message === 'string' ? it.message.trim() : String(it || ''),
      deadline_date: typeof it?.deadline_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(it.deadline_date) ? it.deadline_date : null
    })).filter((it) => it.message !== '');

    if (normalized.length === 0) {
      throw new ValidationError('At least one announcement must be provided');
    }

    const announcement = await upsertSiteAnnouncement(pool, {
      announcements: normalized,
      now
    });

    await writeAuditLog({
      actorType: 'ADMIN',
      actorName: 'MASTER_ADMIN',
      operation: 'ADMIN_UPDATE_SITE_ANNOUNCEMENT',
      detail: JSON.stringify({ announcements: normalized }),
      at: now
    });

    sseHub.broadcastSseEvent('announcement_changed', {
      action: 'updated',
      announcements: normalized,
      timestamp: now.toISOString()
    });

    return {
      success: true,
      announcement
    };
  };

  const clearAnnouncement = async ({ now = new Date() }) => {
    const announcement = await upsertSiteAnnouncement(pool, {
      announcements: [],
      now
    });

    await writeAuditLog({
      actorType: 'ADMIN',
      actorName: 'MASTER_ADMIN',
      operation: 'ADMIN_CLEAR_SITE_ANNOUNCEMENT',
      detail: 'cleared=true',
      at: now
    });

    sseHub.broadcastSseEvent('announcement_changed', {
      action: 'cleared',
      announcements: [],
      timestamp: now.toISOString()
    });

    return {
      success: true,
      announcement
    };
  };

  const updateAnnouncementSlot = async ({ index, message, deadlineDate, now = new Date() }) => {
    if (!Number.isInteger(index) || index < 1 || index > 3) {
      throw new ValidationError('Invalid index');
    }
    if (typeof message !== 'string' || message.trim() === '') {
      throw new ValidationError('Invalid announcement message');
    }
    const announcement = await getSiteAnnouncement(pool);
    const slots = Array.isArray(announcement.announcements) ? announcement.announcements.slice(0,3) : [];
    // ensure length
    while (slots.length < 3) slots.push({ message: '', deadline_date: null });
    slots[index - 1] = {
      message: message.trim(),
      deadline_date: typeof deadlineDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(deadlineDate) ? deadlineDate : null
    };

    const updated = await upsertSiteAnnouncement(pool, { announcements: slots, now });
    await writeAuditLog({
      actorType: 'ADMIN',
      actorName: 'MASTER_ADMIN',
      operation: 'ADMIN_UPDATE_SITE_ANNOUNCEMENT_SLOT',
      detail: JSON.stringify({ index, message: slots[index - 1] }),
      at: now
    });
    sseHub.broadcastSseEvent('announcement_changed', { action: 'updated', announcements: slots, timestamp: now.toISOString() });
    return { success: true, announcement: updated };
  };

  const clearAnnouncementSlot = async ({ index, now = new Date() }) => {
    if (!Number.isInteger(index) || index < 1 || index > 3) {
      throw new ValidationError('Invalid index');
    }
    const announcement = await getSiteAnnouncement(pool);
    const slots = Array.isArray(announcement.announcements) ? announcement.announcements.slice(0,3) : [];
    while (slots.length < 3) slots.push({ message: '', deadline_date: null });
    slots[index - 1] = { message: '', deadline_date: null };
    const updated = await upsertSiteAnnouncement(pool, { announcements: slots, now });
    await writeAuditLog({
      actorType: 'ADMIN',
      actorName: 'MASTER_ADMIN',
      operation: 'ADMIN_CLEAR_SITE_ANNOUNCEMENT_SLOT',
      detail: JSON.stringify({ index }),
      at: now
    });
    sseHub.broadcastSseEvent('announcement_changed', { action: 'updated', announcements: slots, timestamp: now.toISOString() });
    return { success: true, announcement: updated };
  };

  const normalizeStudentId = (studentId) => {
    if (studentId === undefined) {
      return { provided: false, value: null };
    }
    if (studentId === null) {
      return { provided: true, value: null };
    }
    const normalized = String(studentId).trim();
    return {
      provided: true,
      value: normalized === '' ? null : normalized
    };
  };

  const throwConflictIfDuplicateStudentIdError = (err) => {
    if (err && err.code === 'ER_DUP_ENTRY' && String(err.message || '').includes('student_id')) {
      throw new ConflictError('student_id is already in use');
    }
    throw err;
  };

  const createUser = async ({ name, studentId, now = new Date() }) => {
    if (typeof name !== 'string' || name.trim() === '') {
      throw new ValidationError('Invalid name');
    }

    const normalizedStudentId = normalizeStudentId(studentId);

    let result;
    try {
      [result] = await pool.query(
        'INSERT INTO users (name, student_id, current_status, last_updated_at) VALUES (?, ?, ?, ?)',
        [name.trim(), normalizedStudentId.value, 'OUT', now]
      );
    } catch (err) {
      throwConflictIfDuplicateStudentIdError(err);
    }

    await writeAuditLog({
      actorType: 'ADMIN',
      actorName: 'MASTER_ADMIN',
      operation: 'ADMIN_CREATE_USER',
      targetUserId: result.insertId,
      detail: `name=${name.trim()},student_id=${normalizedStudentId.value || '-'}`,
      at: now
    });

    sseHub.broadcastSseEvent('users_changed', {
      action: 'create',
      user_id: result.insertId,
      timestamp: now.toISOString()
    });

    return { success: true };
  };

  const updateUser = async ({ userId, name, studentId, now = new Date() }) => {
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new ValidationError('Invalid user_id');
    }

    const normalizedName = name === undefined ? undefined : String(name).trim();
    if (normalizedName !== undefined && normalizedName === '') {
      throw new ValidationError('Invalid name');
    }

    const normalizedStudentId = normalizeStudentId(studentId);
    if (normalizedName === undefined && !normalizedStudentId.provided) {
      throw new ValidationError('No fields to update');
    }

    const [users] = await pool.query('SELECT id, name, student_id FROM users WHERE id = ? LIMIT 1', [userId]);
    if (users.length === 0) {
      throw new NotFoundError('User not found');
    }
    const user = users[0];

    const updates = [];
    const params = [];
    if (normalizedName !== undefined) {
      updates.push('name = ?');
      params.push(normalizedName);
    }
    if (normalizedStudentId.provided) {
      updates.push('student_id = ?');
      params.push(normalizedStudentId.value);
    }
    updates.push('last_updated_at = ?');
    params.push(now);
    params.push(userId);

    try {
      await pool.query(
        `UPDATE users SET ${updates.join(', ')} WHERE id = ?`,
        params
      );
    } catch (err) {
      throwConflictIfDuplicateStudentIdError(err);
    }

    await writeAuditLog({
      actorType: 'ADMIN',
      actorName: 'MASTER_ADMIN',
      operation: 'ADMIN_UPDATE_USER',
      targetUserId: userId,
      detail: JSON.stringify({
        before: {
          name: user.name,
          student_id: user.student_id || null
        },
        after: {
          name: normalizedName !== undefined ? normalizedName : user.name,
          student_id: normalizedStudentId.provided ? normalizedStudentId.value : (user.student_id || null)
        }
      }),
      at: now
    });

    sseHub.broadcastSseEvent('users_changed', {
      action: 'update',
      user_id: userId,
      timestamp: now.toISOString()
    });

    return { success: true };
  };

  const listUsers = async () => {
    const [rows] = await pool.query('SELECT * FROM users');
    return rows;
  };

  const deactivateUser = async ({ userId, now = new Date() }) => {
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new ValidationError('Invalid user_id');
    }

    const [result] = await pool.query('UPDATE users SET is_active = FALSE WHERE id = ?', [userId]);
    if (result.affectedRows === 0) {
      throw new NotFoundError('User not found');
    }

    await writeAuditLog({
      actorType: 'ADMIN',
      actorName: 'MASTER_ADMIN',
      operation: 'ADMIN_DEACTIVATE_USER',
      targetUserId: userId,
      detail: 'set is_active=false',
      at: now
    });

    sseHub.broadcastSseEvent('users_changed', {
      action: 'deactivate',
      user_id: userId,
      timestamp: now.toISOString()
    });

    return { success: true };
  };

  const startLinkingMode = async ({ userId, now = new Date() }) => {
    if (!studentIdLinkingMode) {
      throw new AppError('Linking mode is not available', 503, ERROR_CODES.INTERNAL_ERROR);
    }
    if (!getIntegrations().cardReader) {
      throw new ValidationError('Card reader is not configured (CARD_READER_TOKEN)');
    }
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new ValidationError('Invalid user_id');
    }

    const [users] = await pool.query('SELECT id, name FROM users WHERE id = ? AND is_active = TRUE LIMIT 1', [userId]);
    if (users.length === 0) {
      throw new NotFoundError('User not found');
    }
    const user = users[0];

    const state = studentIdLinkingMode.start({ userId, now });

    await writeAuditLog({
      actorType: 'ADMIN',
      actorName: 'MASTER_ADMIN',
      operation: 'ADMIN_START_LINKING_MODE',
      targetUserId: userId,
      detail: `expires_at=${state.expires_at}`,
      at: now
    });

    sseHub.broadcastSseEvent('linking_mode_changed', {
      action: 'started',
      user_id: userId,
      user_name: user.name,
      started_at: state.started_at,
      expires_at: state.expires_at,
      timeout_seconds: state.timeout_seconds,
      timestamp: now.toISOString()
    });

    return {
      success: true,
      ...state
    };
  };

  const cancelLinkingMode = async ({ now = new Date() }) => {
    if (!studentIdLinkingMode) {
      throw new AppError('Linking mode is not available', 503, ERROR_CODES.INTERNAL_ERROR);
    }

    const canceled = studentIdLinkingMode.cancel();
    if (canceled) {
      await writeAuditLog({
        actorType: 'ADMIN',
        actorName: 'MASTER_ADMIN',
        operation: 'ADMIN_CANCEL_LINKING_MODE',
        detail: 'canceled=true',
        at: now
      });

      sseHub.broadcastSseEvent('linking_mode_changed', {
        action: 'canceled',
        timestamp: now.toISOString()
      });
    }

    return {
      success: true,
      canceled
    };
  };

  const revokeAchievement = async ({ userId, code, targetYear = null, targetMonth = null, now = new Date() }) => {
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new ValidationError('Invalid user_id');
    }
    if (typeof code !== 'string' || code.trim() === '') {
      throw new ValidationError('Invalid achievement_code');
    }

    const [achievementRows] = await pool.query(
      'SELECT id, scope FROM achievements WHERE code = ?',
      [code]
    );

    if (achievementRows.length === 0) {
      throw new NotFoundError('Achievement not found');
    }

    const achievementId = achievementRows[0].id;
    const achievementScope = achievementRows[0].scope;

    let result;
    let monthlyTarget = null;
    if (achievementScope === 'MONTHLY') {
      if ((targetYear !== null || targetMonth !== null)
        && (!Number.isInteger(targetYear) || !Number.isInteger(targetMonth) || targetMonth < 1 || targetMonth > 12)) {
        throw new ValidationError('Invalid target year or month');
      }

      monthlyTarget = (Number.isInteger(targetYear) && Number.isInteger(targetMonth))
        ? { year: targetYear, month: targetMonth }
        : getBusinessJstParts(now);

      if (isMonthFullyOutsideStatusLogRetention(monthlyTarget.year, monthlyTarget.month)) {
        throw new AppError(
          `指定月はDB保存期間外です。status_logs は ${getStatusLogRetentionMonths()} ヶ月保持のため、この月の毎月実績は無効化できません。`,
          410,
          ERROR_CODES.OUTSIDE_RETENTION
        );
      }

      [result] = await pool.query(
        'DELETE FROM monthly_achievement_logs WHERE user_id = ? AND achievement_id = ? AND target_year = ? AND target_month = ?',
        [userId, achievementId, monthlyTarget.year, monthlyTarget.month]
      );
    } else {
      [result] = await pool.query(
        'DELETE FROM user_achievements WHERE user_id = ? AND achievement_id = ?',
        [userId, achievementId]
      );
    }

    if (result.affectedRows === 0) {
      throw new ValidationError('User does not have this achievement');
    }

    await writeAuditLog({
      actorType: 'ADMIN',
      actorName: 'MASTER_ADMIN',
      operation: 'ADMIN_REVOKE_ACHIEVEMENT',
      targetUserId: userId,
      detail: achievementScope === 'MONTHLY'
        ? `achievement_code=${code},target=${monthlyTarget.year}-${String(monthlyTarget.month).padStart(2, '0')}`
        : `achievement_code=${code}`,
      at: now
    });

    sseHub.broadcastSseEvent('stats_changed', {
      action: 'revoke_achievement',
      user_id: userId,
      achievement_code: code,
      timestamp: now.toISOString()
    });

    return {
      success: true,
      revoked: true,
      target_year: monthlyTarget ? monthlyTarget.year : null,
      target_month: monthlyTarget ? monthlyTarget.month : null
    };
  };

  const invalidateStatusLog = async ({ logId, now = new Date() }) => {
    if (!Number.isInteger(logId) || logId <= 0) {
      throw new ValidationError('Invalid log id');
    }

    const txResult = await withTransaction(pool, async (connection) => {
      const [logRows] = await connection.query(
        `
          SELECT sl.id, sl.user_id, sl.status, sl.action_by, sl.created_at, u.name
          FROM status_logs sl
          INNER JOIN users u ON u.id = sl.user_id
          WHERE sl.id = ?
          FOR UPDATE
        `,
        [logId]
      );

      if (logRows.length === 0) {
        throw new NotFoundError('Status log not found (削除済みまたは保存期間外の可能性があります)');
      }

      const targetLog = logRows[0];
      const deletedAt = new Date(targetLog.created_at);
      const { year: targetYear, month: targetMonth } = getBusinessJstParts(deletedAt);

      const [invalidateResult] = await connection.query(
        'UPDATE status_logs SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL',
        [now, logId]
      );

      if (invalidateResult.affectedRows === 0) {
        throw new ConflictError('Status log is already invalidated');
      }

      if (!isCurrentJstMonth(targetYear, targetMonth, now)) {
        await upsertMonthlySummaryAutoDays(connection, targetLog.user_id, targetYear, targetMonth, now);
      }

      return {
        targetLog,
        deletedAt,
        targetYear,
        targetMonth
      };
    });

    await writeAuditLog({
      actorType: 'ADMIN',
      actorName: 'MASTER_ADMIN',
      operation: 'ADMIN_INVALIDATE_STATUS_LOG',
      targetUserId: txResult.targetLog.user_id,
      detail: JSON.stringify({
        log_id: txResult.targetLog.id,
        status: txResult.targetLog.status,
        action_by: txResult.targetLog.action_by,
        created_at: txResult.deletedAt.toISOString(),
        target_year: txResult.targetYear,
        target_month: txResult.targetMonth
      }),
      at: now
    });

    sseHub.broadcastSseEvent('stats_changed', {
      action: 'invalidate_status_log',
      log_id: txResult.targetLog.id,
      user_id: txResult.targetLog.user_id,
      year: txResult.targetYear,
      month: txResult.targetMonth,
      timestamp: now.toISOString()
    });

    return {
      success: true,
      invalidated_log_id: txResult.targetLog.id,
      user_id: txResult.targetLog.user_id,
      user_name: txResult.targetLog.name,
      target_year: txResult.targetYear,
      target_month: txResult.targetMonth
    };
  };

  const exportUserActivityReportPdf = async ({ userId, now = new Date() }) => {
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new ValidationError('Invalid user_id');
    }

    const [userRows] = await pool.query('SELECT id, name FROM users WHERE id = ? LIMIT 1', [userId]);
    if (userRows.length === 0) {
      throw new NotFoundError('User not found');
    }
    const user = userRows[0];

    const [dbVisitRows] = await pool.query(
      `
        SELECT created_at
        FROM status_logs
        WHERE user_id = ?
          AND status = 'IN'
          AND deleted_at IS NULL
        ORDER BY created_at ASC
      `,
      [userId]
    );

    const archiveVisitDateKeys = [];
    if (STATUS_LOG_ARCHIVE_ENABLED) {
      const archiveMonths = await listArchiveMonths(STATUS_LOG_ARCHIVE_DIR);
      if (archiveMonths.length > 0) {
        const firstMonth = archiveMonths[0];
        const startUtc = new Date(Date.UTC(firstMonth.year, firstMonth.month - 1, 1, 0, 0, 0, 0));
        const endUtc = new Date(now);
        endUtc.setUTCMonth(endUtc.getUTCMonth() + 1);

        const archiveResult = await readArchivedStatusLogsInRange({
          archiveDir: STATUS_LOG_ARCHIVE_DIR,
          startUtc,
          endUtc,
          userId,
          includeDeleted: false
        });

        archiveResult.rows
          .filter((row) => row.status === 'IN')
          .forEach((row) => {
            archiveVisitDateKeys.push(getBusinessJstParts(row.created_at));
          });
      }
    }

    const visitSet = new Set();
    dbVisitRows.forEach((row) => {
      const parts = getBusinessJstParts(row.created_at);
      visitSet.add(`${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`);
    });
    archiveVisitDateKeys.forEach((parts) => {
      visitSet.add(`${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`);
    });

    const visitDateKeys = Array.from(visitSet.values()).sort((a, b) => a.localeCompare(b));

    const [permanentAchievementRows] = await pool.query(
      `
        SELECT a.name, ua.unlocked_at
        FROM user_achievements ua
        INNER JOIN achievements a ON a.id = ua.achievement_id
        WHERE ua.user_id = ?
          AND a.scope = 'PERMANENT'
        ORDER BY ua.unlocked_at ASC, ua.id ASC
      `,
      [userId]
    );
    const [[monthlyAchievementCountRow]] = await pool.query(
      'SELECT COUNT(*) AS count FROM monthly_achievement_logs WHERE user_id = ?',
      [userId]
    );

    const buffer = await createActivityReportPdf({
      userName: user.name,
      visitDateKeys,
      permanentAchievementCount: permanentAchievementRows.length,
      permanentAchievementNames: permanentAchievementRows.map((row) => row.name),
      monthlyAchievementCount: Number(monthlyAchievementCountRow.count || 0),
      generatedAt: now
    });

    await writeAuditLog({
      actorType: 'ADMIN',
      actorName: 'MASTER_ADMIN',
      operation: 'ADMIN_EXPORT_ACTIVITY_REPORT',
      targetUserId: userId,
      detail: `visit_days=${visitDateKeys.length}`,
      at: now
    });

    const safeName = String(user.name || `user_${userId}`).replace(/[^a-zA-Z0-9_-]/g, '_') || `user_${userId}`;
    const fileName = `activity_report_${safeName}_${now.toISOString().slice(0, 10)}.pdf`;

    return {
      fileName,
      buffer
    };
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
    clearAnnouncement,
    updateAnnouncementSlot,
    clearAnnouncementSlot
  };
};

module.exports = { createAdminService };