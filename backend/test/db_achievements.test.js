// 実際の MySQL を使って、日付・時刻まわりの判定を確かめるテスト。
// 普段の `npm test` では飛ばす。動かすときは、使い捨ての MySQL を用意して
//   DAKOKU_DB_TEST=1 DB_HOST=... DB_USER=... DB_PASSWORD=... DB_NAME=... TZ=Asia/Tokyo node --test test/db_achievements.test.js
// とする（本番の DB には絶対に向けない。テストの最初に表を作り直す）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const enabled = process.env.DAKOKU_DB_TEST === '1';
const describeDb = enabled ? test : test.skip;

const jst = (year, month, day, hour, minute = 0, second = 0, ms = 0) => (
  new Date(Date.UTC(year, month - 1, day, hour - 9, minute, second, ms))
);

const setup = async () => {
  const mysql = require('mysql2/promise');
  const pool = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    multipleStatements: true
  });
  await pool.query(`
    SET FOREIGN_KEY_CHECKS = 0;
    DROP TABLE IF EXISTS user_achievements, monthly_achievement_logs, achievements, status_logs, audit_logs, monthly_summaries, site_announcements, users;
    SET FOREIGN_KEY_CHECKS = 1;
  `);
  const initSql = fs.readFileSync(path.join(__dirname, '..', '..', 'db', 'init.sql'), 'utf8');
  await pool.query(initSql);
  const { ensureAchievementsTable } = require('../services/achievements');
  await ensureAchievementsTable(pool);
  return pool;
};

const createService = (pool, events) => {
  const { createStatusService } = require('../services/statusService');
  return createStatusService({
    pool,
    statusValues: new Set(['IN', 'AWAY', 'DARKROOM', 'OUT']),
    writeAuditLog: async () => {},
    sseHub: { broadcastSseEvent: (name, payload) => events.push({ name, payload }) },
    sendWebhook: async () => {},
    buildUsersSnapshot: async () => []
  });
};

const resetUsers = async (pool, count = 1) => {
  await pool.query('SET FOREIGN_KEY_CHECKS = 0; TRUNCATE user_achievements; TRUNCATE monthly_achievement_logs; TRUNCATE status_logs; TRUNCATE users; SET FOREIGN_KEY_CHECKS = 1;');
  for (let i = 1; i <= count; i += 1) {
    await pool.query("INSERT INTO users (name, current_status, last_updated_at) VALUES (?, 'OUT', NOW())", [`user${i}`]);
  }
};

const hasPermanent = async (pool, userId, code) => {
  const [rows] = await pool.query(
    'SELECT 1 FROM user_achievements ua INNER JOIN achievements a ON a.id = ua.achievement_id WHERE ua.user_id = ? AND a.code = ?',
    [userId, code]
  );
  return rows.length > 0;
};

const hasMonthly = async (pool, userId, code, year, month) => {
  const [rows] = await pool.query(
    `SELECT 1 FROM monthly_achievement_logs mal INNER JOIN achievements a ON a.id = mal.achievement_id
     WHERE mal.user_id = ? AND a.code = ? AND mal.target_year = ? AND mal.target_month = ?`,
    [userId, code, year, month]
  );
  return rows.length > 0;
};

// 自動退室（scheduler.js の毎朝4時のリセットと、AWAY の6時間打ち切り）を、時刻を指定して動かす。
const autoOutDeps = (pool, events) => ({
  pool,
  buildUsersView: () => [],
  sendAutoResetWebhook: async () => {},
  sseHub: { broadcastSseEvent: (name, payload) => events.push({ name, payload }) }
});
const runDailyAutoResetAt = (pool, events, now) => require('../jobs/scheduler').runDailyAutoReset({ ...autoOutDeps(pool, events), now });
const forceAwayTimeoutsAt = (pool, events, now) => require('../jobs/scheduler').forceAwayTimeouts({ ...autoOutDeps(pool, events), now });

// ステータスを順に変える。同じステータスが続くとエラーになるので、間に OUT を挟む。
const tap = async (service, userId, newStatus, at) => {
  try {
    await service.updateStatus({ userId, newStatus, now: at });
  } catch (err) {
    if (err.message !== 'Status is already set to this value') throw err;
  }
};

