import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

function mainHarness(overrides = {}) {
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
        return { ...require('../llm'), loadLlmConfig: () => ({ enabled: false }) };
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
