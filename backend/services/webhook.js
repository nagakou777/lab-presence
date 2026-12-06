const https = require('https');
const http = require('http');

const sendHttpJson = ({ url, payload, warnLabel }) => {
  const urlObj = new URL(url);
  const isHttps = urlObj.protocol === 'https:';
  const client = isHttps ? https : http;

  const postData = JSON.stringify(payload);
  const options = {
    hostname: urlObj.hostname,
    port: urlObj.port,
    path: urlObj.pathname + (urlObj.search ? urlObj.search : ''),
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(postData)
    }
  };

  const req = client.request(options, (res) => {
    if (res.statusCode !== 200 && res.statusCode !== 204) {
      console.warn(`${warnLabel} request returned status ${res.statusCode}`);
    }
  });

  req.on('error', (error) => {
    console.error(`${warnLabel} send failed:`, error.message);
  });

  req.write(postData);
  req.end();
};

const normalizeTimestamp = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return new Date().toISOString();
  }
  return date.toISOString();
};

const normalizeWebhookUsers = (users) => {
  if (!Array.isArray(users)) {
    return [];
  }

  return users.map((user) => ({
    id: user.id,
    name: user.name,
    current_status: user.current_status,
    last_updated_at: normalizeTimestamp(user.last_updated_at)
  }));
};

// WEBHOOK_URL が空なら、送る準備（在室の一覧を DB から作る）もしない（server.js で sendWebhook を渡さない）。
const isWebhookConfigured = (env = process.env) => Boolean(env.WEBHOOK_URL);

const sendWebhook = async ({ event, users, timestamp }) => {
  const webhookUrl = process.env.WEBHOOK_URL;
  if (!webhookUrl) {
    return;
  }

  // 送る JSON：{ event: 'STATUS_UPDATE' | 'AUTO_RESET', timestamp, users: [{ id, name, current_status, last_updated_at }], secret? }
  // INTEGRATION_SECRET を設定すると secret を入れる（受け手で確かめる。見本は examples/gas/）。
  const payload = {
    event,
    timestamp: timestamp.toISOString(),
    users: normalizeWebhookUsers(users)
  };
  if (process.env.INTEGRATION_SECRET) {
    payload.secret = process.env.INTEGRATION_SECRET;
  }

  try {
    sendHttpJson({ url: webhookUrl, payload, warnLabel: 'Webhook' });
  } catch (err) {
    console.error('Failed to send webhook:', err);
  }
};

const sendAutoResetWebhook = async ({ users, timestamp }) => {
  await sendWebhook({
    event: 'AUTO_RESET',
    users,
    timestamp
  });
};

module.exports = {
  isWebhookConfigured,
  sendWebhook,
  sendAutoResetWebhook
};
