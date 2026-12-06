const { createSecretGuard } = require('../lib/secretCheck');

// 管理画面の API は、ヘッダー X-Admin-Token が ADMIN_PASSWORD と同じときだけ通す。
// ADMIN_PASSWORD が空なら、管理画面は使えない（403）。失敗が続くと 429（lib/secretCheck.js）。
const adminAuth = createSecretGuard({
  label: 'ADMIN_PASSWORD',
  getExpected: () => process.env.ADMIN_PASSWORD,
  readGiven: (req) => req.headers['x-admin-token']
});

module.exports = { adminAuth };
