import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createVoiceInput } = require('../voice-input');

const GRACE_MS = 1200;
const READY_TIMEOUT_MS = 15000;
const EXIT_TIMEOUT_MS = 3000;

/** 假的 PowerShell 子进程：stdout / stderr 可手动推送数据，kill 只做标记 */
function fakeProcess() {
  const proc = new EventEmitter();
  proc.stdout = new EventEmitter();
  proc.stdout.setEncoding = () => {};
  proc.stderr = new EventEmitter();
  proc.stderr.setEncoding = () => {};
  proc.kill = () => {
    proc.killed = true;
  };
  return proc;
}

function harness(t, overrides = {}) {
  const events = [];
  const spawned = [];
  const timers = new Map();
  let nextTimer = 0;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vi-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stopFile = path.join(dir, 'stop.flag');
  const voice = createVoiceInput({
    onEvent: (event) => events.push(event),
    platform: 'win32',
    ownerPid: 4242,
    stopFile,
    graceMs: GRACE_MS,
    readyTimeoutMs: READY_TIMEOUT_MS,
    exitTimeoutMs: EXIT_TIMEOUT_MS,
    spawnImpl: (...args) => {
      const proc = fakeProcess();
      spawned.push({ args, proc });
      return proc;
    },
    setTimeoutImpl: (cb, ms) => {
      const id = ++nextTimer;
      timers.set(id, { cb, ms });
      return id;
    },
    clearTimeoutImpl: (id) => timers.delete(id),
    ...overrides,
  });
  /** 触发所有指定时长的定时器 */
  const fire = (ms) => {
    for (const [id, timer] of [...timers]) {
      if (timer.ms === ms) {
        timers.delete(id);
        timer.cb();
      }
    }
  };
  const armed = (ms) => [...timers.values()].some((timer) => timer.ms === ms);
  const say = (proc, event) =>
    proc.stdout.emit('data', typeof event === 'string' ? event : `${JSON.stringify(event)}\n`);
  return { voice, events, spawned, timers, fire, armed, stopFile, say };
}

test('start launches an encoded PowerShell helper and forwards JSON events across chunk boundaries', (t) => {
  const h = harness(t);
  assert.equal(h.voice.start(), true);
  assert.equal(h.spawned.length, 1);
  const [command, args] = h.spawned[0].args;
  assert.equal(command, 'powershell.exe');
  assert.ok(args.includes('-EncodedCommand'));
  const decoded = Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString(
    'utf16le'
  );
  assert.match(decoded, /SpeechRecognitionEngine/, 'helper script is embedded in the command');
  assert.match(decoded, /-OwnerPid 4242/);
  assert.ok(decoded.includes(h.stopFile), 'stop file path is passed in');
  assert.equal(h.armed(READY_TIMEOUT_MS), true, 'a startup watchdog is armed');

  const proc = h.spawned[0].proc;
  h.say(proc, '{"type":"ready"}\n{"type":"hypothesis","te');
  assert.deepEqual(h.events, [{ type: 'ready' }]);
  assert.equal(h.armed(READY_TIMEOUT_MS), false, 'ready disarms the startup watchdog');
  h.say(proc, 'xt":"你好"}\n');
  assert.deepEqual(h.events[1], { type: 'hypothesis', text: '你好' });
  // 不是 JSON 的诊断输出被忽略，不会抛错
  h.say(proc, 'some diagnostic noise\n');
  assert.equal(h.events.length, 2);
});

test('stop waits for the grace period, writes the stop file and arms a watchdog for a helper that refuses to exit', (t) => {
  const first = harness(t);
  first.voice.start();
  first.voice.stop();
  assert.equal(fs.existsSync(first.stopFile), false, 'not before the grace period');
  first.fire(GRACE_MS);
  assert.equal(fs.existsSync(first.stopFile), true);
  assert.equal(first.armed(EXIT_TIMEOUT_MS), true);
  first.fire(EXIT_TIMEOUT_MS);
  assert.equal(
    first.spawned[0].proc.killed,
    true,
    'a stuck helper is killed, the mic must not stay open'
  );

  const second = harness(t);
  second.voice.start();
  second.voice.stop();
  second.say(second.spawned[0].proc, { type: 'final', text: '最后一句', confidence: 0.8 });
  assert.deepEqual(second.events.at(-1), { type: 'final', text: '最后一句', confidence: 0.8 });
  assert.equal(fs.existsSync(second.stopFile), true, 'final text during grace stops at once');
  assert.equal(second.armed(GRACE_MS), false, 'grace timer is cleared');
});

test('immediate stop skips the grace period (used when the widget is hidden)', (t) => {
  const h = harness(t);
  h.voice.start();
  h.voice.stop({ immediate: true });
  assert.equal(fs.existsSync(h.stopFile), true);
  assert.equal(h.armed(GRACE_MS), false);
});

