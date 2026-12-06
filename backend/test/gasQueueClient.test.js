const test = require('node:test');
const assert = require('node:assert/strict');

const { createGasQueueClient } = require('../services/gasQueueClient');

test('gasQueueClient.fetchQueue sends FETCH_QUEUE payload and returns queue data', async () => {
  const calls = [];
  const client = createGasQueueClient({
    gasWebhookUrl: 'https://example.com/gas',
    requestJson: async (request) => {
      calls.push(request);
      return {
        ok: true,
        queue: [{ request_id: 'req-1', user_id: 1 }]
      };
    }
  });

  const queue = await client.fetchQueue();

  assert.deepEqual(queue, [{ request_id: 'req-1', user_id: 1 }]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    url: 'https://example.com/gas',
    payload: { action: 'FETCH_QUEUE' },
    timeoutMs: 10000
  });
});

test('gasQueueClient.markProcessed sends processed_request_ids payload', async () => {
  const calls = [];
  const client = createGasQueueClient({
    gasWebhookUrl: 'https://example.com/gas',
    requestJson: async (request) => {
      calls.push(request);
      return { ok: true };
    }
  });

  await client.markProcessed(['req-1', 'req-2']);

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    url: 'https://example.com/gas',
    payload: {
      action: 'MARK_PROCESSED',
      processed_request_ids: ['req-1', 'req-2']
    },
    timeoutMs: 10000
  });
});

test('gasQueueClient.markProcessed skips empty request lists', async () => {
  let called = false;
  const client = createGasQueueClient({
    gasWebhookUrl: 'https://example.com/gas',
    requestJson: async () => {
      called = true;
      return { ok: true };
    }
  });

  await client.markProcessed([]);

  assert.equal(called, false);
});