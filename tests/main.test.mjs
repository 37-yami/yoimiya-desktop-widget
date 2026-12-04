import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

function mainHarness(overrides = {}, llm = {}) {
  const settings = { ...require('../store').defaults(), ...overrides };
  const windows = [];
  const sent = [];
  const handlers = new Map();
  // 语音输入辅助进程的桩：只记录调用，不真的开麦克风
  const voice = { starts: 0, stops: 0, stopOptions: [], onEvent: null };
  let ready, menu, foreground, changed;
  const display = {
    bounds: { x: 100, y: 0, width: 1920, height: 1080 },
    workArea: { x: 100, y: 40, width: 1920, height: 1040 },
  };
  const app = new EventEmitter();
  Object.assign(app, {
    isPackaged: true,
    requestSingleInstanceLock: () => true,
    whenReady: () => ({
      then: (cb) => {
        ready = cb;
      },
    }),
    quit() {},
  });
  class Window extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.position = [options.x, options.y];
      this.webContents = new EventEmitter();
      this.webContents.send = (...args) => sent.push(args);
      this.webContents.focus = () => {};
      this.webContents.setWindowOpenHandler = () => {};
      windows.push(this);
    }
    loadFile() {}
    show() {}
    hide() {}
    focus() {}
    isDestroyed() {
      return false;
    }
    setAlwaysOnTop(value) {
      this.top = value;
    }
    setOpacity(value) {
      this.opacity = value;
    }
    setBackgroundColor() {}
    setIgnoreMouseEvents() {}
    getPosition() {
      return this.position;
    }
    setPosition(...pos) {
      this.position = pos;
    }
    getBounds() {
      return { x: this.position[0], y: this.position[1], width: 240, height: 350 };
    }
  }
  class Tray extends EventEmitter {
    setToolTip() {}
    setContextMenu() {}
  }
  const ipcMain = new EventEmitter();
  ipcMain.handle = (name, handler) => handlers.set(name, handler);
  const screen = new EventEmitter();
  Object.assign(screen, {
    getPrimaryDisplay: () => display,
    getDisplayMatching: () => display,
    screenToDipRect: (_win, r) => r,
  });
  const electron = {
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (value) => Buffer.from('protected:' + value),
      decryptString: (value) => value.toString().slice('protected:'.length),
    },
    app,
    BrowserWindow: Window,
    Tray,
    screen,
    ipcMain,
    powerMonitor: new EventEmitter(),
    nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
    Menu: {
      buildFromTemplate: (template) => {
        menu = template;
        return { popup() {} };
      },
    },
  };
  const context = {
    __dirname: path.resolve('.'),
    process: { env: {}, argv: [], execPath: process.execPath },
    console,
    setInterval: () => 1,
    clearInterval() {},
    AbortController,
    Buffer,
    require(name) {
      if (name === 'electron') return electron;
      if (name === './store')
        return {
          initStore() {},
          getSetting: (key) => settings[key],
          setSetting: (key, value) => {
            settings[key] = value;
          },
        };
      if (name === './llm')
        return { ...require('../llm'), loadLlmConfig: () => ({ enabled: false }), ...llm };
      if (name === './voice-input')
        return {
          createVoiceInput: ({ onEvent }) => {
            voice.onEvent = onEvent;
            return {
              start: () => {
                voice.starts += 1;
                return true;
              },
              stop: (options) => {
                voice.stops += 1;
                voice.stopOptions.push(options);
              },
            };
          },
        };
      if (name === './fullscreen')
        return {
          coversDisplay: require('../fullscreen').coversDisplay,
          createFullscreenMonitor: ({ onChange }) => {
            changed = onChange;
            return { start() {}, stop() {}, getBounds: () => foreground };
          },
        };
      return name.startsWith('./') ? require('../' + name.slice(2)) : require(name);
    },
  };
  vm.runInNewContext(fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8'), context);
  ready();
  return {
    window: windows[0],
    windows,
    handlers,
    settings,
    sent,
    ipc: ipcMain,
    voice,
    fullscreen(rect) {
      foreground = rect;
      changed();
      changed();
    },
    menu() {
      windows[0].webContents.emit('context-menu', { preventDefault() {} });
      return menu;
    },
  };
}

test('startup applies saved non-topmost state and includes taskbar work area origin', () => {
  const h = mainHarness({ alwaysOnTop: false });
  assert.equal(h.window.options.alwaysOnTop, false);
  assert.equal(h.window.top, false);
  assert.deepEqual(h.window.position, [100 + 1920 - 240 - 24, 40 + 1040 - 350 - 16]);
});

