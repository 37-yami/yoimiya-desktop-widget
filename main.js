/**
 * 宵宫桌面悬浮挂件 — Electron 主进程
 * ============================================================
 *
 * 核心效果：
 *   ✅ 透明窗口      → 桌面壁纸可见，挂件"浮"在桌面上
 *   ✅ 无边框        → 没有标题栏、关闭按钮，纯画面
 *   ✅ 始终置顶      → 不会被其他窗口遮挡
 *   ✅ 不在任务栏    → 纯挂件体验，不影响工作
 *   ✅ 固定右下角    → 自动对齐屏幕右下角
 *   ✅ 右键菜单      → 音效开关 / 全屏隐藏 / 置顶切换 / 退出
 *   ✅ 系统托盘      → 隐藏后可通过托盘恢复
 *
 * 启动方式：
 *   npm install      → 安装依赖（仅首次）
 *   npm start        → 正常启动
 *   npm run dev      → 开发模式（自动打开 DevTools）
 */

const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  screen,
  ipcMain,
  nativeImage,
  powerMonitor,
  safeStorage,
} = require('electron');
const path = require('path');
const { clearRunAsNode, isDevMode } = require('./env');

// 兜底：清理 ELECTRON_RUN_AS_NODE 残留（start:win 在部分 shell 下的坑）
clearRunAsNode(process.env);
const {
  EDGE_RIGHT,
  EDGE_BOTTOM,
  FULLSCREEN_THRESHOLD,
  FULLSCREEN_POLL_INTERVAL,
} = require('./config');
const { initStore, getSetting, setSetting } = require('./store');
const { buildCharacterPack, registerCharacterIpc, normalizeSpriteMode } = require('./character');
const {
  loadLlmConfig,
  chatComplete,
  parseLlmJson,
  TextFieldStreamer,
  truncateUtf16,
} = require('./llm');
const { checkTtsHealth, ttsLocal, switchTtsWeights } = require('./tts');
const { createSpeechPipeline } = require('./speech-pipeline');
const {
  greetingForDay,
  DEFAULT_PREFERENCES,
  sanitizePreferences,
  isQuietHour,
} = require('./preferences');
const { coversDisplay, createFullscreenMonitor } = require('./fullscreen');
const { createChatHistory } = require('./chat-history');
const {
  loadVoiceProfile,
  applyVoiceProfile,
  saveActivePreset,
  saveActiveReference,
} = require('./tts-profile');
const { createVoiceService } = require('./tts-service');
let voiceModelLoading = false;
const voiceService = createVoiceService({
  health: checkTtsHealth,
  onProgress: (state) => {
    if (settingsWindow && !settingsWindow.isDestroyed())
      settingsWindow.webContents.send('voice-progress', state);
  },
});

function externalDirectory() {
  return (
    process.env.PORTABLE_EXECUTABLE_DIR ||
    (app.isPackaged ? path.dirname(process.execPath) : __dirname)
  );
}

function localVoiceProfile() {
  return loadVoiceProfile(externalDirectory());
}

// 设置持久化（electron-store，写入 userData/widget-settings.json）
initStore();
const { fitPosition, widgetSize, loginOptions, loginEnabled, updateLogin } = require('./desktop');
const login = loginOptions(app, process.env, process.execPath, __dirname);
let WIDGET_WIDTH, WIDGET_HEIGHT;
function applySize(percent, area) {
  const { width, height, scale } = widgetSize(percent, area);
  WIDGET_WIDTH = width;
  WIDGET_HEIGHT = height;
  return scale;
}
function resizeWidget(percent, area) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const bounds = mainWindow.getBounds();
  area ||= screen.getDisplayMatching(bounds).workArea;
  const scale = applySize(percent, area);
  const [x, y] = fitPosition(
    bounds.x + bounds.width - WIDGET_WIDTH,
    bounds.y + bounds.height - WIDGET_HEIGHT,
    WIDGET_WIDTH,
    WIDGET_HEIGHT,
    area
  );
  stopInertia();
  mainWindow.setBounds({ x, y, width: WIDGET_WIDTH, height: WIDGET_HEIGHT });
  mainWindow.webContents.setZoomFactor(scale);
  saveWindowPosition();
}

// 角色包同步 IPC —— 必须在 createWindow 之前注册（preload 启动时会同步请求）
const characterPack = buildCharacterPack();
registerCharacterIpc(ipcMain, characterPack);

/**
 * 形象模式：'original' 原形态（manifest.sprite，默认）| 'ai' 情绪立绘集。
 * 设置里停在 AI 形态但立绘集缺失时，自动退回原形态。
 */
let spriteMode = normalizeSpriteMode(
  getSetting('spriteMode'),
  Boolean(characterPack.emotionSprites)
);

// preload 启动时同步取初始模式（渲染层首帧就要用对的立绘，避免先闪原形态再淡入）
ipcMain.on('get-sprite-mode', (event) => {
  event.returnValue = spriteMode;
});

/** 切换形象模式：持久化并通知渲染层（菜单与渲染层 IPC 共用这一个入口） */
function setSpriteMode(mode) {
  const next = normalizeSpriteMode(mode, Boolean(characterPack.emotionSprites));
  if (next === spriteMode) return spriteMode;
  spriteMode = next;
  setSetting('spriteMode', spriteMode);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('sprite-mode-changed', spriteMode);
  }
  return spriteMode;
}

// ============================================================
// 🔧 全局状态
// ============================================================
let mainWindow = null;
let tray = null;
let settingsWindow = null;

function getPreferences() {
  const result = applyVoiceProfile(
    sanitizePreferences(
      Object.fromEntries(Object.keys(DEFAULT_PREFERENCES).map((key) => [key, getSetting(key)]))
    ),
    localVoiceProfile()
  );
  return {
    ...result,
    greeting: greetingForDay(result),
    focusing: timer.current()?.kind === 'focus' && !timer.current().paused,
  };
}

const { createProfiles } = require('./ai-profiles');
const profiles = createProfiles({
  getSetting,
  setSetting,
  safeStorage,
  loadDefaults: () => {
    const directory =
      process.env.PORTABLE_EXECUTABLE_DIR ||
      (app.isPackaged ? path.dirname(process.execPath) : __dirname);
    return loadLlmConfig(process.env, path.join(directory, '.env.local'));
  },
});
function loadRuntimeLlmConfig() {
  return profiles.read(profiles.active());
}

