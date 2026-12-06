const test = require('node:test');
const assert = require('node:assert/strict');

const { createStatusService } = require('../services/statusService');
const { claimNextJob, runAchievementJob, markJobCompleted } = require('../jobs/achievementWorker');

const waitFor = async (predicate, timeoutMs = 500, intervalMs = 10) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return false;
};

const createSharedState = () => ({
  jobs: [],
  user: { id: 1, name: 'alice', current_status: 'IN' },
  auditEntries: [],
  sseEvents: [],
  webhookCalls: [],
  unlockedAchievements: []
});

const createStatusConnection = (shared, calls) => ({
  beginTransaction: async () => { calls.push('begin'); },
  commit: async () => { calls.push('commit'); },
  rollback: async () => { calls.push('rollback'); },
  release: () => { calls.push('release'); },
  query: async (sql, params) => {
    calls.push({ sql, params });

    if (sql.includes('SELECT * FROM users WHERE id = ? AND is_active = TRUE FOR UPDATE')) {
      return [[shared.user]];
    }

    if (sql.includes('UPDATE users SET current_status = ?')) {
      shared.user.current_status = params[0];
      return [[{ affectedRows: 1 }]];
    }

    if (sql.includes('INSERT INTO status_logs')) {
      return [[{ affectedRows: 1 }]];
    }

    if (sql.includes('SELECT COUNT(*) AS count')) {
      return [[{ count: 0 }]];
    }

    if (sql.includes('INSERT INTO achievement_jobs')) {
      const [userId, newStatus, payload] = params;
      const nextJob = {
        id: shared.jobs.length + 1,
        user_id: userId,
        new_status: newStatus,
        payload,
        status: 'QUEUED',
        attempts: 0,
        next_run: new Date(),
        created_at: new Date(),
        updated_at: new Date()
      };
      shared.jobs.push(nextJob);
      return [[{ affectedRows: 1, insertId: nextJob.id }]];
    }

    return [[{ affectedRows: 1 }]];
  }
});

const createFailingEnqueueStatusConnection = (shared, calls) => ({
  beginTransaction: async () => {
    calls.push('begin');
    shared._snapshot = {
      userStatus: shared.user.current_status,
      jobsLength: shared.jobs.length
    };
  },
  commit: async () => { calls.push('commit'); },
  rollback: async () => {
    calls.push('rollback');
    if (shared._snapshot) {
      shared.user.current_status = shared._snapshot.userStatus;
      shared.jobs.length = shared._snapshot.jobsLength;
    }
  },
  release: () => { calls.push('release'); },
  query: async (sql, params) => {
    calls.push({ sql, params });

    if (sql.includes('SELECT * FROM users WHERE id = ? AND is_active = TRUE FOR UPDATE')) {
      return [[shared.user]];
    }

    if (sql.includes('UPDATE users SET current_status = ?')) {
      shared.user.current_status = params[0];
      return [[{ affectedRows: 1 }]];
    }

    if (sql.includes('INSERT INTO status_logs')) {
      return [[{ affectedRows: 1 }]];
    }

    if (sql.includes('INSERT INTO achievement_jobs')) {
      throw new Error('enqueue failed');
    }

    return [[{ affectedRows: 1 }]];
  }
});

const createWorkerConnection = (shared) => {
  const calls = [];
  return {
    calls,
    beginTransaction: async () => { calls.push('begin'); },
    commit: async () => { calls.push('commit'); },
    rollback: async () => { calls.push('rollback'); },
    release: () => { calls.push('release'); },
    query: async (sql, params) => {
      calls.push({ sql, params });

      if (sql.includes('SELECT *') && sql.includes('FROM achievement_jobs') && sql.includes('FOR UPDATE SKIP LOCKED')) {
        const job = shared.jobs.find((item) => item.status === 'QUEUED');
        return job ? [[{ ...job }]] : [[]];
      }

      if (sql.includes('GET_LOCK(')) {
        return [[{ acquired: 1 }]];
      }

      if (sql.includes('RELEASE_LOCK(')) {
        return [[{ released: 1 }]];
      }

      if (sql.includes("SET status = 'PROCESSING'")) {
        const [id] = params;
        const job = shared.jobs.find((item) => item.id === id);
        if (job) {
          job.status = 'PROCESSING';
          job.attempts += 1;
          job.updated_at = new Date();
        }
        return [[{ affectedRows: 1 }]];
      }

      if (sql.includes("SET status = 'COMPLETED'")) {
        const [id] = params;
        const job = shared.jobs.find((item) => item.id === id);
        if (job) {
          job.status = 'COMPLETED';
          job.updated_at = new Date();
        }
        return [[{ affectedRows: 1 }]];
      }

      if (sql.includes('SELECT COUNT(*) AS count')) {
        return [[{ count: 0 }]];
      }

      return [[{ affectedRows: 1 }]];
    }
  };
};

