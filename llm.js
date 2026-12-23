/**
 * LLM 对话客户端（主进程）—— DeepSeek 兼容 OpenAI 协议
 * ============================================================
 * 配置来源（优先级：环境变量 > .env.local > 内置默认）：
 *   DEEPSEEK_API_KEY   必填，缺失时视为未启用（回落本地台词表）
 *   DEEPSEEK_MODEL     默认 deepseek-flash（可按服务端支持情况覆盖）
 *   DEEPSEEK_BASE_URL 默认 https://api.deepseek.com（中转站改这里）
 *
 * 优雅降级约定：chatComplete 任何异常都向调用方抛出，
 * 由调用方回落到本地 MP3 / 台词表，不影响挂件本体运行。
 */

const fs = require('fs');
const path = require('path');
const { requestDeadline } = require('./request');

const EMOTIONS = ['happy', 'shy', 'sad', 'excited', 'sleepy'];
const MOTIONS = ['idle', 'wave', 'jump', 'laugh'];

const SYSTEM_PROMPT = `你是长野原宵宫，稻妻"夏祭的女将"，烟花的继承人。
性格：热情健谈、爱打趣，三句话不离烟花和夏祭。
要求：口语化，每次回复不超过两句话。必须只输出 JSON（不要输出其他文字）：
{"text":"要说的话","emotion":"happy|shy|sad|excited|sleepy","motion":"idle|wave|jump|laugh"}`;

// ============================================================
// .env.local 解析（轻量实现，不引入 dotenv 依赖）
// ============================================================

/**
 * 解析 KEY=VALUE 文本为对象。
 * 规则：跳过空行与 # 开头的整行注释；值两侧的引号剥离。
 */
function parseEnvText(text) {
  const out = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

/** 读取 LLM 配置（env 优先于 .env.local） */
function loadLlmConfig(env = process.env, envFile = path.join(__dirname, '.env.local')) {
  let fileEnv = {};
  try {
    fileEnv = parseEnvText(fs.readFileSync(envFile, 'utf8'));
  } catch (_) {
    // .env.local 不存在 = 未配置，正常
  }
  const apiKey = env.DEEPSEEK_API_KEY || fileEnv.DEEPSEEK_API_KEY || '';
  // 模型名称由所用服务决定，允许通过环境变量或本地配置覆盖。
  const model = env.DEEPSEEK_MODEL || fileEnv.DEEPSEEK_MODEL || 'deepseek-flash';
  const baseUrl = (
    env.DEEPSEEK_BASE_URL ||
    fileEnv.DEEPSEEK_BASE_URL ||
    'https://api.deepseek.com'
  ).replace(/\/+$/, '');
  return { apiKey, model, baseUrl, enabled: Boolean(apiKey) };
}

// ============================================================
// 回复解析（容错提取 {text, emotion, motion}）
// ============================================================

/**
 * 从 LLM 回复文本中提取 JSON 三元组。
 * 尝试顺序：整串直接解析 → ```json 围栏 → 首个配平的 {...}。
 * emotion/motion 不在白名单时回落 happy/idle；无有效 text 返回 null。
 */
function parseLlmJson(text) {
  if (typeof text !== 'string') return null;
  const candidates = [text.trim()];

  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) candidates.push(fence[1].trim());

  const start = text.indexOf('{');
  if (start !== -1) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
      if (inString) {
        if (escaped) escaped = false;
        else if (text[i] === '\\') escaped = true;
        else if (text[i] === '"') inString = false;
        continue;
      }
      if (text[i] === '"') inString = true;
      else if (text[i] === '{') depth++;
      else if (text[i] === '}') {
        depth--;
        if (depth === 0) {
          candidates.push(text.slice(start, i + 1));
          break;
        }
      }
    }
  }

  for (const candidate of candidates) {
    try {
      const obj = JSON.parse(candidate);
      if (obj && typeof obj.text === 'string' && obj.text.trim()) {
        return {
          text: obj.text.trim(),
          emotion: EMOTIONS.includes(obj.emotion) ? obj.emotion : 'happy',
          motion: MOTIONS.includes(obj.motion) ? obj.motion : 'idle',
        };
      }
    } catch (_) {
      // 尝试下一个候选
    }
  }
  return null;
}

// ============================================================
// 流式切句器
// ============================================================

/**
 * 流式切句：feed() 每次喂入增量文本，返回本批切出的完整句子。
 * 按 。！？，断句（含分隔符本身），未断句的余量留在内部缓冲，
 * flush() 取出剩余部分（调用方在流结束时调用）。
 */
class SentenceSplitter {
  constructor(delimiters = '。！？，') {
    this.buf = '';
    this.delims = delimiters;
  }

  feed(delta) {
    this.buf += delta;
    const out = [];
    let i = 0;
    for (let j = 0; j < this.buf.length; j++) {
      if (this.delims.includes(this.buf[j])) {
        out.push(this.buf.slice(i, j + 1));
        i = j + 1;
      }
    }
    this.buf = this.buf.slice(i);
    return out;
  }

  flush() {
    const rest = this.buf.trim() ? [this.buf] : [];
    this.buf = '';
    return rest;
  }
}

/**
 * 流式 JSON text 字段提取器：
 * 边收 SSE 增量边找 "text":"..."，字段内容一到标点就切句产出，
 * 使第一句话先于整个 JSON 收完即可送 TTS（A4 流式管线核心）。
 *
 * 保留跨包转义状态，正确解码引号、反斜杠、换行及 Unicode 转义。
 */
class TextFieldStreamer {
  constructor() {
    this.buf = '';
    this.started = false;
    this.done = false;
    this.escape = '';
    this.splitter = new SentenceSplitter();
  }