function publicPreferences() {
  const profile = localVoiceProfile();
  return {
    ...getPreferences(),
    aiProfiles: profiles.list(),
    profileId: llmConfig.profileId,
    memoryText: llmConfig.memoryText,
    memoryEnabled: llmConfig.memoryEnabled,
    llmBaseUrl: llmConfig.baseUrl,
    llmModel: llmConfig.model,
    autoStart: loginEnabled(app, login),
    activeTimer: timer.current(),
    keySource: llmConfig.keySource,
    apiKeyConfigured: llmConfig.enabled,
    aiSuspended: llmSuspended,
    voiceProfileName: profile?.name || '',
    voicePresets: profile?.variants.map(({ id, name }) => ({ id, name })) || [],
    voiceActivePreset: profile?.activePreset || '',
    voiceReferences:
      profile?.references?.map(({ id, name, durationSeconds }) => ({
        id,
        name,
        durationSeconds,
      })) || [],
    voiceActiveReference: profile?.activeReference || '',
    voiceServiceState: voiceService.getState(),
  };
}

function openSettings() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  const workArea = screen.getPrimaryDisplay().workArea;
  const settingsWidth = Math.max(360, Math.min(960, workArea.width - 24));
  const settingsHeight = Math.max(420, Math.min(760, workArea.height - 24));
  settingsWindow = new BrowserWindow({
    width: settingsWidth,
    height: settingsHeight,
    minWidth: Math.min(720, settingsWidth),
    minHeight: Math.min(540, settingsHeight),
    title: '宵宫 · 偏好设置',
    autoHideMenuBar: true,
    backgroundColor: '#fffaf3',
    icon: path.join(__dirname, 'app-icon.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'settings-preload.js'),
    },
  });
  settingsWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  settingsWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  settingsWindow.loadFile('settings.html');
  settingsWindow.on('closed', () => {
    settingsWindow = null;
  });
}

/**
 * 打开/关闭聊天输入条（右键菜单与渲染层共用这一个状态）。
 * 打开时把挂件窗口带到前台——输入条需要键盘焦点。
 */
function setChatPanelOpen(open) {
  chatPanelOpen = Boolean(open);
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (chatPanelOpen) {
    mainWindow.focus();
    mainWindow.webContents.focus();
  }
  mainWindow.webContents.send(chatPanelOpen ? 'open-chat-panel' : 'close-chat-panel');
}

// 菜单可切换的状态（与渲染进程通过 IPC 同步；初始值从持久化设置恢复）
let soundEnabled = getSetting('soundEnabled'); // 音效开关
let autoHideOnFullscreen = getSetting('autoHideOnFullscreen'); // 全屏时自动隐藏
let alwaysOnTop = getSetting('alwaysOnTop'); // 窗口置顶
let hiddenManually = false; // 用户手动隐藏（用于区分自动隐藏）

// 全屏检测防抖
let fullscreenCounter = 0;
let fullscreenPollTimer = null;
const fullscreenMonitor = createFullscreenMonitor({ onChange: checkFullscreenOnce });

// 全屏隐藏是否正在生效（状态标记，避免每轮轮询重复设置窗口属性）
let fullscreenHidden = false;
// 全屏隐藏期间锁定鼠标穿透 —— 屏蔽渲染进程的穿透切换请求，
// 防止"隐形窗口"仍然可交互（吞掉全屏应用的点击、误触台词语音）
let mousePassthroughLocked = false;

// 拖拽状态：主进程用屏幕绝对坐标（getCursorScreenPoint）计算增量。
// 渲染进程的 e.screenX 与主进程窗口坐标在非 100% DPI 缩放下
// 单位可能不一致（Electron 已知问题），在主进程内部计算可完全规避。
let dragState = null; // { startCursor: {x, y}, startWindow: [x, y] }

// ============================================================
// 🤖 LLM 对话状态（P1-A3/A4：DeepSeek 流式管线）
// ============================================================
let aiChatEnabled = getSetting('aiChatEnabled');
let llmConfig = loadLlmConfig(); // .env.local / 环境变量
let llmFailCount = 0;
let llmSuspended = false; // 连续失败 ≥3 次后本次运行期内停用（如 401/断网），避免每次点击都打一次失败请求
let activeReply = null;
/** 输入条里的多轮对话历史：只记打字发起的轮次，戳一戳和主动搭话不算 */
const chatHistory = createChatHistory();
function clearHistory() {
  chatHistory.clear();
  settingsWindow?.webContents.send('history-reset');
}
const { createTimer, timerItems } = require('./focus-timer');
const timer = createTimer(
  (active) => {
    if (mainWindow && !mainWindow.isDestroyed())
      mainWindow.webContents.send('preferences-changed', getPreferences());
    settingsWindow?.webContents.send('timer-changed', active);
    tray?.setToolTip(
      active?.paused
        ? '计时已暂停 · 右键继续'
        : active
          ? '计时结束于 ' + new Date(active.until).toLocaleTimeString()
          : '宵宫桌面挂件 — 点击恢复显示'
    );
  },
  ({ kind }) => {
    const message = {
      focus: '专注结束，休息时间还剩 ' + Math.ceil(timer.remainingMs() / 60000) + ' 分钟。',
      rest: '休息结束了。',
      reminder: '你设置的提醒到时间了。',
    }[kind];
    tray?.displayBalloon?.({ title: '宵宫 · 计时提醒', content: message, noSound: true });
    if (!fullscreenHidden && !hiddenManually) mainWindow?.webContents.send('timer-notice', message);
  }
);

/** 聊天输入条是否展开（右键菜单的勾选状态与渲染层保持同步） */
let chatPanelOpen = false;

function cancelAiReply() {
  activeReply?.controller.abort();
  activeReply = null;
}

function llmAvailable() {
  return llmConfig.enabled && !llmSuspended;
}

/**
 * 调用 LLM 生成回复；流式增量经 TextFieldStreamer 切句后
 * 即时推送给渲染进程（第一句话不必等整个 JSON 收完）。
 * @param {Array<{role: string, content: string}>} history 之前的对话轮次（输入条的多轮对话才传）
 * @returns {Promise<{reply: object, raw: string}>} 解析后的三元组 + 模型原始输出（原始输出用于记入对话历史）
 */
