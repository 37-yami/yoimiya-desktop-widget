/**
 * preload 回归检查 —— 防止「沙箱 preload 里 require 本地模块导致挂件整体失效」再次发生
 * ============================================================
 * 用与 main.js 相同的沙箱配置加载真实页面 + 真实 preload，断言：
 *   ① preload 无报错
 *   ② window.electronAPI 已暴露（含关键方法）
 *   ③ <html> 带上了 electron-mode 类（透明桌面模式生效的前提）
 *   ④ 角色立绘真实加载成功（naturalWidth > 0）
 *
 * 用法:  npm run test:preload      退出码 0 = 通过，1 = 失败
 */

const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const PROJECT_ROOT = path.join(__dirname, '..');
const checkData = path.join(PROJECT_ROOT, '.source-assets', 'preload-check', String(process.pid));
fs.mkdirSync(checkData, { recursive: true });
app.setPath('userData', checkData);
app.setPath('sessionData', checkData);
const packageDirIndex = process.argv.indexOf('--package-dir');
const packageDir =
  packageDirIndex >= 0
    ? path.resolve(process.argv[packageDirIndex + 1])
    : path.join(PROJECT_ROOT, 'dist', 'win-unpacked');
const ROOT = process.argv.includes('--packaged')
  ? path.join(packageDir, 'resources', 'app.asar')
  : PROJECT_ROOT;
const { DEFAULT_PREFERENCES } = require(path.join(ROOT, 'preferences'));
const { registerCharacterIpc, buildCharacterPack } = require(path.join(ROOT, 'character'));
const { WIDGET_WIDTH, WIDGET_HEIGHT } = require(path.join(ROOT, 'config'));

delete process.env.ELECTRON_RUN_AS_NODE;

const failures = [];
const watchdog = setTimeout(() => {
  console.error('FAIL self-check timed out');
  app.exit(1);
}, 60000);
const check = (ok, label, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures.push(label);
};

