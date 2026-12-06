const test = require('node:test');
const assert = require('node:assert/strict');

const { resolveRemoteCheckoutPollingDecision, isQuietHour } = require('../jobs/scheduler');

test('isQuietHour handles same start/end as always quiet', () => {
  const result = isQuietHour({
    now: new Date('2026-04-21T12:00:00.000Z'),
    jstOffsetHours: 9,
    quietStartHour: 0,
    quietEndHour: 0
  });

  assert.equal(result, true);
});

test('isQuietHour handles midnight crossing window', () => {
  const nightTime = isQuietHour({
    now: new Date('2026-04-21T16:00:00.000Z'),
    jstOffsetHours: 9,
    quietStartHour: 22,
    quietEndHour: 6
  });
  const dayTime = isQuietHour({
    now: new Date('2026-04-21T03:00:00.000Z'),
    jstOffsetHours: 9,
    quietStartHour: 22,
    quietEndHour: 6
  });

  assert.equal(nightTime, true);
  assert.equal(dayTime, false);
});

test('resolveRemoteCheckoutPollingDecision uses daytime interval while users are present in daytime', () => {
  const decision = resolveRemoteCheckoutPollingDecision({
    now: new Date('2026-04-21T03:00:00.000Z'),
    presentUserCount: 2,
    jstOffsetHours: 9,
    presentDayIntervalMs: 60000,
    presentOffhoursIntervalMs: 180000,
    idleIntervalMs: 300000,
    quietIntervalMs: 900000,
    quietStartHour: 0,
    quietEndHour: 6
  });

  assert.deepEqual(decision, {
    shouldCallGas: true,
    nextDelayMs: 60000,
    reason: 'has_present_users_daytime'
  });
});

test('resolveRemoteCheckoutPollingDecision uses offhours interval while users are present in offhours', () => {
  const decision = resolveRemoteCheckoutPollingDecision({
    now: new Date('2026-04-21T18:00:00.000Z'),
    presentUserCount: 1,
    jstOffsetHours: 9,
    presentDayIntervalMs: 60000,
    presentOffhoursIntervalMs: 180000,
    idleIntervalMs: 300000,
    quietIntervalMs: 900000,
    quietStartHour: 0,
    quietEndHour: 6
  });

  assert.deepEqual(decision, {
    shouldCallGas: true,
    nextDelayMs: 180000,
    reason: 'has_present_users_offhours'
  });
});

test('resolveRemoteCheckoutPollingDecision skips gas calls during daytime when no users are present', () => {
  const decision = resolveRemoteCheckoutPollingDecision({
    now: new Date('2026-04-21T03:00:00.000Z'),
    presentUserCount: 0,
    jstOffsetHours: 9,
    presentDayIntervalMs: 60000,
    presentOffhoursIntervalMs: 180000,
    idleIntervalMs: 300000,
    quietIntervalMs: 900000,
    quietStartHour: 0,
    quietEndHour: 6
  });

  assert.deepEqual(decision, {
    shouldCallGas: false,
    nextDelayMs: 300000,
    reason: 'daytime_empty_skip'
  });
});

test('resolveRemoteCheckoutPollingDecision uses quiet interval in quiet hours when no users are present', () => {
  const decision = resolveRemoteCheckoutPollingDecision({
    now: new Date('2026-04-21T18:00:00.000Z'),
    presentUserCount: 0,
    jstOffsetHours: 9,
    presentDayIntervalMs: 60000,
    presentOffhoursIntervalMs: 180000,
    idleIntervalMs: 300000,
    quietIntervalMs: 900000,
    quietStartHour: 0,
    quietEndHour: 6
  });

  assert.deepEqual(decision, {
    shouldCallGas: false,
    nextDelayMs: 900000,
    reason: 'quiet_hour_empty_skip'
  });
});