async function runLlmReply(userText, request, onSentence = () => {}, history = [], chat = false) {
  if (!llmAvailable()) throw new Error('LLM 未启用（无 key 或已因连续失败停用）');
  const streamer = new TextFieldStreamer();
  const sendSentence = (s) => {
    if (
      activeReply === request &&
      !request.controller.signal.aborted &&
      mainWindow &&
      !mainWindow.isDestroyed()
    ) {
      mainWindow.webContents.send('llm-sentence', { requestId: request.id, sentence: s });
      onSentence(s);
    }
  };
  try {
    const full = await chatComplete(llmConfig, {
      userText,
      memory: chat && llmConfig.memoryEnabled ? llmConfig.memoryText : '',
      history,
      signal: request.controller.signal,
      onDelta: (delta) => {
        for (const s of streamer.feed(delta)) sendSentence(s);
      },
    });
    for (const s of streamer.flush()) sendSentence(s);
    const parsed = parseLlmJson(full);
    if (!parsed) throw new Error('LLM 回复无法解析为 JSON 三元组');
    llmFailCount = 0;
    return { reply: parsed, raw: full };
  } catch (err) {
    if (request.controller.signal.aborted) throw err;
    llmFailCount += 1;
    if (llmFailCount >= 3 && !llmSuspended) {
      llmSuspended = true;
      console.warn(
        `⚠️ LLM 连续失败 ${llmFailCount} 次，本次运行期内停用（回落本地台词）:`,
        err.message
      );
    }
    throw err;
  }
}

// ============================================================
// 🎨 托盘图标（透明角色图案，另提供 32×32 高 DPI 版本）
// ============================================================
const TRAY_ICON_PATH = path.join(__dirname, 'tray-icon.png');

// ============================================================
// 📋 构建右键菜单模板
// ============================================================

/** 调试入口（重新加载 / 开发者工具）仅在开发模式下注入 */
function devMenuItems() {
  if (!isDevMode(app.isPackaged, process.argv)) return [];
  return [
    {
      label: '🔄 重新加载',
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.reload();
        }
      },
    },
    {
      label: '🔧 开发者工具',
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.openDevTools({ mode: 'detach' });
        }
      },
    },
    { type: 'separator' },
  ];
}

function buildContextMenu() {
  return Menu.buildFromTemplate([
    {
      label: '🔊 开启音效',
      type: 'checkbox',
      checked: soundEnabled,
      click: (menuItem) => {
        soundEnabled = menuItem.checked;
        setSetting('soundEnabled', soundEnabled); // 💾 持久化
        // 通过 IPC 通知渲染进程切换音效
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('sound-toggled', soundEnabled);
        }
      },
    },
    {
      label: '🎮 全屏应用时自动隐藏',
      type: 'checkbox',
      checked: autoHideOnFullscreen,
      click: (menuItem) => {
        autoHideOnFullscreen = menuItem.checked;
        setSetting('autoHideOnFullscreen', autoHideOnFullscreen); // 💾 持久化
        if (autoHideOnFullscreen) {
          startFullscreenPolling();
        } else {
          stopFullscreenPolling();
          // 关闭全屏隐藏时，立即恢复窗口可见性+置顶+穿透检测模式
          // （若正处于全屏隐藏状态，穿透被锁定为"完全忽略"，
          //   必须同步解锁，否则挂件可见但无法交互）
          if (!hiddenManually && mainWindow && !mainWindow.isDestroyed()) {
            if (fullscreenHidden) {
              fullscreenHidden = false;
              mousePassthroughLocked = false;
              mainWindow.setIgnoreMouseEvents(true, { forward: true });
            }
            mainWindow.setOpacity(1);
            if (alwaysOnTop) mainWindow.setAlwaysOnTop(true, 'screen-saver');
            mainWindow.webContents.send('window-shown');
          }
        }
      },
    },
    { type: 'separator' },
    {
      label: '👁️ 暂时隐藏（托盘恢复）',
      click: () => {
        hideWindowToTray();
      },
    },
    {
      label: '📍 回到默认位置（右下角）',
      click: () => {
        resetWidgetPosition();
      },
    },
    { type: 'separator' },
    {
      label: '🔝 置顶显示',
      type: 'checkbox',
      checked: alwaysOnTop,
      click: (menuItem) => {
        alwaysOnTop = menuItem.checked;
        setSetting('alwaysOnTop', alwaysOnTop); // 💾 持久化
        // 全屏模式激活时，不立即应用，等全屏结束自动恢复
        if (mainWindow && !mainWindow.isDestroyed() && fullscreenCounter < FULLSCREEN_THRESHOLD) {
          mainWindow.setAlwaysOnTop(alwaysOnTop, 'screen-saver');
        }
      },
    },
    { type: 'separator' },
    {
      label: '🎭 形象切换',
      submenu: [
        {
          label: '原形态（原 GIF）',
          type: 'radio',
          checked: spriteMode === 'original',
          click: () => setSpriteMode('original'),
        },
        {
          label: 'AI 形态（情绪立绘）',
          type: 'radio',
          checked: spriteMode === 'ai',
          enabled: Boolean(characterPack.emotionSprites), // 没有立绘集时置灰
          click: () => setSpriteMode('ai'),
        },
      ],
    },
    {
      label: '🎵 音量调节',
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('open-volume-panel');
        }
      },
    },
    {
      label: llmAvailable() ? '💬 AI 对话' : '💬 AI 对话（未配置/已停用）',
      type: 'checkbox',
      checked: aiChatEnabled && llmAvailable(),
      enabled: llmAvailable(),
      click: (menuItem) => {
        aiChatEnabled = menuItem.checked;
        if (!aiChatEnabled) {
          cancelAiReply();
          clearHistory(); // 关掉 AI 对话 = 结束这段对话
        }
        setSetting('aiChatEnabled', aiChatEnabled); // 💾 持久化
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('ai-chat-toggled', aiChatEnabled);
        }
      },
    },
    {
      label: !llmAvailable()
        ? '⌨️ 和宵宫聊天（未配置/已停用）'
        : aiChatEnabled
          ? '⌨️ 和宵宫聊天'
          : '⌨️ 和宵宫聊天（先勾选 AI 对话）',
      type: 'checkbox',
      checked: chatPanelOpen,
      enabled: aiChatEnabled && llmAvailable(),
      click: (menuItem) => setChatPanelOpen(menuItem.checked),
    },
    {
      label: '⚙️ 偏好设置（AI / 声音 / 免打扰）',
      click: openSettings,
    },
    {
      label: '🔄 重新连接 AI',
      enabled: llmConfig.enabled,
      click: () => {
        llmFailCount = 0;
        llmSuspended = false;
        mainWindow?.webContents.send('ai-chat-toggled', aiChatEnabled);
      },
    },
    timerItems(timer, getPreferences()),
    { label: '使用提示', click: () => mainWindow?.webContents.send('show-guide') },
    ...devMenuItems(),
    {
      label: '❌ 关闭挂件',
      click: () => {
        app.quit();
      },
    },
  ]);
}