if (process.argv.includes('--packaged')) {
  const forbidden = [
    '.env.local',
    '.source-assets',
    '.superpowers',
    'GPT-SoVITS',
    'yoimiya-voice.local.json',
    'yoimiya-voice-runtime.local.json',
    'yoimiya-voice-service.log',
    'characters/yoimiya/source',
    'docs',
    'tests',
  ];
  const leaked = forbidden.filter((file) => fs.existsSync(path.join(ROOT, file)));
  check(leaked.length === 0, '安装包不含本机配置、模型、实验文件或开发素材', leaked.join(', '));
}

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  ipcMain.handle('get-settings', () => ({
    soundEnabled: false,
    volume: 100,
    aiChatEnabled: false,
    preferences: { ...DEFAULT_PREFERENCES, systemVoiceEnabled: false },
  }));
  const testPreferences = {
    ...DEFAULT_PREFERENCES,
    llmBaseUrl: 'https://example.com/v1',
    llmModel: 'example-model',
    apiKeyConfigured: false,
    voiceProfileName: '宵宫 · 测试模型',
    voiceActivePreset: 'v2ProPlus:long',
    voiceActiveReference: 'R2',
    voiceReferences: [
      { id: 'R2', name: 'R2 温暖聊天', durationSeconds: 7.71 },
      { id: 'R2-full', name: 'R2 完整台词', durationSeconds: 9.9 },
      { id: 'missing', name: '已移动的参考', durationSeconds: 4 },
    ],
    voicePresets: ['v2ProPlus', 'v4', 'v4-r128', 'v5turbo'].flatMap((model) =>
      ['original', 'long', 'sched'].map((gpt) => ({
        id: model + ':' + gpt,
        name: model + ' + ' + gpt,
      }))
    ),
  };
  let selectedVoice = null;
  let selectedReference = null;
  let previewRequested = false;
  ipcMain.handle('activate-voice-preset', (_event, id) => {
    if (id === 'v2ProPlus:original')
      return { ok: false, error: '测试启动失败：请检查语音服务日志' };
    selectedVoice = id;
    testPreferences.voiceActivePreset = id;
    return { ok: true, preferences: testPreferences };
  });
  ipcMain.handle('activate-voice-reference', (_event, id) => {
    if (id === 'missing') return { ok: false, error: '参考音频不可用，请检查文件' };
    selectedReference = id;
    Object.assign(testPreferences, {
      voiceActiveReference: id,
      ttsUseLocalProfile: true,
      ttsRefAudioPath: `E:/${id}.wav`,
      ttsPromptText: `${id} 对应的文字`,
      voiceServiceState: { stage: 'configured', message: '参考已切换，可以试听' },
    });
    return { ok: true, preferences: testPreferences };
  });
  ipcMain.handle('preview-tts', () => {
    previewRequested = true;
    return { ok: true, audio: wav };
  });
  ipcMain.handle('get-preferences', () => testPreferences);
  const timerActions = [];
  ipcMain.handle('timer-control', (_event, action, values) => {
    timerActions.push(action);
    if (action === 'stop') return null;
    return {
      kind: 'focus',
      paused: action === 'pause',
      remaining: 65000,
      until: Date.now() + values.focusMinutes * 60000,
    };
  });
  let settingsSaved = false;
  ipcMain.handle('save-preferences', (_event, values) => {
    settingsSaved = values.proactiveIdleMinutes === 12;
    return { ok: true, preferences: { ...testPreferences, ...values, apiKey: undefined } };
  });
  ipcMain.handle('retry-ai', () => testPreferences);
  // 与 main.js 一致：创建窗口前注册 preload 要用的同步 IPC
  registerCharacterIpc(ipcMain, buildCharacterPack());
  ipcMain.on('get-sprite-mode', (event) => {
    event.returnValue = 'original'; // 本检查不接主进程的设置存储，固定按默认形态启动
  });

  const win = new BrowserWindow({
    width: WIDGET_WIDTH,
    height: WIDGET_HEIGHT,
    show: false,
    frame: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
      preload: path.join(ROOT, 'preload.js'),
    },
  });
  // A silent, valid PCM WAV exercises decode/playback/cleanup without a TTS service.
  const wav = Buffer.alloc(44 + 3200);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(3200, 40);
  ipcMain.handle('llm-chat', (_event, _text, requestId) => {
    win.webContents.send('llm-sentence', { requestId, sentence: '语音清理测试。' });
    win.webContents.send('tts-audio', { requestId, text: '语音清理测试。', audio: wav });
    return { ok: true, text: '语音清理测试。', emotion: 'happy', motion: 'idle', tts: 'stream' };
  });

  const preloadErrors = [];
  win.webContents.on('preload-error', (_e, preloadPath, err) => {
    preloadErrors.push(`${path.basename(preloadPath)}: ${err.message}`);
  });

  try {
    await win.loadFile(path.join(ROOT, 'yoimiya-widget.html'));
  } catch (err) {
    failures.push(`页面加载失败: ${err.message}`);
  }

  // 第一时间取初始画面（欢迎气泡 1.2s 后才会触发情绪联动）
  const initial = await win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('.sprite-layer.is-active');
    return el ? el.getAttribute('src') : null;
  })()`);

  // 等欢迎气泡与图片加载
  await new Promise((r) => setTimeout(r, 2500));

  const info = await win.webContents.executeJavaScript(`(async () => {
    const api = window.electronAPI;
    let settings = null;
    try { settings = api ? await api.getSettings() : null; } catch (_) {}
    const img = document.querySelector('.character-inner img');
    const state = {
      hasAPI: typeof api !== 'undefined',
      apiKeys: api ? Object.keys(api).sort() : [],
      electronMode: document.documentElement.classList.contains('electron-mode'),
      bodyElectronMode: document.body.classList.contains('electron-mode'),
      spriteLoaded: Boolean(img && img.complete && img.naturalWidth > 0),
      spriteSrc: img ? img.getAttribute('src') : null,
      characterName: api && api.getCharacter ? (api.getCharacter() || {}).name : null,
      bubbleShown: document.getElementById('speechBubble').classList.contains('show'),
    };

    // ---- 形态：原形态（默认）/ AI 形态（情绪立绘集）----
    const sprites = api && api.getEmotionSprites ? api.getEmotionSprites() : null;
    state.hasEmotionSprites = Boolean(sprites);
    state.spriteCount = sprites ? Object.keys(sprites).length : 0;
    const character = api && api.getCharacter ? api.getCharacter() : null;
    const voices = character?.voices || [];
    state.voiceCount = voices.length;
    state.voiceFailed = [];
    // Decode one file at a time to keep this check independent of concurrent
    // decoder load from builds, installations and other application windows.
    for (const file of voices) await new Promise((done) => {
      const audio = new Audio();
      const timer = setTimeout(() => finish(false), 8000);
      function finish(ok) {
        clearTimeout(timer);
        const error = audio.error?.message || 'metadata timeout';
        audio.onloadedmetadata = audio.onerror = null;
        audio.removeAttribute('src');
        audio.load();
        if (!ok) state.voiceFailed.push(file + ': ' + error);
        done();
      }
      audio.preload = 'metadata';
      audio.onloadedmetadata = () => finish(Number.isFinite(audio.duration) && audio.duration > 0);
      audio.onerror = () => finish(false);
      audio.src = new URL((api.characterDirName || 'characters/yoimiya') + '/voices/' + file, window.location.href).href;
    });
    state.spriteFailed = [];
    if (sprites) {
      await Promise.all(Object.entries(sprites).map(([pose, src]) => new Promise((done) => {
        const im = new Image();
        im.onload = () => { if (!(im.naturalWidth > 0)) state.spriteFailed.push(pose); done(); };
        im.onerror = () => { state.spriteFailed.push(pose); done(); };
        im.src = src;
      })));
    }
    const activeSrc = () => {
      const el = document.querySelector('.sprite-layer.is-active');
      return el ? el.getAttribute('src') : null;
    };
    state.afterWelcome = activeSrc();
    state.modeAtStart = window.__widget ? window.__widget.getMode() : null;
    if (window.__widget && sprites) {
      // 切到 AI 形态：从待机姿势开始
      window.__widget.applySpriteMode('ai');
      await new Promise((r) => setTimeout(r, 450));
      state.aiIdle = { mode: window.__widget.getMode(), active: activeSrc() };
      // AI 形态下连续点击（本地台词）：情绪应每次都换一种，且画面与情绪一致
      state.localClicks = [];
      for (let k = 0; k < 6; k++) {
        window.__widget.showBubble();
        await new Promise((r) => setTimeout(r, 260));
        state.localClicks.push({ emo: window.__widget.getEmotion(), active: activeSrc() });
      }
      // AI 形态下随情绪换图
      window.__widget.applyEmotion('excited', null);
      await new Promise((r) => setTimeout(r, 450));
      state.aiExcited = { pose: window.__widget.getPose(), active: activeSrc() };
      // 切回原形态
      window.__widget.applySpriteMode('original');
      await new Promise((r) => setTimeout(r, 450));
      state.backOriginal = { mode: window.__widget.getMode(), active: activeSrc() };
      // 原形态下换情绪不应换图
      window.__widget.applyEmotion('sad', null);
      await new Promise((r) => setTimeout(r, 350));
      state.originalStays = activeSrc();
    }
    return state;
  })()`);

  check(preloadErrors.length === 0, 'preload 无加载错误', preloadErrors.join('; '));
  check(info.hasAPI, 'window.electronAPI 已暴露');
  const required = [
    'getSettings',
    'getCharacter',
    'dragWindowStart',
    'dragWindowMove',
    'dragWindowEnd',
    'notifyMouseEnter',
    'notifyMouseLeave',
    'onLlmSentence',
    'llmChat',
    'setVolume',
    'getEmotionSprites',
    'getSpriteMode',
    'onSpriteModeChanged',
    'onOpenChatPanel',
    'onCloseChatPanel',
    'chatPanelClosed',
  ];
  const missing = required.filter((k) => !info.apiKeys.includes(k));
  check(
    missing.length === 0,
    `electronAPI 含全部 ${required.length} 个关键方法`,
    missing.length ? '缺少 ' + missing.join(', ') : ''
  );
  check(info.electronMode && info.bodyElectronMode, '透明桌面模式类已生效（electron-mode）');
  check(info.spriteLoaded, '角色立绘加载成功', info.spriteSrc);
  check(info.characterName === 'yoimiya', '角色包经 IPC 下发成功', String(info.characterName));
  check(
    info.voiceCount >= 5 && info.voiceFailed.length === 0,
    '本地台词音频均可解码（' + info.voiceCount + ' 条）',
    info.voiceFailed.join(',')
  );
  check(info.bubbleShown, '欢迎气泡已显示');

  // ---- 形态：原形态（默认）/ AI 形态（manifest.emotionSprites）----
  // 原形态文件名以角色包清单为准（manifest.sprite），不在这里写死
  const ORIG = buildCharacterPack().manifest.sprite;
  check((initial || '').endsWith(ORIG), '默认原形态：启动时显示原图', initial);
  check(info.modeAtStart === 'original', '初始模式为 original', String(info.modeAtStart));
  check((info.afterWelcome || '').endsWith(ORIG), '原形态下欢迎气泡不换图', info.afterWelcome);
  if (info.hasEmotionSprites) {
    check(info.spriteCount === 6, `情绪立绘集经 IPC 下发（${info.spriteCount}/6 个姿势）`);
    check(info.spriteFailed.length === 0, '六张情绪立绘全部加载成功', info.spriteFailed.join(','));
    const a = info.aiIdle || {};
    check(
      a.mode === 'ai' && (a.active || '').endsWith('/emotions/idle.webp'),
      '切到 AI 形态：显示待机立绘',
      `${a.mode} → ${a.active}`
    );
    const e = info.aiExcited || {};
    check(
      e.pose === 'excited' && (e.active || '').endsWith('/emotions/excited.webp'),
      'AI 形态下随情绪换图（excited）',
      `${e.pose} → ${e.active}`
    );
    // 本地点击路径：台词自带情绪 → 每次点击情绪都变、立绘跟随
    const clicks = info.localClicks || [];
    const localEmotions = buildCharacterPack().manifest.lineEmotions || [];
    const alternates = clicks.every((c, i) => i === 0 || c.emo !== clicks[i - 1].emo);
    const matches = clicks.every((c) => (c.active || '').endsWith(`/emotions/${c.emo}.webp`));
    const legal = clicks.every((c) => localEmotions.includes(c.emo));
    check(
      clicks.length === 6 && alternates,
      '点击时情绪每次都换一种（本地台词自带情绪）',
      clicks.map((c) => c.emo).join(' → ')
    );
    check(
      matches,
      '点击时立绘与情绪一致',
      clicks.map((c) => (c.active || '').split('/').pop()).join(' → ')
    );
    check(legal, '点击产生的情绪均在 manifest.lineEmotions 标注范围内');
    const b = info.backOriginal || {};
    check(
      b.mode === 'original' && (b.active || '').endsWith(ORIG),
      '切回原形态：显示原图',
      `${b.mode} → ${b.active}`
    );
    check((info.originalStays || '').endsWith(ORIG), '切回后换情绪不再换图', info.originalStays);
  } else {
    console.log('INFO  情绪立绘集未安装：AI 形态不可用，仅原形态');
  }

  const preferencesWindow = new BrowserWindow({
    width: 960,
    height: 760,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(ROOT, 'settings-preload.js'),
      backgroundThrottling: false,
    },
  });
  await preferencesWindow.loadFile(path.join(ROOT, 'settings.html'));
  const settingsInfo = await preferencesWindow.webContents.executeJavaScript(`(async () => {
    const waitFor = async (predicate) => {
      const until = Date.now() + 6000;
      while (!predicate()) {
        if (Date.now() > until) throw new Error('设置页操作未在预期时间完成：' + document.getElementById('status').textContent);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    };
    await waitFor(() => document.getElementById('llmModel').value === 'example-model');
    const model = document.getElementById('llmModel').value;
    const focus=document.getElementById('focusMinutes');
    const timerButton=document.getElementById('timerAction');
    const discard=document.getElementById('discardSettings');
    focus.value='33';
    focus.dispatchEvent(new Event('input'));
    const changed=!discard.hidden && document.getElementById('timerClock').textContent==='33:00';
    focus.value='25';
    focus.dispatchEvent(new Event('input'));
    const reverted=changed && discard.hidden;
    timerButton.click();
    await waitFor(()=>timerButton.textContent==='暂停');
    timerButton.click();
    await waitFor(()=>timerButton.textContent==='继续');
    const paused=document.getElementById('timerClock').textContent==='01:05';
    timerButton.click();
    await waitFor(()=>timerButton.textContent==='暂停');
    document.getElementById('timerStop').click();
    await waitFor(()=>timerButton.textContent==='开始专注');
    document.getElementById('tab-companion').dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    const keyboardTabsWork = document.activeElement.id === 'tab-voice' && !document.getElementById('panel-voice').hidden;
    document.getElementById('tab-ai').click();
    const tabsWork = !document.getElementById('panel-ai').hidden && document.getElementById('panel-companion').hidden;
    const presetCount = document.getElementById('voicePreset').options.length;
    document.getElementById('apiKey').value = 'unsaved-draft';
    document.getElementById('apiKey').dispatchEvent(new Event('input', { bubbles: true }));
    const dirtyMarked = document.getElementById('saveState').dataset.dirty === 'true';
    document.getElementById('toggleApiKey').click();
    const keyRevealWorks = document.getElementById('apiKey').type === 'text';
    document.getElementById('toggleApiKey').click();
    document.getElementById('tab-voice').click();
    document.getElementById('llmModel').value = '';
    document.getElementById('preferences').requestSubmit();
    const invalidFieldLocated = !document.getElementById('panel-ai').hidden && document.activeElement.id === 'llmModel';
    document.getElementById('llmModel').value = model;
    document.getElementById('tab-voice').click();
    document.getElementById('voicePreset').value = 'v5turbo:sched';
    document.getElementById('activateVoice').click();
    const voiceInitialBusy = document.getElementById('voiceStatus').getAttribute('aria-busy') === 'true';
    await waitFor(() => !document.getElementById('activateVoice').disabled);
    const voiceReady = document.getElementById('voiceStatus').dataset.stage === 'ready';
    const draftKept = document.getElementById('apiKey').value === 'unsaved-draft';
    document.getElementById('voicePreset').value = 'v4:long';
    document.getElementById('voiceReference').value = 'R2-full';
    document.getElementById('voiceReference').dispatchEvent(new Event('change', { bubbles: true }));
    const referenceInitialBusy = document.getElementById('voiceReference').disabled;
    await waitFor(() => !document.getElementById('voiceReference').disabled);
    const referenceSummaryWorks = document.getElementById('voiceProfileStatus').textContent.includes('9.90 秒')
      && document.getElementById('voiceReference').selectedOptions[0].textContent.includes('R2 完整台词');
    const referencePairWorks = document.getElementById('ttsRefAudioPath').value === 'E:/R2-full.wav'
      && document.getElementById('ttsPromptText').value === 'R2-full 对应的文字';
    const referenceDraftKept = document.getElementById('apiKey').value === 'unsaved-draft'
      && document.getElementById('voicePreset').value === 'v4:long';
    const modelLabelIndependent = !document.getElementById('voicePreset').textContent.includes('9.90');
    document.getElementById('voiceReference').value = 'missing';
    document.getElementById('voiceReference').dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => !document.getElementById('voiceReference').disabled);
    const referenceErrorVisible = document.getElementById('voiceStatus').textContent.includes('参考音频不可用')
      && document.getElementById('voiceReference').value === 'R2-full';
    document.getElementById('voicePreset').value = 'v2ProPlus:original';
    document.getElementById('activateVoice').click();
    await waitFor(() => !document.getElementById('activateVoice').disabled);
    const voiceErrorVisible = document.getElementById('voiceStatus').dataset.stage === 'error'
      && document.getElementById('voiceStatus').textContent.includes('测试启动失败');
    document.getElementById('voicePreset').value = 'v5turbo:sched';
    document.getElementById('apiKey').value = '';
    document.getElementById('previewVoice').click();
    await waitFor(() => !document.getElementById('previewVoice').disabled);
    document.getElementById('proactiveIdleMinutes').value = 12;
    document.getElementById('preferences').requestSubmit();
    await waitFor(() => document.getElementById('status').textContent.includes('已保存'));
    const savedBadge = document.getElementById('saveState').dataset.dirty === 'false';
    return { model, reverted, paused, tabsWork, keyboardTabsWork, dirtyMarked, savedBadge, keyRevealWorks, invalidFieldLocated, presetCount, draftKept, voiceInitialBusy, voiceReady, voiceErrorVisible,
      referenceInitialBusy, referenceSummaryWorks, referencePairWorks, referenceDraftKept, modelLabelIndependent, referenceErrorVisible,
      status: document.getElementById('status').textContent,
      hasKey: document.getElementById('apiKey').value.length > 0, width: document.documentElement.scrollWidth };
  })()`);
  check(
    settingsInfo.reverted &&
      settingsInfo.paused &&
      timerActions.join(',') === 'start,pause,resume,stop',
    '番茄钟控制、暂停显示与还原草稿正常'
  );
  check(settingsInfo.model === 'example-model', '设置页加载和独立 preload 正常');
  check(settingsSaved && settingsInfo.status.includes('已保存'), '设置页表单可保存');
  check(!settingsInfo.hasKey, '设置页不回显 API Key');
  check(settingsInfo.width <= 960, '设置页没有水平溢出');
  check(settingsInfo.tabsWork, '设置分类切换正确并保留表单草稿');
  check(settingsInfo.keyboardTabsWork, '设置分类支持键盘导航');
  check(settingsInfo.dirtyMarked && settingsInfo.savedBadge, '未保存提示与保存状态正确更新');
  check(settingsInfo.keyRevealWorks, '仅新输入的 Key 支持按需显示');
  check(settingsInfo.invalidFieldLocated, '保存时自动定位其他分类中的无效字段');
  check(
    settingsInfo.presetCount === 12 && selectedVoice === 'v5turbo:sched',
    '设置页可选择并加载全部 12 组组合'
  );
  check(settingsInfo.draftKept, '切换声音组合保留未保存的 AI Key 草稿');
  check(
    selectedReference === 'R2-full' &&
      settingsInfo.referenceInitialBusy &&
      settingsInfo.referenceSummaryWorks,
    '参考音频可独立切换，名称与实测时长即时更新'
  );
  check(settingsInfo.referencePairWorks, '切换参考音频时同步使用对应路径与文字');
  check(
    settingsInfo.referenceDraftKept && settingsInfo.modelLabelIndependent,
    '参考选择不覆盖模型选择或 Key 草稿，模型名称不绑定参考时长'
  );
  check(settingsInfo.referenceErrorVisible, '参考不可用时显示错误并恢复当前选择');
  check(previewRequested, '设置页试听按钮可调用独立语音接口');
  check(
    settingsInfo.voiceInitialBusy && settingsInfo.voiceReady,
    '加载模型时立即显示进度，完成后显示就绪'
  );
  check(settingsInfo.voiceErrorVisible, '启动失败时在按钮旁持续显示具体错误');
  const qaDir = path.join(PROJECT_ROOT, '.source-assets');
  fs.mkdirSync(qaDir, { recursive: true });
  await preferencesWindow.webContents.executeJavaScript(
    "document.getElementById('tab-companion').click()"
  );
  await new Promise((resolve) => setTimeout(resolve, 150));
  fs.writeFileSync(
    path.join(qaDir, 'settings-preview.png'),
    (await preferencesWindow.webContents.capturePage()).toPNG()
  );
  await preferencesWindow.webContents.executeJavaScript(
    "document.getElementById('tab-voice').click()"
  );
  await new Promise((resolve) => setTimeout(resolve, 150));
  fs.writeFileSync(
    path.join(qaDir, 'voice-settings-preview.png'),
    (await preferencesWindow.webContents.capturePage()).toPNG()
  );
  preferencesWindow.setSize(600, 720);
  await new Promise((resolve) => setTimeout(resolve, 150));
  const narrowSettings = await preferencesWindow.webContents.executeJavaScript(
    `({width:document.documentElement.scrollWidth,viewport:window.innerWidth})`
  );
  check(
    narrowSettings.width <= narrowSettings.viewport,
    '窄窗口设置页自动改为顶部导航且无横向溢出'
  );
  fs.writeFileSync(
    path.join(qaDir, 'settings-narrow-preview.png'),
    (await preferencesWindow.webContents.capturePage()).toPNG()
  );
  await win.webContents.executeJavaScript(
    "window.__widget.applySpriteMode('ai');window.__widget.applyEmotion('happy','wave')"
  );
  await new Promise((resolve) => setTimeout(resolve, 500));
  fs.writeFileSync(
    path.join(qaDir, 'widget-preview.png'),
    (await win.webContents.capturePage()).toPNG()
  );
  preferencesWindow.destroy();
  win.webContents.send('ai-chat-toggled', true);
  win.webContents.send('sound-toggled', true);
  const audioState = await win.webContents.executeJavaScript(
    `(async () => {
    await new Promise(resolve => setTimeout(resolve, 100));
    const slider = document.getElementById('volumeSlider');
    slider.value = 0; slider.dispatchEvent(new Event('input'));
    const widget = document.getElementById('yoimiyaWidget');
    widget.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
    widget.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 1500));
    return { ...window.__widget.getAudioState(), transform: document.getElementById('characterInner').style.transform };
  })()`,
    true
  );
  check(
    audioState.active === 0 && audioState.queued === 0 && !audioState.pumping,
    'WAV 播放结束或失败后释放音频和队列'
  );
  check(!audioState.transform, '音频结束后清理口型动画');

  // ---- 聊天输入条：真实渲染下的布局 + 回车发送 ----
  // 隐藏窗口里 CSS 动画不会推进（停在第 0 帧），量布局前先关掉动画，量的是最终位置
  await win.webContents.executeJavaScript(`(() => {
    const style = document.createElement('style');
    style.textContent = '*,*::before,*::after{animation:none!important;transition:none!important}';
    document.head.appendChild(style);
  })()`);
  win.webContents.send('open-chat-panel');
  await new Promise((resolve) => setTimeout(resolve, 700));
  const chatState = await win.webContents.executeJavaScript(`(async () => {
    const box = (id) => {
      const r = document.getElementById(id).getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const state = {
      open: document.body.classList.contains('chat-open'),
      focused: document.activeElement ? document.activeElement.id : null,
      shown: getComputedStyle(document.getElementById('chatBar')).display !== 'none',
      bar: box('chatBar'),
      frame: box('characterFrame'),
      hint: getComputedStyle(document.querySelector('.click-hint')).visibility,
      width: window.innerWidth,
      height: window.innerHeight,
    };
    const input = document.getElementById('chatInput');
    input.value = '今晚放烟花吗';
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    state.bubble = document.getElementById('bubbleText').textContent;
    state.afterSend = input.value;
    return state;
  })()`);
  fs.writeFileSync(
    path.join(qaDir, 'chat-preview.png'),
    (await win.webContents.capturePage()).toPNG()
  );
  const within = (inner, outer) =>
    inner.left >= outer.left &&
    inner.right <= outer.right &&
    inner.top >= outer.top &&
    inner.bottom <= outer.bottom;
  check(chatState.open && chatState.shown, '聊天输入条可展开（右键菜单「和宵宫聊天」）');
  check(chatState.focused === 'chatInput', '输入条展开后输入框获得焦点（可直接打字）');
  check(
    within(chatState.bar, { left: 0, top: 0, right: chatState.width, bottom: chatState.height }),
    '输入条完整落在窗口内',
    JSON.stringify(chatState.bar)
  );
  check(
    chatState.frame.bottom <= chatState.bar.top,
    '输入条不遮挡角色',
    `角色底 ${chatState.frame.bottom} / 输入条顶 ${chatState.bar.top}`
  );
  check(chatState.hint === 'hidden', '输入条展开时隐藏「戳我」提示');
  check(
    chatState.bubble === '语音清理测试。' && chatState.afterSend === '',
    '回车发送后气泡显示回复、输入框清空'
  );
  win.webContents.send('close-chat-panel');
  if (process.platform === 'win32') {
    const { createFullscreenMonitor } = require(path.join(ROOT, 'fullscreen'));
    let monitor;
    const observed = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        monitor.stop();
        resolve(false);
      }, 10000);
      monitor = createFullscreenMonitor({
        onChange: (received) => {
          if (!received) return;
          clearTimeout(timer);
          monitor.stop();
          resolve(true);
        },
      });
      monitor.start();
    });
    check(observed, '前台窗口辅助进程可从当前资源路径运行（含 asar）');
  }
  clearTimeout(watchdog);
  console.log(failures.length ? `\n✖ ${failures.length} 项失败` : '\n✔ preload 回归检查全部通过');
  app.exit(failures.length ? 1 : 0);
});
