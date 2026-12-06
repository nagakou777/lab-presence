const test = require('node:test');
const assert = require('node:assert/strict');

const { createRemoteCheckoutSync } = require('../services/remoteCheckoutSync');
const { ConflictError } = require('../errors/AppError');

test('remoteCheckoutSync.syncRemoteCheckouts deduplicates by user and marks all request ids processed', async () => {
  const queue = [
    {
      request_id: 'old-1',
      user_id: 1,
      user_name: 'Alice',
      requested_at: '2026-04-21T01:00:00.000Z'
    },
    {
      request_id: 'new-1',
      user_id: 1,
      user_name: 'Alice',
      requested_at: '2026-04-21T02:00:00.000Z'
    },
    {
      request_id: 'user-2',
      user_id: 2,
      user_name: 'Bob',
      requested_at: '2026-04-21T01:30:00.000Z'
    }
  ];

  const updateCalls = [];
  const markProcessedCalls = [];
  const sync = createRemoteCheckoutSync({
    gasQueueClient: {
      fetchQueue: async () => queue,
      markProcessed: async (requestIds) => {
        markProcessedCalls.push(requestIds);
      }
    },
    statusService: {
      updateStatus: async ({ userId, newStatus, actionBy }) => {
        updateCalls.push({ userId, newStatus, actionBy });
        if (userId === 2) {
          throw new ConflictError('Status is already set to this value');
        }
        return { success: true };
      }
    },
    logger: {
      info: () => {},
      error: () => {}
    }
  });

  const result = await sync.syncRemoteCheckouts();

  assert.equal(result.fetchedCount, 3);
  assert.equal(result.updatedCount, 1);
  assert.deepEqual(updateCalls, [
    { userId: 2, newStatus: 'OUT', actionBy: 'GAS' },
    { userId: 1, newStatus: 'OUT', actionBy: 'GAS' }
  ]);
  assert.deepEqual(markProcessedCalls, [[ 'user-2', 'old-1', 'new-1' ]]);
  assert.deepEqual(result.processedRequestIds, ['user-2', 'old-1', 'new-1']);
});

test('remoteCheckoutSync.syncRemoteCheckouts returns early for empty queues', async () => {
  let updateCalled = false;
  let markProcessedCalled = false;
  const sync = createRemoteCheckoutSync({
    gasQueueClient: {
      fetchQueue: async () => [],
      markProcessed: async () => {
        markProcessedCalled = true;
      }
    },
    statusService: {
      updateStatus: async () => {
        updateCalled = true;
      }
    },
    logger: {
      info: () => {},
      error: () => {}
    }
  });

  const result = await sync.syncRemoteCheckouts();

  assert.deepEqual(result, {
    fetchedCount: 0,
    updatedCount: 0,
    processedRequestIds: []
  });
  assert.equal(updateCalled, false);
  assert.equal(markProcessedCalled, false);
});