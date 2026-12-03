import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chatComplete, TextFieldStreamer } = require('../llm');
const { ttsLocal } = require('../tts');

const config = { apiKey: 'test', baseUrl: 'http://localhost', model: 'test' };
const hangingFetch = (_url, { signal }) =>
  new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });

test('LLM and TTS deadlines release hanging requests', async () => {
  await assert.rejects(
    chatComplete(config, { userText: 'hi', timeoutMs: 20, fetchImpl: hangingFetch }),
    /超时/
  );
  await assert.rejects(ttsLocal('hi', { timeoutMs: 20, fetchImpl: hangingFetch }), /超时/);
});

test('cancellation propagates to network and streaming response body', async () => {
  const controller = new AbortController();
  const reply = chatComplete(config, {
    userText: 'hi',
    signal: controller.signal,
    fetchImpl: hangingFetch,
  });
  controller.abort(new Error('cancelled'));
  await assert.rejects(reply, /cancelled/);
  await assert.rejects(
    chatComplete(config, {
      userText: 'hi',
      timeoutMs: 20,
      fetchImpl: async (_url, { signal }) => ({
        ok: true,
        body: {
          async *[Symbol.asyncIterator]() {
            yield await hangingFetch('', { signal });
          },
        },
      }),
    }),
    /超时/
  );
});

test('JSON text escapes survive every possible network boundary', () => {
  const text = '她说"你好"，路径 C:\\pet\n下一句！雪花❄';
  const json = JSON.stringify({ text, emotion: 'happy' });
  for (let boundary = 0; boundary < json.length; boundary++) {
    const streamer = new TextFieldStreamer();
    const output = [
      ...streamer.feed(json.slice(0, boundary)),
      ...streamer.feed(json.slice(boundary)),
      ...streamer.flush(),
    ].join('');
    assert.equal(output, text, `boundary ${boundary}`);
  }
  const streamer = new TextFieldStreamer();
  assert.equal(
    [...'{"text":"\\u4f60\\u597d！"}'].flatMap((ch) => streamer.feed(ch)).join(''),
    '你好！'
  );
});

test('SSE handles split UTF-8 packets and final line without newline', async () => {
  const content = JSON.stringify({ text: '你好！' });
  const bytes = new TextEncoder().encode(
    'data: ' + JSON.stringify({ choices: [{ delta: { content } }] })
  );
  const deltas = [];
  const result = await chatComplete(config, {
    userText: 'hi',
    onDelta: (d) => deltas.push(d),
    fetchImpl: async () => ({
      ok: true,
      body: {
        async *[Symbol.asyncIterator]() {
          for (const byte of bytes) yield new Uint8Array([byte]);
        },
      },
    }),
  });
  assert.equal(result, content);
  assert.equal(deltas.join(''), content);
});
