const test = require('node:test');
const assert = require('node:assert/strict');

const { createStatusService } = require('../services/statusService');
const { ValidationError, NotFoundError } = require('../errors/AppError');

const createConnectionMock = (handlers) => {
  const calls = [];
  const connection = {
    beginTransaction: async () => { calls.push('begin'); },
    commit: async () => { calls.push('commit'); },
    rollback: async () => { calls.push('rollback'); },
    release: () => { calls.push('release'); },
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('GET_LOCK(')) {
        return [[{ acquired: 1 }]];
      }
      if (sql.includes('RELEASE_LOCK(')) {
        return [[{ released: 1 }]];
      }
      return handlers(sql, params);
    }
  };
  return { connection, calls };
};

test('statusService.updateStatus: invalid status throws ValidationError', async () => {
  const service = createStatusService({
    pool: { getConnection: async () => { throw new Error('should not connect'); } },
    statusValues: new Set(['IN', 'AWAY', 'DARKROOM', 'OUT']),
    evaluateAndUnlockAchievements: async () => [],
    evaluateWeatherDependentAchievements: async () => [],
    evaluateRelativeAchievements: async () => [],
    writeAuditLog: async () => {},
    sseHub: { broadcastSseEvent: () => {} },
    sendWebhook: async () => {},
    buildUsersSnapshot: async () => []
  });

  await assert.rejects(
    service.updateStatus({ userId: 1, newStatus: 'INVALID', now: new Date() }),
    (err) => err instanceof ValidationError && err.code === 'VALIDATION_ERROR'
  );
});

test('statusService.updateStatus: user not found rolls back transaction', async () => {
  const { connection, calls } = createConnectionMock(async (sql) => {
    if (sql.includes('SELECT * FROM users WHERE id = ?')) {
      return [[]];
    }
    return [[]];
  });

  let auditCalled = false;
  const service = createStatusService({
    pool: { getConnection: async () => connection },
    statusValues: new Set(['IN', 'AWAY', 'DARKROOM', 'OUT']),
    evaluateAndUnlockAchievements: async () => [],
    evaluateWeatherDependentAchievements: async () => [],
    evaluateRelativeAchievements: async () => [],
    writeAuditLog: async () => { auditCalled = true; },
    sseHub: { broadcastSseEvent: () => {} },
    sendWebhook: async () => {},
    buildUsersSnapshot: async () => []
  });

  await assert.rejects(
    service.updateStatus({ userId: 1, newStatus: 'IN', now: new Date() }),
    (err) => err instanceof NotFoundError
  );

  assert.equal(auditCalled, false);
  assert.deepEqual(
    calls.filter((x) => typeof x === 'string'),
    ['begin', 'rollback', 'release']
  );
});

test('statusService.updateStatus: success commits and emits side effects', async () => {
  const now = new Date('2026-04-01T00:00:00.000Z');
  const user = { id: 1, name: 'alice', current_status: 'IN' };

  const { connection, calls } = createConnectionMock(async (sql) => {
    if (sql.includes('SELECT * FROM users WHERE id = ?')) {
      return [[user]];
    }
    if (sql.includes('SELECT COUNT(*) AS count')) {
      return [[{ count: 0 }]];
    }
    return [[{ affectedRows: 1 }]];
  });

  const sseEvents = [];
  let auditCount = 0;
  let webhookCalled = false;
  const service = createStatusService({
    pool: { getConnection: async () => connection },
    statusValues: new Set(['IN', 'AWAY', 'DARKROOM', 'OUT']),
    evaluateAndUnlockAchievements: async () => [{ code: 'TEST_BADGE', name: 'test', description: 'desc', is_badge: true }],
    evaluateWeatherDependentAchievements: async () => [],
    evaluateRelativeAchievements: async () => [],
    writeAuditLog: async () => { auditCount += 1; },
    sseHub: { broadcastSseEvent: (eventName) => sseEvents.push(eventName) },
    sendWebhook: async () => { webhookCalled = true; },
    buildUsersSnapshot: async () => [{ id: 1 }],
    achievementRegistry: {
      evaluateAll: async () => [{ code: 'TEST_BADGE', name: 'test', description: 'desc', is_badge: true }]
    }
  });

  const result = await service.updateStatus({ userId: 1, newStatus: 'OUT', now });

  assert.equal(result.success, true);
  assert.equal(result.is_last_person, true);
  assert.equal(result.unlocked_achievements, undefined);
  assert.equal(auditCount, 2);
  assert.ok(sseEvents.includes('status_changed'));
  assert.ok(calls.some((x) => typeof x === 'object' && x.sql.includes('GET_LOCK(')));
  assert.deepEqual(
    calls.filter((x) => typeof x === 'string'),
    ['begin', 'commit', 'release', 'begin', 'commit', 'release']
  );

  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(webhookCalled, true);
  assert.ok(sseEvents.includes('achievement_unlocked'));
});