test('achievement pipeline: status change enqueues a job and worker processes it end-to-end', async () => {
  const shared = createSharedState();
  const serviceCalls = [];
  const workerConnection = createWorkerConnection(shared);
  const previousAsyncSetting = process.env.ACHIEVEMENTS_ASYNC;
  process.env.ACHIEVEMENTS_ASYNC = 'true';

  try {
    const service = createStatusService({
      pool: { getConnection: async () => createStatusConnection(shared, serviceCalls) },
      statusValues: new Set(['IN', 'AWAY', 'DARKROOM', 'OUT']),
      evaluateAndUnlockAchievements: async () => {
        throw new Error('sync evaluation must be disabled in async mode');
      },
      evaluateWeatherDependentAchievements: async () => [],
      evaluateRelativeAchievements: async () => [],
      writeAuditLog: async (entry) => { shared.auditEntries.push(entry); },
      sseHub: { broadcastSseEvent: (eventName) => shared.sseEvents.push(eventName) },
      sendWebhook: async (payload) => { shared.webhookCalls.push(payload); },
      buildUsersSnapshot: async () => [{ id: shared.user.id }]
    });

    const now = new Date('2026-05-13T03:00:00.000Z');
    const result = await service.updateStatus({ userId: 1, newStatus: 'OUT', now });
    assert.equal(result.success, true);

    const insertIndex = serviceCalls.findIndex((entry) => typeof entry === 'object' && entry.sql.includes('INSERT INTO achievement_jobs'));
    const commitIndex = serviceCalls.findIndex((entry) => entry === 'commit');
    assert.ok(insertIndex !== -1);
    assert.ok(commitIndex !== -1);
    assert.ok(insertIndex < commitIndex);

    const enqueued = await waitFor(() => shared.jobs.length === 1);
    assert.equal(enqueued, true);
    assert.equal(shared.jobs[0].status, 'QUEUED');

    const job = await claimNextJob(workerConnection);
    assert.ok(job);
    assert.equal(job.id, 1);
    assert.equal(shared.jobs[0].status, 'PROCESSING');

    await runAchievementJob({
      connection: workerConnection,
      job,
      registry: {
        evaluateAll: async ({ userId, newStatus, now: at }) => {
          shared.unlockedAchievements.push({ userId, newStatus, at });
          return [{ code: 'TEST_BADGE', name: 'test badge', description: 'desc', is_badge: true }];
        }
      },
      writeAuditLog: async (entry) => { shared.auditEntries.push(entry); },
      sseHub: { broadcastSseEvent: (eventName) => shared.sseEvents.push(eventName) },
      sendWebhook: async (payload) => { shared.webhookCalls.push(payload); },
      buildUsersSnapshot: async () => [{ id: shared.user.id }],
      logger: console
    });

    await markJobCompleted(workerConnection, job.id);

    assert.equal(shared.jobs[0].status, 'COMPLETED');
    assert.equal(shared.unlockedAchievements.length, 1);
    assert.equal(shared.unlockedAchievements[0].userId, 1);
    assert.equal(shared.unlockedAchievements[0].newStatus, 'OUT');
    assert.ok(shared.sseEvents.includes('status_changed'));
    assert.ok(shared.sseEvents.includes('achievement_unlocked'));
    assert.equal(shared.auditEntries.some((entry) => entry.operation === 'ACHIEVEMENT_UNLOCK'), true);
    assert.equal(shared.webhookCalls.length >= 1, true);
  } finally {
    if (previousAsyncSetting === undefined) {
      delete process.env.ACHIEVEMENTS_ASYNC;
    } else {
      process.env.ACHIEVEMENTS_ASYNC = previousAsyncSetting;
    }
  }
});

test('achievement pipeline: enqueue failure rolls back the status transaction', async () => {
  const shared = createSharedState();
  const serviceCalls = [];
  const previousAsyncSetting = process.env.ACHIEVEMENTS_ASYNC;
  process.env.ACHIEVEMENTS_ASYNC = 'true';

  try {
    const service = createStatusService({
      pool: { getConnection: async () => createFailingEnqueueStatusConnection(shared, serviceCalls) },
      statusValues: new Set(['IN', 'AWAY', 'DARKROOM', 'OUT']),
      evaluateAndUnlockAchievements: async () => {
        throw new Error('sync evaluation must be disabled in async mode');
      },
      evaluateWeatherDependentAchievements: async () => [],
      evaluateRelativeAchievements: async () => [],
      writeAuditLog: async (entry) => { shared.auditEntries.push(entry); },
      sseHub: { broadcastSseEvent: (eventName) => shared.sseEvents.push(eventName) },
      sendWebhook: async (payload) => { shared.webhookCalls.push(payload); },
      buildUsersSnapshot: async () => [{ id: shared.user.id }]
    });

    await assert.rejects(
      service.updateStatus({ userId: 1, newStatus: 'OUT', now: new Date('2026-05-13T03:00:00.000Z') }),
      /enqueue failed/
    );

    assert.equal(shared.user.current_status, 'IN');
    assert.equal(shared.jobs.length, 0);
    assert.deepEqual(
      serviceCalls.filter((entry) => typeof entry === 'string'),
      ['begin', 'rollback', 'release']
    );
  } finally {
    if (previousAsyncSetting === undefined) {
      delete process.env.ACHIEVEMENTS_ASYNC;
    } else {
      process.env.ACHIEVEMENTS_ASYNC = previousAsyncSetting;
    }
  }
});
