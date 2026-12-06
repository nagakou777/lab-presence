const test = require('node:test');
const assert = require('node:assert/strict');
const { startRemoteCheckoutSyncLoop } = require('../jobs/scheduler');
const { isWebhookConfigured } = require('../services/webhook');

test('WEBHOOK_URL が空なら送らない', () => {
  assert.equal(isWebhookConfigured({}), false);
  assert.equal(isWebhookConfigured({ WEBHOOK_URL: '' }), false);
  assert.equal(isWebhookConfigured({ WEBHOOK_URL: 'https://example.com/hook' }), true);
});

test('遠隔の退出も Webhook も無ければ、数分おきのループは DB にも触らない', async () => {
  let queried = false;
  const pool = { query: async () => { queried = true; return [[{ present_count: 0 }]]; } };
  const stop = startRemoteCheckoutSyncLoop({
    pool,
    remoteCheckoutSync: null,
    buildUsersSnapshot: async () => { throw new Error('should not run'); },
    sendWebhook: null
  });
  await new Promise((r) => setTimeout(r, 20));
  stop();
  assert.equal(queried, false);
});

const { getIntegrations } = require('../config/integrations');
const lab = (lat, lon) => ({ weather: { lat, lon } });

test('連携の判定：空なら全部 off、設定したものだけ on', () => {
  assert.deepEqual(getIntegrations({}, lab(null, null)), {
    cardReader: false, webhook: false, remoteCheckout: false, lastPersonQr: false, weather: false
  });
  const on = getIntegrations({
    CARD_READER_TOKEN: 't', WEBHOOK_URL: 'u', REMOTE_CHECKOUT_URL: 'r', LAST_PERSON_QR_URL: 'q', OPENWEATHER_API_KEY: 'k'
  }, lab(35, 139));
  assert.deepEqual(Object.values(on), [true, true, true, true, true]);
  assert.equal(getIntegrations({ OPENWEATHER_API_KEY: 'k' }, lab(35, null)).weather, false);
  assert.equal(getIntegrations({ CARD_READER_TOKEN: '  ' }, lab(null, null)).cardReader, false);
  // 別名
  assert.equal(getIntegrations({ DOOR_CHECK_URL: 'd' }, lab(null, null)).remoteCheckout, true);
});
