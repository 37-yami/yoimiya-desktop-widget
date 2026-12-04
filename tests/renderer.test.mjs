import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const manifest = require('../characters/yoimiya/manifest.json');

async function renderer(options = {}) {
  const elements = new Map();
  const listeners = new Map();
  const timers = new Map();
  const calls = [];
  const chats = [];
  const docListeners = new Map();
  /** 测试里声明的元素父子关系（见返回值里的 child） */
  const parents = new Map();
  const counters = { starts: 0, stops: 0, closed: 0, enters: 0, leaves: 0 };
  let voiceAvailable = options.voiceAvailable ?? true;
  /** 为 true 时 startVoiceInput 这个 invoke 会被拒绝（模拟主进程抛错） */
  let voiceRejects = Boolean(options.voiceRejects);
  let nextTimer = 0;
  let complete;
  let reject;
  class Element {
    style = { setProperty() {} };
    textContent = '';
    value = '';
    placeholder = '';
    focused = false;
    classes = new Set();
    focus() {
      this.focused = true;
    }
    blur() {
      this.focused = false;
    }
    classList = {
      add: (...names) => names.forEach((n) => this.classes.add(n)),
      remove: (...names) => names.forEach((n) => this.classes.delete(n)),
      contains: (name) => this.classes.has(name),
    };
    events = new Map();
    addEventListener(name, cb) {
      this.events.set(name, cb);
    }
    appendChild() {}
    remove() {}
    /** 按测试里声明的父子关系判断（见返回值里的 child）；没有声明关系的元素视为"外部" */
    contains(target) {
      for (let node = target; node; node = parents.get(node)) if (node === this) return true;
      return false;
    }
    getBoundingClientRect() {
      return { left: 0, right: 240, top: 0, bottom: 350 };
    }
  }
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  const api = {
    getCharacter: () => manifest,
    getEmotionSprites: () => manifest.emotionSprites,
    getSettings: async () => ({ aiChatEnabled: true, soundEnabled: true, volume: 100 }),
    llmChat: (text, id, options) => {
      calls.push(id);
      chats.push({ text, options });
      return new Promise((resolve, fail) => {
        complete = resolve;
        reject = fail;
      });
    },
    cancelAiReply() {},
    dragWindowEnd() {},
    notifyMouseEnter() {
      counters.enters += 1;
    },
    notifyMouseLeave() {
      counters.leaves += 1;
    },
    chatPanelClosed() {
      counters.closed += 1;
    },
    startVoiceInput: async () => {
      counters.starts += 1;
      if (voiceRejects) throw new Error('无权使用语音输入');
      return voiceAvailable;
    },
    stopVoiceInput() {
      counters.stops += 1;
    },
  };
  for (const name of [
    'onAiChatToggled',
    'onLlmSentence',
    'onSpriteModeChanged',
    'onToggleSound',
    'onWindowHidden',
    'onWindowShown',
    'onTtsAudio',
    'onProactiveTrigger',
    'onOpenVolumePanel',
    'onPreferencesChanged',
    'onOpenChatPanel',
    'onCloseChatPanel',
    'onVoiceInputEvent',
  ]) {
    api[name] = (cb) => {
      const list = listeners.get(name) || [];
      list.push(cb);
      listeners.set(name, list);
    };
  }
  let plays = 0;
  const utterances = [];
  const context = {
    window: {
      electronAPI: api,
      location: { href: 'file:///widget.html' },
      speechSynthesis: {
        getVoices: () => [{ lang: 'zh-CN' }],
        speak: (value) => utterances.push(value),
        cancel() {},
      },
    },
    SpeechSynthesisUtterance: class {
      constructor(text) {
        this.text = text;
      }
    },
    document: {
      getElementById: element,
      createElement: () => new Element(),
      body: new Element(),
      addEventListener(name, cb) {
        docListeners.set(name, cb);
      },
    },
    setTimeout: (cb, ms) => {
      const id = ++nextTimer;
      timers.set(id, { cb, ms });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    setInterval() {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    console: { log() {}, warn() {} },
    URL,
    Blob,
    Audio: class extends Element {
      play() {
        plays++;
        return Promise.resolve();
      }
      pause() {}
    },
  };
  vm.runInNewContext(fs.readFileSync(new URL('../widget.js', import.meta.url), 'utf8'), context);
  await Promise.resolve();
  const emit = (name, value) => listeners.get(name)?.forEach((cb) => cb(value));
  const click = () => {
    const event = {
      button: 0,
      screenX: 0,
      screenY: 0,
      clientX: 0,
      clientY: 0,
      preventDefault() {},
    };
    element('yoimiyaWidget').events.get('mousedown')(event);
    element('yoimiyaWidget').events.get('mouseup')(event);
  };
  return {
    element,
    timers,
    calls,
    chats,
    counters,
    body: context.document.body,
    emit,
    click,
    complete: (value) => complete(value),
    fail: (error) => reject(error),
    plays: () => plays,
    utterances,
    /** 聊天输入条上的键盘事件 */
    key: (props) => element('chatInput').events.get('keydown')({ preventDefault() {}, ...props }),
    /** 声明 childId 是 parentId 的后代（供 contains() 判断） */
    child: (parentId, childId) => parents.set(element(childId), element(parentId)),
    docEmit: (name, event) => docListeners.get(name)?.(event),
    widget: () => context.window.__widget,
  };
}

test('thinking survives 4s and a late sentence restores visible bubble', async () => {
  const r = await renderer();
  r.click();
  assert.equal(
    [...r.timers.values()].some((t) => t.ms === 4000),
    false
  );
  r.element('speechBubble').classList.remove('show');
  r.element('speechBubble').classList.add('hide');
  r.emit('onLlmSentence', { requestId: r.calls[0], sentence: '你好！' });
  assert.equal(r.element('speechBubble').classList.contains('show'), true);
  assert.equal(r.element('bubbleText').textContent, '你好！');
});

test('hide cancels request; late text and audio cannot escape; next request remains usable', async () => {
  const r = await renderer();
  r.click();
  const id = r.calls[0];
  r.emit('onWindowHidden');
  r.emit('onLlmSentence', { requestId: id, sentence: 'stale' });
  r.emit('onTtsAudio', { requestId: id, audio: new Uint8Array([0]) });
  r.complete({ ok: true, text: 'stale', tts: 'local' });
  await Promise.resolve();
  assert.notEqual(r.element('bubbleText').textContent, 'stale');
  assert.equal(r.plays(), 0);
  r.emit('onWindowShown');
  r.click();
  assert.equal(r.calls.length, 2);
});

test('mute immediately suppresses a pending TTS result', async () => {
  const r = await renderer();
  r.click();
  r.emit('onToggleSound', false);
  r.emit('onTtsAudio', { requestId: r.calls[0], audio: new Uint8Array([0]) });
  r.complete({ ok: true, text: '你好', emotion: 'happy', tts: 'pending' });
  await Promise.resolve();
  for (const t of [...r.timers.values()]) if (t.ms === 4000) t.cb();
  assert.equal(r.plays(), 0);
});

test('system speech reads actual sentences sequentially and cancels queued speech on hide', async () => {
  const r = await renderer();
  r.click();
  const requestId = r.calls[0];
  r.emit('onTtsAudio', { requestId, text: '第一句', audio: null });
  r.emit('onTtsAudio', { requestId, text: '第二句', audio: null });
  assert.equal(r.utterances.length, 1);
  assert.equal(r.utterances[0].text, '第一句');
  r.utterances[0].onend();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(r.utterances.length, 2);
  assert.equal(r.utterances[1].text, '第二句');
  r.emit('onTtsAudio', { requestId, text: '第三句', audio: null });
  r.emit('onWindowHidden');
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(r.utterances.length, 2);
});

test('proactive off and all-day quiet hours both suppress automatic requests', async () => {
  const r = await renderer();
  r.emit('onPreferencesChanged', { proactiveEnabled: false });
  r.emit('onProactiveTrigger', { kind: 'idle' });
  assert.equal(r.calls.length, 0);
  r.emit('onPreferencesChanged', {
    proactiveEnabled: true,
    quietHoursEnabled: true,
    quietStartHour: 0,
    quietEndHour: 0,
  });
  r.emit('onProactiveTrigger', { kind: 'idle' });
  assert.equal(r.calls.length, 0);
  r.click();
  assert.equal(r.calls.length, 1, 'manual interaction remains available');
});

// ============================================================
// ⌨️ 聊天输入条 + 🎤 语音输入
// ============================================================

const VOICE_IDLE_STOP_MS = 2000;
const CHAT_HINT = '和宵宫说点什么，回车发送';
/** 聊天回复比戳一戳的回复在气泡里多留一会儿 */
const CHAT_REPLY_HIDE_MS = 12000;
/** 等渲染进程里的 async 流程全部走完（跨 realm 的 await 要多个微任务轮次） */
const settled = () => new Promise((resolve) => setImmediate(resolve));

/** 点击麦克风并等辅助进程就绪 */
async function startVoice(r) {
  r.element('chatMic').events.get('click')();
  await settled();
  r.emit('onVoiceInputEvent', { type: 'ready', culture: 'zh-CN' });
}

test('opening the chat bar focuses the input and keeps automatic chatter quiet until it closes', async () => {
  const r = await renderer();
  r.emit('onOpenChatPanel');
  assert.equal(r.body.classList.contains('chat-open'), true);
  assert.equal(r.element('chatInput').focused, true);
  r.emit('onProactiveTrigger', { kind: 'idle' });
  r.widget().showSystemBubbleWithEmotion({ text: '整点报时！', emotion: 'happy' });
  assert.equal(r.calls.length, 0, 'no proactive line while the user is in a conversation');
  assert.equal(
    r.element('speechBubble').classList.contains('show'),
    false,
    'no idle chatter either'
  );
  r.click();
  assert.match(
    r.chats[0].text,
    /戳了戳你/,
    'clicking the character is still a poke, not a typed message'
  );
  assert.equal(r.chats[0].options, undefined);
  r.emit('onCloseChatPanel');
  assert.equal(r.body.classList.contains('chat-open'), false);
  assert.equal(r.element('chatInput').focused, false);
});

test('Enter sends the typed text as a chat turn and clears the input; blank input is ignored', async () => {
  const r = await renderer();
  r.emit('onOpenChatPanel');
  r.element('chatInput').value = '  今晚放烟花吗？ ';
  r.key({ key: 'Enter' });
  assert.equal(r.chats.length, 1);
  assert.equal(r.chats[0].text, '今晚放烟花吗？');
  assert.equal(r.chats[0].options?.chat, true);
  assert.equal(r.element('chatInput').value, '');
  assert.equal(r.element('speechBubble').classList.contains('thinking'), true);
  r.key({ key: 'Enter' });
  assert.equal(r.chats.length, 1, 'an empty message is not sent');
  r.element('chatInput').value = '几点开始';
  r.element('chatSend').events.get('click')();
  assert.deepEqual(
    r.chats.map((chat) => [chat.text, chat.options?.chat]),
    [
      ['今晚放烟花吗？', true],
      ['几点开始', true],
    ]
  );
});

test('Enter that confirms an IME candidate does not send', async () => {
  const r = await renderer();
  r.emit('onOpenChatPanel');
  r.element('chatInput').value = 'nihao';
  r.key({ key: 'Enter', isComposing: true });
  r.key({ key: 'Enter', keyCode: 229 });
  assert.equal(r.chats.length, 0);
  assert.equal(r.element('chatInput').value, 'nihao');
});

test('Escape closes the bar and tells the main process', async () => {
  const r = await renderer();
  r.emit('onOpenChatPanel');
  r.key({ key: 'Escape' });
  assert.equal(r.body.classList.contains('chat-open'), false);
  assert.equal(r.counters.closed, 1);
  assert.equal(r.element('chatInput').focused, false);
});

test('a failed chat reply keeps the typed text and explains why instead of dropping to a local line', async () => {
  const r = await renderer();
  r.emit('onOpenChatPanel');
  r.element('chatInput').value = '今晚放烟花吗？';
  r.key({ key: 'Enter' });
  r.complete({
    ok: false,
    cancelled: false,
    error: 'LLM HTTP 400: unsupported model deepseek-v4.1-flash',
  });
  await settled();
  assert.equal(r.element('chatInput').value, '今晚放烟花吗？');
  assert.match(r.element('bubbleText').textContent, /模型名不对/);
  assert.equal(manifest.lines.includes(r.element('bubbleText').textContent), false);
  assert.equal(r.element('speechBubble').classList.contains('notice'), true);
  // 之后的正常回复不能再带着提示样式
  r.element('chatInput').value = '模型名我改好了';
  r.key({ key: 'Enter' });
  assert.equal(r.element('speechBubble').classList.contains('notice'), false);
  assert.equal(r.element('speechBubble').classList.contains('thinking'), true);
});

test('a broken chat call also hands the typed text back', async () => {
  const r = await renderer();
  r.emit('onOpenChatPanel');
  r.element('chatInput').value = '在吗';
  r.key({ key: 'Enter' });
  r.fail(new Error('llm-chat 调用异常'));
  await settled();
  assert.equal(r.element('chatInput').value, '在吗');
  assert.match(r.element('bubbleText').textContent, /没连上 AI/);
});

test('after AI is suspended the bar explains the state instead of ignoring input', async () => {
  const r = await renderer();
  r.emit('onOpenChatPanel');
  r.element('chatInput').value = '在吗';
  r.key({ key: 'Enter' });
  r.complete({
    ok: false,
    cancelled: false,
    suspended: true,
    error: 'LLM 未启用（无 key 或已因连续失败停用）',
  });
  await settled();
  assert.match(r.element('bubbleText').textContent, /重新连接 AI/);
  r.element('chatInput').value = '还在吗';
  r.key({ key: 'Enter' });
  assert.equal(r.chats.length, 1, 'nothing is sent while AI is suspended');
  assert.match(
    r.element('bubbleText').textContent,
    /重新连接 AI/,
    'while suspended the hint points at reconnecting, not at a menu item that is already ticked and greyed out'
  );
  assert.equal(r.element('chatInput').value, '还在吗');
});

test('sending while a reply is streaming replaces it with the new message', async () => {
  const r = await renderer();
  r.emit('onOpenChatPanel');
  r.element('chatInput').value = '第一句';
  r.key({ key: 'Enter' });
  r.element('chatInput').value = '第二句';
  r.key({ key: 'Enter' });
  assert.deepEqual(
    r.chats.map((chat) => chat.text),
    ['第一句', '第二句']
  );
  r.emit('onLlmSentence', { requestId: r.calls[0], sentence: '迟到的旧句子' });
  assert.notEqual(r.element('bubbleText').textContent, '迟到的旧句子');
  r.emit('onLlmSentence', { requestId: r.calls[1], sentence: '新回复' });
  assert.equal(r.element('bubbleText').textContent, '新回复');
});

test('voice input shows recognised speech live, stops after a pause and fills the input', async () => {
  const r = await renderer();
  r.emit('onOpenChatPanel');
  r.element('chatMic').events.get('click')();
  await settled();
  assert.equal(r.counters.starts, 1);
  assert.match(r.element('chatInput').placeholder, /麦克风/);
  r.emit('onVoiceInputEvent', { type: 'ready', culture: 'zh-CN' });
  assert.equal(r.element('chatMic').classList.contains('listening'), true);
  assert.equal(r.element('chatInput').placeholder, '🎤 请说话…');
  r.emit('onVoiceInputEvent', { type: 'hypothesis', text: '今天天气' });
  assert.equal(
    r.element('chatInput').value,
    '今天天气',
    'heard speech shows up in the field itself, so long sentences can scroll'
  );
  assert.equal(
    [...r.timers.values()].some((t) => t.ms === VOICE_IDLE_STOP_MS),
    false,
    'the pause timer only starts once a full phrase has been recognised'
  );
  r.emit('onVoiceInputEvent', { type: 'final', text: '今天天气怎么样', confidence: 0.8 });
  r.emit('onVoiceInputEvent', { type: 'hypothesis', text: '适合' });
  assert.equal(r.element('chatInput').value, '今天天气怎么样，适合');
  for (const t of [...r.timers.values()]) if (t.ms === VOICE_IDLE_STOP_MS) t.cb();
  assert.equal(r.counters.stops, 1);
  r.emit('onVoiceInputEvent', { type: 'end' });
  assert.equal(
    r.element('chatInput').value,
    '今天天气怎么样',
    'an unfinished hypothesis is dropped'
  );
  assert.equal(r.element('chatMic').classList.contains('listening'), false);
  assert.equal(r.element('chatInput').placeholder, CHAT_HINT);
  assert.equal(r.element('chatInput').focused, true);
});

test('sending with the keyboard while nothing is heard leaves the typed text untouched', async () => {
  const r = await renderer();
  r.emit('onOpenChatPanel');
  r.key({ key: 'Enter' });
  assert.equal(r.chats.length, 0);
  r.element('chatInput').value = '  直接打字  ';
  r.element('chatMic').events.get('click')();
  await settled();
  r.emit('onVoiceInputEvent', { type: 'ready', culture: 'zh-CN' });
  r.emit('onVoiceInputEvent', { type: 'end' });
  assert.equal(r.element('chatInput').value, '直接打字', 'nothing heard keeps the typed text');
});

test('recognised speech is appended to text that is already there', async () => {
  const r = await renderer();
  r.emit('onOpenChatPanel');
  r.element('chatInput').value = '宵宫。';
  await startVoice(r);
  r.emit('onVoiceInputEvent', { type: 'final', text: '今晚放烟花吗' });
  r.emit('onVoiceInputEvent', { type: 'end' });
  assert.equal(r.element('chatInput').value, '宵宫。今晚放烟花吗');
  r.element('chatInput').value = '宵宫';
  await startVoice(r);
  r.emit('onVoiceInputEvent', { type: 'final', text: '今晚' });
  r.emit('onVoiceInputEvent', { type: 'final', text: '放烟花吗' });
  r.emit('onVoiceInputEvent', { type: 'end' });
  assert.equal(r.element('chatInput').value, '宵宫，今晚，放烟花吗');
});

test('voice problems are reported and the microphone state is cleared', async () => {
  const r = await renderer();
  r.emit('onOpenChatPanel');
  await startVoice(r);
  r.emit('onVoiceInputEvent', { type: 'error', message: '没有可用的录音设备' });
  assert.match(r.element('bubbleText').textContent, /没有可用的录音设备/);
  r.emit('onVoiceInputEvent', { type: 'end' });
  assert.equal(r.element('chatMic').classList.contains('listening'), false);
  assert.equal(r.element('chatInput').placeholder, CHAT_HINT);
  const other = await renderer({ voiceAvailable: false });
  other.emit('onOpenChatPanel');
  other.element('chatMic').events.get('click')();
  await settled();
  assert.match(other.element('bubbleText').textContent, /用不了语音输入/);
  assert.equal(other.element('chatInput').placeholder, CHAT_HINT);
});

test('hiding the widget or switching AI chat off closes the bar and releases the microphone', async () => {
  const r = await renderer();
  r.emit('onOpenChatPanel');
  await startVoice(r);
  r.emit('onWindowHidden');
  assert.equal(r.body.classList.contains('chat-open'), false);
  assert.equal(r.counters.stops, 1);
  assert.equal(r.counters.closed, 1);
  r.emit('onWindowShown');
  r.emit('onOpenChatPanel');
  r.emit('onAiChatToggled', false);
  assert.equal(r.body.classList.contains('chat-open'), false);
});

test('clicks inside the bar keep the reply visible and take part in mouse pass-through switching', async () => {
  const r = await renderer();
  r.child('chatBar', 'chatInput');
  r.emit('onOpenChatPanel');
  r.element('chatInput').value = '你好';
  r.key({ key: 'Enter' });
  r.emit('onLlmSentence', { requestId: r.calls[0], sentence: '你好呀！' });
  r.docEmit('mouseup', { target: r.element('chatInput') });
  assert.equal(r.element('speechBubble').classList.contains('show'), true);
  r.docEmit('mouseup', { target: r.element('desktop') });
  assert.equal(
    r.element('speechBubble').classList.contains('show'),
    false,
    'a click elsewhere still hides it'
  );
  r.element('chatBar').events.get('mouseenter')();
  r.element('chatBar').events.get('mouseleave')();
  assert.deepEqual([r.counters.enters, r.counters.leaves], [1, 1]);
});

test('the mic and send buttons never keep keyboard focus for themselves', async () => {
  const r = await renderer();
  r.emit('onOpenChatPanel');
  r.element('chatInput').blur();
  let prevented = 0;
  r.element('chatMic').events.get('mousedown')({ preventDefault: () => (prevented += 1) });
  r.element('chatSend').events.get('mousedown')({ preventDefault: () => (prevented += 1) });
  assert.equal(
    prevented,
    2,
    'mousedown is cancelled, so the browser does not move focus onto the button'
  );
  r.element('chatSend').events.get('click')();
  assert.equal(r.element('chatInput').focused, true, 'typing continues right after clicking send');
  r.element('chatInput').blur();
  r.element('chatMic').events.get('click')(); // 开始听
  await settled();
  assert.equal(
    r.element('chatInput').focused,
    true,
    'Enter after clicking the mic reaches the input, not the button'
  );
});

test('common connection failures are translated into a hint a person can act on', async () => {
  const cases = [
    ['fetch failed', /网络/],
    ['LLM HTTP 402: Insufficient Balance', /余额/],
    ['LLM HTTP 503: upstream unavailable', /服务端/],
    ['LLM HTTP 500: Internal Server Error', /服务端/],
  ];
  for (const [error, hint] of cases) {
    const r = await renderer();
    r.emit('onOpenChatPanel');
    r.element('chatInput').value = '在吗';
    r.key({ key: 'Enter' });
    r.complete({ ok: false, cancelled: false, error });
    await settled();
    assert.match(r.element('bubbleText').textContent, hint, error);
    assert.doesNotMatch(r.element('bubbleText').textContent, /fetch failed|HTTP 50/, error);
  }
});

test('holding a key does not resend or toggle anything', async () => {
  const r = await renderer();
  r.emit('onOpenChatPanel');
  r.element('chatInput').value = '在吗';
  r.key({ key: 'Enter', repeat: true });
  assert.equal(r.chats.length, 0);
  r.key({ key: 'Escape', repeat: true });
  assert.equal(r.counters.closed, 0);
});

test('a late ready event cannot flip a session that is already winding down back to listening', async () => {
  const r = await renderer();
  r.emit('onOpenChatPanel');
  await startVoice(r);
  r.emit('onVoiceInputEvent', { type: 'final', text: '今晚天气怎么样', confidence: 0.8 });
  for (const t of [...r.timers.values()]) if (t.ms === VOICE_IDLE_STOP_MS) t.cb();
  r.emit('onVoiceInputEvent', { type: 'ready', culture: 'zh-CN' });
  assert.equal(r.element('chatMic').classList.contains('listening'), false);
  r.emit('onVoiceInputEvent', { type: 'end' });
  assert.equal(r.element('chatInput').value, '今晚天气怎么样');
});

test('a rejected voice request does not leave the bar stuck in "starting"', async () => {
  const r = await renderer({ voiceRejects: true });
  r.emit('onOpenChatPanel');
  r.element('chatMic').events.get('click')();
  await settled();
  assert.match(r.element('bubbleText').textContent, /语音输入/);
  assert.equal(r.element('chatInput').placeholder, CHAT_HINT);
  // 再点一次还能重新开始
  r.element('chatMic').events.get('click')();
  await settled();
  assert.equal(r.counters.starts, 2);
});

test('a chat reply stays on screen longer than a poke reply', async () => {
  const poked = await renderer();
  poked.click();
  poked.emit('onLlmSentence', { requestId: poked.calls[0], sentence: '戳一戳的回复' });
  assert.equal(
    [...poked.timers.values()].some((t) => t.ms === 4000),
    true
  );
  const r = await renderer();
  r.emit('onOpenChatPanel');
  r.element('chatInput').value = '今晚吃什么';
  r.key({ key: 'Enter' });
  r.emit('onLlmSentence', { requestId: r.calls[0], sentence: '吃烟花拉面！' });
  assert.equal(
    [...r.timers.values()].some((t) => t.ms === CHAT_REPLY_HIDE_MS),
    true
  );
  assert.equal(
    [...r.timers.values()].some((t) => t.ms === 4000),
    false
  );
});

test('while the microphone is busy she keeps quiet: no poke reply, no proactive line', async () => {
  const r = await renderer();
  r.emit('onOpenChatPanel');
  r.element('chatMic').events.get('click')(); // 还在开麦
  r.click();
  r.emit('onProactiveTrigger', { kind: 'idle' });
  assert.equal(r.chats.length, 0, 'nothing is requested while the mic is starting');
  await settled();
  r.emit('onVoiceInputEvent', { type: 'ready', culture: 'zh-CN' });
  r.click();
  r.emit('onProactiveTrigger', { kind: 'idle' });
  assert.equal(r.chats.length, 0, "her voice would be recognised as the user's words");
});