// ============================================================
// 🖥️ 全屏检测（轮询 screen 模块）
// ============================================================

/** Compare the foreground Win32 window with the widget display in DIP coordinates. */
function isFullscreenAppActive() {
  try {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    const display = screen.getDisplayMatching(mainWindow.getBounds());
    const rect = fullscreenMonitor.getBounds();
    if (!rect) return false;
    return coversDisplay(screen.screenToDipRect(null, rect), display.bounds);
  } catch (_) {
    return false;
  }
}

/**
 * 单轮全屏检测（提取为独立函数：轮询与事件钩子共用）。
 * 事件驱动增强：display-metrics-changed / 系统唤醒恢复 时立即触发，
 * 不必等下一个轮询周期。
 * 前台窗口边界由 fullscreen-monitor.ps1 采样推送，低频轮询作为兜底。
 */
function checkFullscreenOnce() {
  if (!autoHideOnFullscreen) return;
  if (!mainWindow || mainWindow.isDestroyed()) return;

  let fullscreen;
  try {
    fullscreen = isFullscreenAppActive();
  } catch (_) {
    return; // 显示配置切换中（游戏退出/进入），跳过本轮
  }

  if (fullscreen) {
    fullscreenCounter = Math.min(fullscreenCounter + 1, FULLSCREEN_THRESHOLD);
  } else {
    // 恢复时加速归零（每次减 2）
    fullscreenCounter = Math.max(fullscreenCounter - 2, 0);
  }

  // 状态切换只做一次（fullscreenHidden 标记保证幂等）
  try {
    // 全屏时降级：取消置顶 + 完全透明 + 完全不可交互
    // 拖拽进行中（dragState 非空）则跳过本轮，
    // 避免拖拽中途切断鼠标捕获导致 mouseup 丢失
    if (
      fullscreenCounter >= FULLSCREEN_THRESHOLD &&
      !hiddenManually &&
      !fullscreenHidden &&
      !dragState
    ) {
      fullscreenHidden = true;
      mousePassthroughLocked = true; // 🔒 锁定：屏蔽渲染进程的穿透切换
      mainWindow.setAlwaysOnTop(false);
      mainWindow.setOpacity(0);
      mainWindow.setIgnoreMouseEvents(true); // 不带 forward：隐形期间不接收任何鼠标事件
      stopInertia();
      cancelAiReply();
      // 通知渲染层进入"隐藏"状态（暂停音频/抑制系统台词与主动搭话外放）
      mainWindow.webContents.send('window-hidden');
    }

    // 全屏结束：恢复可见 + 恢复穿透检测模式（forward）
    if (fullscreenCounter === 0 && !hiddenManually && fullscreenHidden) {
      fullscreenHidden = false;
      mousePassthroughLocked = false;
      mainWindow.setOpacity(1);
      mainWindow.setIgnoreMouseEvents(true, { forward: true });
      if (alwaysOnTop) {
        mainWindow.setAlwaysOnTop(true, 'screen-saver');
      }
      mainWindow.webContents.send('window-shown');
    }
  } catch (_) {
    // 窗口操作失败（显示配置切换瞬间），下轮重试
  }
}

function startFullscreenPolling() {
  if (fullscreenPollTimer || !autoHideOnFullscreen) return;
  fullscreenMonitor.start();

  fullscreenPollTimer = setInterval(checkFullscreenOnce, FULLSCREEN_POLL_INTERVAL);

  // ---- 事件驱动增强：关键时刻立即检查，不等轮询 ----
  screen.on('display-metrics-changed', checkFullscreenOnce);
  if (powerMonitor) {
    powerMonitor.on('resume', checkFullscreenOnce);
    powerMonitor.on('unlock-screen', checkFullscreenOnce);
  }
}

function stopFullscreenPolling() {
  fullscreenMonitor.stop();
  if (fullscreenPollTimer) {
    clearInterval(fullscreenPollTimer);
    fullscreenPollTimer = null;
  }
  screen.removeListener('display-metrics-changed', checkFullscreenOnce);
  if (powerMonitor) {
    powerMonitor.removeListener('resume', checkFullscreenOnce);
    powerMonitor.removeListener('unlock-screen', checkFullscreenOnce);
  }
  fullscreenCounter = 0;
}

// ============================================================
// 📐 窗口位置工具（拖拽边界钳制 + 恢复默认位置）
// ============================================================

/**
 * 将窗口坐标钳制到最近的显示器工作区内。
 *
 * 作用：
 *   - 防止拖拽把挂件甩出屏幕外导致"丢失"
 *   - getDisplayMatching 会跟随窗口位置自动切换显示器，
 *     因此跨显示器拖拽仍然畅通无阻
 */
function clampToWorkArea(x, y) {
  const display = screen.getDisplayMatching({
    x,
    y,
    width: WIDGET_WIDTH,
    height: WIDGET_HEIGHT,
  });
  return fitPosition(x, y, WIDGET_WIDTH, WIDGET_HEIGHT, display.workArea);
}

/** 将挂件重置到主显示器右下角默认位置（挂件"丢失"时的找回手段） */
function refitDisplay() {
  if (!mainWindow || mainWindow.isDestroyed() || dragState) return;
  resizeWidget(getSetting('widgetScale') || 100);
}
function resetWidgetPosition() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  resizeWidget(getSetting('widgetScale') || 100, screen.getPrimaryDisplay().workArea);
  const { x, y, width: sw, height: sh } = screen.getPrimaryDisplay().workArea;
  mainWindow.setPosition(
    ...clampToWorkArea(x + sw - WIDGET_WIDTH - EDGE_RIGHT, y + sh - WIDGET_HEIGHT - EDGE_BOTTOM)
  );
  saveWindowPosition();
}

/** 保存当前窗口位置到持久化设置 */
function saveWindowPosition() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    setSetting('windowPosition', mainWindow.getPosition());
  } catch (_) {
    // 显示配置切换瞬间可能失败，忽略
  }
}

// ============================================================
// 🔔 系统托盘
// ============================================================

