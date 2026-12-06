const test = require('node:test');
const assert = require('node:assert/strict');

const { createAdminService } = require('../services/adminService');
const { NotFoundError } = require('../errors/AppError');

const createConnectionMock = (handlers) => {
  const calls = [];
  const connection = {
    beginTransaction: async () => { calls.push('begin'); },
    commit: async () => { calls.push('commit'); },
    rollback: async () => { calls.push('rollback'); },
    release: () => { calls.push('release'); },
    query: async (sql, params) => {
      calls.push({ sql, params });
      return handlers(sql, params);
    }
  };
  return { connection, calls };
};

test('adminService.invalidateStatusLog: missing log rolls back and does not emit side effects', async () => {
  const { connection, calls } = createConnectionMock(async (sql) => {
    if (sql.includes('FROM status_logs sl')) {
      return [[]];
    }
    return [[{ affectedRows: 0 }]];
  });

  let auditCalled = false;
  const sseEvents = [];
  const service = createAdminService({
    pool: { getConnection: async () => connection },
    upsertMonthlySummaryAutoDays: async () => {},
    writeAuditLog: async () => { auditCalled = true; },
    sseHub: { broadcastSseEvent: (name) => sseEvents.push(name) }
  });

  await assert.rejects(
    service.invalidateStatusLog({ logId: 999, now: new Date('2026-04-01T00:00:00.000Z') }),
    (err) => err instanceof NotFoundError
  );

  assert.equal(auditCalled, false);
  assert.deepEqual(sseEvents, []);
  assert.deepEqual(
    calls.filter((x) => typeof x === 'string'),
    ['begin', 'rollback', 'release']
  );
});

test('adminService.invalidateStatusLog: success commits and emits audit/SSE', async () => {
  const now = new Date('2026-04-01T00:00:00.000Z');
  const log = {
    id: 10,
    user_id: 1,
    status: 'IN',
    action_by: 'USER',
    created_at: '2026-03-31T00:00:00.000Z',
    name: 'alice'
  };

  const { connection, calls } = createConnectionMock(async (sql) => {
    if (sql.includes('FROM status_logs sl')) {
      return [[log]];
    }
    if (sql.startsWith('UPDATE status_logs SET deleted_at')) {
      return [{ affectedRows: 1 }];
    }
    return [[{ affectedRows: 1 }]];
  });

  let auditCount = 0;
  const sseEvents = [];
  const service = createAdminService({
    pool: { getConnection: async () => connection },
    upsertMonthlySummaryAutoDays: async () => {},
    writeAuditLog: async () => { auditCount += 1; },
    sseHub: { broadcastSseEvent: (name) => sseEvents.push(name) }
  });

  const result = await service.invalidateStatusLog({ logId: 10, now });

  assert.equal(result.success, true);
  assert.equal(result.invalidated_log_id, 10);
  assert.equal(result.user_id, 1);
  assert.equal(auditCount, 1);
  assert.ok(sseEvents.includes('stats_changed'));
  assert.deepEqual(
    calls.filter((x) => typeof x === 'string'),
    ['begin', 'commit', 'release']
  );
});

test('adminService.startLinkingMode: starts linking state and emits SSE', async () => {
  process.env.CARD_READER_TOKEN = 'test-token'; // 紐づけはカードリーダーの設定があるときだけ
  const now = new Date('2026-04-01T00:00:00.000Z');
  const sseEvents = [];
  let auditCount = 0;
  let startedUserId = null;

  const service = createAdminService({
    pool: {
      query: async (sql) => {
        if (sql.includes('SELECT id, name FROM users')) {
          return [[{ id: 1, name: 'alice' }]];
        }
        return [[{ affectedRows: 1 }]];
      }
    },
    upsertMonthlySummaryAutoDays: async () => {},
    writeAuditLog: async () => { auditCount += 1; },
    sseHub: { broadcastSseEvent: (name) => sseEvents.push(name) },
    studentIdLinkingMode: {
      start: ({ userId }) => {
        startedUserId = userId;
        return {
          user_id: userId,
          started_at: now.toISOString(),
          expires_at: new Date(now.getTime() + 60000).toISOString(),
          timeout_seconds: 60
        };
      }
    }
  });

  const result = await service.startLinkingMode({ userId: 1, now });

  assert.equal(result.success, true);
  assert.equal(result.user_id, 1);
  assert.equal(startedUserId, 1);
  assert.equal(auditCount, 1);
  assert.ok(sseEvents.includes('linking_mode_changed'));
});

test('adminService.cancelLinkingMode: returns canceled=false when no pending state', async () => {
  const service = createAdminService({
    pool: { query: async () => [[{ affectedRows: 1 }]] },
    upsertMonthlySummaryAutoDays: async () => {},
    writeAuditLog: async () => {},
    sseHub: { broadcastSseEvent: () => {} },
    studentIdLinkingMode: {
      cancel: () => false
    }
  });

  const result = await service.cancelLinkingMode({ now: new Date('2026-04-01T00:00:00.000Z') });
  assert.equal(result.success, true);
  assert.equal(result.canceled, false);
});