  /**
   * 喂入增量，返回本批切出的完整句子。
   * 检测到闭合引号后进入 done 状态，后续 feed 一律返回空数组。
   */
  feed(delta) {
    if (this.done) return [];
    this.buf += delta;

    if (!this.started) {
      const m = this.buf.match(/"text"\s*:\s*"/);
      if (!m) return []; // 字段名可能还被拆在包边界，攒着
      this.started = true;
      this.buf = this.buf.slice(m.index + m[0].length);
    }

    let decoded = '';
    for (const ch of this.buf) {
      if (this.escape) {
        this.escape += ch;
        if (this.escape === '\\u' || (this.escape.startsWith('\\u') && this.escape.length < 6)) {
          continue;
        }
        try {
          decoded += JSON.parse('"' + this.escape + '"');
        } catch (_) {
          /* invalid JSON */
        }
        this.escape = '';
      } else if (ch === '\\') {
        this.escape = '\\';
      } else if (ch === '"') {
        this.buf = '';
        this.done = true;
        return [...this.splitter.feed(decoded), ...this.splitter.flush()];
      } else {
        decoded += ch;
      }
    }
    this.buf = '';
    return this.splitter.feed(decoded);
  }

  /** 流结束仍未见到闭合引号：把已收到的内容作为尾句返回 */
  flush() {
    if (this.done || !this.started) return [];
    this.done = true;
    const rest = this.buf;
    this.buf = '';
    return [...this.splitter.feed(rest), ...this.splitter.flush()];
  }
}

// ============================================================
// 多轮对话历史
// ============================================================

const HISTORY_ENTRY_LIMIT = 20;
const HISTORY_CONTENT_LIMIT = 2000;

/**
 * 按 UTF-16 长度截断，并且不在代理对中间切开——
 * 否则会留下半个 emoji，请求体里出现非法字符。
 */
function truncateUtf16(text, limit) {
  if (text.length <= limit) return text;
  return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '');
}

/**
 * 清洗对话历史：只保留 role 为 user/assistant、content 为非空字符串的条目，
 * 最多 20 条、每条内容截断到 2000 字符。系统指令不能经历史注入。
 */
function sanitizeHistory(history) {
  if (!Array.isArray(history)) return [];
  const kept = history
    .filter(
      (item) =>
        item &&
        (item.role === 'user' || item.role === 'assistant') &&
        typeof item.content === 'string' &&
        item.content.trim()
    )
    .slice(-HISTORY_ENTRY_LIMIT)
    .map((item) => ({
      role: item.role,
      content: truncateUtf16(item.content.trim(), HISTORY_CONTENT_LIMIT),
    }));
  // 截掉开头之后，第一条可能变成 assistant：部分 OpenAI 兼容后端不接受这种开头
  return kept[0]?.role === 'assistant' ? kept.slice(1) : kept;
}

// ============================================================
// API 调用（SSE 流式）
// ============================================================

/**
 * 流式对话补全。返回完整回复文本；onDelta 每收到一段增量即回调。
 * @param {object} config loadLlmConfig() 的结果
 * @param {{userText: string, history?: Array<{role: string, content: string}>, onDelta?: (s: string) => void, signal?: AbortSignal}} opts
 *   history — 之前的对话轮次，位于系统提示与本次 userText 之间
 */
async function chatComplete(
  config,
  { userText, history, memory, onDelta, signal, timeoutMs = 30000, fetchImpl = fetch }
) {
  if (!config.apiKey) throw new Error('未配置 DEEPSEEK_API_KEY（LLM 未启用）');
  const deadline = requestDeadline(signal, timeoutMs);
  try {
    const res = await fetchImpl(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          ...(memory
            ? [{ role: 'user', content: '以下是我保存的个人偏好，作为对话背景：' + memory }]
            : []),
          ...sanitizeHistory(history),
          { role: 'user', content: userText },
        ],
        stream: true,
        max_tokens: 200,
        temperature: 0.8,
      }),
      signal: deadline.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`LLM HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }

    // SSE 解析：行缓冲跨越 chunk 边界（一条 data: 可能被拆成两段网络包）
    let full = '';
    let lineBuf = '';
    let done = false;
    const decoder = new TextDecoder();
    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) return;
      const data = trimmed.slice(5).trim();
      if (!data) return;
      if (data === '[DONE]') {
        done = true;
        return;
      }
      let json;
      try {
        json = JSON.parse(data);
      } catch (_) {
        return; // Ignore non-JSON heartbeats, not errors from our consumer.
      }
      if (!json || typeof json !== 'object') return;
      if (json.error)
        throw new Error(
          `LLM 服务错误: ${typeof json.error === 'string' ? json.error : json.error.message || '未知错误'}`
        );
      const delta = json.choices?.[0]?.delta?.content;
      if (typeof delta === 'string' && delta) {
        full += delta;
        onDelta?.(delta);
      }
    };

    for await (const chunk of res.body) {
      lineBuf += decoder.decode(chunk, { stream: true });
      const lines = lineBuf.split('\n');
      lineBuf = lines.pop(); // 最后一段可能不完整，留到下一轮
      for (const line of lines) {
        handleLine(line);
        if (done) break;
      }
      if (done) break;
    }
    if (!done && lineBuf) handleLine(lineBuf);

    deadline.signal.throwIfAborted();
    return full;
  } finally {
    deadline.dispose();
  }
}

module.exports = {
  SYSTEM_PROMPT,
  EMOTIONS,
  MOTIONS,
  parseEnvText,
  loadLlmConfig,
  parseLlmJson,
  SentenceSplitter,
  TextFieldStreamer,
  sanitizeHistory,
  truncateUtf16,
  chatComplete,
};
