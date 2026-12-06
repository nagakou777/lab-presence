const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadLabConfig, fillPlace } = require('../config/lab');
const { createGasQueueClient, remoteCheckoutUrlFromEnv } = require('../services/gasQueueClient');
const { createRemoteCheckoutSync } = require('../services/remoteCheckoutSync');

const quiet = { warn: () => {} };

test('lab.json：あれば読む、無ければ既定の値。緯度経度は前の .env の LAB_LAT・LAB_LON も読む', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-'));
  const file = path.join(dir, 'lab.json');
  fs.writeFileSync(file, JSON.stringify({ app_title: 'T', place_name: 'ゼミ室', weather: { lat: 35, lon: null } }));
  const cfg = loadLabConfig({ paths: [file], env: { LAB_LON: '139.7' }, logger: quiet });
  assert.equal(cfg.app_title, 'T');
  assert.equal(cfg.weather.lat, 35);
  assert.equal(cfg.weather.lon, 139.7);
  assert.equal(fillPlace('氷点下の中、{place}に到達', cfg), '氷点下の中、ゼミ室に到達');

  const none = loadLabConfig({ paths: [path.join(dir, 'missing.json')], env: {}, logger: quiet });
  assert.equal(none.weather.lat, null);
  assert.ok(none.app_title.length > 0);
});

test('見本の lab.example.json が読める', () => {
  const cfg = loadLabConfig({ paths: [path.resolve(__dirname, '../../config/lab.example.json')], env: {}, logger: quiet });
  assert.ok(cfg.app_title);
  assert.equal(cfg.weather.lat, null);
});

test('遠隔の退出：URL が空なら外に問い合わせない。新しい名前を先に読む', async () => {
  let called = false;
  const client = createGasQueueClient({ gasWebhookUrl: '', requestJson: async () => { called = true; return { ok: true, queue: [] }; } });
  const sync = createRemoteCheckoutSync({ gasQueueClient: client, statusService: {} });
  const result = await sync.syncRemoteCheckouts();
  assert.equal(result.fetchedCount, 0);
  assert.equal(called, false);
  assert.equal(remoteCheckoutUrlFromEnv({ REMOTE_CHECKOUT_URL: 'a', GAS_WEBHOOK_URL: 'b' }), 'a');
  assert.equal(remoteCheckoutUrlFromEnv({ DOOR_CHECK_URL: 'c' }), 'c');
});

test('遠隔の退出：合言葉を設定すると secret を送る', async () => {
  const sent = [];
  const client = createGasQueueClient({
    gasWebhookUrl: 'https://example.com/q',
    secret: 's3',
    requestJson: async ({ payload }) => { sent.push(payload); return { ok: true, queue: [] }; }
  });
  await client.fetchQueue();
  assert.deepEqual(sent[0], { action: 'FETCH_QUEUE', secret: 's3' });
});
