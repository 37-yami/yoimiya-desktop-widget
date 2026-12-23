import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

function mainHarness(overrides = {}, llm = {}, modules = {}) {
  const settings = { ...require('../store').defaults(), ...overrides };
  const windows = [];
  const sent = [];
  const handlers = new Map();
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
      this.webContents.setZoomFactor = (value) => {
        this.zoom = value;
      };
      this.webContents.focus = () => {};
      this.webContents.setWindowOpenHandler = () => {};
      windows.push(this);
    }
    setBounds(bounds) {
      this.bounds = bounds;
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
  let testTray;
  class Tray extends EventEmitter {
    constructor() {
      super();
      testTray = this;
    }
    popUpContextMenu() {}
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
      if (modules[name]) return modules[name];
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
    trayMenu() {
      testTray.emit('right-click');
      return menu;
    },
    window: windows[0],
    windows,
    handlers,
    settings,
    sent,
    ipc: ipcMain,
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

test('typed weather question synthesizes DeepSeek answer sentences, rather than the question or prerecorded lines', async () => {
  const answer = '你在哪座城市呀？告诉我城市，我再帮你看看。';
  const synthesized = [];
  let autoStarts = 0;
  const wav = Buffer.from('fake decoded WAV from the isolated TTS stub');
  const profile = {
    name: 'test voice',
    variants: [],
    activePreset: '',
    ttsBaseUrl: 'http://127.0.0.1:9880',
    ttsRefAudioPath: 'E:/ref/R2.wav',
    ttsPromptText: '参考文字',
    ttsTimeoutSeconds: 120,
  };
  const actualProfile = require('../tts-profile');
  const h = mainHarness(
    {},
    {
      chatComplete: async (_config, opts) => {
        assert.equal(opts.userText, '今天天气如何');
        const raw = JSON.stringify({ text: answer, emotion: 'happy', motion: 'wave' });
        opts.onDelta(raw);
        return raw;
      },
    },
    {
      './tts-profile': { ...actualProfile, loadVoiceProfile: () => profile },
      './tts': {
        checkTtsHealth: async () => false,
        ttsLocal: async (text, opts) => {
          assert.equal(opts.refAudioPath, profile.ttsRefAudioPath);
          assert.equal(opts.promptText, profile.ttsPromptText);
          assert.equal(opts.timeoutMs, 120000);
          synthesized.push(text);
          return wav;
        },
      },
      './tts-service': {
        createVoiceService: () => ({
          ensure: async () => {
            autoStarts++;
          },
          report() {},
          stop() {},
          getState: () => ({ stage: 'idle' }),
        }),
      },
    }
  );
  const event = enableAiChat(h);
  const result = await h.handlers.get('llm-chat')(event, '今天天气如何', 'weather-1', {
    chat: true,
  });
  for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  assert.equal(result.ok, true);
  assert.equal(autoStarts, 1, 'a typed reply can start the prepared local service on demand');
  assert.equal(synthesized.join(''), answer);
  const audioEvents = h.sent.filter(([channel]) => channel === 'tts-audio').map(([, data]) => data);
  assert.equal(audioEvents.map((e) => e.text).join(''), answer);
  assert.ok(audioEvents.every((e) => e.audio === wav && e.requestId === 'weather-1'));
});

test('all twelve local combinations can be selected and inaccessible callers cannot load models', async () => {
  const actualProfile = require('../tts-profile');
  const variants = ['v2ProPlus', 'v4', 'v4-r128', 'v5turbo'].flatMap((model) =>
    ['original', 'long', 'sched'].map((gpt) => ({
      id: `${model}:${gpt}`,
      name: `${model} ${gpt}`,
      gptWeights: gpt,
      sovitsWeights: model,
    }))
  );
  const profile = {
    name: 'test',
    variants,
    activePreset: variants[0].id,
    ttsBaseUrl: 'http://127.0.0.1:9880',
    ttsRefAudioPath: 'E:/R2.wav',
    ttsPromptText: '参考文字',
    ttsTimeoutSeconds: 120,
  };
  const loaded = [];
  const starts = [];
  const h = mainHarness(
    {},
    {},
    {
      './tts-profile': {
        ...actualProfile,
        loadVoiceProfile: () => profile,
        saveActivePreset: (_root, id) => {
          profile.activePreset = id;
        },
      },
      './tts': {
        checkTtsHealth: async () => false,
        ttsLocal: async () => Buffer.from('WAV'),
        switchTtsWeights: async (opts) => {
          loaded.push([opts.gptWeights, opts.sovitsWeights]);
        },
      },
      './tts-service': {
        createVoiceService: () => ({
          ensure: async (options) => {
            starts.push(options.presetId);
          },
          report() {},
          stop() {},
          getState: () => ({ stage: 'idle' }),
        }),
      },
    }
  );
  h.menu()
    .find((item) => item.label?.includes('偏好设置'))
    .click();
  const event = { sender: h.windows[1].webContents };
  await assert.rejects(
    h.handlers.get('activate-voice-preset')({ sender: {} }, variants[0].id),
    /无权/
  );
  await assert.rejects(h.handlers.get('preview-tts')({ sender: {} }, {}), /无权/);
  for (const variant of variants) {
    const result = await h.handlers.get('activate-voice-preset')(event, variant.id);
    assert.equal(result.ok, true);
    assert.equal(profile.activePreset, variant.id);
    assert.equal(result.preferences.voicePresets.length, 12);
  }
  assert.equal(loaded.length, 12);
  assert.deepEqual(
    starts,
    variants.map((v) => v.id),
    'each selection can prepare its local service before loading weights'
  );
});

test('reference switching is authorized, preserves the model, and sends the paired WAV and text to previews', async () => {
  const actual = require('../tts-profile');
  const references = [
    {
      id: 'R2',
      name: '原参考',
      durationSeconds: 7.71,
      refAudioPath: 'E:/R2.wav',
      promptText: '原文字',
    },
    {
      id: 'full',
      name: '完整台词',
      durationSeconds: 9.9,
      refAudioPath: 'E:/full.wav',
      promptText: '完整文字',
    },
  ];
  const profile = {
    name: 'v2ProPlus + GPT long',
    activePreset: 'v2ProPlus:long',
    variants: [],
    activeReference: 'R2',
    references,
    ttsBaseUrl: 'http://127.0.0.1:9880',
    ttsRefAudioPath: references[0].refAudioPath,
    ttsPromptText: references[0].promptText,
    ttsTimeoutSeconds: 120,
  };
  const synthesized = [];
  let complete,
    started = 0;
  const h = mainHarness(
    {},
    {},
    {
      './tts-profile': {
        ...actual,
        loadVoiceProfile: () => profile,
        saveActiveReference: (_directory, id) => {
          const selected = references.find((r) => r.id === id);
          if (!selected) throw new Error('参考音频不可用');
          Object.assign(profile, {
            activeReference: id,
            referenceName: selected.name,
            ttsRefAudioPath: selected.refAudioPath,
            ttsPromptText: selected.promptText,
          });
        },
      },
      './tts-service': {
        createVoiceService: () => ({
          ensure: async () => {
            started++;
          },
          report() {},
          stop() {},
          getState: () => ({ stage: 'idle' }),
        }),
      },
      './tts': {
        ttsLocal: async (_text, options) => {
          synthesized.push(options);
          return new Promise((resolve) => {
            complete = () => resolve(Buffer.from('WAV'));
          });
        },
      },
    }
  );
  h.menu()
    .find((item) => item.label?.includes('偏好设置'))
    .click();
  const event = { sender: h.windows[1].webContents };
  const activate = h.handlers.get('activate-voice-reference');
  assert.throws(() => activate({ sender: {} }, 'full'), /无权/);
  assert.equal(activate(event, 'invalid').ok, false);
  const result = activate(event, 'full');
  assert.equal(result.ok, true);
  assert.equal(profile.activePreset, 'v2ProPlus:long');
  assert.equal(started, 0, 'reference changes do not reload weights or start Python');
  assert.equal(result.preferences.voiceActiveReference, 'full');
  assert.equal(result.preferences.ttsPromptText, '完整文字');
  assert.equal(result.preferences.ttsUseLocalProfile, true);
  assert.deepEqual(
    result.preferences.voiceReferences.map((r) => r.durationSeconds),
    [7.71, 9.9]
  );
  const preview = h.handlers.get('preview-tts')(event, { ttsUseLocalProfile: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(activate(event, 'R2').ok, false, 'reference cannot change during an active preview');
  assert.equal(synthesized[0].refAudioPath, 'E:/full.wav');
  assert.equal(synthesized[0].promptText, '完整文字');
  complete();
  assert.equal((await preview).ok, true);
  assert.equal(activate(event, 'R2').ok, true);
});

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

test('saving the same AI connection or changing quiet hours preserves the conversation', async () => {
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
  await h.handlers.get('llm-chat')(event, '记住这句话', 'before', { chat: true });
  const result = h.handlers.get('save-preferences')(
    { sender: h.windows[1].webContents },
    {
      llmBaseUrl: 'https://example.com/v1',
      llmModel: 'test-model',
      quietHoursEnabled: true,
      quietStartHour: 22,
      quietEndHour: 7,
    }
  );
  assert.equal(result.ok, true);
  await h.handlers.get('llm-chat')(event, '还记得吗', 'after', { chat: true });
  assert.deepEqual(
    requests[1].history.map((item) => item.content),
    ['记住这句话', rawReply(1)]
  );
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

test('changing the API origin never silently forwards the previous key', () => {
  const h = mainHarness();
  const event = saveAiSettings(h);
  const save = h.handlers.get('save-preferences');
  const values = { llmBaseUrl: 'https://other.example/v1', llmModel: 'test-model' };
  assert.equal(save(event, values).ok, false);
  assert.equal(h.settings.llmBaseUrl, 'https://example.com/v1');
  assert.equal(save(event, { ...values, clearKey: true }).preferences.apiKeyConfigured, false);
  assert.equal(h.settings.llmApiKeyEncrypted, '');
  assert.equal(h.settings.llmKeyDisabled, true);
});

test('changing quiet hours does not abort the current request or erase chat', async () => {
  let finish, signal;
  const h = mainHarness(
    {},
    {
      chatComplete: (_config, opts) => {
        signal = opts.signal;
        return new Promise((resolve) => {
          finish = resolve;
        });
      },
    }
  );
  const event = enableAiChat(h);
  const pending = h.handlers.get('llm-chat')(event, '你好', 'live', { chat: true });
  const settingsEvent = { sender: h.windows[1].webContents };
  const prefs = h.handlers.get('get-preferences')(settingsEvent);
  assert.equal(prefs.autoStart, false);
  const saved = h.handlers.get('save-preferences')(settingsEvent, {
    ...prefs,
    quietHoursEnabled: true,
  });
  assert.equal(saved.ok, true);
  assert.equal(signal.aborted, false);
  finish(rawReply(1));
  assert.equal((await pending).ok, true);
  const history = h.handlers.get('recent-chat');
  assert.throws(() => history(event), /无权/);
  assert.deepEqual(
    history(settingsEvent).map((item) => item.content),
    ['你好', '回复1']
  );
  assert.equal(history(settingsEvent, true).length, 0);
});

test('resizing preserves the bottom-right anchor and changes the window zoom', () => {
  const h = mainHarness();
  const event = saveAiSettings(h);
  const prefs = h.handlers.get('get-preferences')(event);
  const before = h.window.getBounds();
  const result = h.handlers.get('save-preferences')(event, { ...prefs, widgetScale: 150 });
  assert.equal(result.ok, true);
  assert.equal(h.window.zoom, 1.5);
  assert.equal(h.window.bounds.width, 360);
  assert.equal(h.window.bounds.height, 525);
  assert.equal(h.window.bounds.x + 360, before.x + 240);
  assert.equal(h.window.bounds.y + 525, before.y + 350);
});

test('settings timer controls use draft durations without saving and notify the widget', () => {
  const h = mainHarness();
  const settings = saveAiSettings(h);
  const control = h.handlers.get('timer-control');
  const read = h.handlers.get('get-preferences');
  assert.throws(() => control({ sender: h.window.webContents }, 'start'), /无权/);
  assert.throws(() => control(settings, 'start', { focusMinutes: 0, restMinutes: 5 }));
  try {
    const active = control(settings, 'start', { focusMinutes: 10, restMinutes: 2 });
    assert.equal(active.restMinutes, 2);
    assert.equal(read(settings).focusMinutes, 25);
    assert.equal(read(settings).focusing, true);
    assert.equal(control(settings, 'pause').paused, true);
    assert.equal(read(settings).focusing, false);
    assert.equal(control(settings, 'resume').paused, false);
    assert.equal(read(settings).focusing, true);
    assert.ok(h.sent.some(([name, state]) => name === 'timer-changed' && state?.paused));
  } finally {
    control(settings, 'stop');
  }
  assert.equal(read(settings).activeTimer, null);
});

test('tray and widget menus share timer state and use saved intervals', () => {
  const h = mainHarness();
  const event = saveAiSettings(h);
  const prefs = h.handlers.get('get-preferences')(event);
  const saved = h.handlers.get('save-preferences')(event, {
    ...prefs,
    focusMinutes: 40,
    restMinutes: 8,
  });
  assert.equal(saved.ok, true);
  const start = h.trayMenu()[0].submenu[0];
  assert.match(start.label, /40 分钟.*8 分钟/);
  try {
    start.click();
    const running = h.menu().find((item) => item.label?.includes('剩余'));
    running.submenu[0].click();
    assert.match(h.trayMenu()[0].label, /已暂停/);
    h.trayMenu()[0].submenu[1].click();
    assert.equal(h.handlers.get('get-preferences')(event).activeTimer, null);
  } finally {
    h.handlers.get('timer-control')(event, 'stop');
  }
});

test('profiles isolate keys and send opt-in memory only on typed chat', async () => {
  const calls = [];
  const h = mainHarness(
    {},
    {
      chatComplete: async (config, options) => {
        calls.push([config.apiKey, options.memory]);
        return rawReply(1);
      },
    }
  );
  const event = enableAiChat(h);
  const e = { sender: h.windows[1].webContents };
  const save = (values) => h.handlers.get('save-preferences')(e, values);
  const primary = h.handlers.get('get-preferences')(e);
  const second = {
    profileId: 'second',
    llmBaseUrl: 'https://other.example/v1',
    llmModel: 'demo',
    memoryText: '喜欢简短回复',
    memoryEnabled: true,
  };
  assert.equal(save({ ...second, apiKey: 'other-secret' }).ok, true);
  assert.ok(!JSON.stringify(h.settings).includes(second.memoryText));
  assert.ok(!JSON.stringify(h.handlers.get('get-preferences')(e)).includes('other-secret'));
  await h.handlers.get('llm-chat')(event, '点击', 'one', { chat: false });
  await h.handlers.get('llm-chat')(event, '聊天', 'two', { chat: true });
  assert.deepEqual(calls, [
    ['other-secret', ''],
    ['other-secret', second.memoryText],
  ]);
  assert.equal(save({ ...second, llmBaseUrl: 'https://new.example', apiKey: 'another' }).ok, false);
  assert.equal(save(primary).ok, true);
  assert.equal(h.handlers.get('recent-chat')(e).length, 0);
  await h.handlers.get('llm-chat')(event, '聊天', 'three', { chat: true });
  assert.deepEqual(calls.at(-1), ['test-secret', '']);
  assert.equal(save({ ...second, memoryText: '' }).preferences.memoryEnabled, false);
  assert.equal(h.settings.second_memoryEncrypted, '');
});

test('only the widget can dismiss the first-run guide', () => {
  const h = mainHarness();
  const read = h.handlers.get('get-settings');
  assert.equal(read().firstRun, true);
  h.ipc.emit('guide-seen', { sender: {} });
  assert.equal(read().firstRun, true);
  h.ipc.emit('guide-seen', { sender: h.window.webContents });
  assert.equal(read().firstRun, false);
});