test('helper close emits end, clears every timer, removes the stop file and allows a fresh start', (t) => {
  const h = harness(t);
  h.voice.start();
  h.say(h.spawned[0].proc, { type: 'ready', culture: 'zh-CN' });
  h.voice.stop();
  h.fire(GRACE_MS);
  const proc = h.spawned[0].proc;
  // exit 之后仍可能有最后一行输出：close 保证它被读到
  h.say(proc, '{"type":"final","text":"迟到的一句"}\n');
  proc.emit('close', 0, null);
  assert.deepEqual(h.events.at(-2), { type: 'final', text: '迟到的一句' });
  assert.equal(h.events.at(-1).type, 'end');
  assert.equal(h.timers.size, 0, 'watchdogs do not outlive the helper');
  assert.equal(
    fs.existsSync(h.stopFile),
    false,
    'a stale stop file must not end the next session instantly'
  );
  assert.equal(h.voice.start(), true);
  assert.equal(h.spawned.length, 2);
});

test('a helper that exits before the grace period takes its pending grace timer with it', (t) => {
  const h = harness(t);
  h.voice.start();
  h.voice.stop();
  h.spawned[0].proc.emit('close', 0, null);
  assert.equal(h.timers.size, 0);
  assert.equal(h.voice.start(), true);
  h.fire(GRACE_MS);
  assert.equal(fs.existsSync(h.stopFile), false, 'the old timer cannot stop the new session');
});

test('a helper that already reported its own JSON error is not reported again on close', (t) => {
  const h = harness(t);
  h.voice.start();
  const proc = h.spawned[0].proc;
  h.say(proc, { type: 'error', message: 'No audio device is available.' });
  proc.emit('close', 0, null);
  const errors = h.events.filter((event) => event.type === 'error');
  assert.deepEqual(errors, [{ type: 'error', message: 'No audio device is available.' }]);
  assert.equal(h.events.at(-1).type, 'end');
});

test('a helper that fails before becoming ready reports its stderr and exit code', (t) => {
  const h = harness(t);
  h.voice.start();
  const proc = h.spawned[0].proc;
  proc.stderr.emit('data', '没有可用的录音设备');
  proc.emit('close', 1, null);
  const error = h.events.find((event) => event.type === 'error');
  assert.match(error.message, /代码 1/);
  assert.match(error.message, /没有可用的录音设备/);
  assert.equal(h.events.at(-1).type, 'end');
  assert.equal(h.armed(READY_TIMEOUT_MS), false);
});

test('an exit code without stderr detail yields a message without a dangling colon', (t) => {
  const h = harness(t);
  h.voice.start();
  h.spawned[0].proc.emit('close', 1, null);
  const error = h.events.find((event) => event.type === 'error');
  assert.equal(error.message, '语音识别进程异常退出（代码 1）');
});

test('a helper that never becomes ready is killed after the startup timeout and says so', (t) => {
  const h = harness(t);
  h.voice.start();
  h.fire(READY_TIMEOUT_MS);
  const proc = h.spawned[0].proc;
  assert.equal(proc.killed, true);
  assert.match(h.events.at(-1).message, /超时/);
  proc.emit('close', 1, null);
  assert.equal(
    h.events.filter((event) => event.type === 'error').length,
    1,
    'no second error on close'
  );
  assert.equal(h.events.at(-1).type, 'end');
});

test('restarting while the previous helper is still winding down replaces it instead of failing', (t) => {
  const h = harness(t);
  h.voice.start();
  const old = h.spawned[0].proc;
  h.voice.stop(); // 用户点停，马上又点继续
  assert.equal(h.voice.start(), true, 'a session that is winding down is replaced');
  assert.equal(h.spawned.length, 2);
  assert.equal(old.killed, true);
  // 旧进程迟到的输出和退出都不能影响新会话
  h.say(old, '{"type":"error","message":"stale"}\n');
  old.stderr.emit('data', 'stale stderr');
  old.emit('close', 1, null);
  assert.equal(h.events.length, 0);
  // 新进程在就绪前失败：报的是它自己的退出码，不会带上旧进程的 stderr
  h.spawned[1].proc.emit('close', 1, null);
  assert.equal(h.events.at(-2).message, '语音识别进程异常退出（代码 1）');
  assert.equal(h.events.at(-1).type, 'end');
});

test('a healthy session is never replaced, and voice input needs Windows', (t) => {
  assert.equal(harness(t, { platform: 'darwin' }).voice.start(), false);
  const h = harness(t);
  assert.equal(h.voice.start(), true);
  assert.equal(h.voice.start(), false, 'no second helper while one is starting or listening');
  assert.equal(h.spawned.length, 1);
  assert.equal(h.spawned[0].proc.killed, undefined);
});
