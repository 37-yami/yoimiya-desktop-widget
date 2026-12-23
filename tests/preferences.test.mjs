import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { sanitizePreferences, isQuietHour, validBaseUrl } = require('../preferences');

test('preference validation clamps numeric values and keeps boolean types', () => {
  const p = sanitizePreferences({
    proactiveIdleMinutes: -5,
    proactiveCooldownMinutes: 999,
    proactiveEnabled: 'false',
    quietStartHour: 25,
  });
  assert.equal(p.proactiveIdleMinutes, 1);
  assert.equal(p.proactiveCooldownMinutes, 180);
  assert.equal(p.proactiveEnabled, true);
  assert.equal(p.quietStartHour, 23);
  assert.throws(() => validBaseUrl('file:///etc/passwd'));
  assert.throws(() => validBaseUrl('https://user:secret@localhost'));
  assert.equal(validBaseUrl('https://example.com/v1/'), 'https://example.com/v1');
});

test('quiet hours cover midnight with an exclusive end and allow all day', () => {
  const p = { quietHoursEnabled: true, quietStartHour: 23, quietEndHour: 7 };
  for (const hour of [23, 0, 6]) assert.equal(isQuietHour(p, hour), true);
  for (const hour of [7, 12, 22]) assert.equal(isQuietHour(p, hour), false);
  assert.equal(isQuietHour({ ...p, quietStartHour: 7 }, 12), true);
  assert.equal(isQuietHour({ ...p, quietHoursEnabled: false }, 0), false);
});

test('local greetings validate calendar dates, give personal days priority and respect opt out', () => {
  const { greetingForDay } = require('../preferences');
  const p = sanitizePreferences({ anniversary: '01-01', customLines: '早安\n早安\n  你好 ' });
  assert.equal(p.customLines, '早安\n你好');
  assert.throws(() => sanitizePreferences({ anniversary: '02-31' }));
  assert.equal(sanitizePreferences({ anniversary: '02-29' }).anniversary, '02-29');
  const day = new Date(2027, 0, 1);
  assert.match(greetingForDay(p, day), /特别/);
  assert.match(greetingForDay({ ...p, anniversary: '' }, day), /新年/);
  assert.equal(greetingForDay({ ...p, holidayGreetings: false }, day), '');
});
