const http = require('http');
const https = require('https');

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;

const requestJsonWithRedirect = ({
  url,
  payload,
  timeoutMs = 10000,
  redirectCount = 0,
  method = 'POST'
}) => new Promise((resolve, reject) => {
  const urlObj = new URL(url);
  const isHttps = urlObj.protocol === 'https:';
  const client = isHttps ? https : http;
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const postData = hasBody ? JSON.stringify(payload) : '';

  const headers = {};
  if (hasBody) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = Buffer.byteLength(postData);
  }

  const request = client.request({
    hostname: urlObj.hostname,
    port: urlObj.port || (isHttps ? 443 : 80),
    path: `${urlObj.pathname}${urlObj.search || ''}`,
    method,
    headers
  }, (response) => {
    const chunks = [];
    response.on('data', (chunk) => chunks.push(chunk));
    response.on('end', () => {
      if (REDIRECT_STATUS_CODES.has(response.statusCode)) {
        const locationHeader = response.headers.location;
        if (!locationHeader) {
          reject(new Error(`GAS redirect response without location header (status ${response.statusCode})`));
          return;
        }
        if (redirectCount >= MAX_REDIRECTS) {
          reject(new Error(`GAS request exceeded redirect limit (${MAX_REDIRECTS})`));
          return;
        }

        const redirectUrl = new URL(locationHeader, urlObj).toString();
        const nextMethod = (response.statusCode === 307 || response.statusCode === 308)
          ? method
          : 'GET';
        requestJsonWithRedirect({
          url: redirectUrl,
          payload,
          timeoutMs,
          redirectCount: redirectCount + 1,
          method: nextMethod
        }).then(resolve).catch(reject);
        return;
      }

      const responseBody = Buffer.concat(chunks).toString('utf8');
      if (response.statusCode < 200 || response.statusCode >= 300) {
        reject(new Error(`GAS request failed with status ${response.statusCode}`));
        return;
      }

      if (!responseBody.trim()) {
        resolve(null);
        return;
      }

      try {
        resolve(JSON.parse(responseBody));
      } catch (err) {
        reject(new Error(`Failed to parse GAS response JSON: ${err.message}`));
      }
    });
  });

  request.on('error', reject);
  request.setTimeout(timeoutMs, () => {
    request.destroy(new Error(`GAS request timed out after ${timeoutMs}ms`));
  });
  if (hasBody) {
    request.write(postData);
  }
  request.end();
});

const defaultRequestJson = ({ url, payload, timeoutMs = 10000 }) => requestJsonWithRedirect({
  url,
  payload,
  timeoutMs,
  redirectCount: 0,
  method: 'POST'
});

// 遠隔の退出（任意の連携）：外のサービス（見本は examples/gas/ の Google Apps Script）に
// たまった「退出したい」の申請を取りに行き（FETCH_QUEUE）、処理した分を知らせる（MARK_PROCESSED）。
// 送り先は REMOTE_CHECKOUT_URL（別名 GAS_WEBHOOK_URL・DOOR_CHECK_URL も読む）。空なら何もしない。
// INTEGRATION_SECRET を設定すると、送る JSON に secret として入れる（受け手で確かめる）。
const remoteCheckoutUrlFromEnv = (env = process.env) => (
  env.REMOTE_CHECKOUT_URL || env.GAS_WEBHOOK_URL || env.DOOR_CHECK_URL || ''
);

const withSecret = (payload, secret) => (secret ? { ...payload, secret } : payload);

const createGasQueueClient = ({
  gasWebhookUrl = remoteCheckoutUrlFromEnv(),
  secret = process.env.INTEGRATION_SECRET || '',
  requestJson = defaultRequestJson,
  timeoutMs = 10000
} = {}) => {
  const isConfigured = () => Boolean(gasWebhookUrl);

  const ensureConfigured = () => {
    if (!gasWebhookUrl) {
      throw new Error('GAS webhook URL is not configured');
    }
  };

  const fetchQueue = async () => {
    ensureConfigured();
    const response = await requestJson({
      url: gasWebhookUrl,
      payload: withSecret({ action: 'FETCH_QUEUE' }, secret),
      timeoutMs
    });

    if (!response || response.ok !== true) {
      throw new Error('GAS FETCH_QUEUE returned an invalid response');
    }

    return Array.isArray(response.queue) ? response.queue : [];
  };

  const markProcessed = async (processedRequestIds) => {
    ensureConfigured();
    if (!Array.isArray(processedRequestIds) || processedRequestIds.length === 0) {
      return;
    }

    const response = await requestJson({
      url: gasWebhookUrl,
      payload: withSecret({
        action: 'MARK_PROCESSED',
        processed_request_ids: processedRequestIds
      }, secret),
      timeoutMs
    });

    if (!response || response.ok !== true) {
      throw new Error('GAS MARK_PROCESSED returned an invalid response');
    }
  };

  return {
    isConfigured,
    fetchQueue,
    markProcessed
  };
};

module.exports = {
  remoteCheckoutUrlFromEnv,
  createGasQueueClient,
  defaultRequestJson
};