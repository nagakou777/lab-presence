const { createSecretGuard } = require('../lib/secretCheck');

// カードリーダーからの打刻（POST /api/status/by-card）は、ヘッダー X-Reader-Token が
// CARD_READER_TOKEN と同じときだけ通す。CARD_READER_TOKEN が空なら、この API は使えない（403）。
const readerAuth = createSecretGuard({
  label: 'CARD_READER_TOKEN',
  getExpected: () => process.env.CARD_READER_TOKEN,
  readGiven: (req) => req.headers['x-reader-token']
});

module.exports = { readerAuth };
