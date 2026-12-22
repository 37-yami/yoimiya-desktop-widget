import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { loginOptions, updateLogin, loginEnabled, widgetSize, validAiUrl } = require('../desktop');
const { sanitizePreferences } = require('../preferences');
const { createTimer, timerItems } = require('../focus-timer');

test('startup is opt-in, uses portable launcher or source directory and can be disabled', () => {
  const calls = [];
  let enabled = false;
  const app = {
    isPackaged: true,
    getLoginItemSettings: () => ({ openAtLogin: enabled }),
    setLoginItemSettings: (opt) => {
      enabled = opt.openAtLogin;
      calls.push(opt);
    },
  };
  const options = loginOptions(app, { PORTABLE_EXECUTABLE_FILE: 'outer.exe' }, 'temp.exe', 'root');
  assert.equal(options.path, 'outer.exe');
  assert.deepEqual(options.args, []);
  assert.equal(loginEnabled(app, options), false);
  updateLogin(app, options, undefined);
  updateLogin(app, options, false);
  assert.equal(calls.length, 0);
  updateLogin(app, options, true);
  updateLogin(app, options, true);
  updateLogin(app, options, false);
  assert.deepEqual(
    calls.map((o) => o.openAtLogin),
    [true, false]
  );
  assert.deepEqual(loginOptions({ isPackaged: false }, {}, 'electron.exe', 'my project').args, [
    'my project',
  ]);
});
test('scale fits work area and empty numbers use defaults', () => {
  const p = sanitizePreferences({
    quietStartHour: '',
    quietEndHour: null,
    ttsTimeoutSeconds: ' ',
    widgetScale: 300,
  });
  assert.deepEqual(
    [p.quietStartHour, p.quietEndHour, p.ttsTimeoutSeconds, p.widgetScale],
    [23, 7, 120, 200]
  );
  assert.deepEqual(widgetSize(150, { width: 1200, height: 800 }), {
    width: 360,
    height: 525,
    scale: 1.5,
  });
  assert.equal(widgetSize(200, { width: 1200, height: 525 }).scale, 1.5);
});
test('remote AI requires HTTPS, local HTTP remains usable', () => {
  assert.equal(validAiUrl('http://example.org'), false);
  assert.equal(validAiUrl('https://example.org'), true);
  assert.equal(validAiUrl('http://127.0.0.1:8080'), true);
});
test('timer transitions once from focus to rest and can be cancelled', () => {
  let now = 0;
  const events = [];
  const t = createTimer(
    () => {},
    (event) => events.push(event.kind),
    () => now
  );
  try {
    timerItems(t).submenu[0].click();
    assert.equal(t.current().kind, 'focus');
    assert.throws(() => t.start('reminder', 3));
    now = 25 * 60000;
    t.tick();
    t.tick();
    assert.equal(t.current().kind, 'rest');
    now += 5 * 60000;
    t.tick();
    assert.equal(t.current(), null);
    t.start('reminder', 1);
    timerItems(t).submenu[0].click();
    now += 60000;
    t.tick();
    assert.deepEqual(events, ['focus', 'rest']);
  } finally {
    t.stop();
  }
});