function createTray() {
  try {
    // 双尺寸 representation：16×16（100% 缩放）+ 32×32（150/200% 高 DPI）
    const icon16 = nativeImage.createFromPath(TRAY_ICON_PATH);
    const icon32 = nativeImage.createFromPath(path.join(__dirname, 'tray-icon-32.png'));
    if (!icon32.isEmpty()) {
      icon16.addRepresentation({
        scaleFactor: 2.0,
        width: 32,
        height: 32,
        buffer: icon32.toPNG(),
      });
    }
    tray = new Tray(icon16);

    // 托盘提示文字
    tray.setToolTip('宵宫桌面挂件 — 点击恢复显示');

    // 点击托盘图标 → 恢复窗口
    tray.on('click', () => {
      showWindowFromTray();
    });

    // 托盘右键菜单（精简版）
    tray.on('right-click', () => {
      const trayMenu = Menu.buildFromTemplate([
        timerItems(timer, getPreferences()),
        { type: 'separator' },
        {
          label: '👁️ 显示窗口',
          click: () => showWindowFromTray(),
        },
        {
          label: '📍 回到默认位置（右下角）',
          click: () => {
            showWindowFromTray();
            resetWidgetPosition();
          },
        },
        { type: 'separator' },
        {
          label: '⚙️ 偏好设置',
          click: openSettings,
        },
        {
          label: '❌ 关闭挂件',
          click: () => app.quit(),
        },
      ]);
      tray.popUpContextMenu(trayMenu);
    });
  } catch (err) {
    console.warn('⚠️ 创建系统托盘失败:', err.message);
    tray = null;
  }
}

function hideWindowToTray() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    hiddenManually = true;
    cancelAiReply();
    // 若隐藏时拖拽尚未结束，清理主进程拖拽状态与惯性滑行
    dragState = null;
    stopInertia();
    mainWindow.hide();
    // 通知渲染进程（可暂停动画等，节省资源）
    mainWindow.webContents.send('window-hidden');
  }
}

function showWindowFromTray() {
  hiddenManually = false;
  if (mainWindow && !mainWindow.isDestroyed()) {
    dragState = null;
    fullscreenHidden = false;
    mousePassthroughLocked = false;
    mainWindow.show();
    // 同时退出全屏隐藏状态（恢复透明度+置顶+穿透检测模式）
    mainWindow.setOpacity(1);
    mainWindow.setIgnoreMouseEvents(true, { forward: true });
    if (alwaysOnTop) {
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
    }
    // 重置全屏计数器，避免轮询又把它藏回去
    fullscreenCounter = 0;
    mainWindow.focus();
    mainWindow.webContents.send('window-shown');
  }
}

// ============================================================
// ⏰ 主动搭话调度器（P1-D：系统空闲 N 分钟 → LLM 主动一句话）
// ------------------------------------------------------------
// 与渲染层 idle 状态机（widget 无交互）互补：这里检测的是
// 【整机】空闲时长（powerMonitor.getSystemIdleTime，仅主进程可用）。
// 整点/深夜台词已由渲染层规则表负责，这里只做系统空闲触发，
// 避免两套调度重复冒泡。
// ============================================================
let proactiveTimer = null;
let lastProactiveAt = 0;

function startProactiveScheduler() {
  if (proactiveTimer) return;
  proactiveTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed() || hiddenManually) return;
    if (fullscreenHidden || mousePassthroughLocked) return; // 全屏隐形期间保持完全退场（不出声不冒泡）
    const preferences = getPreferences();
    if (preferences.focusing || !preferences.proactiveEnabled || isQuietHour(preferences)) return;
    const now = Date.now();
    if (now - lastProactiveAt < preferences.proactiveCooldownMinutes * 60000) return;

    let idleSeconds;
    try {
      idleSeconds = powerMonitor.getSystemIdleTime();
    } catch (_) {
      return;
    }
    const idleMinutes = Math.floor(idleSeconds / 60);
    if (idleMinutes < preferences.proactiveIdleMinutes) return;

    lastProactiveAt = now;
    mainWindow.webContents.send('proactive-trigger', {
      kind: 'idle',
      idleMinutes,
      hour: new Date().getHours(),
    });
  }, 30 * 1000);
}

function stopProactiveScheduler() {
  if (proactiveTimer) {
    clearInterval(proactiveTimer);
    proactiveTimer = null;
  }
}

// ============================================================
// 🪟 创建透明无边框置顶窗口
// ============================================================
function createWindow() {
  const savedPos = getSetting('windowPosition');
  const saved = Array.isArray(savedPos) && savedPos.length === 2 && savedPos.every(Number.isFinite);
  const display = saved
    ? screen.getDisplayMatching({
        x: Math.round(savedPos[0]),
        y: Math.round(savedPos[1]),
        width: 1,
        height: 1,
      })
    : screen.getPrimaryDisplay();
  const zoomFactor = applySize(getPreferences().widgetScale, display.workArea);
  const {
    x: areaX,
    y: areaY,
    width: screenW,
    height: screenH,
  } = screen.getPrimaryDisplay().workArea;

  // ---- 启动位置：优先恢复上次保存的位置（钳制回工作区，防"丢失"） ----
  let posX, posY;
  if (saved) {
    [posX, posY] = fitPosition(...savedPos, WIDGET_WIDTH, WIDGET_HEIGHT, display.workArea);
  } else {
    [posX, posY] = clampToWorkArea(
      areaX + screenW - WIDGET_WIDTH - EDGE_RIGHT,
      areaY + screenH - WIDGET_HEIGHT - EDGE_BOTTOM
    );
  }

  mainWindow = new BrowserWindow({
    // ---- 尺寸与位置 ----
    width: WIDGET_WIDTH,
    height: WIDGET_HEIGHT,
    x: posX,
    y: posY,

    // ---- 🔑 桌面挂件三大核心属性 ----
    frame: false, // ① 无边框（frameless）
    transparent: true, // ② 透明背景
    alwaysOnTop,

    // ---- 辅助属性 ----
    resizable: false,
    skipTaskbar: true,
    icon: path.join(__dirname, 'app-icon.png'),
    hasShadow: false,
    backgroundColor: '#00000000',

    // ---- 交互 ----
    focusable: true,
    show: false,

    // ---- 安全配置 ----
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      zoomFactor,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  mainWindow.loadFile('yoimiya-widget.html');
  // 页面重载 / 渲染进程崩溃：进行中的回复和输入条状态都要收掉
  const resetRendererInteractions = () => {
    cancelAiReply();
    chatPanelOpen = false;
  };
  mainWindow.webContents.on('did-start-loading', resetRendererInteractions);
  mainWindow.webContents.on('render-process-gone', resetRendererInteractions);

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // ---- 置顶层 + 透明加固 + 点击穿透 ----
  mainWindow.setAlwaysOnTop(alwaysOnTop, 'screen-saver');
  mainWindow.setBackgroundColor('#00000000');

  // 默认启用鼠标穿透：透明区域不拦截桌面点击
  // { forward: true } 使得 mousemove 事件仍能到达渲染进程，
  // 从而用 mouseenter/mouseleave 精准切换穿透状态
  mainWindow.setIgnoreMouseEvents(true, { forward: true });

  // ---- 🖱️ 右键自定义菜单（禁用浏览器默认右键） ----
  mainWindow.webContents.on('context-menu', (e) => {
    // 聊天输入框里保留系统菜单（要能右键粘贴）；其余位置用自定义菜单
    if (e.params?.isEditable) return;
    e.preventDefault(); // 阻止浏览器默认右键菜单
    const menu = buildContextMenu(); // 动态构建（确保勾选状态最新）
    menu.popup({ window: mainWindow });
  });

  // ---- 开发模式 ----
  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }

  // ---- 窗口关闭前的清理（顺带保存最终位置） ----
  mainWindow.on('close', () => {
    saveWindowPosition();
    stopFullscreenPolling();
  });
}

// ============================================================
// 🔄 应用生命周期
// ============================================================

// 单实例锁 —— 用户再次运行 npm start 时恢复隐藏的窗口
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    // 用户启动了第二个实例 → 恢复窗口
    showWindowFromTray();
  });

  app.whenReady().then(() => {
    llmConfig = loadRuntimeLlmConfig();
    createWindow();
    createTray();
    for (const name of ['display-added', 'display-removed', 'display-metrics-changed'])
      screen.on(name, refitDisplay);
    powerMonitor.on('resume', timer.tick);
    startFullscreenPolling(); // 默认开启全屏检测
    startProactiveScheduler(); // P1-D：系统空闲主动搭话

    // macOS: 点击 Dock 图标时如果无窗口则重新创建
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      } else {
        showWindowFromTray();
      }
    });
  });
}

