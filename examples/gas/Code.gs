/**
 * 遠隔の退出（任意の連携）の見本：Google Apps Script のウェブアプリ。
 * 在室管理システムが LAN の中にあっても、外（スマートフォンなど）から「退出した」と申請できるようにする中継。
 *
 * しくみ
 *   - 在室管理システム → ここ（doPost）
 *       { event: 'STATUS_UPDATE' | 'AUTO_RESET', users: [...] }  … 在室の様子をシートに写す（WEBHOOK_URL）
 *       { action: 'FETCH_QUEUE' }                                … たまった申請を返す（REMOTE_CHECKOUT_URL）
 *       { action: 'MARK_PROCESSED', processed_request_ids: [] }  … 処理した申請を消す
 *   - 人 → ここ（doGet）：在室の人の一覧と「退出」ボタン。押すと申請がたまる（REQUEST_CHECKOUT）。
 *     LAST_PERSON_QR_URL にこのウェブアプリの URL を入れると、最後の人の画面に QR で出る。
 *
 * 置き方
 *   1. スプレッドシートを作り、拡張機能 → Apps Script に、このファイルと Index.html を貼る。
 *   2. プロジェクトの設定 → スクリプト プロパティに SECRET を置く（在室管理の .env の INTEGRATION_SECRET と同じ値）。
 *   3. デプロイ → 新しいデプロイ → ウェブアプリ（実行：自分、アクセス：全員）。出た URL を .env の
 *      WEBHOOK_URL・REMOTE_CHECKOUT_URL・LAST_PERSON_QR_URL に入れる。
 *
 * 注意：アクセスが「全員」なので、URL を知っている人は在室の人の名前を見て、退出を申請できる。
 *       URL は部屋の中だけに貼り、名前を出したくなければ使わない。
 */

const SHEET_NAME = 'CurrentStatus';
const HEADERS = ['user_id', 'user_name', 'status', 'timestamp', 'request_id', 'requested_at'];
const COL = { userId: 0, userName: 1, status: 2, timestamp: 3, requestId: 4, requestedAt: 5 };
const CACHE_KEY = 'latest_status';
const CACHE_SECONDS = 15;
const LOCK_WAIT_MS = 10000;

// ---- 入口 ----

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'invalid json' });
  }
  if (!secretOk_(body.secret)) {
    return json_({ ok: false, error: 'forbidden' });
  }
  const kind = body.action || body.event;
  return withLock_(() => {
    switch (kind) {
      case 'STATUS_UPDATE':
      case 'AUTO_RESET':
        syncUsers_(body.users || []);
        return json_({ ok: true });
      case 'FETCH_QUEUE':
        return json_({ ok: true, queue: pendingRequests_() });
      case 'MARK_PROCESSED':
        clearRequests_(body.processed_request_ids || []);
        return json_({ ok: true });
      default:
        return json_({ ok: false, error: 'unknown action' });
    }
  });
}

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('退出の申請')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ---- 画面（Index.html）から呼ぶ ----

function getLatestStatus() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get(CACHE_KEY);
  if (hit) {
    return JSON.parse(hit);
  }
  const users = readRows_()
    .filter((row) => row[COL.status] && row[COL.status] !== 'OUT')
    .map((row) => ({
      user_id: String(row[COL.userId]),
      user_name: String(row[COL.userName]),
      status: String(row[COL.status]),
      pending: Boolean(row[COL.requestId])
    }));
  cache.put(CACHE_KEY, JSON.stringify(users), CACHE_SECONDS);
  return users;
}

function requestCheckout(userId) {
  return withLock_(() => {
    const sheet = sheet_();
    const rows = readRows_();
    const index = rows.findIndex((row) => String(row[COL.userId]) === String(userId));
    if (index < 0 || rows[index][COL.status] === 'OUT') {
      return { ok: false, error: 'not present' };
    }
    if (!rows[index][COL.requestId]) {
      sheet.getRange(index + 2, COL.requestId + 1, 1, 2)
        .setValues([[Utilities.getUuid(), new Date().toISOString()]]);
      CacheService.getScriptCache().remove(CACHE_KEY);
    }
    return { ok: true };
  });
}

// ---- シートの読み書き ----

function sheet_() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = book.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = book.insertSheet(SHEET_NAME);
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
  }
  return sheet;
}

function readRows_() {
  const sheet = sheet_();
  const last = sheet.getLastRow();
  if (last < 2) {
    return [];
  }
  return sheet.getRange(2, 1, last - 1, HEADERS.length).getValues();
}

function writeRows_(rows) {
  const sheet = sheet_();
  const last = sheet.getLastRow();
  if (last >= 2) {
    sheet.getRange(2, 1, last - 1, HEADERS.length).clearContent();
  }
  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, HEADERS.length).setValues(rows);
  }
  CacheService.getScriptCache().remove(CACHE_KEY);
}

// 送られてきた様子のうち、シートより新しいものだけで上書きする（申請中の印は残す）。
function syncUsers_(users) {
  const rows = readRows_();
  const byId = new Map(rows.map((row) => [String(row[COL.userId]), row]));
  users.forEach((user) => {
    const id = String(user.id);
    const updatedAt = String(user.last_updated_at || '');
    const row = byId.get(id);
    if (!row) {
      byId.set(id, [id, user.name, user.current_status, updatedAt, '', '']);
      return;
    }
    if (!row[COL.timestamp] || new Date(updatedAt) >= new Date(row[COL.timestamp])) {
      row[COL.userName] = user.name;
      row[COL.status] = user.current_status;
      row[COL.timestamp] = updatedAt;
      if (user.current_status === 'OUT') {
        row[COL.requestId] = '';
        row[COL.requestedAt] = '';
      }
    }
  });
  writeRows_(Array.from(byId.values()));
}

function pendingRequests_() {
  return readRows_()
    .filter((row) => row[COL.requestId])
    .map((row) => ({
      request_id: String(row[COL.requestId]),
      user_id: Number(row[COL.userId]),
      user_name: String(row[COL.userName]),
      requested_at: String(row[COL.requestedAt])
    }));
}

function clearRequests_(requestIds) {
  const done = new Set(requestIds.map(String));
  const rows = readRows_();
  let changed = false;
  rows.forEach((row) => {
    if (done.has(String(row[COL.requestId]))) {
      row[COL.requestId] = '';
      row[COL.requestedAt] = '';
      changed = true;
    }
  });
  if (changed) {
    writeRows_(rows);
  }
}

// ---- 共通 ----

function secretOk_(given) {
  const expected = PropertiesService.getScriptProperties().getProperty('SECRET');
  return !expected || given === expected;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(LOCK_WAIT_MS);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
