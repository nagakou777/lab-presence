// 合言葉（管理者のパスワード・リーダーの鍵）の照合と、失敗の回数の制限。
// - 回数・時間を変えたいときは createFailureLimiter の引数（既定は 15分に1つの接続元から10回、全体で100回）。
// - 照合は長さに関係なく一定の時間で行う（文字ごとの比較で、合っている所までの長さが分からないように）。
const crypto = require('crypto');

const sha256 = (value) => crypto.createHash('sha256').update(String(value), 'utf8').digest();

// expected が空・未設定なら常に false（設定し忘れで誰でも通る、を防ぐ）。
const secretMatches = (given, expected) => {
  if (typeof expected !== 'string' || expected.length === 0) {
    return false;
  }
  if (typeof given !== 'string' || given.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(sha256(given), sha256(expected));
};

const createFailureLimiter = ({
  windowMs = 15 * 60 * 1000,
  maxPerClient = 10,
  maxTotal = 100,
  now = () => Date.now()
} = {}) => {
  const failures = new Map(); // 接続元 → 失敗した時刻の並び
  let totalFailures = [];

  const prune = (list) => {
    const since = now() - windowMs;
    return list.filter((t) => t > since);
  };

  const isBlocked = (clientKey) => {
    totalFailures = prune(totalFailures);
    const mine = prune(failures.get(clientKey) || []);
    if (mine.length === 0) {
      failures.delete(clientKey);
    } else {
      failures.set(clientKey, mine);
    }
    return mine.length >= maxPerClient || totalFailures.length >= maxTotal;
  };

  const recordFailure = (clientKey) => {
    const mine = prune(failures.get(clientKey) || []);
    mine.push(now());
    failures.set(clientKey, mine);
    totalFailures.push(now());
  };

  const reset = (clientKey) => {
    failures.delete(clientKey);
  };

  return { isBlocked, recordFailure, reset };
};

// 合言葉で守る Express のミドルウェアを作る。
// getExpected: 正しい値を返す関数（環境変数を毎回読む）、readGiven: リクエストから入力を取り出す関数。
const createSecretGuard = ({ getExpected, readGiven, limiter = createFailureLimiter(), label }) => {
  const { ForbiddenError, TooManyRequestsError } = require('../errors/AppError');
  return (req, res, next) => {
    const expected = getExpected();
    if (!expected) {
      return next(new ForbiddenError(`${label} is not configured`));
    }
    const clientKey = req.ip || 'unknown';
    if (limiter.isBlocked(clientKey)) {
      return next(new TooManyRequestsError('Too many failed attempts. Try again later.'));
    }
    if (!secretMatches(readGiven(req), expected)) {
      limiter.recordFailure(clientKey);
      return next(new ForbiddenError('Forbidden'));
    }
    limiter.reset(clientKey);
    return next();
  };
};

module.exports = { secretMatches, createFailureLimiter, createSecretGuard };
