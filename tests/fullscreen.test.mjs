import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { coversDisplay, createFullscreenMonitor } = require('../fullscreen');

test('foreground bounds distinguish fullscreen, maximized, other monitor and unknown', () => {
  const display = { x: -1920, y: 0, width: 1920, height: 1080 };
  assert.equal(coversDisplay(display, display), true);
  assert.equal(coversDisplay({ ...display, height: 1040 }, display), false);
  assert.equal(coversDisplay({ ...display, x: 0 }, display), false);
  assert.equal(coversDisplay(null, display), false);
  assert.equal(coversDisplay({ x: NaN }, display), false);
});

test('monitor decodes split lines, stops helper and clears stale foreground after exit', () => {
  const proc = new EventEmitter();
  proc.stdout = new EventEmitter();
  proc.stdout.setEncoding = () => {};
  let stopped = false;
  proc.stdin = { destroy() {} };
  proc.kill = () => {
    stopped = true;
  };
  const monitor = createFullscreenMonitor({ platform: 'win32', spawnImpl: () => proc });
  monitor.start();
  proc.stdout.emit('data', '{"x":0,"y":0,');
  assert.equal(monitor.getBounds(), null);
  proc.stdout.emit('data', '"width":1920,"height":1080}\n');
  assert.equal(monitor.getBounds().width, 1920);
  proc.emit('exit');
  assert.equal(monitor.getBounds(), null);
  monitor.start();
  monitor.stop();
  assert.equal(stopped, true);
});