app.on('window-all-closed', () => {
  // 不退出 —— 用户可能只是隐藏了窗口到托盘
  // 真正的退出通过右键菜单"关闭挂件"触发
});

// 确保应用最终能退出（同时销毁托盘，避免 Windows 托盘图标残留）
app.on('will-quit', () => {
  for (const name of ['display-added', 'display-removed', 'display-metrics-changed'])
    screen.removeListener(name, refitDisplay);
  powerMonitor.removeListener('resume', timer.tick);
  timer.stop();
  voiceService.stop();
  cancelAiReply();
  stopFullscreenPolling();
  stopInertia();
  stopProactiveScheduler();
  if (tray) {
    tray.destroy();
    tray = null;
  }
});

// ============================================================
// 📡 IPC 通信
// ============================================================

// 渲染进程查询全部设置（音量等一次性下发）
ipcMain.on('guide-seen', (event) => {
  if (fromWidgetWindow(event.sender)) setSetting('guideSeen', true);
});
ipcMain.handle('get-settings', () => {
  return {
    firstRun: !getSetting('guideSeen'),
    soundEnabled,
    alwaysOnTop,
    volume: getSetting('volume'),
    aiChatEnabled: aiChatEnabled && llmAvailable(),
    spriteMode,
    preferences: getPreferences(),
  };
});

// 渲染进程音量滑条提交（持久化；setSetting 内部自动钳制 0-100）
ipcMain.on('set-volume', (_event, value) => {
  setSetting('volume', value);
});

// ============================================================
// 🤖 LLM 对话（P1-A3：DeepSeek JSON 三元组；A4：流式切句下发）
// 失败时返回 { ok:false }，渲染进程回落本地台词表（优雅降级）
// TTS（P1-A1）：GPT-SoVITS 在线则合成 wav 随 'tts-audio' 下发，
//              返回值 tts 字段标记 'pending'（等音频）/ 'local'（本地 MP3）
// ============================================================
ipcMain.on('cancel-ai-reply', () => cancelAiReply());

