import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

test('buildTtsPayload 按任务书参数速查组装请求体', () => {
  const { buildTtsPayload } = require('../tts.js');
  const p = buildTtsPayload({
    text: '烟花易逝，人情长存',
    emotion: 'happy',
    promptText: '参考音频文本',
  });
  assert.equal(p.text, '烟花易逝，人情长存');
  assert.equal(p.text_lang, 'zh');
  assert.equal(p.prompt_lang, 'zh');
  assert.equal(p.ref_audio_path, 'voices/ref/happy.wav');
  assert.equal(p.prompt_text, '参考音频文本');
  assert.equal(p.text_split_method, 'cut5');
  assert.equal(p.batch_size, 1);
  assert.equal(p.media_type, 'wav');
  assert.equal(p.streaming_mode, false);
});

test('ttsLocal 成功返回 Buffer（注入假 fetch）', async () => {
  const { ttsLocal } = require('../tts.js');
  const wav = Buffer.alloc(48);
  wav.write('RIFF');
  wav.write('WAVE', 8);
  const bytes = new Uint8Array(wav);
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    arrayBuffer: async () => bytes.buffer,
  });
  const buf = await ttsLocal('你好', { fetchImpl: fakeFetch });
  assert.ok(Buffer.isBuffer(buf));
  assert.deepEqual(buf, wav);
});

test('ttsLocal 失败回包（400 + JSON）转为可读错误', async () => {
  const { ttsLocal } = require('../tts.js');
  const fakeFetch = async () => ({
    ok: false,
    status: 400,
    text: async () => JSON.stringify({ message: 'text 为空', data: null }),
  });
  await assert.rejects(
    () => ttsLocal('', { fetchImpl: fakeFetch }),
    (err) => {
      assert.match(err.message, /GPT-SoVITS 400/);
      assert.match(err.message, /text 为空/);
      return true;
    }
  );
});

test('ttsLocal 把 api_v2 放在 Exception 字段里的真实原因带出来', async () => {
  const { ttsLocal } = require('../tts.js');
  const fakeFetch = async () => ({
    ok: false,
    status: 400,
    text: async () =>
      JSON.stringify({
        message: 'tts failed',
        Exception: '参考音频在3~10秒范围外，请更换！',
        data: null,
      }),
  });
  await assert.rejects(
    () => ttsLocal('你好', { fetchImpl: fakeFetch }),
    /tts failed：参考音频在3~10秒范围外/
  );
});

test('checkTtsHealth 服务未启动时返回 false 而非抛错', async () => {
  const { checkTtsHealth } = require('../tts.js');
  const fakeFetch = async () => {
    throw new Error('fetch failed'); // ECONNREFUSED 等价物
  };
  assert.equal(await checkTtsHealth({ fetchImpl: fakeFetch, timeoutMs: 50 }), false);
});

test('checkTtsHealth 服务在线返回 true', async () => {
  const { checkTtsHealth } = require('../tts.js');
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ paths: { '/tts': { post: {} } } }),
  });
  assert.equal(await checkTtsHealth({ fetchImpl: fakeFetch, timeoutMs: 50 }), true);
});

test('health rejects unrelated servers and successful HTTP responses must contain WAV audio', async () => {
  const { checkTtsHealth, ttsLocal } = require('../tts.js');
  assert.equal(
    await checkTtsHealth({ fetchImpl: async () => ({ ok: false, status: 404 }) }),
    false
  );
  assert.equal(
    await checkTtsHealth({
      fetchImpl: async () => ({ ok: true, json: async () => ({ paths: {} }) }),
    }),
    false
  );
  await assert.rejects(
    ttsLocal('你好', {
      fetchImpl: async () => ({
        ok: true,
        arrayBuffer: async () => Buffer.from('{"error":"failed"}'),
      }),
    }),
    /WAV/
  );
});

test('switching model pairs encodes Windows paths and does not continue after an error', async () => {
  const { switchTtsWeights } = require('../tts.js');
  const calls = [];
  await switchTtsWeights({
    gptWeights: 'E:/模型/long.ckpt',
    sovitsWeights: 'E:/模型/voice.pth',
    fetchImpl: async (url) => {
      calls.push(new URL(url));
      return {
        ok: true,
        text: async () => (calls.length === 1 ? '"success"' : '{"message":"success"}'),
      };
    },
  });
  assert.deepEqual(
    calls.map((url) => url.pathname),
    ['/set_gpt_weights', '/set_sovits_weights']
  );
  assert.equal(calls[0].searchParams.get('weights_path'), 'E:/模型/long.ckpt');
  let count = 0;
  await assert.rejects(
    switchTtsWeights({
      gptWeights: 'a',
      sovitsWeights: 'b',
      fetchImpl: async () => {
        count++;
        return { ok: false, status: 400, text: async () => 'missing base' };
      },
    }),
    /missing base/
  );
  assert.equal(count, 1);
});
