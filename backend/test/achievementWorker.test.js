const test = require('node:test');
const assert = require('node:assert/strict');

const { claimNextJob, runAchievementJob } = require('../jobs/achievementWorker');

const createLockingConnection = (shared) => {
  const calls = [];
  return {
    calls,
    beginTransaction: async () => { calls.push('begin'); },
    commit: async () => { calls.push('commit'); },
    rollback: async () => { calls.push('rollback'); },
    release: () => { calls.push('release'); },
    query: async (sql, params) => {
      calls.push({ sql, params });

      if (sql.includes('GET_LOCK(')) {
        if (shared.locked) {
          await new Promise((resolve) => shared.waiters.push(resolve));
        }
        shared.locked = true;
        return [[{ acquired: 1 }]];
      }

      if (sql.includes('RELEASE_LOCK(')) {
        shared.locked = false;
        const next = shared.waiters.shift();
        if (next) {
          next();
        }
        return [[{ released: 1 }]];
      }

      if (sql.includes('SELECT *') && sql.includes('FROM achievement_jobs') && sql.includes('FOR UPDATE SKIP LOCKED')) {
        const nextJob = shared.jobs.find((job) => job.status === 'QUEUED');
        return nextJob ? [[{ ...nextJob }]] : [[]];
      }

      if (sql.includes("SET status = 'PROCESSING'")) {
        const [id] = params;
        const job = shared.jobs.find((item) => item.id === id);
        if (job) {
          job.status = 'PROCESSING';
          job.attempts += 1;
        }
        return [[{ affectedRows: 1 }]];
      }

      if (sql.includes("SET status = 'COMPLETED'")) {
        const [id] = params;
        const job = shared.jobs.find((item) => item.id === id);
        if (job) {
          job.status = 'COMPLETED';
        }
        return [[{ affectedRows: 1 }]];
      }

      if (sql.includes('SELECT') || sql.includes('INSERT') || sql.includes('UPDATE')) {
        return [[{ affectedRows: 1 }]];
      }

      return [[{ affectedRows: 1 }]];
    }
  };
};

function createMockConnection(shared) {
  const calls = [];
  return {
    calls,
    beginTransaction: async () => {
      calls.push('begin');
    },
    commit: async () => {
      calls.push('commit');
    },
    rollback: async () => {
      calls.push('rollback');
    },
    query: async (sql, params) => {
      calls.push({ sql, params });

      if (sql.includes('SELECT *') && sql.includes('FROM achievement_jobs') && sql.includes('FOR UPDATE SKIP LOCKED')) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        const nextJob = shared.jobs.find((job) => job.status === 'QUEUED' && !shared.lockedIds.has(job.id));
        if (!nextJob) {
          return [[]];
        }
        shared.lockedIds.add(nextJob.id);
        return [[{ ...nextJob }]];
      }

      if (sql.includes('UPDATE achievement_jobs') && sql.includes("SET status = 'PROCESSING'")) {
        const [id] = params;
        const job = shared.jobs.find((item) => item.id === id);
        if (job) {
          job.status = 'PROCESSING';
          job.attempts += 1;
        }
        return [[{ affectedRows: 1 }]];
      }

      return [[{ affectedRows: 1 }]];
    }
  };
}

test('achievementWorker.claimNextJob: concurrent claims receive distinct jobs', async () => {
  const shared = {
    lockedIds: new Set(),
    jobs: [
      { id: 1, status: 'QUEUED', attempts: 0 },
      { id: 2, status: 'QUEUED', attempts: 0 }
    ]
  };

  const connectionA = createMockConnection(shared);
  const connectionB = createMockConnection(shared);

  const [jobA, jobB] = await Promise.all([
    claimNextJob(connectionA),
    claimNextJob(connectionB)
  ]);

  assert.ok(jobA);
  assert.ok(jobB);
  assert.notEqual(jobA.id, jobB.id);
  assert.deepEqual(new Set([jobA.id, jobB.id]), new Set([1, 2]));
  assert.equal(shared.jobs.filter((job) => job.status === 'PROCESSING').length, 2);
});

test('achievementWorker.runAchievementJob: same-user jobs are processed in lock order', async () => {
  const shared = {
    locked: false,
    waiters: [],
    jobs: [
      { id: 1, status: 'PROCESSING', attempts: 1, user_id: 7, new_status: 'IN', payload: JSON.stringify({ at: '2026-05-14T00:00:01.000Z', newStatus: 'IN' }) },
      { id: 2, status: 'PROCESSING', attempts: 1, user_id: 7, new_status: 'OUT', payload: JSON.stringify({ at: '2026-05-14T00:00:02.000Z', newStatus: 'OUT' }) }
    ],
    order: []
  };

  const connectionA = createLockingConnection(shared);
  const connectionB = createLockingConnection(shared);

  const result = await Promise.all([
    runAchievementJob({
      connection: connectionA,
      job: shared.jobs[0],
      writeAuditLog: async () => {},
      sseHub: { broadcastSseEvent: () => {} },
      sendWebhook: async () => {},
      buildUsersSnapshot: async () => {
        shared.order.push(1);
        return [];
      }
    }),
    runAchievementJob({
      connection: connectionB,
      job: shared.jobs[1],
      writeAuditLog: async () => {},
      sseHub: { broadcastSseEvent: () => {} },
      sendWebhook: async () => {},
      buildUsersSnapshot: async () => {
        shared.order.push(2);
        return [];
      }
    })
  ]);

  assert.equal(result.length, 2);
  assert.deepEqual(shared.order, [1, 2]);
  assert.equal(shared.jobs.every((job) => job.status === 'PROCESSING'), true);
});