// ---- 聊天输入条 ----
/** 挂件窗口是否有效，且事件确实来自它（设置页等其它窗口无权操作输入条） */
function fromWidgetWindow(sender) {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && sender === mainWindow.webContents);
}
ipcMain.on('chat-panel-closed', (event) => {
  if (fromWidgetWindow(event.sender)) chatPanelOpen = false;
});
ipcMain.handle('timer-control', (event, action, options = {}) => {
  if (!settingsWindow || event.sender !== settingsWindow.webContents)
    throw new Error('无权操作计时');
  switch (action) {
    case 'start':
      timer.start('focus', options.focusMinutes, options.restMinutes);
      break;
    case 'pause':
      timer.pause();
      break;
    case 'resume':
      timer.resume();
      break;
    case 'stop':
      timer.stop();
      break;
    default:
      throw new Error('未知计时操作');
  }
  return timer.current();
});
ipcMain.handle('recent-chat', (event, clear) => {
  if (event.sender !== settingsWindow?.webContents) throw new Error('无权访问聊天记录');
  if (clear === true) clearHistory();
  return chatHistory.forRequest().map(({ role, content }) => ({
    role,
    content: role === 'assistant' ? parseLlmJson(content)?.text || '' : content,
  }));
});
ipcMain.handle('get-preferences', (event) => {
  if (event.sender !== settingsWindow?.webContents) throw new Error('无权访问设置');
  return publicPreferences();
});
ipcMain.handle('activate-voice-reference', (event, id) => {
  if (event.sender !== settingsWindow?.webContents) throw new Error('无权修改声音');
  if (voiceModelLoading) return { ok: false, error: '声音正在加载或试听，请稍候再切换参考音频' };
  try {
    saveActiveReference(externalDirectory(), id);
    cancelAiReply();
    setSetting('ttsUseLocalProfile', true);
    mainWindow?.webContents.send('preferences-changed', getPreferences());
    voiceService.report(
      'configured',
      `参考音频已切换：${localVoiceProfile()?.referenceName || id}。下次合成使用所选参考，可以点击试听。`
    );
    return { ok: true, preferences: publicPreferences() };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});
ipcMain.handle('activate-voice-preset', async (event, id) => {
  if (event.sender !== settingsWindow?.webContents) throw new Error('无权修改声音');
  if (voiceModelLoading) return { ok: false, error: '模型正在加载，请稍候' };
  const profile = localVoiceProfile();
  const selected = profile?.variants.find((v) => v.id === id);
  if (!selected) return { ok: false, error: '请先准备本地微调模型，再选择组合' };
  voiceModelLoading = true;
  cancelAiReply();
  mainWindow?.webContents.send('preferences-changed', getPreferences());
  const previous = profile.variants.find((v) => v.id === profile.activePreset);
  let weightsRequested = false;
  try {
    await voiceService.ensure({
      directory: externalDirectory(),
      presetId: id,
      baseUrl: profile.ttsBaseUrl,
    });
    voiceService.report('loading', `服务已连接，正在加载 ${selected.name}…`);
    weightsRequested = true;
    await switchTtsWeights({ baseUrl: profile.ttsBaseUrl, ...selected });
    voiceService.report('warming', '模型已载入，正在合成一句进行预热，请稍候…');
    await ttsLocal('你好，今天也一起开心地度过吧。', {
      baseUrl: profile.ttsBaseUrl,
      refAudioPath: profile.ttsRefAudioPath,
      promptText: profile.ttsPromptText,
      timeoutMs: 120000,
    });
    saveActivePreset(externalDirectory(), id);
    setSetting('ttsUseLocalProfile', true);
    mainWindow?.webContents.send('preferences-changed', getPreferences());
    voiceService.report('ready', `已加载并预热：${selected.name}，可以试听或回挂件聊天。`);
    return { ok: true, preferences: publicPreferences() };
  } catch (error) {
    if (previous && weightsRequested) {
      try {
        await switchTtsWeights({ baseUrl: profile.ttsBaseUrl, ...previous });
      } catch (_) {
        /* The unchanged profile reloads the previous pair on service restart. */
      }
    }
    voiceService.report('error', error.message);
    return { ok: false, error: error.message };
  } finally {
    voiceModelLoading = false;
  }
});
ipcMain.handle('preview-tts', async (event, values) => {
  if (event.sender !== settingsWindow?.webContents) throw new Error('无权试听声音');
  if (voiceModelLoading) return { ok: false, error: '模型正在加载，请稍候' };
  voiceModelLoading = true;
  cancelAiReply();
  mainWindow?.webContents.send('preferences-changed', getPreferences());
  try {
    const voice = applyVoiceProfile(sanitizePreferences(values), localVoiceProfile());
    if (!voice.ttsRefAudioPath || !voice.ttsPromptText)
      throw new Error('请先准备微调配置或填写参考音频与文字');
    const profile = localVoiceProfile();
    if (voice.ttsUseLocalProfile && profile) {
      await voiceService.ensure({
        directory: externalDirectory(),
        presetId: profile.activePreset,
        baseUrl: profile.ttsBaseUrl,
      });
    } else if (!(await checkTtsHealth({ baseUrl: voice.ttsBaseUrl }))) {
      throw new Error('手动配置的语音服务未连接，请先启动该服务或启用本地微调配置');
    }
    voiceService.report('warming', '正在生成角色声音试听，首次合成需要预热…');
    const audio = await ttsLocal('你好，我是宵宫。准备好一起看看今天有什么有趣的事了吗？', {
      baseUrl: voice.ttsBaseUrl,
      refAudioPath: voice.ttsRefAudioPath,
      promptText: voice.ttsPromptText,
      timeoutMs: voice.ttsTimeoutSeconds * 1000,
    });
    voiceService.report('ready', '角色声音合成成功，正在播放试听。');
    return { ok: true, audio };
  } catch (error) {
    voiceService.report('error', error.message);
    return { ok: false, error: error.message };
  } finally {
    voiceModelLoading = false;
  }
});
ipcMain.handle('retry-ai', (event) => {
  if (event.sender !== settingsWindow?.webContents) throw new Error('无权访问设置');
  llmFailCount = 0;
  llmSuspended = false;
  mainWindow?.webContents.send('ai-chat-toggled', aiChatEnabled && llmAvailable());
  return publicPreferences();
});
ipcMain.handle('save-preferences', (event, values) => {
  if (event.sender !== settingsWindow?.webContents) throw new Error('无权修改设置');
  try {
    const preferences = sanitizePreferences(values);
    const commitProfile = profiles.prepare(values);
    const previous = getPreferences();
    if (values.autoStartChanged === true) updateLogin(app, login, values.autoStart);
    commitProfile();
    for (const [name, value] of Object.entries(preferences)) setSetting(name, value);
    if (previous.widgetScale !== preferences.widgetScale) resizeWidget(preferences.widgetScale);
    const nextLlmConfig = loadRuntimeLlmConfig();
    const aiChanged =
      nextLlmConfig.profileId !== llmConfig.profileId ||
      nextLlmConfig.memoryEnabled !== llmConfig.memoryEnabled ||
      nextLlmConfig.memoryText !== llmConfig.memoryText ||
      nextLlmConfig.baseUrl !== llmConfig.baseUrl ||
      nextLlmConfig.model !== llmConfig.model ||
      nextLlmConfig.apiKey !== llmConfig.apiKey;
    llmConfig = nextLlmConfig;
    if (aiChanged) {
      cancelAiReply();
      llmFailCount = 0;
      llmSuspended = false;
      clearHistory();
      mainWindow?.webContents.send('ai-chat-toggled', aiChatEnabled && llmAvailable());
    }
    mainWindow?.webContents.send('preferences-changed', getPreferences(), aiChanged);
    return { ok: true, preferences: publicPreferences() };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('llm-chat', async (event, userText, requestId, options = {}) => {
  if (voiceModelLoading) return { ok: false, error: '语音模型正在加载，请稍后重试' };
  // chat：输入条发起的正式对话——带上最近几轮历史，且失败时不回落本地台词
  const chat = Boolean(options?.chat);
  const text = truncateUtf16(String(userText || ''), 300);
  if (chat && !fromWidgetWindow(event.sender)) throw new Error('无权访问');
  if (chat && !aiChatEnabled) return { ok: false, error: 'AI 对话没有开启' };
  if (!aiChatEnabled || hiddenManually || fullscreenHidden) return { ok: false, cancelled: true };
  cancelAiReply();
  const request = { id: requestId, controller: new AbortController() };
  activeReply = request;
  const preferences = getPreferences();
  const configured = Boolean(preferences.ttsRefAudioPath && preferences.ttsPromptText);
  const pipeline = createSpeechPipeline({
    requestId,
    canSend: () =>
      activeReply === request &&
      !request.controller.signal.aborted &&
      !hiddenManually &&
      !fullscreenHidden &&
      mainWindow &&
      !mainWindow.isDestroyed(),
    canSpeak: () => soundEnabled,
    health:
      configured && soundEnabled
        ? (preferences.ttsUseLocalProfile && localVoiceProfile()
            ? voiceService
                .ensure({
                  directory: externalDirectory(),
                  presetId: localVoiceProfile().activePreset,
                  baseUrl: preferences.ttsBaseUrl,
                })
                .then(() => true)
            : checkTtsHealth({ baseUrl: preferences.ttsBaseUrl })
          ).catch(() => false)
        : Promise.resolve(false),
    synthesize: (text) =>
      ttsLocal(text, {
        baseUrl: preferences.ttsBaseUrl,
        refAudioPath: preferences.ttsRefAudioPath,
        promptText: preferences.ttsPromptText,
        timeoutMs: preferences.ttsTimeoutSeconds * 1000,
        signal: request.controller.signal,
      }),
    send: (event) => mainWindow.webContents.send('tts-audio', event),
  });
  try {
    const { reply, raw } = await runLlmReply(
      text,
      request,
      (sentence) => pipeline.push(sentence),
      chat ? chatHistory.forRequest() : [],
      chat
    );
    if (request.controller.signal.aborted) return { ok: false, cancelled: true };
    if (chat) chatHistory.push(text, raw);
    pipeline
      .drain()
      .catch(() => {})
      .finally(() => {
        if (activeReply === request) activeReply = null;
      });
    return { ok: true, ...reply, tts: 'stream' };
  } catch (err) {
    const cancelled = request.controller.signal.aborted;
    request.controller.abort();
    return { ok: false, cancelled, suspended: llmSuspended, error: err.message };
  }
});

// ============================================================
// 🖱️ 拖拽移动窗口（主进程绝对坐标方案）
//
// 渲染进程负责判定拖拽意图（阈值 + rAF 节流），只发送三条信号：
//   drag-start → 主进程记录「光标起点 + 窗口起点」
//   drag-move  → 主进程用 getCursorScreenPoint() 计算绝对增量并移动
//   drag-end   → 清理状态
//
// 为什么不在渲染进程算 dx/dy？
//   e.screenX 与主进程窗口坐标在非 100% DPI 缩放下单位可能不一致，
//   会导致挂件移动速度与光标不同步；主进程内部计算则天然一致。
// ============================================================
ipcMain.on('drag-start', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mousePassthroughLocked || hiddenManually) return;
  stopInertia(); // 新拖拽打断进行中的惯性滑行
  dragState = {
    startCursor: screen.getCursorScreenPoint(),
    startWindow: mainWindow.getPosition(),
    samples: [], // 近期光标采样（惯性速度估算）
  };
});

ipcMain.on('drag-move', () => {
  if (!dragState || !mainWindow || mainWindow.isDestroyed()) return;
  const cursor = screen.getCursorScreenPoint();
  const x = dragState.startWindow[0] + (cursor.x - dragState.startCursor.x);
  const y = dragState.startWindow[1] + (cursor.y - dragState.startCursor.y);
  // 钳制到显示器工作区内，防止拖出屏幕导致挂件"丢失"
  mainWindow.setPosition(...clampToWorkArea(x, y));

  // 记录光标采样（最多保留 6 个点，约最近 100ms）
  dragState.samples.push({ x: cursor.x, y: cursor.y, t: Date.now() });
  if (dragState.samples.length > 6) dragState.samples.shift();
});

ipcMain.on('drag-end', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const area = screen.getDisplayMatching(mainWindow.getBounds()).workArea;
  const percent = getSetting('widgetScale') || 100;
  const size = widgetSize(percent, area);
  if (size.width !== WIDGET_WIDTH || size.height !== WIDGET_HEIGHT) resizeWidget(percent, area);
  else if (!getSetting('ecoMode')) startInertia();
  dragState = null;
  saveWindowPosition(); // 💾 拖拽结束即保存位置
});

// ============================================================
// 🛹 拖拽惯性滑行 + 边界回弹
// ------------------------------------------------------------
// 松手瞬间用最近光标采样估算速度（px/ms），随后按帧衰减：
//   摩擦系数 0.92/帧（按 16.7ms 归一），撞到工作区边界时
//   速度反转并衰减到 30%（回弹），速度低于阈值后停止并保存位置。
// ============================================================
let inertiaTimer = null;

function stopInertia() {
  if (inertiaTimer) {
    clearInterval(inertiaTimer);
    inertiaTimer = null;
  }
}

function startInertia() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!dragState || !dragState.samples || dragState.samples.length < 2) return;
  if (hiddenManually || mousePassthroughLocked) return;

  const samples = dragState.samples;
  const first = samples[0];
  const last = samples[samples.length - 1];
  const dt = last.t - first.t;
  if (dt <= 0) return;

  let vx = (last.x - first.x) / dt; // px/ms
  let vy = (last.y - first.y) / dt;
  if (Math.hypot(vx, vy) < 0.15) return; // 速度太小：直接贴住，不滑行

  let px = mainWindow.getPosition()[0];
  let py = mainWindow.getPosition()[1];
  let prevT = Date.now();
  stopInertia();

  inertiaTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed() || hiddenManually) {
      stopInertia();
      return;
    }
    const now = Date.now();
    const step = Math.min(now - prevT, 50); // 防后台节流造成大跳
    prevT = now;

    px += vx * step;
    py += vy * step;

    // 摩擦衰减（按 60fps 帧长归一）
    const friction = Math.pow(0.92, step / 16.7);
    vx *= friction;
    vy *= friction;

    // 工作区边界回弹（速度反转 × 0.3）
    const wa = screen.getDisplayMatching({
      x: Math.round(px),
      y: Math.round(py),
      width: WIDGET_WIDTH,
      height: WIDGET_HEIGHT,
    }).workArea;
    if (px < wa.x) {
      px = wa.x;
      vx = -vx * 0.3;
    }
    if (px > wa.x + wa.width - WIDGET_WIDTH) {
      px = wa.x + wa.width - WIDGET_WIDTH;
      vx = -vx * 0.3;
    }
    if (py < wa.y) {
      py = wa.y;
      vy = -vy * 0.3;
    }
    if (py > wa.y + wa.height - WIDGET_HEIGHT) {
      py = wa.y + wa.height - WIDGET_HEIGHT;
      vy = -vy * 0.3;
    }

    mainWindow.setPosition(Math.round(px), Math.round(py));

    if (Math.hypot(vx, vy) < 0.02) {
      stopInertia();
      saveWindowPosition();
    }
  }, 16);
}

// 鼠标进入挂件区域 → 关闭穿透，正常接收点击
ipcMain.on('mouse-enter-widget', () => {
  if (mainWindow && !mainWindow.isDestroyed() && !mousePassthroughLocked) {
    mainWindow.setIgnoreMouseEvents(false);
  }
});

// 鼠标离开挂件区域 → 开启穿透，透明区域不拦截桌面点击
ipcMain.on('mouse-leave-widget', () => {
  if (mainWindow && !mainWindow.isDestroyed() && !mousePassthroughLocked) {
    mainWindow.setIgnoreMouseEvents(true, { forward: true });
  }
});
