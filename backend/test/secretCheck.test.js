const test = require('node:test');
const assert = require('node:assert/strict');
const { secretMatches, createFailureLimiter, createSecretGuard } = require('../lib/secretCheck');
const { readerTimeOrNow } = require('../controllers/publicController');

test('secretMatches: 同じなら true、違う・空・未設定なら false', () => {
  assert.equal(secretMatches('abc', 'abc'), true);
  assert.equal(secretMatches('abd', 'abc'), false);
  assert.equal(secretMatches('', ''), false);
  assert.equal(secretMatches(undefined, undefined), false);
  assert.equal(secretMatches('abc', undefined), false);
});

test('失敗が続くと接続元ごとに止まり、時間がたつと戻る', () => {
  let t = 0;
  const limiter = createFailureLimiter({ windowMs: 1000, maxPerClient: 3, maxTotal: 100, now: () => t });
  for (let i = 0; i < 3; i += 1) limiter.recordFailure('a');
  assert.equal(limiter.isBlocked('a'), true);
  assert.equal(limiter.isBlocked('b'), false);
  t = 2000;
  assert.equal(limiter.isBlocked('a'), false);
});

const runGuard = (guard, { headers = {}, ip = '1.2.3.4' } = {}) => new Promise((resolve) => {
  guard({ headers, ip }, {}, (err) => resolve(err ? err.statusCode : 200));
});

test('合言葉の守り：未設定なら 403、正しければ通る、間違いが続くと 429', async () => {
  let expected = '';
  const guard = createSecretGuard({
    label: 'X',
    getExpected: () => expected,
    readGiven: (req) => req.headers.token,
    limiter: createFailureLimiter({ maxPerClient: 2 })
  });
  assert.equal(await runGuard(guard, { headers: { token: '' } }), 403);
  expected = 'secret';
  assert.equal(await runGuard(guard, { headers: { token: 'secret' } }), 200);
  assert.equal(await runGuard(guard, { headers: { token: 'x' } }), 403);
  assert.equal(await runGuard(guard, { headers: { token: 'y' } }), 403);
  assert.equal(await runGuard(guard, { headers: { token: 'secret' } }), 429);
  assert.equal(await runGuard(guard, { headers: { token: 'secret' }, ip: '5.6.7.8' }), 200);
});

test('リーダーの時刻：5分より外れていればサーバーの時刻を使う', () => {
  const now = new Date('2026-12-06T10:00:00Z');
  const sec = Math.floor(now.getTime() / 1000);
  assert.equal(readerTimeOrNow(sec - 60, now).getTime(), (sec - 60) * 1000);
  assert.equal(readerTimeOrNow(sec - 3600, now), now);
  assert.equal(readerTimeOrNow(undefined, now), now);
});
