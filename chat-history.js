/**
 * 聊天对话历史（主进程内存，不落盘）
 * ============================================================
 * 只记录用户在输入条里发起的轮次（打字 / 语音），戳一戳和主动搭话不算对话。
 * 挂件常驻运行，太久以前的话不该再被当成"刚才聊的"，
 * 所以每条记录带时间戳：超过 maxAgeMs 的不进请求，下一次写入时顺手丢弃。
 */

/** 默认有效期：30 分钟 */
const DEFAULT_MAX_AGE_MS = 30 * 60 * 1000;

/**
 * @param {{maxAgeMs?: number, now?: () => number}} [options]
 *   now 可注入，便于测试时间流逝
 */
function createChatHistory({ maxAgeMs = DEFAULT_MAX_AGE_MS, now = Date.now } = {}) {
  /** @type {Array<{role: 'user'|'assistant', content: string, at: number}>} */
  let turns = [];

  const isFresh = (turn) => now() - turn.at <= maxAgeMs;

  return {
    /** 记住一轮：用户发言 + 模型的原始回复（保持 JSON 格式，模型续写时风格一致） */
    push(userText, rawReply) {
      turns = turns.filter(isFresh);
      const at = now();
      turns.push({ role: 'user', content: userText, at });
      turns.push({ role: 'assistant', content: rawReply, at });
    },

    /** 供下一次请求使用的最近历史（只带 role / content） */
    forRequest() {
      return turns.filter(isFresh).map(({ role, content }) => ({ role, content }));
    },

    /** 忘掉整段对话（改了 AI 设置、关闭 AI 对话时） */
    clear() {
      turns = [];
    },

    size() {
      return turns.length;
    },
  };
}

module.exports = { createChatHistory, DEFAULT_MAX_AGE_MS };
