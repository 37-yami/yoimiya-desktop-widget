import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createSpeechPipeline } = require('../speech-pipeline');

test('first streamed sentence synthesizes immediately and following sentences stay in order', async () => {
  const calls = [],
    sent = [];
  let first;
  const pipeline = createSpeechPipeline({
    requestId: 'one',
    canSend: () => true,
    canSpeak: () => true,
    health: Promise.resolve(true),
    synthesize: (text) => {
      calls.push(text);
      return new Promise((resolve) => {
        first = resolve;
      });
    },
    send: (value) => sent.push(value),
  });
  pipeline.push('first');
  pipeline.push('second');
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(calls, ['first']);
  first(Buffer.from('wav1'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ['first', 'second']);
  first(Buffer.from('wav2'));
  await pipeline.drain();
  assert.deepEqual(
    sent.map((value) => value.text),
    ['first', 'second']
  );
});

test('failed synthesis falls back to text speech and cancellation drops late audio', async () => {
  let valid = true,
    calls = 0;
  const sent = [];
  const pipeline = createSpeechPipeline({
    requestId: 'one',
    canSend: () => valid,
    canSpeak: () => true,
    health: Promise.resolve(true),
    synthesize: async () => {
      calls++;
      throw new Error('offline');
    },
    send: (value) => sent.push(value),
  });
  pipeline.push('first');
  pipeline.push('second');
  await pipeline.drain();
  assert.equal(calls, 1);
  assert.deepEqual(
    sent.map((value) => value.audio),
    [null, null]
  );
  valid = false;
  pipeline.push('stale');
  await pipeline.drain();
  assert.equal(sent.length, 2);
});
