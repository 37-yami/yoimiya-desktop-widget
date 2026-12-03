import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const manifest = require('../characters/yoimiya/manifest.json');

async function renderer() {
  const elements = new Map();
  const listeners = new Map();
  const timers = new Map();
  const calls = [];
  let nextTimer = 0;
  let complete;
  class Element {
    style = { setProperty() {} };
    textContent = '';
    classes = new Set();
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
    contains() {
      return true;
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
    llmChat: (_text, id) => {
      calls.push(id);
      return new Promise((resolve) => {
        complete = resolve;
      });
    },
    cancelAiReply() {},
    dragWindowEnd() {},
    notifyMouseEnter() {},
    notifyMouseLeave() {},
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
      addEventListener() {},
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
    emit,
    click,
    complete: (value) => complete(value),
    plays: () => plays,
    utterances,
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
