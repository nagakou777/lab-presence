const test = require('node:test');
const assert = require('node:assert/strict');

const { withTransaction } = require('../db/transaction');

test('withTransaction: success commits and releases connection', async () => {
  const calls = [];
  const connection = {
    beginTransaction: async () => { calls.push('begin'); },
    commit: async () => { calls.push('commit'); },
    rollback: async () => { calls.push('rollback'); },
    release: () => { calls.push('release'); }
  };

  const pool = {
    getConnection: async () => connection
  };

  const result = await withTransaction(pool, async () => {
    calls.push('callback');
    return 42;
  });

  assert.equal(result, 42);
  assert.deepEqual(calls, ['begin', 'callback', 'commit', 'release']);
});

test('withTransaction: callback error rolls back and releases connection', async () => {
  const calls = [];
  const connection = {
    beginTransaction: async () => { calls.push('begin'); },
    commit: async () => { calls.push('commit'); },
    rollback: async () => { calls.push('rollback'); },
    release: () => { calls.push('release'); }
  };

  const pool = {
    getConnection: async () => connection
  };

  await assert.rejects(
    withTransaction(pool, async () => {
      calls.push('callback');
      throw new Error('boom');
    }),
    /boom/
  );

  assert.deepEqual(calls, ['begin', 'callback', 'rollback', 'release']);
});