describeDb('date and time handling against MySQL', async (t) => {
  const pool = await setup();
  t.after(() => pool.end());

  await t.test('STREAK_7: 7 days in a row at 16:00 JST', async () => {
    await resetUsers(pool);
    const events = [];
    const service = createService(pool, events);
    for (let day = 1; day <= 7; day += 1) {
      await tap(service, 1, 'IN', jst(2026, 10, day, 16, 0, 0, 0));
      await tap(service, 1, 'OUT', jst(2026, 10, day, 18, 0, 0, 0));
    }
    assert.ok(await hasPermanent(pool, 1, 'STREAK_7'));
  });

  await t.test('URASHIMA_TARO: IN 40 days after the previous IN (tap with 200 ms)', async () => {
    await resetUsers(pool);
    const service = createService(pool, []);
    await tap(service, 1, 'IN', jst(2026, 8, 1, 10, 0, 0, 0));
    await tap(service, 1, 'OUT', jst(2026, 8, 1, 12, 0, 0, 0));
    await tap(service, 1, 'IN', jst(2026, 9, 10, 10, 0, 0, 200));
    assert.ok(await hasPermanent(pool, 1, 'URASHIMA_TARO'));
  });

  await t.test('AMANO_IWATO: 7 hours in DARKROOM, then IN (tap with 200 ms)', async () => {
    await resetUsers(pool);
    const service = createService(pool, []);
    await tap(service, 1, 'IN', jst(2026, 10, 5, 9, 0, 0, 0));
    await tap(service, 1, 'DARKROOM', jst(2026, 10, 5, 10, 0, 0, 0));
    await tap(service, 1, 'IN', jst(2026, 10, 5, 17, 0, 0, 200));
    assert.ok(await hasPermanent(pool, 1, 'AMANO_IWATO'));
  });

  await t.test('VAMPIRE: only 02:00-03:00 JST on that day', async () => {
    await resetUsers(pool);
    const service = createService(pool, []);
    await tap(service, 1, 'IN', jst(2026, 10, 6, 2, 0, 0, 0));
    await tap(service, 1, 'OUT', jst(2026, 10, 6, 3, 0, 0, 0));
    assert.ok(await hasPermanent(pool, 1, 'VAMPIRE'));
  });

  await t.test('WEEKEND_MASTER: Fridays and Saturdays at 16:00 only is not every weekend day', async () => {
    await resetUsers(pool);
    const service = createService(pool, []);
    // 2026-08: 土日は 1,2,8,9,15,16,22,23,29,30。金曜（7/31 を含む）と土曜だけ 16:00 に来る。
    const days = [[7, 31], [8, 1], [8, 7], [8, 8], [8, 14], [8, 15], [8, 21], [8, 22], [8, 28], [8, 29]];
    for (const [month, day] of days) {
      await tap(service, 1, 'IN', jst(2026, month, day, 16, 0, 0, 0));
      await tap(service, 1, 'OUT', jst(2026, month, day, 18, 0, 0, 0));
    }
    assert.ok(!(await hasPermanent(pool, 1, 'WEEKEND_MASTER')));
  });

  await t.test('WEEKEND_MASTER: every Saturday and Sunday at 10:00', async () => {
    await resetUsers(pool);
    const service = createService(pool, []);
    for (const day of [1, 2, 8, 9, 15, 16, 22, 23, 29, 30]) {
      await tap(service, 1, 'IN', jst(2026, 8, day, 10, 0, 0, 0));
      await tap(service, 1, 'OUT', jst(2026, 8, day, 12, 0, 0, 0));
    }
    assert.ok(await hasPermanent(pool, 1, 'WEEKEND_MASTER'));
  });

  await t.test('FULL_HOUSE: notified only the first time', async () => {
    await resetUsers(pool);
    const events = [];
    const service = createService(pool, events);
    await tap(service, 1, 'IN', jst(2026, 10, 7, 10, 0, 0, 0));
    await tap(service, 1, 'OUT', jst(2026, 10, 7, 11, 0, 0, 0));
    await tap(service, 1, 'IN', jst(2026, 10, 7, 12, 0, 0, 0));
    const notices = events.filter((e) => e.name === 'achievement_unlocked' && e.payload.achievement.code === 'FULL_HOUSE');
    assert.equal(notices.length, 1);
  });

  await t.test('LONER_10H: someone else leaves after 1 hour, then 10.5 hours alone', async () => {
    await resetUsers(pool, 2);
    const service = createService(pool, []);
    await tap(service, 1, 'IN', jst(2026, 10, 8, 8, 0));
    await tap(service, 2, 'IN', jst(2026, 10, 8, 8, 0));
    await tap(service, 2, 'OUT', jst(2026, 10, 8, 9, 0));
    await tap(service, 1, 'OUT', jst(2026, 10, 8, 19, 30));
    assert.ok(await hasPermanent(pool, 1, 'LONER_10H'));
  });

  await t.test('LONER_10H: another member on AWAY is not in the room', async () => {
    await resetUsers(pool, 2);
    const service = createService(pool, []);
    await tap(service, 2, 'IN', jst(2026, 10, 9, 7, 0));
    await tap(service, 1, 'IN', jst(2026, 10, 9, 8, 0));
    await tap(service, 2, 'AWAY', jst(2026, 10, 9, 8, 30));
    await tap(service, 1, 'OUT', jst(2026, 10, 9, 19, 0));
    assert.ok(await hasPermanent(pool, 1, 'LONER_10H'));
  });

  await t.test('LONER_10H: a night ended by the 04:00 auto reset counts at the next tap', async () => {
    await resetUsers(pool, 2);
    const service = createService(pool, []);
    await tap(service, 1, 'IN', jst(2026, 10, 10, 18, 0));
    // 毎朝4時の自動リセット（scheduler.js）は判定を通らずに OUT を書く。
    await pool.query("INSERT INTO status_logs (user_id, status, action_by, created_at) VALUES (1, 'OUT', 'SYSTEM_AUTO', ?)", [jst(2026, 10, 11, 4, 0)]);
    await pool.query("UPDATE users SET current_status = 'OUT' WHERE id = 1");
    await tap(service, 1, 'IN', jst(2026, 10, 11, 10, 0));
    assert.ok(await hasPermanent(pool, 1, 'LONER_10H'));
  });

  await t.test('LONER_10H: own AWAY breaks the run (6h + 5h is not 10h in a row)', async () => {
    await resetUsers(pool, 2);
    const service = createService(pool, []);
    await tap(service, 1, 'IN', jst(2026, 10, 12, 8, 0));
    await tap(service, 1, 'AWAY', jst(2026, 10, 12, 14, 0));
    await tap(service, 1, 'IN', jst(2026, 10, 12, 14, 30));
    await tap(service, 1, 'OUT', jst(2026, 10, 12, 19, 30));
    assert.ok(!(await hasPermanent(pool, 1, 'LONER_10H')));
  });

  await t.test('LONER_10H: not alone (another member stays all day)', async () => {
    await resetUsers(pool, 2);
    const service = createService(pool, []);
    await tap(service, 1, 'IN', jst(2026, 10, 13, 8, 0));
    await tap(service, 2, 'IN', jst(2026, 10, 13, 12, 0));
    await tap(service, 2, 'OUT', jst(2026, 10, 13, 13, 0));
    await tap(service, 1, 'OUT', jst(2026, 10, 13, 20, 0));
    assert.ok(!(await hasPermanent(pool, 1, 'LONER_10H')));
  });

  // --- 自動退室のときも、打刻と同じ判定を通す ---
  await t.test('MONTHLY_AWAY_HABIT: the 6-hour AWAY cut-off on the 31st counts for that month without another tap', async () => {
    await resetUsers(pool);
    const events = [];
    const service = createService(pool, events);
    await tap(service, 1, 'IN', jst(2026, 10, 31, 9, 0));
    await tap(service, 1, 'AWAY', jst(2026, 10, 31, 12, 0));
    await forceAwayTimeoutsAt(pool, events, jst(2026, 10, 31, 18, 0));
    assert.ok(await hasMonthly(pool, 1, 'MONTHLY_AWAY_HABIT', 2026, 10));
  });

  await t.test('MONTHLY_AWAY_HABIT: AWAY from 23:30 on the 31st, cut off at 05:30 on the 1st, counts for the new month', async () => {
    await resetUsers(pool);
    const events = [];
    const service = createService(pool, events);
    await tap(service, 1, 'IN', jst(2026, 10, 31, 20, 0));
    await tap(service, 1, 'AWAY', jst(2026, 10, 31, 23, 30));
    await forceAwayTimeoutsAt(pool, events, jst(2026, 11, 1, 5, 30));
    assert.ok(await hasMonthly(pool, 1, 'MONTHLY_AWAY_HABIT', 2026, 11));
  });

  await t.test('AMANO_IWATO: DARKROOM from 13:00, ended by the 04:00 auto reset, counts (same as a manual OUT)', async () => {
    await resetUsers(pool);
    const events = [];
    const service = createService(pool, events);
    await tap(service, 1, 'IN', jst(2026, 10, 5, 9, 0));
    await tap(service, 1, 'DARKROOM', jst(2026, 10, 5, 13, 0));
    await runDailyAutoResetAt(pool, events, jst(2026, 10, 6, 4, 0));
    assert.ok(await hasPermanent(pool, 1, 'AMANO_IWATO'));
  });

  await t.test('LONER_10H: alone on Friday night until the 04:00 auto reset, counts even if the next tap is on Monday', async () => {
    await resetUsers(pool, 2);
    const events = [];
    const service = createService(pool, events);
    await tap(service, 1, 'IN', jst(2026, 10, 30, 9, 0));
    await tap(service, 2, 'IN', jst(2026, 10, 30, 9, 0));
    await tap(service, 2, 'OUT', jst(2026, 10, 30, 17, 0));
    await runDailyAutoResetAt(pool, events, jst(2026, 10, 31, 4, 0));
    assert.ok(await hasPermanent(pool, 1, 'LONER_10H'));
  });

  await t.test('auto out: achievements are recorded but no achievement_unlocked notice is sent at night', async () => {
    await resetUsers(pool);
    const events = [];
    const service = createService(pool, events);
    await tap(service, 1, 'IN', jst(2026, 10, 5, 9, 0));
    await tap(service, 1, 'DARKROOM', jst(2026, 10, 5, 13, 0));
    await pool.query('TRUNCATE audit_logs');
    events.length = 0;
    await runDailyAutoResetAt(pool, events, jst(2026, 10, 6, 4, 0));
    assert.ok(await hasPermanent(pool, 1, 'AMANO_IWATO'));
    assert.equal(events.filter((e) => e.name === 'achievement_unlocked').length, 0);
    const [auditRows] = await pool.query("SELECT detail FROM audit_logs WHERE operation = 'ACHIEVEMENT_UNLOCK' AND target_user_id = 1");
    assert.ok(auditRows.some((row) => String(row.detail).startsWith('AMANO_IWATO')));
  });

  await t.test('VAMPIRE: IN at 05:30 and staying until 18:00 is not a night-only day', async () => {
    await resetUsers(pool);
    const service = createService(pool, []);
    await tap(service, 1, 'IN', jst(2026, 10, 7, 5, 30));
    assert.ok(!(await hasPermanent(pool, 1, 'VAMPIRE')));
    await tap(service, 1, 'OUT', jst(2026, 10, 7, 18, 0));
    assert.ok(!(await hasPermanent(pool, 1, 'VAMPIRE')));
  });

  await t.test('archive: monthly runs keep every row (month ends and the 1st morning)', async () => {
    await resetUsers(pool);
    const { archiveStatusLogsBefore, readArchivedStatusLogsInRange } = require('../services/statusLogArchive');
    const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dakoku-archive-'));
    const times = [
      jst(2026, 7, 15, 10), jst(2026, 7, 31, 20), jst(2026, 8, 1, 2), jst(2026, 8, 1, 6),
      jst(2026, 8, 15, 10), jst(2026, 8, 31, 20), jst(2026, 9, 1, 6), jst(2026, 9, 15, 10)
    ];
    for (const at of times) {
      await pool.query("INSERT INTO status_logs (user_id, status, action_by, created_at) VALUES (1, 'IN', 'USER', ?)", [at]);
    }
    // 毎月1日 04:30 の月次処理と同じ cutoff（subtractUtcMonths の結果）で2回まわす。
    const runs = [new Date('2026-07-31T19:30:00.000Z'), new Date('2026-08-30T19:30:00.000Z')];
    for (const cutoff of runs) {
      await archiveStatusLogsBefore(pool, cutoff, archiveDir);
      await pool.query('DELETE FROM status_logs WHERE created_at < ?', [cutoff]);
    }
    const lastCutoff = runs[runs.length - 1];
    const archived = await readArchivedStatusLogsInRange({
      archiveDir,
      startUtc: new Date('2026-07-01T00:00:00.000Z'),
      endUtc: lastCutoff,
      includeDeleted: true
    });
    const expected = times.filter((at) => at < lastCutoff).map((at) => at.toISOString()).sort();
    const actual = archived.rows.map((row) => row.created_at.toISOString()).sort();
    assert.deepEqual(actual, expected);
  });
});
