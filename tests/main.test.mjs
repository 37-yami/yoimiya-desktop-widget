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
  ipcMain.handle = () => {};
  const screen = new EventEmitter();
  Object.assign(screen, {
    getPrimaryDisplay: () => display,
    getDisplayMatching: () => display,
    screenToDipRect: (_win, r) => r,
  });
  const electron = {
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
    process: { env: {}, argv: [] },
    console,
    setInterval: () => 1,
    clearInterval() {},
    AbortController,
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