test('disabling fullscreen avoidance restores renderer hidden state', () => {
  const h = mainHarness();
  h.fullscreen({ x: 100, y: 0, width: 1920, height: 1080 });
  assert.equal(h.window.opacity, 0);
  assert.ok(h.sent.some(([name]) => name === 'window-hidden'));
  h.menu()
    .find((item) => item.label?.includes('全屏应用'))
    .click({ checked: false });
  assert.equal(h.window.opacity, 1);
  assert.ok(h.sent.some(([name]) => name === 'window-shown'));
});

test('settings IPC restricts callers, persists preferences and never returns a saved key', () => {
  const h = mainHarness();
  h.menu()
    .find((item) => item.label?.includes('偏好设置'))
    .click();
  const event = { sender: h.windows[1].webContents };
  assert.throws(() => h.handlers.get('get-preferences')({ sender: {} }), /无权/);
  const result = h.handlers.get('save-preferences')(event, {
    proactiveEnabled: false,
    llmBaseUrl: 'https://example.com/v1/',
    llmModel: 'test-model',
    apiKey: 'test-secret',
  });
  assert.equal(result.ok, true);
  assert.equal(h.settings.proactiveEnabled, false);
  assert.equal(h.settings.llmBaseUrl, 'https://example.com/v1');
  assert.notEqual(h.settings.llmApiKeyEncrypted, 'test-secret');
  assert.equal(
    JSON.stringify(h.handlers.get('get-preferences')(event)).includes('test-secret'),
    false
  );
  const invalid = h.handlers.get('save-preferences')(event, {
    llmBaseUrl: 'file:///etc',
    llmModel: 'test',
  });
  assert.equal(invalid.ok, false);
  assert.equal(h.settings.llmBaseUrl, 'https://example.com/v1');
});

/** 走一遍真实流程：右键打开设置页，保存 Key / 接口 / 模型 */
function saveAiSettings(h) {
  h.menu()
    .find((item) => item.label?.includes('偏好设置'))
    .click();
  const settingsEvent = { sender: h.windows[1].webContents };
  const saved = h.handlers.get('save-preferences')(settingsEvent, {
    llmBaseUrl: 'https://example.com/v1',
    llmModel: 'test-model',
    apiKey: 'test-secret',
  });
  assert.equal(saved.ok, true);
  return settingsEvent;
}

/** 在设置页保存 Key 的前提下，右键勾选「AI 对话」 */
function enableAiChat(h) {
  saveAiSettings(h);
  const item = h.menu().find((item) => item.label?.includes('AI 对话'));
  assert.equal(item.enabled, true);
  item.click({ checked: true });
  return { sender: h.window.webContents };
}

const rawReply = (n) => `{"text":"回复${n}","emotion":"happy","motion":"idle"}`;

test('chat turns carry the recent conversation and are remembered; pokes stay out of it', async () => {
  const requests = [];
  const h = mainHarness(
    {},
    {
      chatComplete: async (_config, options) => {
        requests.push(options);
        return rawReply(requests.length);
      },
    }
  );
  const event = enableAiChat(h);
  const chat = (text, id) => h.handlers.get('llm-chat')(event, text, id, { chat: true });
  assert.equal((await chat('今晚放烟花吗？', 'r1')).ok, true);
  assert.equal((await chat('几点开始？', 'r2')).ok, true);
  assert.deepEqual(requests[0].history, []);
  assert.deepEqual(requests[1].history, [
    { role: 'user', content: '今晚放烟花吗？' },
    { role: 'assistant', content: rawReply(1) },
  ]);
  await h.handlers.get('llm-chat')(event, '[场景：用户戳了戳你，现在是晚上]', 'r3');
  assert.equal(requests[2].history.length, 0, 'a poke is not part of the conversation');
  await chat('还有别的吗？', 'r4');
  assert.deepEqual(
    requests[3].history.map((message) => message.content),
    ['今晚放烟花吗？', rawReply(1), '几点开始？', rawReply(2)]
  );
});

test('chat mode is limited to the widget window, needs AI chat on, and forgets the conversation when AI settings change', async () => {
  const requests = [];
  const h = mainHarness(
    {},
    {
      chatComplete: async (_config, options) => {
        requests.push(options);
        return rawReply(1);
      },
    }
  );
  const refused = await h.handlers.get('llm-chat')({ sender: h.window.webContents }, '你好', 'r1', {
    chat: true,
  });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /没有开启/);
  assert.equal(requests.length, 0);
  const event = enableAiChat(h);
  await assert.rejects(
    h.handlers.get('llm-chat')({ sender: {} }, '你好', 'r2', { chat: true }),
    /无权/
  );
  await h.handlers.get('llm-chat')(event, '记住了吗', 'r3', { chat: true });
  const saved = h.handlers.get('save-preferences')(
    { sender: h.windows[1].webContents },
    {
      llmBaseUrl: 'https://example.com/v1',
      llmModel: 'another-model',
    }
  );
  assert.equal(saved.ok, true);
  await h.handlers.get('llm-chat')(event, '刚才我说了什么', 'r4', { chat: true });
  assert.deepEqual(requests.at(-1).history, [], 'a changed AI setup starts a fresh conversation');
});

