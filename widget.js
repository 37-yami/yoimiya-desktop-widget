(function () {
  // ========================================================
  // 📦 DOM 元素引用
  // ========================================================
  const widget = document.getElementById('yoimiyaWidget');
  const bubble = document.getElementById('speechBubble');
  const bubbleText = document.getElementById('bubbleText');
  const sparkle = document.getElementById('sparkleBurst');
  const characterFrame = document.getElementById('characterFrame');
  let preferences = { proactiveEnabled: true, systemVoiceEnabled: true };

  function autoTalkAllowed() {
    if (!preferences.proactiveEnabled) return false;
    if (!preferences.quietHoursEnabled) return true;
    const hour = new Date().getHours();
    const start = preferences.quietStartHour,
      end = preferences.quietEndHour;
    const quiet =
      start === end || (start < end ? hour >= start && hour < end : hour >= start || hour < end);
    return !quiet;
  }

  // ========================================================
  // 🔌 IPC 通信（Electron 桌面模式）
  // ========================================================

  /**
   * 初始化 IPC 监听器 —— 仅在 Electron 环境中生效
   *
   * 监听的信号：
   *   ① 'sound-toggled' — 用户在右键菜单中切换了音效开关
   *   ② 'window-hidden' — 窗口被隐藏（用户手动或全屏自动隐藏）
   *   ③ 'window-shown'  — 窗口被恢复显示
   */
  if (window.electronAPI) {
    window.electronAPI.onPreferencesChanged?.((values) => {
      preferences = values;
      cancelAiRequest();
      hideBubble();
    });
    // ① 同步音效开关 + 音量等设置
    window.electronAPI
      .getSettings()
      .then((settings) => {
        if (settings) {
          isSoundEnabled = settings.soundEnabled;
          currentVolume = Number.isFinite(settings.volume) ? settings.volume / 100 : 1;
          aiChatEnabled = Boolean(settings.aiChatEnabled);
          if (settings.preferences) preferences = settings.preferences;
        }
      })
      .catch(() => {
        /* 主进程未就绪时保持默认值 */
      });

    // ⑤ AI 对话开关切换（右键菜单）
    if (window.electronAPI.onAiChatToggled) {
      window.electronAPI.onAiChatToggled((enabled) => {
        aiChatEnabled = Boolean(enabled);
        if (enabled) aiSuspended = false; // 重新连接或重新保存设置后，主进程会推来 true
        if (!aiChatEnabled) {
          cancelAiRequest();
          closeChatPanel(); // 输入条靠 AI 对话工作，关掉时一并收起
        }
        console.log('💬 AI 对话已', enabled ? '开启' : '关闭');
      });
    }

    // ⑥ LLM 流式句子到达 → 逐句更新气泡
    if (window.electronAPI.onLlmSentence) {
      window.electronAPI.onLlmSentence((event) => {
        if (event.requestId === aiRequestId && !widgetHidden && aiChatEnabled)
          appendAiSentence(event.sentence);
      });
    }

    // ⑦ 形象模式切换（右键菜单「形象切换」→ 主进程持久化后推送）
    if (window.electronAPI.onSpriteModeChanged) {
      window.electronAPI.onSpriteModeChanged((mode) => {
        applySpriteMode(mode);
        console.log('🎭 形象已切换为', mode === 'ai' ? 'AI 形态' : '原形态');
      });
    }

    // ② 监听主进程的音效切换命令
    window.electronAPI.onToggleSound((enabled) => {
      isSoundEnabled = enabled;
      if (!enabled) stopAudio();
      console.log('🔊 音效已', enabled ? '开启' : '关闭');
    });

    // ③ 窗口隐藏时暂停音频（节省资源）
    window.electronAPI.onWindowHidden(() => {
      widgetHidden = true; // 😴 隐藏期间不发系统台词
      cancelAiRequest();
      hideBubble();
      closeChatPanel(); // 藏起来的时候输入条一并收起（顺带放开麦克风）
    });

    // ④ 窗口恢复时不做额外操作（用户点击时自然会触发音频）
    window.electronAPI.onWindowShown(() => {
      widgetHidden = false;
      markInteract(); // 恢复视为一次交互，重置 idle 计时
    });

    // ⑧ 聊天输入条（右键菜单唤起）与语音输入事件（主进程的识别辅助进程推来）
    window.electronAPI.onOpenChatPanel?.(() => openChatPanel());
    window.electronAPI.onCloseChatPanel?.(() => closeChatPanel());
    window.electronAPI.onVoiceInputEvent?.((event) => handleVoiceEvent(event));
  }

  // ========================================================
  // 🎀 配置区 —— 角色包 manifest 驱动
  // ========================================================

  /**
   * 宵宫台词与语音 —— 来自 characters/yoimiya/manifest.json
   *
   * lines[i] 与 voices[i] 一一对应；
   * manifest 加载失败时回落到内置默认台词（音效自然静默）。
   */
  const character = window.electronAPI?.getCharacter?.() || null;
  const characterRoot = window.electronAPI?.characterDirName || 'characters/yoimiya';

  const MESSAGES = character?.lines?.length
    ? character.lines
    : ['烟花易逝，人情长存！✨', '一起去玩吧！😆'];

  /** 语音文件名数组（全小写 .mp3，与 manifest 同步） */
  const VOICE_FILES = character?.voices?.length ? character.voices : [];

  // ========================================================
  // 🖼️ 立绘：原形态 / AI 形态（情绪立绘集），双层交叉淡入淡出
  // ========================================================

  /** 情绪 → 立绘路径（主进程已校验齐全；角色包没有情绪集时为 null） */
  const EMOTION_SPRITES = window.electronAPI?.getEmotionSprites?.() || null;

  /**
   * 姿势 → 立绘路径。
   *   original        = 原形态（manifest.sprite，默认形态）
   *   idle/happy/...  = AI 形态的情绪立绘
   */
  const POSE_SOURCES = {
    original: character?.sprite || 'yoimiya-transparent.gif',
    ...(EMOTION_SPRITES || {}),
  };

  /**
   * 形象模式：'original'（默认）| 'ai'。
   * 初始值由 preload 同步取得（首帧就用对的立绘）；
   * 右键菜单切换时由主进程推送更新（applySpriteMode）。
   */
  let spriteMode =
    EMOTION_SPRITES && window.electronAPI?.getSpriteMode?.() === 'ai' ? 'ai' : 'original';

  const characterInner = document.getElementById('characterInner');
  const spriteLayers = [document.getElementById('spriteA'), document.getElementById('spriteB')];
  let activeLayer = 0; // 当前显示的那一层下标
  let currentPose = null; // 当前姿势名
  let poseToken = 0; // 快速连切时，丢弃迟到的旧图 onload

  /**
   * 切换姿势立绘。新图加载完成后才交接，期间旧图保持可见（不闪白）。
   * @param {string} pose original / idle / happy / excited / shy / sad / sleepy
   * @returns {boolean} 是否有可用的立绘
   */
  function setPose(pose) {
    const src = POSE_SOURCES[pose] || POSE_SOURCES.original;
    if (!src) return false;
    if (currentPose === pose) return true;
    currentPose = pose;

    const token = ++poseToken;
    const next = spriteLayers[1 - activeLayer];
    const cur = spriteLayers[activeLayer];
    next.onload = () => {
      if (token !== poseToken) return;
      next.classList.add('is-active');
      cur.classList.remove('is-active');
      activeLayer = 1 - activeLayer;
    };
    next.onerror = () => {
      /* 加载失败：保持当前画面 */
    };
    next.src = src;
    return true;
  }

  // 初始立绘：原形态 → 原图；AI 形态 → 待机姿势
  const initialPose = spriteMode === 'ai' ? 'idle' : 'original';
  spriteLayers[0].src = POSE_SOURCES[initialPose];
  currentPose = initialPose;

  /**
   * 音效状态 —— 由主进程右键菜单通过 IPC 控制
   *
   * 工作流程：
   *   ① 页面加载 → 调用 electronAPI.getSoundState() 获取初始值
   *   ② 用户在右键菜单切换 → 主进程发送 'sound-toggled' IPC 事件
   *   ③ 渲染进程收到事件 → 更新 isSoundEnabled
   *
   * 浏览器兼容：如果不在 Electron 环境（无 electronAPI），
   * isSoundEnabled 保持 false，音效永不播放。
   */
  let isSoundEnabled = true;

  /** 当前音量（0-1，来自持久化设置；右键菜单/滑条可改） */
  let currentVolume = 1;

  /** 气泡自动消失时间（毫秒），默认 4000 = 4 秒 */
  const AUTO_HIDE_DELAY = 4000;

  // ========================================================
  // 🎵 音频播放模块
  // ========================================================

  /** 当前正在播放的 Audio 实例（避免快速连点时多个音频重叠） */
  let currentAudio = null;
  let audioCleanup = null;
  let speechQueue = [];
  let speechGeneration = 0;
  let speechPumping = false;

  function stopCurrentAudio() {
    const cleanup = audioCleanup;
    audioCleanup = null;
    if (currentAudio) {
      const audio = currentAudio;
      currentAudio = null;
      audio.pause();
      audio.currentTime = 0;
      activeAudioRefs.delete(audio);
    }
    cleanup?.();
  }

  function stopAudio() {
    speechGeneration++;
    speechQueue = [];
    speechPumping = false;
    stopCurrentAudio();
    window.speechSynthesis?.cancel();
  }

  /**
   * 活跃音频引用池
   *
   * 作用：防止 Chromium/Electron 垃圾回收器在音频播放中途
   * 错误地清理未挂载到 DOM 的 Audio 对象。
   * 每段音频播完后从池中移除，用户点击切换时清空旧池。
   */
  const activeAudioRefs = new Set();

  /**
   * 播放与台词索引对应的音频文件
   *
   * 映射规则：
   *   MESSAGES 数组索引 i  →  音频文件 voice{i+1}.mp3
   *   例如：i=0 → voice1.mp3，i=4 → voice5.mp3
   *
   * 容错设计：
   *   - 如果 isSoundEnabled 为 false，直接跳过
   *   - 如果音频文件不存在（404），控制台输出警告但不影响页面运行
   *   - 如果浏览器拦截自动播放，静默处理
   *   - 新音频播放前会自动停止上一个未播完的音频
   *
   * @param {number} messageIndex - MESSAGES 数组的索引（0-based）
   */
  function playAudioForMessage(messageIndex) {
    // 如果未启用音效功能，直接返回
    if (!isSoundEnabled || widgetHidden) return;

    // ---- 停止上一个音频（避免多次点击声音重叠） ----
    stopAudio();

    // ---- 构建音频文件路径（绝对 URL，asar 内也可正确解析） ----
    // 语音文件名来自角色包 manifest（全小写 .mp3，asar 内大小写敏感）
    const voiceFile = VOICE_FILES[messageIndex];
    if (!voiceFile) return; // 角色包没有这条语音 → 静默跳过
    const audioPath = new URL(`${characterRoot}/voices/${voiceFile}`, window.location.href).href;

    try {
      // ---- 创建 Audio 实例并加入引用池 ----
      const audio = new Audio(audioPath);
      currentAudio = audio;
      audio.volume = currentVolume;
      activeAudioRefs.add(audio);

      // ---- 错误处理：文件不存在或无法解码 ----
      audio.addEventListener('error', () => {
        console.warn(
          `⚠️ 音频文件未找到或无法播放: ${audioPath}\n` +
            `   请确认：\n` +
            `   ① 文件确实存在于该路径（characters/yoimiya/voices/）\n` +
            `   ② manifest.json 的 voices 与 lines 一一对应\n` +
            `   ③ 如暂无音频，请在右键菜单中关闭「开启音效」`
        );
        activeAudioRefs.delete(audio);
        if (currentAudio === audio) currentAudio = null;
      });

      // ---- 播放完毕后自动清理引用 ----
      audio.addEventListener('ended', () => {
        activeAudioRefs.delete(audio);
        if (currentAudio === audio) currentAudio = null;
      });

      // ---- 开始播放 ----
      const playPromise = audio.play();

      // play() 返回 Promise；浏览器可能因自动播放策略而 reject
      if (playPromise !== undefined) {
        playPromise.catch((err) => {
          console.warn(
            `⚠️ 音频播放被浏览器阻止: ${audioPath}\n` +
              `   原因：${err.message}\n` +
              `   提示：用户需要先与页面交互（点击一次），浏览器才允许播放音频`
          );
          activeAudioRefs.delete(audio);
          if (currentAudio === audio) currentAudio = null;
        });
      }
    } catch (err) {
      // 极端异常（如路径包含非法字符），静默处理
      console.warn(`⚠️ 音频创建失败: ${audioPath}`, err.message);
      if (currentAudio) activeAudioRefs.delete(currentAudio);
      currentAudio = null;
    }
  }

  // ========================================================
  // 🎲 台词随机抽取模块
  // ========================================================

  /** 记录上一次显示的台词索引，用于避免连续两次抽到同一句 */
  let lastMessageIndex = -1;

  /** 当前正在表现的情绪（由 applyEmotion 更新；用于"下次换一种情绪"） */
  let currentEmotion = null;

  /** 每条本地台词自带的情绪 / 动作（manifest 的 lineEmotions / lineMotions，可选） */
  const LINE_EMOTIONS = Array.isArray(character?.lineEmotions) ? character.lineEmotions : [];
  const LINE_MOTIONS = Array.isArray(character?.lineMotions) ? character.lineMotions : [];

  /** 第 i 条台词的情绪：标注合法则用，否则回落 happy */
  function lineEmotionAt(i) {
    const e = LINE_EMOTIONS[i];
    return EMOTION_NAMES.includes(e) ? e : 'happy';
  }

  /** 第 i 条台词的动作：标注合法则用；未标注时 35% 概率来个挥手 */
  function lineMotionAt(i) {
    const m = LINE_MOTIONS[i];
    if (MOTION_MAP[m]) return m;
    return Math.random() < 0.35 ? 'wave' : null;
  }

  /**
   * 从 MESSAGES 数组中随机抽取一条台词
   *
   * 抽取策略（逐层放宽，尽量让每次点击都有可见变化）：
   *   ① 避开上一次的台词
   *   ② 台词带情绪标注时，优先挑与当前情绪不同的一条
   *      （否则连点两条同情绪的台词，立绘和气泡都看不出变化）
   *   ③ ②无解时（剩下的全是同情绪）退回只避开上一条
   *
   * @returns {{ index: number, text: string }}
   *   index - 台词在 MESSAGES 中的索引，用于匹配音频
   *   text  - 台词文本内容
   */
  function pickRandomMessage() {
    if (MESSAGES.length <= 1) {
      lastMessageIndex = 0;
      return { index: 0, text: MESSAGES[0] };
    }
    const notLast = MESSAGES.map((_, i) => i).filter((i) => i !== lastMessageIndex);
    const changed = notLast.filter((i) => lineEmotionAt(i) !== currentEmotion);
    const pool = changed.length > 0 ? changed : notLast;
    const idx = pool[Math.floor(Math.random() * pool.length)];

    lastMessageIndex = idx;
    return { index: idx, text: MESSAGES[idx] };
  }

  // ========================================================
  // ✨ 视觉效果模块
  // ========================================================

  /**
   * 触发角色周围的火星飞散特效
   *
   * 原理：
   *   通过 CSS 类 .active 触发 @keyframes sparklePop 动画
   *   每次触发前先移除再添加类，配合强制重排来重置动画
   *   火星的飞行方向通过 CSS 自定义属性（--sx, --sy）随机化
   */
  function triggerSparkle() {
    // 先移除 active 类，重置动画状态
    sparkle.classList.remove('active');
    // 强制浏览器重排（reflow），使 CSS 动画能够重新触发
    void sparkle.offsetWidth;

    // 随机化火星飞行方向（极坐标 → 直角坐标）
    const angle = Math.random() * 2 * Math.PI; // 0 ~ 360°
    sparkle.style.setProperty('--sx', Math.cos(angle) * 30 + 'px');
    sparkle.style.setProperty('--sy', Math.sin(angle) * 30 + 'px');

    // 添加 active 类，触发 CSS 动画
    sparkle.classList.add('active');
  }

  // ========================================================
  // 💬 气泡显隐控制模块
  // ========================================================

  /** 自动隐藏计时器的 ID（用于重置计时） */
  let hideTimer = null;
  /** 当前这条回复在气泡里停留多久：戳一戳用默认值，输入条里的聊天回复停留更久 */
  let replyHideDelay = AUTO_HIDE_DELAY;

  /**
   * 清除当前的自动隐藏计时器
   *
   * 调用场景：
   *   - 用户在气泡显示期间再次点击 → 需要重置 4 秒倒计时
   *   - 气泡被手动隐藏 → 避免旧的计时器在隐藏后误触发
   */
  function clearAutoHideTimer() {
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  /**
   * 启动（或重置）自动隐藏计时器
   *
   * 从调用时刻起，delay 毫秒后自动调用 hideBubble()
   * （默认用 replyHideDelay：戳一戳 4 秒，输入条里的聊天回复更久）
   */
  function resetAutoHideTimer(delay = replyHideDelay) {
    clearAutoHideTimer(); // 先清除旧计时器
    hideTimer = setTimeout(() => {
      // 启动新计时器
      hideBubble();
    }, delay);
  }

  /**
   * 显示气泡（或刷新气泡内容）
   *
   * 完整执行流程：
   *   ① 随机抽取一句新台词 → 填入气泡
   *   ② 播放对应的音频文件（如已启用）
   *   ③ 清除旧计时器，重新开始 4 秒倒计时
   *   ④ 添加 .show 类，触发弹入动画（bubbleBounceIn）
   *
   * 注意：
   *   - 如果气泡当前已显示，台词和计时器会刷新，弹入动画会重播
   *   - 如果气泡当前隐藏中，先移除 .hide 状态再添加 .show
   */
  function showBubble() {
    if (widgetHidden) return;
    bubble.classList.remove('thinking', 'notice');
    // ① 随机抽取台词
    const { index, text } = pickRandomMessage();
    bubbleText.textContent = text;

    // ② 播放对应的音频
    playAudioForMessage(index);

    // ③ 重置 4 秒自动隐藏计时器
    resetAutoHideTimer();

    // ③' 本地台词自带的情绪与动作（manifest 标注）→ 立绘姿势、气泡配色、动作随之变化
    applyEmotion(lineEmotionAt(index), lineMotionAt(index));

    // ④ 显示气泡（先移除隐藏状态，再添加显示状态）
    bubble.classList.remove('hide');

    // 强制浏览器重排 → 确保弹入动画完整播放（即使气泡已在显示中）
    void bubble.offsetWidth;

    bubble.classList.add('show');
  }

  /**
   * 隐藏气泡（只隐藏视觉，不打断语音）
   *
   * 执行流程：
   *   ① 移除 .show 类 → 添加 .hide 类 → 触发 fadeOut 动画
   *   ② 清除自动隐藏计时器
   *
   * 注意：此处故意不停止音频播放。
   *   语音可能超过 4 秒，气泡消失后音频应继续自然播完。
   *   只有用户主动点击（→ showBubble → playAudioForMessage）
   *   才会打断当前语音并切换到下一条。
   */
  function hideBubble() {
    // 触发 CSS 隐藏动画
    bubble.classList.remove('show');
    bubble.classList.add('hide');

    // 清除计时器（避免隐藏后计时器再次触发 hideBubble）
    clearAutoHideTimer();

    // 气泡消失后稍等片刻回到待机姿势
    scheduleReturnToIdle();
  }

  // ========================================================
  // 🤖 AI 对话模块（P1-A3/A4：DeepSeek 流式 → 气泡逐句显示）
  // ========================================================

  /** AI 对话开关（主进程菜单控制 + 设置持久化） */
  let aiChatEnabled = false;
  /** 连续失败被主进程停用：提示"重新连接 AI"，而不是让人去勾选一个已经勾上的菜单项 */
  let aiSuspended = false;
  /** 防连点：一次 LLM 请求进行中时忽略新的点击 */
  let aiBusy = false;
  /** 本次 AI 回复已收到的句子（气泡累积显示） */
  let aiSentences = [];
  let aiRequestId = null;
  let aiRequestSequence = 0;

  function cancelAiRequest() {
    aiRequestId = null;
    aiBusy = false;
    window.electronAPI?.cancelAiReply?.();
    stopAudio();
    bubble.classList.remove('thinking');
  }

  /** 显示"思考中"占位气泡 */
  function showAiThinking() {
    aiSentences = [];
    bubbleText.textContent = '（歪头思考中……✨）';
    bubble.classList.remove('hide', 'notice');
    bubble.classList.add('thinking');
    void bubble.offsetWidth; // 强制重排，重触发弹入动画
    bubble.classList.add('show');
    clearAutoHideTimer();
  }

  /** 流式收到一句话 → 累积更新气泡 + 角色轻弹一下（说话反馈） */
  function appendAiSentence(sentence) {
    aiSentences.push(sentence);
    bubbleText.textContent = aiSentences.join('');
    bubble.classList.remove('thinking', 'hide', 'notice');
    bubble.classList.add('show');
    pulseTalking();
    resetAutoHideTimer();
  }

  /** 构造戳一戳场景的对话上下文（无键盘输入，用场景描述代替） */
  function buildChatContext() {
    const h = new Date().getHours();
    const period =
      h < 5
        ? '深夜'
        : h < 11
          ? '早上'
          : h < 14
            ? '中午'
            : h < 18
              ? '下午'
              : h < 23
                ? '晚上'
                : '深夜';
    return `[场景：用户戳了戳你，现在是${period}] 请做出一句符合性格的回应`;
  }

  /**
   * 请求 AI 回复；失败时回落本地台词表（优雅降级，挂件永不因此卡死）
   * @param {string} [contextOverride] 主动搭话等场景的上下文（缺省用戳一戳场景）
   * @param {{chat?: boolean}} [mode] chat = 输入条里的正式对话（主进程带上最近几轮；失败时不回落本地台词）
   */
  async function requestAiReply(contextOverride, { chat = false } = {}) {
    if (aiBusy || widgetHidden || !aiChatEnabled) return;
    // 聊天回复要在气泡里多留一会儿——读一句话比听一句台词需要更多时间
    replyHideDelay = chat ? CHAT_REPLY_HIDE_MS : AUTO_HIDE_DELAY;
    stopAudio();
    const requestId = `${Date.now()}-${++aiRequestSequence}`;
    aiRequestId = requestId;
    aiBusy = true;
    showAiThinking();
    try {
      const result = await window.electronAPI.llmChat(
        contextOverride || buildChatContext(),
        requestId,
        chat ? { chat: true } : undefined
      );
      if (requestId !== aiRequestId || widgetHidden || !aiChatEnabled) return;
      if (!result || !result.ok) {
        if (result?.cancelled) return;
        console.warn('⚠️ LLM 请求失败：', result && result.error);
        cancelAiRequest();
        if (result?.suspended) {
          aiChatEnabled = false;
          aiSuspended = true;
        }
        if (chat) {
          recoverFailedChat(contextOverride, result?.error);
          return;
        }
        showBubble(); // 本地台词 + 本地语音兜底
        return;
      }
      // 流式遗漏兜底：整句补齐显示
      if (aiSentences.join('') !== result.text) {
        bubbleText.textContent = result.text;
      }
      bubble.classList.remove('thinking', 'hide');
      bubble.classList.add('show');

      // 🎭 情绪-动作联动（P1-C）：LLM 的 emotion/motion 驱动外观
      applyEmotion(result.emotion, result.motion);

      // Audio arrives independently, sentence by sentence, with the same request id.
      resetAutoHideTimer();
    } catch (err) {
      if (requestId !== aiRequestId || widgetHidden || !aiChatEnabled) return;
      console.warn('⚠️ llmChat 调用异常，回落本地台词：', err.message);
      cancelAiRequest();
      if (chat) recoverFailedChat(contextOverride, err.message);
      else showBubble();
    } finally {
      if (requestId === aiRequestId) aiBusy = false;
    }
  }

  // ========================================================
  // ⌨️ 聊天输入条 + 🎤 语音输入（右键菜单「和宵宫聊天」唤起）
  // ========================================================

  const chatBar = document.getElementById('chatBar');
  const chatInput = document.getElementById('chatInput');
  const chatMic = document.getElementById('chatMic');
  const chatSend = document.getElementById('chatSend');

  const CHAT_HINT = '和宵宫说点什么，回车发送';
  /** 说出一段完整的话之后，静音这么久就自动收尾（不必再点一次麦克风） */
  const VOICE_IDLE_STOP_MS = 2000;
  /** 提示类气泡（没连上 AI 等）比台词多留一会儿，够看完 */
  const NOTICE_HIDE_MS = 8000;
  /** 输入条里的聊天回复在气泡里停留的时间：戳一戳是 4 秒，聊天的话要够读完 */
  const CHAT_REPLY_HIDE_MS = 12000;

  let chatOpen = false;
  /** 语音输入状态：idle 空闲 | starting 正在开麦 | listening 监听中 | stopping 已请求收尾 */
  let voiceState = 'idle';
  /** 已确认的识别片段；voiceHypothesis 是正在识别、还没确认的那半句 */
  let voiceFinals = [];
  let voiceHypothesis = '';
  /** 开始听的时候输入框里已有的文字——听到的话接在它后面 */
  let voicePrefix = '';
  let voiceIdleTimer = null;

  /** 把几段话拼成一句：上一段结尾已有标点或空格时就不再补逗号 */
  function joinUtterances(parts) {
    let out = '';
    for (const part of parts) {
      const text = String(part || '').trim();
      if (!text) continue;
      if (out && !/[\s,，。.!！?？、…:]$/.test(out)) out += '，';
      out += text;
    }
    return out;
  }

  /** 提示类气泡（不是宵宫的台词）：斜体、停留更久 */
  function showNotice(text) {
    bubble.classList.remove('hide', 'thinking');
    bubble.classList.add('show', 'notice');
    bubbleText.textContent = text;
    clearAutoHideTimer();
    hideTimer = setTimeout(hideBubble, NOTICE_HIDE_MS);
  }

  /** 把底层报错翻成一句人话——输入条和气泡放不下原始报错（完整报错在控制台） */
  function describeLlmError(error) {
    const message = String(error || '');
    if (/fetch failed|ECONNREFUSED|ENOTFOUND|getaddrinfo/i.test(message)) return '网络没连上';
    if (/HTTP 40[13]/.test(message)) return 'Key 不对或没有权限';
    if (/HTTP 404/.test(message)) return '接口地址不对';
    if (/HTTP 400/.test(message)) return /model/i.test(message) ? '模型名不对' : '请求被拒绝';
    if (/HTTP 402/.test(message)) return '账户余额不足';
    if (/HTTP 429/.test(message)) return '请求太频繁，稍后再试';
    if (/HTTP 5\d\d/.test(message)) return 'AI 服务端出错了，稍后再试';
    if (/超时/.test(message)) return '等太久超时了';
    if (/停用/.test(message)) return 'AI 已停用，请右键「重新连接 AI」';
    return message.slice(0, 40) || '未知错误';
  }

  /** 聊天请求失败：你打的话不能丢——放回输入框，并在气泡里说明原因 */
  function recoverFailedChat(message, error) {
    chatInput.value = joinUtterances([chatInput.value, message]);
    showNotice(`（没连上 AI：${describeLlmError(error)}。刚才的话还在输入框里）`);
  }

  /** 麦克风正在开或在听：这段时间她不能出声，否则会把她说的话识别成用户说的 */
  function micBusy() {
    return voiceState !== 'idle';
  }

  function openChatPanel() {
    if (chatOpen || widgetHidden) return;
    chatOpen = true;
    document.body.classList.add('chat-open');
    chatInput.placeholder = CHAT_HINT;
    chatInput.focus();
  }

  function closeChatPanel() {
    if (!chatOpen) return;
    finishVoiceListening();
    chatOpen = false;
    document.body.classList.remove('chat-open');
    chatInput.blur();
    window.electronAPI?.chatPanelClosed?.(); // 让右键菜单的勾选状态同步
  }

  /** 发送输入条里的话（回车 / 发送按钮） */
  function sendChatMessage() {
    const text = chatInput.value.trim();
    if (!text) return;
    if (!aiChatEnabled) {
      showNotice(
        aiSuspended
          ? '（AI 已停用：右键宵宫，点「重新连接 AI」）'
          : '（AI 对话没有开启：右键宵宫，勾选「AI 对话」）'
      );
      return;
    }
    // 她正在说的那句作废，转而回应新消息
    if (aiBusy) cancelAiRequest();
    chatInput.value = '';
    markInteract();
    requestAiReply(text, { chat: true });
  }

  function updateVoiceUi() {
    if (voiceState === 'listening') chatMic.classList.add('listening');
    else chatMic.classList.remove('listening');
    if (voiceState === 'starting') {
      chatInput.placeholder = '正在打开麦克风…';
    } else if (voiceState === 'listening' || voiceState === 'stopping') {
      // 听到的话直接写进输入框：长句可以滚动看全，也方便边听边改；收尾时只留已确认的部分
      chatInput.value = joinUtterances([voicePrefix, ...voiceFinals, voiceHypothesis]);
      chatInput.placeholder = '🎤 请说话…';
    } else {
      chatInput.placeholder = CHAT_HINT;
    }
  }

  /** 说过一句完整的话之后，只要静音超过 VOICE_IDLE_STOP_MS 就自动收尾 */
  function scheduleVoiceIdleStop() {
    if (!voiceFinals.length) return;
    clearTimeout(voiceIdleTimer);
    voiceIdleTimer = setTimeout(stopVoiceListening, VOICE_IDLE_STOP_MS);
  }

  /** 请辅助进程收尾：正在识别的半句还会再送一次最终结果，所以状态等 'end' 事件再清 */
  function stopVoiceListening() {
    clearTimeout(voiceIdleTimer);
    voiceIdleTimer = null;
    if (voiceState !== 'starting' && voiceState !== 'listening') return;
    voiceState = 'stopping';
    window.electronAPI?.stopVoiceInput?.();
    updateVoiceUi();
  }

  /** 立刻结束本次监听（不等辅助进程退出）：已确认的话回填输入框，麦克风状态清零 */
  function finishVoiceListening() {
    clearTimeout(voiceIdleTimer);
    voiceIdleTimer = null;
    const inSession = voiceState !== 'idle';
    const transcript = joinUtterances(voiceFinals);
    voiceFinals = [];
    voiceHypothesis = '';
    if (voiceState === 'starting' || voiceState === 'listening') {
      window.electronAPI?.stopVoiceInput?.();
    }
    voiceState = 'idle';
    // 没听到话就还原成原来的文字
    if (inSession) chatInput.value = joinUtterances([voicePrefix, transcript]);
    voicePrefix = '';
    updateVoiceUi();
  }

  async function startVoiceListening() {
    if (voiceState !== 'idle' || !window.electronAPI?.startVoiceInput) return;
    // 她正在说的话会被麦克风录进去再识别出来 → 先停掉进行中的回复和播放
    if (aiBusy) cancelAiRequest();
    else stopAudio();
    voiceFinals = [];
    voiceHypothesis = '';
    voicePrefix = chatInput.value.trim();
    voiceState = 'starting';
    updateVoiceUi();
    let started = false;
    try {
      started = await window.electronAPI.startVoiceInput();
    } catch (err) {
      // 主进程拒绝了（例如挂件刚好被隐藏）：不能把界面卡在"正在开麦"
      console.warn('语音输入启动被拒绝：', err.message);
    }
    if (!started && voiceState === 'starting') {
      voiceState = 'idle';
      updateVoiceUi();
      showNotice('（现在用不了语音输入：需要 Windows 自带的语音识别，并且挂件处于显示状态）');
    }
  }

  /** 主进程的识别辅助进程推来的事件 */
  function handleVoiceEvent(event) {
    if (!event || voiceState === 'idle') return; // 已收尾后才到的事件一律忽略
    if (event.type === 'ready') {
      // 只有"正在开麦"时的 ready 才算数：已经收尾时迟到的 ready 不能把界面翻回监听中
      if (voiceState !== 'starting') return;
      voiceState = 'listening';
    } else if (event.type === 'hypothesis') {
      voiceHypothesis = String(event.text || '');
      scheduleVoiceIdleStop();
    } else if (event.type === 'final') {
      voiceHypothesis = '';
      const text = String(event.text || '').trim();
      if (text) voiceFinals.push(text);
      scheduleVoiceIdleStop();
    } else if (event.type === 'error') {
      showNotice(`（语音输入出错了：${event.message || '未知原因'}）`);
    } else if (event.type === 'end') {
      finishVoiceListening();
      if (chatOpen) chatInput.focus();
      return;
    }
    updateVoiceUi();
  }

  // ========================================================
  // 🗣️ TTS 播放（P1-A1/A5：GPT-SoVITS wav + 口型同步 PoC）
  // ========================================================

  // 口型变换作用于容器 .character-inner（不与立绘层、呼吸层各自的变换冲突）
  const characterImg = characterInner;

  /** 播放主进程下发的 TTS wav Buffer（IPC 传输后为 Uint8Array） */
  function playTtsBuffer(wavBuffer) {
    if (!isSoundEnabled || widgetHidden || !aiChatEnabled) return Promise.resolve(false);
    stopCurrentAudio();
    return new Promise((resolve) => {
      let url = null;
      let audio = null;
      let cleaned = false;
      let stopLipSync = () => {};
      const watchdog = setTimeout(() => cleanup(false), 45000);
      const cleanup = (played) => {
        if (cleaned) return;
        cleaned = true;
        clearTimeout(watchdog);
        stopLipSync();
        if (url) URL.revokeObjectURL(url);
        if (audio) activeAudioRefs.delete(audio);
        if (currentAudio === audio) currentAudio = null;
        if (audioCleanup === cancel) audioCleanup = null;
        if (!played) audio?.pause();
        resolve(played);
      };
      const cancel = () => cleanup(false);
      try {
        url = URL.createObjectURL(new Blob([wavBuffer], { type: 'audio/wav' }));
        audio = new Audio(url);
        audio.volume = currentVolume;
        activeAudioRefs.add(audio);
        currentAudio = audio;
        audioCleanup = cancel;
        audio.addEventListener('ended', () => cleanup(true), { once: true });
        audio.addEventListener('error', cancel, { once: true });
        audio.addEventListener('pause', cancel, { once: true });
        const playPromise = audio.play();
        if (playPromise) playPromise.catch(() => cleanup(false));
        stopLipSync = attachLipSync(audio) || (() => {});
      } catch (err) {
        console.warn('⚠️ TTS Buffer 播放失败:', err.message);
        cleanup(false);
      }
    });
  }

  function speakSystem(text) {
    if (
      !preferences.systemVoiceEnabled ||
      !window.speechSynthesis ||
      !isSoundEnabled ||
      widgetHidden ||
      !aiChatEnabled
    )
      return Promise.resolve(false);
    return new Promise((resolve) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'zh-CN';
      utterance.volume = currentVolume;
      utterance.rate = 1.05;
      const voice = window.speechSynthesis.getVoices().find((v) => /^zh/i.test(v.lang));
      if (voice) utterance.voice = voice;
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(watchdog);
        if (audioCleanup === cancel) audioCleanup = null;
        resolve(true);
      };
      const cancel = () => {
        finish();
        window.speechSynthesis.cancel();
      };
      const watchdog = setTimeout(cancel, 45000);
      audioCleanup = cancel;
      utterance.onend = finish;
      utterance.onerror = finish;
      try {
        window.speechSynthesis.speak(utterance);
        pulseTalking();
      } catch (_) {
        finish();
      }
    });
  }

  async function pumpSpeechQueue() {
    if (speechPumping) return;
    const generation = speechGeneration;
    speechPumping = true;
    try {
      while (speechQueue.length && generation === speechGeneration) {
        const event = speechQueue.shift();
        if (widgetHidden || !isSoundEnabled || !aiChatEnabled || event.requestId !== aiRequestId)
          continue;
        const played = event.audio ? await playTtsBuffer(event.audio) : false;
        if (!played && generation === speechGeneration) await speakSystem(event.text);
      }
    } catch (error) {
      console.warn('语音播放失败:', error.message);
    } finally {
      if (generation === speechGeneration) speechPumping = false;
    }
  }

  // ---- P1-A5 口型同步 PoC：WebAudio 能量包络驱动角色缩放（近似口型） ----
  let lipSyncCtx = null;
  function attachLipSync(audioEl) {
    try {
      lipSyncCtx = lipSyncCtx || new AudioContext();
      const source = lipSyncCtx.createMediaElementSource(audioEl);
      const analyser = lipSyncCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      analyser.connect(lipSyncCtx.destination);
      const data = new Uint8Array(analyser.frequencyBinCount);
      let raf = 0;
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += Math.abs(v - 128);
        const energy = Math.min(1, sum / data.length / 40);
        // 近似口型：音量越大 → 纵向压缩 + 横向膨胀的"说话感"
        characterImg.style.transform = `scale(${1 + energy * 0.05}, ${1 - energy * 0.035})`;
        raf = requestAnimationFrame(tick);
      };
      tick();
      if (lipSyncCtx.state === 'suspended') lipSyncCtx.resume().catch(() => {});
      return () => {
        cancelAnimationFrame(raf);
        source.disconnect();
        analyser.disconnect();
        characterImg.style.transform = '';
      };
    } catch (err) {
      // 口型同步是 PoC 增强项，失败不影响语音播放
      console.warn('ℹ️ 口型同步 PoC 未生效（不影响播放）:', err.message);
    }
  }

  // TTS 音频到达：若正在等待则立即播放，否则缓存给稍后到达的返回值用
  if (window.electronAPI && window.electronAPI.onTtsAudio) {
    window.electronAPI.onTtsAudio((event) => {
      if (event.requestId !== aiRequestId || widgetHidden || !aiChatEnabled || !isSoundEnabled)
        return;
      speechQueue.push(event);
      pumpSpeechQueue();
    });
  }

  // ========================================================
  // ⏰ 主动搭话（P1-D：主进程系统空闲触发 → LLM/本地规则表）
  // ========================================================

  /** 构造主动搭话上下文（时间 + 系统空闲时长，不引入记忆系统） */
  function buildProactiveContext(info) {
    const h = info.hour ?? new Date().getHours();
    const period =
      h < 5
        ? '深夜'
        : h < 11
          ? '早上'
          : h < 14
            ? '中午'
            : h < 18
              ? '下午'
              : h < 23
                ? '晚上'
                : '深夜';
    const idlePart =
      info.kind === 'idle' && info.idleMinutes ? `，用户已经离开电脑 ${info.idleMinutes} 分钟` : '';
    return `[场景：现在是${period}${idlePart}] 请主动说一句符合性格的话（不要提问句结尾也可以）`;
  }

  if (window.electronAPI && window.electronAPI.onProactiveTrigger) {
    window.electronAPI.onProactiveTrigger((info) => {
      if (aiBusy || widgetHidden || chatOpen || micBusy() || !autoTalkAllowed()) return;
      if (aiChatEnabled && window.electronAPI.llmChat) {
        requestAiReply(buildProactiveContext(info));
      } else {
        // LLM 未启用 → 本地规则表兜底
        showSystemBubbleWithEmotion(pickSystemLine('idle'));
      }
    });
  }

  // ========================================================
  // 🎭 情绪-动作联动（P1-C：LLM emotion/motion → 气泡配色 + 角色动作）
  // ========================================================

  const EMOTION_NAMES = ['happy', 'shy', 'sad', 'excited', 'sleepy'];
  const EMOTION_CLASSES = EMOTION_NAMES.map((e) => `emotion-${e}`);
  const IDLE_CLASSES = EMOTION_NAMES.map((e) => `idle-${e}`);
  const MOTION_CLASSES = ['motion-wave', 'motion-jump', 'motion-laugh'];
  const MOTION_MAP = {
    idle: null,
    wave: 'motion-wave',
    jump: 'motion-jump',
    laugh: 'motion-laugh',
  };

  /** 每种情绪飘起的小粒子（切换情绪时从头顶附近冒出） */
  const EMOTION_PARTICLES = {
    happy: ['✨', '⭐', '✨'],
    excited: ['🎆', '✨', '🎇'],
    shy: ['💕', '🌸', '💕'],
    sad: ['💧', '💧', '💧'],
    sleepy: ['💤', '💤', '💤'],
  };
  const emotionParticles = document.getElementById('emotionParticles');

  function burstEmotionParticles(emo) {
    const glyphs = EMOTION_PARTICLES[emo];
    if (!glyphs || !emotionParticles) return;
    glyphs.forEach((glyph, i) => {
      const s = document.createElement('span');
      s.textContent = glyph;
      s.style.setProperty('--px', `${Math.round(Math.random() * 44 - 22)}px`);
      s.style.setProperty('--pr', `${Math.round(Math.random() * 30 - 15)}deg`);
      s.style.animationDelay = `${i * 0.12}s`;
      emotionParticles.appendChild(s);
      setTimeout(() => s.remove(), 1800);
    });
  }

  /** 切换立绘时"弹一下"（先压扁再回弹，掩盖两张图的硬切） */
  function popPose() {
    characterInner.classList.remove('pose-pop');
    void characterInner.offsetWidth; // 强制重排以重触发动画
    characterInner.classList.add('pose-pop');
  }

  /** 说话时每句话到达轻弹一下 */
  function pulseTalking() {
    characterInner.classList.remove('talking');
    void characterInner.offsetWidth;
    characterInner.classList.add('talking');
  }

  // 一次性动画类播完后自动摘除
  characterInner.addEventListener('animationend', (e) => {
    if (e.animationName === 'posePop') characterInner.classList.remove('pose-pop');
    if (e.animationName === 'talkBob') characterInner.classList.remove('talking');
  });

  /** 气泡消失一段时间后回到待机姿势 —— 情绪是反应，不是常驻状态（仅 AI 形态） */
  let idleReturnTimer = null;
  const IDLE_RETURN_MS = 2500;

  function scheduleReturnToIdle() {
    if (spriteMode !== 'ai') return;
    clearTimeout(idleReturnTimer);
    idleReturnTimer = setTimeout(() => {
      for (const c of IDLE_CLASSES) characterFrame.classList.remove(c);
      if (setPose('idle')) popPose();
    }, IDLE_RETURN_MS);
  }

  let motionTimer = null;

  /**
   * 应用情绪与动作（整套联动）：
   *   emotion → ① 气泡配色  ② 待机节奏 idle-*  ③ 对应情绪立绘 + 弹一下 + 小粒子
   *   motion  → ④ 角色关键帧动画（wave/jump/laugh，播放完自动移除）
   */
  function applyEmotion(emotion, motion) {
    const emo = EMOTION_NAMES.includes(emotion) ? emotion : 'happy';
    currentEmotion = emo; // 供下次点击"优先换一种情绪"
    clearTimeout(idleReturnTimer); // 新情绪到来，取消"回待机"的排程

    // ① 气泡配色
    for (const c of EMOTION_CLASSES) bubble.classList.remove(c);
    bubble.classList.add(`emotion-${emo}`);

    // ② 待机节奏
    for (const c of IDLE_CLASSES) characterFrame.classList.remove(c);
    characterFrame.classList.add(`idle-${emo}`);

    // ③ 情绪立绘（仅 AI 形态随情绪换图；原形态始终是原图）
    if (spriteMode === 'ai' && setPose(emo)) {
      popPose();
    }
    burstEmotionParticles(emo); // 两种形态都飘小粒子

    // ④ 事件动作
    for (const c of MOTION_CLASSES) characterFrame.classList.remove(c);
    clearTimeout(motionTimer);
    const motionClass = MOTION_MAP[motion];
    if (motionClass) {
      void characterFrame.offsetWidth; // 强制重排以重触发动画
      characterFrame.classList.add(motionClass);
      motionTimer = setTimeout(() => characterFrame.classList.remove(motionClass), 2200);
    }
  }

  /**
   * 应用形象模式（右键菜单切换后由主进程推送）：
   *   ai       → 从待机姿势开始，并沿用当前气泡情绪的待机节奏
   *   original → 锁定为原图，不再随情绪换图
   * 立绘集不可用时一律回落 original。
   */
  function applySpriteMode(mode) {
    const next = mode === 'ai' && EMOTION_SPRITES ? 'ai' : 'original';
    if (next === spriteMode) return;
    spriteMode = next;
    clearTimeout(idleReturnTimer);
    for (const c of IDLE_CLASSES) characterFrame.classList.remove(c);

    if (spriteMode === 'ai') {
      setPose('idle');
      // 气泡当前是什么情绪，就让角色框挂上对应的待机节奏
      const emoClass = EMOTION_CLASSES.find((c) => bubble.classList.contains(c));
      if (emoClass) characterFrame.classList.add(emoClass.replace('emotion-', 'idle-'));
    } else {
      setPose('original');
    }
    popPose();
  }

  // 调试 / 自动化测试入口（仅暴露内部的几个纯展示函数，无外部输入面）
  window.__widget = {
    applyEmotion,
    setPose,
    applySpriteMode,
    showBubble,
    pickSystemLine,
    showSystemBubbleWithEmotion,
    getPose: () => currentPose,
    getMode: () => spriteMode,
    getEmotion: () => currentEmotion,
    getAudioState: () => ({
      active: activeAudioRefs.size,
      queued: speechQueue.length,
      pumping: speechPumping,
    }),
  };

  // ========================================================
  // 🎚️ 音量滑条（P0-7：0-100，右键菜单唤起，持久化）
  // ========================================================

  const volumePanel = document.getElementById('volumePanel');
  const volumeSlider = document.getElementById('volumeSlider');
  const volumeValue = document.getElementById('volumeValue');
  const volIcon = document.getElementById('volIcon');
  let volumeHideTimer = null;
  const VOLUME_AUTO_HIDE_MS = 8000;

  function setVolumeDisplay(v) {
    volumeValue.textContent = v;
    volIcon.textContent = v === 0 ? '🔇' : v < 50 ? '🔉' : '🔊';
  }

  function openVolumePanel() {
    volumeSlider.value = Math.round(currentVolume * 100);
    setVolumeDisplay(volumeSlider.value);
    volumePanel.classList.add('show');
    clearTimeout(volumeHideTimer);
    volumeHideTimer = setTimeout(() => volumePanel.classList.remove('show'), VOLUME_AUTO_HIDE_MS);
  }

  volumeSlider.addEventListener('input', () => {
    const v = Number(volumeSlider.value);
    currentVolume = v / 100;
    setVolumeDisplay(v);
    if (currentAudio) currentAudio.volume = currentVolume; // 实时作用于正在播放的音频
    if (window.electronAPI && window.electronAPI.setVolume) {
      window.electronAPI.setVolume(v); // 主进程持久化
    }
    clearTimeout(volumeHideTimer); // 有操作就续命
    volumeHideTimer = setTimeout(() => volumePanel.classList.remove('show'), VOLUME_AUTO_HIDE_MS);
  });

  // 滑条自身也要参与鼠标穿透切换（body.electron-mode 默认 pointer-events:none）
  volumePanel.addEventListener('mouseenter', () => {
    window.electronAPI?.notifyMouseEnter();
  });
  volumePanel.addEventListener('mouseleave', () => {
    if (dragInfo) return;
    window.electronAPI?.notifyMouseLeave();
  });

  if (window.electronAPI && window.electronAPI.onOpenVolumePanel) {
    window.electronAPI.onOpenVolumePanel(openVolumePanel);
  }

  // ========================================================
  // 😴 Idle 状态机（P0-7：长时间未交互/整点/深夜 → 规则表台词）
  // ========================================================

  const IDLE_CONFIG = {
    idleAfterMs: 5 * 60 * 1000, // 5 分钟未交互 → 进入待机
    idleRepeatEveryMs: 4 * 60 * 1000, // 待机期间每 4 分钟一句
    nightHours: [23, 0, 1, 2, 3, 4, 5], // 深夜时段
    nightRepeatEveryMs: 30 * 60 * 1000, // 深夜台词冷却 30 分钟
  };

  /**
   * 系统台词规则表（自言自语，不出声）
   * 每条自带情绪 / 动作 —— 让五种情绪在不接 AI 对话时也都触发得到：
   *   点击的语音台词 → happy / excited（见 manifest 的 lineEmotions）
   *   待机自言自语   → shy / happy / sad
   *   深夜           → sleepy
   */
  const SYSTEM_LINES = {
    idle: [
      { text: '呼……趁没人，悄悄练习一下新烟花的手势～', emotion: 'shy' },
      { text: '有人在看吗……有点不好意思呢', emotion: 'shy' },
      { text: '（小声哼着夏祭的曲子）', emotion: 'happy' },
      { text: '（数着今天想到的烟花配色）', emotion: 'happy' },
      { text: '烟花筒也要定期保养才行呐～', emotion: 'happy' },
      { text: '唔……刚才那一发好像失败了……下次一定行！', emotion: 'sad' },
      { text: '要是今晚下雨，烟花就放不成了……', emotion: 'sad' },
    ],
    hour: [
      { text: '整点报时！这一小时的烟花也请多指教～', emotion: 'happy', motion: 'wave' },
      { text: '咚——整点啦！要不要抬头看看天？', emotion: 'excited', motion: 'jump' },
      { text: '又是新的一小时，烟花工匠继续营业！', emotion: 'happy' },
    ],
    night: [
      { text: '夜深了……烟花配方的灵感都来自星星呢✨', emotion: 'sleepy' },
      { text: '这么晚还不睡，明天要看烟花可起不来了哦？', emotion: 'sleepy' },
      { text: '唔……我要眯一会儿了，晚安～🎆', emotion: 'sleepy' },
    ],
  };
  const lastSystemPick = { idle: -1, hour: -1, night: -1 };

  let lastInteractAt = Date.now();
  let lastIdleBubbleAt = 0;
  let lastNightBubbleAt = 0;
  let lastHourNotified = -1;
  let widgetHidden = false; // 托盘/全屏隐藏期间不发系统台词

  function markInteract() {
    lastInteractAt = Date.now();
  }

  /** 从某一类系统台词里随机取一条，避开该类上一条 */
  function pickSystemLine(kind) {
    const list = SYSTEM_LINES[kind] || [];
    if (list.length <= 1) return list[0];
    let i;
    do {
      i = Math.floor(Math.random() * list.length);
    } while (i === lastSystemPick[kind]);
    lastSystemPick[kind] = i;
    return list[i];
  }

  /** 系统台词气泡（idle/整点/深夜共用：只显示气泡，不播语音） */
  function showSystemBubble(text) {
    if (widgetHidden || aiBusy) return;
    bubbleText.textContent = text;
    bubble.classList.remove('hide', 'thinking', 'notice');
    void bubble.offsetWidth;
    bubble.classList.add('show');
    resetAutoHideTimer();
  }

  /** 系统台词：先按该条自带的情绪联动（立绘 / 气泡 / 动作），再显示气泡 */
  function showSystemBubbleWithEmotion(entry) {
    if (!entry || widgetHidden || aiBusy || chatOpen || !autoTalkAllowed()) return;
    applyEmotion(entry.emotion, entry.motion || null);
    showSystemBubble(entry.text);
  }

  setInterval(() => {
    if (widgetHidden || aiBusy || !autoTalkAllowed()) return;
    const now = Date.now();
    const d = new Date();
    const idleMs = now - lastInteractAt;

    // ① 整点问候（每小时至多一次）
    if (d.getMinutes() === 0 && lastHourNotified !== d.getHours()) {
      lastHourNotified = d.getHours();
      showSystemBubbleWithEmotion(pickSystemLine('hour'));
      return;
    }

    // ② 深夜台词（冷却 30 分钟）
    if (
      IDLE_CONFIG.nightHours.includes(d.getHours()) &&
      now - lastNightBubbleAt > IDLE_CONFIG.nightRepeatEveryMs
    ) {
      lastNightBubbleAt = now;
      showSystemBubbleWithEmotion(pickSystemLine('night'));
      return;
    }

    // ③ 长时间未交互 → 待机自言自语（冷却 4 分钟）
    if (
      idleMs > IDLE_CONFIG.idleAfterMs &&
      now - lastIdleBubbleAt > IDLE_CONFIG.idleRepeatEveryMs
    ) {
      lastIdleBubbleAt = now;
      showSystemBubbleWithEmotion(pickSystemLine('idle'));
    }
  }, 30 * 1000); // 30s 检查一次（分钟级精度足够，开销可忽略）

  // ========================================================
  // 🖱️ 事件绑定
  // ========================================================

  /**
   * 【拖拽 + 点击 统一处理】
   *
   * 架构：渲染进程判定意图，主进程执行移动。
   *   - mousedown 记录起点，位移超过 DRAG_PX 才判定为拖拽
   *   - 拖拽增量由主进程用 getCursorScreenPoint() 绝对坐标计算，
   *     规避高 DPI 缩放下 e.screenX 与窗口坐标单位不一致的问题，
   *     同时天然消除逐帧取整的亚像素累积丢失
   *   - 按住鼠标期间（dragInfo 非空）锁定穿透为「关闭」：
   *     mouseleave 不再恢复穿透 → 操作系统鼠标捕获生效，
   *     光标跑出窗口外也能收到 mouseup
   *   - 兜底：mouseup 因 Alt-Tab / 右键菜单等原因丢失时，
   *     mousemove 中检测 e.buttons 左键位为 0 → 主动结束拖拽
   *
   * 🐛 本方案修复的三个历史 bug：
   *   ① 快速拖动后松开鼠标，挂件"粘"在光标上继续跟随
   *      （穿透 forward 模式只转发 mousemove 不转发 mouseup，
   *        导致 mouseup 丢失、拖拽状态残留）
   *   ② 125%/150% DPI 缩放下挂件移动速度与光标不同步
   *   ③ 慢速拖动时小数位移被逐帧取整归零吃掉
   */
  let dragInfo = null; // null = 空闲；否则 { startX, startY, moved }
  let rafId = null;
  const DRAG_PX = 4;

  /** 判断坐标点是否在挂件可视区域内（getBoundingClientRect 含 float 动画偏移） */
  function isPointOverWidget(clientX, clientY) {
    const r = widget.getBoundingClientRect();
    return clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
  }

  /** 点到了挂件和聊天输入条之外（= 桌面等别处）—— 只有这种点击才收起气泡 */
  function clickedAwayFromWidget(target) {
    return !widget.contains(target) && !chatBar.contains(target);
  }

  function cancelDragFrame() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  /**
   * 结束拖拽，并按光标实际位置恢复鼠标穿透状态。
   *
   * 按住期间穿透被锁定为关闭；结束时无论是否发生过拖拽，
   * 都按光标当前位置发送 enter/leave，避免穿透卡死在"关闭"
   * （否则透明窗口区域会拦截桌面点击）。
   */
  function endDrag(e) {
    if (!dragInfo) return;
    const wasMoved = dragInfo.moved;
    dragInfo = null;
    cancelDragFrame();

    if (!window.electronAPI) return;
    if (wasMoved) {
      window.electronAPI.dragWindowEnd();
    }
    if (isPointOverWidget(e.clientX, e.clientY)) {
      window.electronAPI.notifyMouseEnter();
    } else {
      window.electronAPI.notifyMouseLeave();
    }
  }

  /** 强制清理本地拖拽状态（窗口被隐藏等场景，不发送恢复消息） */
  function forceCancelDrag() {
    dragInfo = null;
    cancelDragFrame();
  }

  widget.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); // 防止原生拖拽/文字选中干扰
    markInteract(); // 🕐 刷新 idle 计时
    dragInfo = {
      startX: e.screenX,
      startY: e.screenY,
      moved: false,
    };
  });

  document.addEventListener('mousemove', (e) => {
    if (!dragInfo) return;

    // 🛡 兜底：左键已松开但 mouseup 丢失（Alt-Tab / 菜单弹出等）。
    // 转发的 mousemove 携带按键状态，据此主动结束拖拽
    if ((e.buttons & 1) === 0) {
      endDrag(e);
      return;
    }

    // 未达到拖拽阈值 → 还不算拖拽
    if (!dragInfo.moved) {
      if (
        Math.abs(e.screenX - dragInfo.startX) > DRAG_PX ||
        Math.abs(e.screenY - dragInfo.startY) > DRAG_PX
      ) {
        dragInfo.moved = true;
        window.electronAPI?.dragWindowStart();
      } else {
        return;
      }
    }

    // rAF 节流：每帧最多通知一次主进程读取光标位置
    if (rafId === null) {
      rafId = requestAnimationFrame(() => {
        rafId = null;
        window.electronAPI?.dragWindowMove();
      });
    }
  });

  // 在挂件上松开 → 未移动 = 纯点击；移动过 = 拖拽结束
  widget.addEventListener('mouseup', (e) => {
    if (!dragInfo) return;

    if (!dragInfo.moved) {
      // 没有移动 → 纯点击（AI 对话开启时走 LLM，否则本地台词）
      triggerSparkle();
      if (micBusy()) {
        // 麦克风开着：她不出声，免得把自己的话录进去，只闪一下星星
      } else if (aiChatEnabled && window.electronAPI && window.electronAPI.llmChat) {
        requestAiReply();
      } else {
        showBubble();
      }
    }

    endDrag(e);
  });

  // 在挂件外松开 → 清理拖拽状态 + 关闭气泡
  document.addEventListener('mouseup', (e) => {
    if (dragInfo) {
      // mousedown 发生在挂件内
      if (!dragInfo.moved && bubble.classList.contains('show')) {
        if (clickedAwayFromWidget(e.target)) {
          hideBubble(); // 在挂件外松开 → 关闭气泡
        }
      }
      endDrag(e);
    } else {
      // 普通点击（mousedown 不在挂件上）→ 关闭气泡
      if (bubble.classList.contains('show') && clickedAwayFromWidget(e.target)) {
        hideBubble();
      }
    }
  });

  // ---- 鼠标穿透切换（Electron 桌面模式） ----
  // 默认穿透开启（forward:true），mouseenter/mouseleave 精准切换；
  // 关键：按住鼠标期间（dragInfo 非空）锁定穿透为关闭，
  // 保证 mouseup 一定能送达 —— 这是修复"拖拽残留"bug 的核心
  if (window.electronAPI) {
    widget.addEventListener('mouseenter', () => {
      window.electronAPI.notifyMouseEnter();
    });
    widget.addEventListener('mouseleave', () => {
      if (dragInfo) return; // 按下/拖拽进行中，不恢复穿透
      window.electronAPI.notifyMouseLeave();
    });

    // 窗口被隐藏（托盘/全屏）时强制清理拖拽状态，
    // 防止恢复显示后残留一个"幽灵拖拽"
    window.electronAPI.onWindowHidden(() => {
      forceCancelDrag();
    });
  }

  // ---- 聊天输入条的交互 ----
  // 输入法选字时按的回车不是"发送"；按住不放的重复按键也不算新指令
  chatInput.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229 || e.repeat) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      // 边听边按回车：把已经听清的部分一并发出
      finishVoiceListening();
      sendChatMessage();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeChatPanel();
    }
  });
  chatInput.addEventListener('input', markInteract);
  chatSend.addEventListener('click', () => {
    sendChatMessage();
    chatInput.focus();
  });
  chatMic.addEventListener('click', () => {
    markInteract();
    // 点一下开始听；听着的时候再点一下 = 说完了
    if (voiceState === 'idle') startVoiceListening();
    else finishVoiceListening();
    chatInput.focus();
  });
  // 按钮不抢键盘焦点：点了 🎤 之后按回车是"发送"，点了 ➤ 之后接着打字不会丢
  for (const button of [chatMic, chatSend]) {
    button.addEventListener('mousedown', (e) => e.preventDefault());
  }
  // 输入条在挂件容器之外，同样要参与鼠标穿透切换
  chatBar.addEventListener('mouseenter', () => {
    window.electronAPI.notifyMouseEnter();
  });
  chatBar.addEventListener('mouseleave', () => {
    if (dragInfo) return;
    window.electronAPI.notifyMouseLeave();
  });

  // ========================================================
  // 👋 初次加载：自动弹出欢迎台词
  // ========================================================

  /**
   * 页面加载完成后 1.2 秒，自动显示第一条随机台词
   *
   * 延迟 1.2 秒的目的：
   *   - 让页面 CSS 动画（浮游、星空闪烁）先跑起来
   *   - 避免用户一打开页面就被气泡"突脸"
   *   - 也给浏览器的自动播放策略一个"用户已访问页面"的信号
   *
   * 之后气泡会在 4 秒后自动消失，用户也可以随时点击角色互动。
   */
  setTimeout(() => {
    showBubble();
  }, 1200);

  // ========================================================
  // 📝 开发者控制台提示
  // ========================================================
  console.log(
    '🎆  宵宫悬浮挂件已就绪！\n' +
      '   📍 右下角的宵宫正在等你戳她～\n' +
      '   💬 气泡 4 秒后自动消失，点击可刷新台词并重置计时\n' +
      '   🎵 台词与语音来自 characters/yoimiya/manifest.json\n' +
      '   🎵 音效默认开启，右键菜单可切换'
  );
})();
