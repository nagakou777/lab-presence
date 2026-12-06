const { withTransaction } = require('../db/transaction');
const { ValidationError, NotFoundError, ConflictError } = require('../errors/AppError');
const { enqueueEvaluation } = require('../jobs/achievementQueue');
const { achievementRegistry: defaultAchievementRegistry, createAchievementContext } = require('./achievementRegistry');
const { truncateToSecond } = require('../lib/businessTime');

const createStatusService = ({
  pool,
  statusValues,
  evaluateAndUnlockAchievements,
  evaluateWeatherDependentAchievements,
  evaluateRelativeAchievements,
  writeAuditLog,
  sseHub,
  sendWebhook,
  buildUsersSnapshot,
  achievementRegistry = defaultAchievementRegistry,
  studentIdLinkingMode = null
}) => {
  const normalizeStudentId = (studentId) => String(studentId || '').trim();

  const emitImmediateStatusSideEffects = async ({
    txResult,
    newStatus,
    now,
    audit
  }) => {
    await writeAuditLog({
      ...audit,
      targetUserId: txResult.user.id,
      at: now
    });

    sseHub.broadcastSseEvent('status_changed', {
      user_id: txResult.user.id,
      user_name: txResult.user.name,
      previous_status: txResult.previousStatus,
      new_status: newStatus,
      is_last_person: txResult.isLastPerson,
      timestamp: now.toISOString()
    });
  };

  const ACHIEVEMENTS_ASYNC = process.env.ACHIEVEMENTS_ASYNC === 'true';
  const runAchievementSideEffectsInline = async ({ txResult, newStatus, now }) => {
    try {
      await withTransaction(pool, async (connection) => {
        const lockName = `achievement_eval_user_${txResult.user.id}`;
        const [lockResult] = await connection.query('SELECT GET_LOCK(?, ?) AS acquired', [lockName, 10]);
        const acquired = Boolean(lockResult?.[0]?.acquired || lockResult?.acquired || lockResult?.[0]?.['GET_LOCK(?, ?)']);
        if (!acquired) {
          console.warn(`Could not acquire achievement lock for user ${txResult.user.id}`);
          try {
            await writeAuditLog({
              actorType: 'SYSTEM',
              actorName: 'ACHIEVEMENT_SYSTEM',
              operation: 'ACHIEVEMENT_LOCK_TIMEOUT',
              targetUserId: txResult.user.id,
              detail: lockName,
              at: now
            });
          } catch (e) {
            console.warn('Failed to write lock timeout audit log', e?.message || e);
          }
        }
        try {
          const unlockedAchievements = await achievementRegistry.evaluateAll(
            createAchievementContext({
              connection,
              userId: txResult.user.id,
              newStatus,
              now
            })
          );

          for (const achievement of unlockedAchievements) {
            sseHub.broadcastSseEvent('achievement_unlocked', {
              user_id: txResult.user.id,
              user_name: txResult.user.name,
              achievement: {
                code: achievement.code,
                name: achievement.name,
                description: achievement.description,
                is_badge: Boolean(achievement.is_badge)
              },
              timestamp: now.toISOString()
            });

            try {
              await writeAuditLog({
                actorType: 'SYSTEM',
                actorName: 'ACHIEVEMENT_SYSTEM',
                operation: 'ACHIEVEMENT_UNLOCK',
                targetUserId: txResult.user.id,
                detail: achievement.code,
                at: now
              });
            } catch (e) {
              console.warn('Failed to write achievement audit log', e?.message || e);
            }
          }

          if (sendWebhook) {
            const usersSnapshot = await buildUsersSnapshot(now);
            await sendWebhook({ event: 'STATUS_UPDATE', users: usersSnapshot, timestamp: now }).catch((err) => console.error('Webhook send error:', err));
          }
        } finally {
          if (acquired) {
            try {
              await connection.query('SELECT RELEASE_LOCK(?)', [lockName]);
            } catch (e) {
              console.warn('Failed to release achievement lock', e?.message || e);
            }
          }
        }
      });
    } catch (err) {
      console.error('Deferred achievement evaluation failed:', err);
    }
  };

  const applyStatusForLockedUser = async ({
    connection,
    user,
    newStatus,
    now,
    actionBy,
    allowSameStatus = false
  }) => {
    if (!statusValues.has(newStatus)) {
      throw new ValidationError('Invalid status');
    }

    const previousStatus = user.current_status;
    if (!allowSameStatus && previousStatus === newStatus) {
      throw new ConflictError('Status is already set to this value');
    }

    await connection.query(
      'UPDATE users SET current_status = ?, last_updated_at = ?, was_auto_reset = FALSE WHERE id = ?',
      [newStatus, now, user.id]
    );

    await connection.query(
      'INSERT INTO status_logs (user_id, status, action_by, created_at) VALUES (?, ?, ?, ?)',
      [user.id, newStatus, actionBy, now]
    );


    let isLastPerson = false;
    if (newStatus === 'OUT') {
      const [activeNotOutRows] = await connection.query(
        `
          SELECT COUNT(*) AS count
          FROM users
          WHERE is_active = TRUE
            AND id != ?
            AND current_status != 'OUT'
        `,
        [user.id]
      );
      isLastPerson = Number(activeNotOutRows[0]?.count || 0) === 0;
    }

    return {
      user,
      previousStatus,
      isLastPerson
    };
  };

  const updateStatus = async ({ userId, newStatus, now: requestedAt = new Date(), actionBy = 'USER' }) => {
    const now = truncateToSecond(requestedAt);
    if (!statusValues.has(newStatus)) {
      throw new ValidationError('Invalid status');
    }

    const txResult = await withTransaction(pool, async (connection) => {
      const [users] = await connection.query(
        'SELECT * FROM users WHERE id = ? AND is_active = TRUE FOR UPDATE',
        [userId]
      );

      if (users.length === 0) {
        throw new NotFoundError('User not found');
      }

      const result = await applyStatusForLockedUser({
        connection,
        user: users[0],
        newStatus,
        now,
        actionBy
      });

      if (ACHIEVEMENTS_ASYNC) {
        await enqueueEvaluation(connection, {
          userId: result.user.id,
          newStatus,
          now
        });
      }

      return result;
    });

    await emitImmediateStatusSideEffects({
      txResult,
      now,
      audit: {
        actorType: 'USER',
        actorUserId: txResult.user.id,
        actorName: txResult.user.name,
        operation: 'STATUS_CHANGE',
        detail: `${txResult.previousStatus} -> ${newStatus}`
      }
    });

    if (!ACHIEVEMENTS_ASYNC) {
      await runAchievementSideEffectsInline({ txResult, newStatus, now });
    }

    return {
      success: true,
      is_last_person: txResult.isLastPerson
    };
  };

  const updateStatusByStudentId = async ({ studentId, now: requestedAt = new Date() }) => {
    const now = truncateToSecond(requestedAt);
    const normalizedStudentId = normalizeStudentId(studentId);
    if (normalizedStudentId === '') {
      throw new ValidationError('Invalid student_id');
    }

    const linkingState = studentIdLinkingMode ? studentIdLinkingMode.getState(now) : null;
    if (linkingState) {
      const txResult = await withTransaction(pool, async (connection) => {
        const [targetUsers] = await connection.query(
          'SELECT * FROM users WHERE id = ? AND is_active = TRUE FOR UPDATE',
          [linkingState.userId]
        );
        if (targetUsers.length === 0) {
          throw new NotFoundError('Linking target user not found');
        }

        const [duplicateUsers] = await connection.query(
          'SELECT id FROM users WHERE student_id = ? AND id != ? LIMIT 1 FOR UPDATE',
          [normalizedStudentId, linkingState.userId]
        );
        if (duplicateUsers.length > 0) {
          throw new ConflictError('既に登録済みのカードです');
        }

        await connection.query(
          'UPDATE users SET student_id = ? WHERE id = ?',
          [normalizedStudentId, linkingState.userId]
        );

        const user = {
          ...targetUsers[0],
          student_id: normalizedStudentId
        };

        const result = await applyStatusForLockedUser({
          connection,
          user,
          newStatus: 'IN',
          now,
          actionBy: 'DEVICE',
          allowSameStatus: true
        });

        if (ACHIEVEMENTS_ASYNC) {
          await enqueueEvaluation(connection, {
            userId: result.user.id,
            newStatus: 'IN',
            now
          });
        }

        return result;
      });

      if (studentIdLinkingMode) {
        studentIdLinkingMode.cancel();
      }

      await writeAuditLog({
        actorType: 'ADMIN',
        actorName: 'MASTER_ADMIN',
        operation: 'ADMIN_LINK_STUDENT_ID',
        targetUserId: txResult.user.id,
        detail: `student_id=${normalizedStudentId}`,
        at: now
      });

      await emitImmediateStatusSideEffects({
        txResult,
        newStatus: 'IN',
        now,
        audit: {
          actorType: 'SYSTEM',
          actorName: 'STUDENT_ID_READER',
          operation: 'STATUS_CHANGE',
          detail: `${txResult.previousStatus} -> IN (student_id=${normalizedStudentId}, linking_mode=true)`
        }
      });

      if (!ACHIEVEMENTS_ASYNC) {
        await runAchievementSideEffectsInline({ txResult, newStatus: 'IN', now });
      }

      sseHub.broadcastSseEvent('student_id_linked', {
        user_id: txResult.user.id,
        user_name: txResult.user.name,
        timestamp: now.toISOString()
      });

      return {
        success: true,
        mode: 'linking',
        user_id: txResult.user.id,
        new_status: 'IN'
      };
    }

    const txResult = await withTransaction(pool, async (connection) => {
      const [users] = await connection.query(
        'SELECT * FROM users WHERE student_id = ? AND is_active = TRUE FOR UPDATE',
        [normalizedStudentId]
      );

      if (users.length === 0) {
        throw new NotFoundError('User not found for provided student_id');
      }

      const user = users[0];
      const newStatus = user.current_status === 'IN' ? 'OUT' : 'IN';
      const statusResult = await applyStatusForLockedUser({
        connection,
        user,
        newStatus,
        now,
        actionBy: 'DEVICE'
      });

      if (ACHIEVEMENTS_ASYNC) {
        await enqueueEvaluation(connection, {
          userId: user.id,
          newStatus,
          now
        });
      }

      return {
        ...statusResult,
        newStatus
      };
    });

    await emitImmediateStatusSideEffects({
      txResult,
      newStatus: txResult.newStatus,
      now,
      audit: {
        actorType: 'SYSTEM',
        actorName: 'STUDENT_ID_READER',
        operation: 'STATUS_CHANGE',
        detail: `${txResult.previousStatus} -> ${txResult.newStatus} (student_id=${normalizedStudentId})`
      }
    });

    if (!ACHIEVEMENTS_ASYNC) {
      await runAchievementSideEffectsInline({ txResult, newStatus: txResult.newStatus, now });
    }

    return {
      success: true,
      mode: 'toggle',
      user_id: txResult.user.id,
      previous_status: txResult.previousStatus,
      new_status: txResult.newStatus,
      is_last_person: txResult.isLastPerson
    };
  };

  const reportUnknownStudentIdAccess = async ({ studentId, now = new Date() }) => {
    await writeAuditLog({
      actorType: 'SYSTEM',
      actorName: 'STUDENT_ID_READER',
      operation: 'UNKNOWN_STUDENT_ID_SCAN',
      detail: `student_id=${studentId}`,
      at: now
    });
  };

  const wrappedUpdateStatusByStudentId = async ({ studentId, now = new Date() }) => {
    try {
      return await updateStatusByStudentId({ studentId, now });
    } catch (err) {
      if (err instanceof NotFoundError) {
        await reportUnknownStudentIdAccess({ studentId: normalizeStudentId(studentId), now });
      }
      throw err;
    }
  };

  return {
    updateStatus,
    updateStatusByStudentId: wrappedUpdateStatusByStudentId
  };
};

module.exports = { createStatusService };