test('a failed chat reply is reported and not remembered', async () => {
  let fail = true;
  const requests = [];
  const h = mainHarness(
    {},
    {
      chatComplete: async (_config, options) => {
        requests.push(options);
        if (fail) throw new Error('LLM HTTP 401: Invalid API key');
        return rawReply(1);
      },
    }
  );
  const event = enableAiChat(h);
  const failed = await h.handlers.get('llm-chat')(event, '你好', 'r1', { chat: true });
  assert.equal(failed.ok, false);
  assert.equal(failed.cancelled, false);
  assert.match(failed.error, /401/);
  fail = false;
  await h.handlers.get('llm-chat')(event, '再来', 'r2', { chat: true });
  assert.deepEqual(requests[1].history, []);
});

test('the chat menu item tracks the bar, focuses the widget and needs AI chat switched on', () => {
  const h = mainHarness();
  const chatItem = () => h.menu().find((item) => item.label?.includes('和宵宫聊天'));
  assert.equal(chatItem().enabled, false);
  assert.match(chatItem().label, /未配置\/已停用/, 'nothing configured yet');
  saveAiSettings(h);
  assert.equal(chatItem().enabled, false, 'configured, but AI chat is still off');
  assert.match(chatItem().label, /先勾选 AI 对话/);
  h.menu()
    .find((item) => item.label?.includes('AI 对话'))
    .click({ checked: true });
  assert.equal(chatItem().enabled, true);
  assert.equal(chatItem().checked, false);
  let focused = false;
  h.window.focus = () => {
    focused = true;
  };
  chatItem().click({ checked: true });
  assert.ok(h.sent.some(([name]) => name === 'open-chat-panel'));
  assert.equal(focused, true, 'typing needs the widget window in front');
  assert.equal(chatItem().checked, true);
  h.ipc.emit('chat-panel-closed', { sender: {} });
  assert.equal(chatItem().checked, true, 'other windows cannot report the bar state');
  h.ipc.emit('chat-panel-closed', { sender: h.window.webContents });
  assert.equal(chatItem().checked, false);
  chatItem().click({ checked: true });
  chatItem().click({ checked: false });
  assert.ok(h.sent.some(([name]) => name === 'close-chat-panel'));
});

test('voice input is limited to the widget window, forwards helper events and stops when the widget hides', () => {
  const h = mainHarness();
  const start = h.handlers.get('voice-input-start');
  const stop = h.handlers.get('voice-input-stop');
  assert.throws(() => start({ sender: {} }), /无权/);
  assert.throws(() => stop({ sender: {} }), /无权/);
  assert.equal(start({ sender: h.window.webContents }), true);
  assert.equal(h.voice.starts, 1);
  h.voice.onEvent({ type: 'ready', culture: 'zh-CN' });
  assert.ok(h.sent.some(([name, event]) => name === 'voice-input-event' && event.type === 'ready'));
  stop({ sender: h.window.webContents });
  assert.equal(
    h.voice.stopOptions[0]?.immediate,
    undefined,
    'a stop asked for by the page keeps the grace period'
  );
  start({ sender: h.window.webContents });
  h.window.webContents.emit('did-start-loading');
  assert.equal(h.voice.stops, 2, 'a reloading page must not leave the microphone open');
  assert.equal(h.voice.stopOptions[1]?.immediate, true, 'no grace period once the page is gone');
  start({ sender: h.window.webContents });
  h.fullscreen({ x: 100, y: 0, width: 1920, height: 1080 });
  assert.equal(h.voice.stops, 3, 'hidden for a fullscreen app → microphone closed');
  assert.equal(h.voice.stopOptions[2]?.immediate, true);
  assert.equal(start({ sender: h.window.webContents }), false);
});

test('right-clicking the chat input keeps the system menu for copy and paste', () => {
  const h = mainHarness();
  let prevented = 0;
  const event = (params) => ({ params, preventDefault: () => (prevented += 1) });
  h.window.webContents.emit('context-menu', event({ x: 10, y: 10 }));
  assert.equal(prevented, 1, 'the widget itself gets the custom menu');
  h.window.webContents.emit('context-menu', event({ x: 10, y: 10, isEditable: true }));
  assert.equal(prevented, 1, 'an editable field keeps the native menu');
});

test('a long chat message is cut at 300 characters without leaving half an emoji behind', async () => {
  const requests = [];
  const h = mainHarness(
    {},
    {
      chatComplete: async (_config, options) => {
        requests.push(options);
        return rawReply(1);
      },
    }
  );
  const event = enableAiChat(h);
  await h.handlers.get('llm-chat')(event, 'x'.repeat(299) + '🎆' + 'y', 'r1', { chat: true });
  assert.equal(requests[0].userText, 'x'.repeat(299));
});