test('statusService.updateStatusByStudentId: toggles status and emits side effects', async () => {
  const now = new Date('2026-04-01T00:00:00.000Z');
  const user = { id: 2, name: 'bob', current_status: 'IN', student_id: '24A1234' };

  const { connection, calls } = createConnectionMock(async (sql) => {
    if (sql.includes('SELECT * FROM users WHERE student_id = ?')) {
      return [[user]];
    }
    if (sql.includes('SELECT COUNT(*) AS count')) {
      return [[{ count: 0 }]];
    }
    return [[{ affectedRows: 1 }]];
  });

  const auditEntries = [];
  const sseEvents = [];
  const service = createStatusService({
    pool: { getConnection: async () => connection },
    statusValues: new Set(['IN', 'AWAY', 'DARKROOM', 'OUT']),
    evaluateAndUnlockAchievements: async () => [],
    evaluateWeatherDependentAchievements: async () => [],
    evaluateRelativeAchievements: async () => [],
    writeAuditLog: async (entry) => { auditEntries.push(entry); },
    sseHub: { broadcastSseEvent: (eventName) => sseEvents.push(eventName) },
    sendWebhook: async () => {},
    buildUsersSnapshot: async () => [{ id: 2 }]
  });

  const result = await service.updateStatusByStudentId({ studentId: '24A1234', now });

  assert.equal(result.success, true);
  assert.equal(result.mode, 'toggle');
  assert.equal(result.user_id, 2);
  assert.equal(result.previous_status, 'IN');
  assert.equal(result.new_status, 'OUT');
  assert.equal(auditEntries.length, 1);
  assert.equal(auditEntries[0].actorType, 'SYSTEM');
  assert.ok(sseEvents.includes('status_changed'));
  assert.deepEqual(
    calls.filter((x) => typeof x === 'string'),
    ['begin', 'commit', 'release', 'begin', 'commit', 'release']
  );
});

test('statusService.updateStatusByStudentId: unknown student_id writes audit and returns not found', async () => {
  const now = new Date('2026-04-01T00:00:00.000Z');

  const { connection } = createConnectionMock(async (sql) => {
    if (sql.includes('SELECT * FROM users WHERE student_id = ?')) {
      return [[]];
    }
    return [[{ affectedRows: 1 }]];
  });

  const auditEntries = [];
  const service = createStatusService({
    pool: { getConnection: async () => connection },
    statusValues: new Set(['IN', 'AWAY', 'DARKROOM', 'OUT']),
    evaluateAndUnlockAchievements: async () => [],
    evaluateWeatherDependentAchievements: async () => [],
    evaluateRelativeAchievements: async () => [],
    writeAuditLog: async (entry) => { auditEntries.push(entry); },
    sseHub: { broadcastSseEvent: () => {} },
    sendWebhook: async () => {},
    buildUsersSnapshot: async () => []
  });

  await assert.rejects(
    service.updateStatusByStudentId({ studentId: 'UNKNOWN', now }),
    (err) => err instanceof NotFoundError
  );

  assert.equal(auditEntries.length, 1);
  assert.equal(auditEntries[0].operation, 'UNKNOWN_STUDENT_ID_SCAN');
});

test('statusService.updateStatusByStudentId: linking mode assigns student_id and enters IN', async () => {
  const now = new Date('2026-04-01T00:00:00.000Z');
  const user = { id: 3, name: 'carol', current_status: 'OUT', student_id: null };
  let linkingCanceled = false;

  const { connection } = createConnectionMock(async (sql) => {
    if (sql.includes('SELECT * FROM users WHERE id = ? AND is_active = TRUE')) {
      return [[user]];
    }
    if (sql.includes('SELECT id FROM users WHERE student_id = ?')) {
      return [[]];
    }
    return [[{ affectedRows: 1 }]];
  });

  const sseEvents = [];
  const service = createStatusService({
    pool: { getConnection: async () => connection },
    statusValues: new Set(['IN', 'AWAY', 'DARKROOM', 'OUT']),
    evaluateAndUnlockAchievements: async () => [],
    evaluateWeatherDependentAchievements: async () => [],
    evaluateRelativeAchievements: async () => [],
    writeAuditLog: async () => {},
    sseHub: { broadcastSseEvent: (eventName) => sseEvents.push(eventName) },
    sendWebhook: async () => {},
    buildUsersSnapshot: async () => [{ id: 3 }],
    studentIdLinkingMode: {
      getState: () => ({ userId: 3 }),
      cancel: () => { linkingCanceled = true; return true; }
    }
  });

  const result = await service.updateStatusByStudentId({ studentId: '24A7777', now });

  assert.equal(result.success, true);
  assert.equal(result.mode, 'linking');
  assert.equal(result.user_id, 3);
  assert.equal(result.new_status, 'IN');
  assert.equal(linkingCanceled, true);
  assert.ok(sseEvents.includes('status_changed'));
  assert.ok(sseEvents.includes('student_id_linked'));
});