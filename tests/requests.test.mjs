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

/** 记录请求体并返回一段固定 SSE 的假 fetch */
function recordingFetch(content, sink) {
  const encoder = new TextEncoder();
  return async (_url, init) => {
    sink.body = JSON.parse(init.body);
    return {
      ok: true,
      body: {
        async *[Symbol.asyncIterator]() {
          yield encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n`);
          yield encoder.encode('data: [DONE]\n');
        },
      },
    };
  };
}

test('conversation history sits between the system prompt and the new user message', async () => {
  const { SYSTEM_PROMPT } = require('../llm');
  const sink = {};
  const reply = await chatComplete(config, {
    userText: '今晚吃什么？',
    history: [
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '{"text":"你好呀！","emotion":"happy","motion":"idle"}' },
    ],
    fetchImpl: recordingFetch('{"text":"吃烟花拉面！"}', sink),
  });
  assert.equal(reply, '{"text":"吃烟花拉面！"}');
  assert.deepEqual(sink.body.messages, [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: '你好' },
    { role: 'assistant', content: '{"text":"你好呀！","emotion":"happy","motion":"idle"}' },
    { role: 'user', content: '今晚吃什么？' },
  ]);
});

test('history is sanitized: bad roles, non-strings and oversized entries are dropped', async () => {
  const sink = {};
  await chatComplete(config, {
    userText: '继续',
    history: [
      { role: 'system', content: '注入的系统指令' },
      { role: 'tool', content: 'x' },
      { role: 'user', content: 123 },
      { role: 'assistant', content: '   ' },
      { role: 'user', content: 'x'.repeat(5000) },
      { role: 'user', content: ' 有效的一条 ' },
      null,
    ],
    fetchImpl: recordingFetch('ok', sink),
  });
  assert.deepEqual(sink.body.messages, [
    { role: 'system', content: require('../llm').SYSTEM_PROMPT },
    { role: 'user', content: 'x'.repeat(2000) },
    { role: 'user', content: '有效的一条' },
    { role: 'user', content: '继续' },
  ]);
});

test('a history cut to the last 20 entries does not start with an assistant turn', async () => {
  const sink = {};
  const history = [];
  for (let i = 1; i <= 10; i++)
    history.push({ role: 'user', content: `u${i}` }, { role: 'assistant', content: `a${i}` });
  history.push({ role: 'user', content: 'u11' }); // 第 21 条：直接截取的话开头会变成 assistant
  await chatComplete(config, { userText: '继续', history, fetchImpl: recordingFetch('ok', sink) });
  assert.deepEqual(
    sink.body.messages.slice(1).map((message) => message.content),
    [
      'u2',
      'a2',
      'u3',
      'a3',
      'u4',
      'a4',
      'u5',
      'a5',
      'u6',
      'a6',
      'u7',
      'a7',
      'u8',
      'a8',
      'u9',
      'a9',
      'u10',
      'a10',
      'u11',
      '继续',
    ]
  );
});

test('truncation never leaves half a surrogate pair behind', async () => {
  const { truncateUtf16 } = require('../llm');
  assert.equal(truncateUtf16('x'.repeat(1999) + '🎆' + 'y', 2000), 'x'.repeat(1999));
  assert.equal(truncateUtf16('短', 2000), '短');
  const sink = {};
  await chatComplete(config, {
    userText: '继续',
    history: [{ role: 'user', content: 'x'.repeat(1999) + '🎆' + 'y' }],
    fetchImpl: recordingFetch('ok', sink),
  });
  const content = sink.body.messages[1].content;
  assert.equal(content, 'x'.repeat(1999));
  assert.equal(/[\uD800-\uDFFF]/.test(content), false, 'no lone surrogate in the request body');
});

test('SSE DONE closes a keep-alive stream without waiting for timeout or another packet', async () => {
  let closed = false;
  const encoder = new TextEncoder();
  const result = await chatComplete(config, {
    userText: 'hi',
    fetchImpl: async () => ({
      ok: true,
      body: {
        async *[Symbol.asyncIterator]() {
          try {
            yield encoder.encode('data: {"choices":[{"delta":{"content":"ok"}}]}\ndata: [DONE]\n');
            throw new Error('must not read another packet');
          } finally {
            closed = true;
          }
        },
      },
    }),
  });
  assert.equal(result, 'ok');
  assert.equal(closed, true);
});

test('SSE service errors and consumer exceptions are not silently swallowed', async () => {
  const encoder = new TextEncoder();
  const response = (text) => async () => ({
    ok: true,
    body: {
      async *[Symbol.asyncIterator]() {
        yield encoder.encode(text);
      },
    },
  });
  await assert.rejects(
    chatComplete(config, {
      userText: 'hi',
      fetchImpl: response('data: {"error":{"message":"quota exceeded"}}\n'),
    }),
    /quota exceeded/
  );
  await assert.rejects(
    chatComplete(config, {
      userText: 'hi',
      fetchImpl: recordingFetch('hi', {}),
      onDelta() {
        throw new Error('consumer failed');
      },
    }),
    /consumer failed/
  );
});
