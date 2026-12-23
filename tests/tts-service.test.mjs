import test from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createVoiceService, restoreJiebaData } = require('../tts-service');

function deployment(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-service-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const runtime = path.join(directory, 'runtime');
  fs.mkdirSync(runtime);
  const files = Object.fromEntries(
    ['python.exe', 'api_v2.py', 'gpt.ckpt', 'voice.pth', 'ref.wav'].map((file) => {
      const target = path.join(runtime, file);
      fs.writeFileSync(target, 'fixture');
      return [file, target];
    })
  );
  fs.writeFileSync(
    path.join(directory, 'yoimiya-voice.local.json'),
    JSON.stringify({
      version: 1,
      runtimePath: runtime,
      pythonPath: files['python.exe'],
      device: 'cuda',
      ttsRefAudioPath: files['ref.wav'],
      variants: [
        { id: 'v4-r128:long', gptWeights: files['gpt.ckpt'], sovitsWeights: files['voice.pth'] },
      ],
    })
  );
  return { directory, presetId: 'v4-r128:long', baseUrl: 'http://127.0.0.1:9880' };
}

test('offline service starts hidden once, reports progress and waits for readiness before proceeding', async (t) => {
  const config = deployment(t);
  const progress = [];
  let calls = 0,
    spawns = 0,
    clock = 0,
    killed = 0;
  const child = new EventEmitter();
  child.kill = () => {
    killed++;
  };
  const service = createVoiceService({
    health: async () => ++calls >= 4,
    onProgress: (value) => progress.push(value),
    now: () => clock,
    sleep: async () => {
      clock += 1000;
    },
    spawnImpl: (python, args, options) => {
      spawns++;
      assert.ok(python.endsWith('python.exe'));
      assert.equal(options.windowsHide, true);
      assert.equal(args[0], '-u');
      assert.equal(args[args.indexOf('-p') + 1], '9880');
      const yaml = JSON.parse(fs.readFileSync(args.at(-1), 'utf8')).custom;
      assert.equal(yaml.version, 'v4');
      assert.ok(yaml.t2s_weights_path.endsWith('gpt.ckpt'));
      return child;
    },
  });
  const first = service.ensure(config);
  assert.equal(service.ensure(config), first, 'overlapping requests share the same startup');
  await first;
  assert.equal(spawns, 1);
  assert.ok(progress.some((p) => p.stage === 'starting' && p.message.includes('已等待')));
  assert.equal(service.getState().stage, 'online');
  service.stop();
  assert.equal(killed, 1);
});

test('an already running service is reused and never killed by the widget', async () => {
  const service = createVoiceService({
    health: async () => true,
    spawnImpl: () => {
      throw new Error('must not spawn');
    },
  });
  await service.ensure({ directory: 'unused', baseUrl: 'http://127.0.0.1:9880' });
  service.stop();
  assert.equal(service.getState().stage, 'online');
});

test('a briefly unresponsive owned service is awaited instead of spawning a duplicate', async (t) => {
  const config = deployment(t);
  let checks = 0,
    spawned = 0,
    clock = 0;
  const child = new EventEmitter();
  child.kill = () => {};
  const service = createVoiceService({
    health: async () => ++checks !== 1 && checks !== 3,
    now: () => clock,
    sleep: async () => {
      clock += 1000;
    },
    spawnImpl: () => {
      spawned++;
      return child;
    },
  });
  await service.ensure(config);
  await service.ensure(config);
  assert.equal(spawned, 1);
  assert.equal(service.getState().stage, 'online');
  service.stop();
});

test('an early process exit exposes its log instead of waiting for a timeout', async (t) => {
  const config = deployment(t);
  const child = new EventEmitter();
  child.kill = () => {};
  const service = createVoiceService({
    health: async () => false,
    now: () => 0,
    spawnImpl: () => child,
    sleep: async () => {
      fs.appendFileSync(
        path.join(config.directory, 'yoimiya-voice-service.log'),
        'Missing dependency: torch\n'
      );
      child.emit('exit', 2);
    },
  });
  await assert.rejects(service.ensure(config), /Missing dependency: torch/);
  assert.equal(service.getState().stage, 'error');
});

test('startup timeout terminates only the process created for this attempt', async (t) => {
  const config = deployment(t);
  let clock = 0,
    killed = 0;
  const child = new EventEmitter();
  child.kill = () => {
    killed++;
  };
  const service = createVoiceService({
    health: async () => false,
    spawnImpl: () => child,
    now: () => clock,
    timeoutMs: 20,
    sleep: async () => {
      clock += 10;
    },
  });
  await assert.rejects(service.ensure(config), /启动超时/);
  assert.equal(killed, 1);
});

test('jieba repair checks both hashes before writing, and never overwrites existing data', (t) => {
  const { directory } = deployment(t);
  const python = path.join(directory, 'runtime', 'python.exe');
  const site = path.join(directory, 'runtime', 'Lib', 'site-packages');
  const file = (name) => path.join(site, name);
  for (const name of ['jieba/analyse', 'jieba_fast/analyse', 'jieba_fast-0.53.dist-info'])
    fs.mkdirSync(file(name), { recursive: true });
  fs.writeFileSync(file('jieba_fast/__init__.py'), '');
  const names = ['dict.txt', 'analyse/idf.txt'];
  const entries = names.map((name) => {
    fs.writeFileSync(file('jieba/' + name), name);
    return (
      'jieba_fast/' +
      name +
      ',sha256=' +
      createHash('sha256').update(name).digest('base64url') +
      ',' +
      name.length
    );
  });
  fs.writeFileSync(file('jieba_fast-0.53.dist-info/RECORD'), entries.join('\r\n'));
  fs.writeFileSync(file('jieba/analyse/idf.txt'), 'x'.repeat(names[1].length));
  assert.throws(() => restoreJiebaData(python), /idf.txt/);
  assert.equal(fs.existsSync(file('jieba_fast/dict.txt')), false);
  fs.writeFileSync(file('jieba/analyse/idf.txt'), names[1]);
  assert.deepEqual(restoreJiebaData(python), names);
  for (const name of names) assert.equal(fs.readFileSync(file('jieba_fast/' + name), 'utf8'), name);
  fs.writeFileSync(file('jieba_fast/dict.txt'), 'custom');
  assert.deepEqual(restoreJiebaData(python), []);
  assert.equal(fs.readFileSync(file('jieba_fast/dict.txt'), 'utf8'), 'custom');
});
