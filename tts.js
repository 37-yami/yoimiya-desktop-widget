/**
 * TTS 客户端 —— GPT-SoVITS api_v2（独立本地服务）
 * ============================================================
 * 前置：GPT-SoVITS Windows 整合包，启动 api_v2.py 监听
 *       http://127.0.0.1:9880（默认账号无需鉴权）
 *
 * 参考音频与对应文字由本地部署配置或设置页提供。
 * 服务不可用时，播放管线交由系统声音朗读同一段回复。
 */

const DEFAULT_TTS_BASE_URL = 'http://127.0.0.1:9880';
const { requestDeadline } = require('./request');

/**
 * 组装 api_v2 /tts 请求体（参数速查见任务书 A1）。
 * ref_audio_path / prompt_text 由情绪桶推导，可显式覆盖。
 */
function buildTtsPayload({ text, emotion = 'happy', refAudioPath, promptText, speedFactor = 1.0 }) {
  return {
    text,
    text_lang: 'zh',
    ref_audio_path: refAudioPath || `voices/ref/${emotion}.wav`,
    prompt_text: promptText || '参考音频对应的文本',
    prompt_lang: 'zh',
    text_split_method: 'cut5',
    batch_size: 1,
    speed_factor: speedFactor,
    media_type: 'wav',
    streaming_mode: false,
  };
}

/**
 * 合成语音，返回 wav Buffer。
 * 失败回包为 4xx + JSON（{message, data}），转为可读 Error 抛出。
 * @param {string} text 待合成文本（无 GPU 环境建议 ≤50 字）
 * @param {{baseUrl?: string, fetchImpl?: typeof fetch, ...payloadOpts}} opts
 */
async function ttsLocal(text, opts = {}) {
  const {
    baseUrl = DEFAULT_TTS_BASE_URL,
    fetchImpl = fetch,
    signal,
    timeoutMs = 120000,
    ...payloadOpts
  } = opts;
  const deadline = requestDeadline(signal, timeoutMs);
  try {
    const res = await fetchImpl(`${baseUrl}/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildTtsPayload({ text, ...payloadOpts })),
      signal: deadline.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      let detail = errText.slice(0, 200);
      try {
        const json = JSON.parse(errText);
        // api_v2 出错时 message 往往只是 "tts failed"，真正的原因（例如参考音频时长不合规）在 Exception 字段里
        detail =
          [json.message, json.Exception].filter(Boolean).join('：') ||
          JSON.stringify(json.data) ||
          detail;
      } catch (_) {
        // 非 JSON 回包，保留原文
      }
      throw new Error(`GPT-SoVITS ${res.status}: ${detail}`);
    }

    const buffer = Buffer.from(await res.arrayBuffer());
    deadline.signal.throwIfAborted();
    if (
      buffer.length < 44 ||
      buffer.toString('ascii', 0, 4) !== 'RIFF' ||
      buffer.toString('ascii', 8, 12) !== 'WAVE'
    ) {
      throw new Error('GPT-SoVITS 未返回有效 WAV 音频，请检查服务模型与参考音频配置');
    }
    return buffer;
  } finally {
    deadline.dispose();
  }
}

/**
 * 健康探测：服务在线返回 true，连接失败返回 false（不抛错）。
 * 确认 OpenAPI 中存在 /tts，避免将其他端口服务的 404 误认作已就绪。
 */
async function checkTtsHealth({
  baseUrl = DEFAULT_TTS_BASE_URL,
  fetchImpl = fetch,
  timeoutMs = 1500,
} = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/openapi.json`, {
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const schema = await res.json();
    return Boolean(schema?.paths?.['/tts']?.post);
  } catch (_) {
    return false; // ECONNREFUSED / 超时
  } finally {
    clearTimeout(timer);
  }
}

async function switchTtsWeights({
  baseUrl = DEFAULT_TTS_BASE_URL,
  gptWeights,
  sovitsWeights,
  fetchImpl = fetch,
  timeoutMs = 120000,
}) {
  const deadline = requestDeadline(undefined, timeoutMs);
  try {
    for (const [endpoint, file] of [
      ['set_gpt_weights', gptWeights],
      ['set_sovits_weights', sovitsWeights],
    ]) {
      const url = new URL(`${baseUrl.replace(/\/+$/, '')}/${endpoint}`);
      url.searchParams.set('weights_path', file);
      const response = await fetchImpl(url.href, { signal: deadline.signal });
      const body = await response.text();
      let message = body.trim();
      try {
        const parsed = JSON.parse(body);
        message = typeof parsed === 'string' ? parsed : parsed?.message;
      } catch (_) {
        /* Older api_v2 builds return plain text. */
      }
      if (!response.ok || message !== 'success') {
        throw new Error(`加载模型失败 ${response.status}: ${body.slice(0, 200)}`);
      }
    }
  } finally {
    deadline.dispose();
  }
}

module.exports = {
  DEFAULT_TTS_BASE_URL,
  buildTtsPayload,
  ttsLocal,
  checkTtsHealth,
  switchTtsWeights,
};
