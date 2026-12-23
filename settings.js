const scheme = window.matchMedia('(prefers-color-scheme: dark)');
function applyTheme(mode) {
  document.body.classList.toggle('night', mode === 'dark' || (mode === 'system' && scheme.matches));
}
scheme.addEventListener('change', () => applyTheme(document.getElementById('theme').value));
const form = document.getElementById('preferences');
const status = document.getElementById('status');
const fields = [...form.querySelectorAll('input, textarea, #theme, #profileId')];
const voicePreset = document.getElementById('voicePreset');
const voiceReference = document.getElementById('voiceReference');
let previewAudio = null;
let previewUrl = null;
let voiceBusy = false;
const tabs = [...document.querySelectorAll('[data-settings-tab]')];
const panels = [...document.querySelectorAll('[data-settings-panel]')];

function showPanel(name, focus = false) {
  if (name !== 'ai') hideHistory();
  for (const tab of tabs) {
    const selected = tab.dataset.settingsTab === name;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    if (selected && focus) tab.focus();
  }
  for (const panel of panels) panel.hidden = panel.dataset.settingsPanel !== name;
  document.querySelector('.panel-scroll').scrollTop = 0;
}

for (const tab of tabs) {
  tab.addEventListener('click', () => showPanel(tab.dataset.settingsTab));
  tab.addEventListener('keydown', (event) => {
    const index = tabs.indexOf(tab);
    const offsets = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
    let next = null;
    if (event.key in offsets) next = (index + offsets[event.key] + tabs.length) % tabs.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = tabs.length - 1;
    if (next !== null) {
      event.preventDefault();
      showPanel(tabs[next].dataset.settingsTab, true);
    }
  });
}

let baseline;
const discard = document.getElementById('discardSettings');
function updateDirty() {
  if (!baseline) return;
  const draft = formValues();
  setDirty(
    fields.some((field) => draft[field.id] !== baseline[field.id] || field.validity.badInput)
  );
}
function setDirty(dirty) {
  discard.hidden = !dirty;
  const badge = document.getElementById('saveState');
  badge.dataset.dirty = String(dirty);
  badge.textContent = dirty ? '未保存更改' : '已保存';
}

let initialLogin = false;
function syncControls() {
  applyTheme(document.getElementById('theme').value);
  document.getElementById('scaleDisplay').textContent =
    document.getElementById('widgetScale').value + '%';
  const clear = document.getElementById('clearKey').checked;
  const secret = document.getElementById('apiKey');
  if (clear) secret.value = '';
  secret.disabled = clear;
  for (const id of ['proactiveIdleMinutes', 'proactiveCooldownMinutes']) {
    document.getElementById(id).disabled = !document.getElementById('proactiveEnabled').checked;
  }
  for (const id of ['quietStartHour', 'quietEndHour']) {
    document.getElementById(id).disabled = !document.getElementById('quietHoursEnabled').checked;
  }
  if (!document.getElementById('ttsUseLocalProfile').checked)
    document.getElementById('advancedVoice').open = true;
}

for (const field of fields) {
  field.addEventListener('input', () => {
    syncControls();
    updateDirty();
  });
  field.addEventListener('change', () => {
    syncControls();
    updateDirty();
  });
}

document.getElementById('toggleApiKey').addEventListener('click', () => {
  const key = document.getElementById('apiKey');
  const reveal = key.type === 'password';
  key.type = reveal ? 'text' : 'password';
  const button = document.getElementById('toggleApiKey');
  button.textContent = reveal ? '隐藏' : '显示';
  button.setAttribute('aria-pressed', String(reveal));
  button.setAttribute('aria-label', `${reveal ? '隐藏' : '显示'}新输入的 API Key`);
});

function setVoiceControls(busy) {
  document.getElementById('activateVoice').disabled = busy || !voicePreset.options.length;
  document.getElementById('previewVoice').disabled = busy;
  voicePreset.disabled = busy;
  voiceReference.disabled = busy || !voiceReference.options.length;
}

function showVoiceProgress(state) {
  const panel = document.getElementById('voiceStatus');
  const busy = ['checking', 'starting', 'connected', 'loading', 'warming'].includes(state?.stage);
  const began = busy && panel.getAttribute('aria-busy') !== 'true';
  panel.dataset.stage = state?.stage || 'idle';
  panel.textContent = state?.message || '点击“启动并加载所选组合”自动启动语音服务。';
  panel.setAttribute('aria-busy', String(busy));
  setVoiceControls(voiceBusy || busy);
  if ((began || state?.stage === 'error') && !document.getElementById('panel-voice').hidden) {
    panel.scrollIntoView({ block: 'nearest' });
  }
}

window.settingsAPI.onVoiceProgress?.(showVoiceProgress);

const formValues = () =>
  Object.fromEntries(
    fields.map((field) => [
      field.id,
      field.type === 'checkbox'
        ? field.checked
        : field.type === 'number' || field.type === 'range'
          ? field.value === ''
            ? null
            : Number(field.value)
          : field.value,
    ])
  );

const referenceLabel = (item) =>
  `${item.name}${Number.isFinite(item.durationSeconds) ? ` · ${item.durationSeconds.toFixed(2)} 秒` : ''}`;

function showVoiceState(data, preservePreset = false) {
  const previousPreset = voicePreset.value;
  voicePreset.replaceChildren();
  for (const item of data.voicePresets || []) {
    const option = document.createElement('option');
    option.value = item.id;
    option.textContent = item.name;
    voicePreset.appendChild(option);
  }
  voicePreset.value = data.voiceActivePreset || '';
  if (preservePreset && [...voicePreset.options].some((option) => option.value === previousPreset))
    voicePreset.value = previousPreset;
  voiceReference.replaceChildren();
  for (const item of data.voiceReferences || []) {
    const option = document.createElement('option');
    option.value = item.id;
    option.textContent = referenceLabel(item);
    voiceReference.appendChild(option);
  }
  voiceReference.value = data.voiceActiveReference || '';
  const reference = data.voiceReferences?.find((item) => item.id === data.voiceActiveReference);
  document.getElementById('voiceProfileStatus').textContent = data.voiceProfileName
    ? `已准备 ${data.voicePresets?.length || 0} 组。当前模型：${data.voiceProfileName}${reference ? `；参考：${referenceLabel(reference)}` : ''}。`
    : '尚未准备本地微调配置，详见 GPT-SoVITS 部署指南。仍可手动填写服务和参考音频。';
  document.getElementById('voiceReferenceHint').textContent = reference
    ? '选择后立即保存并启用本地音色，下次合成使用所选参考及对应文字；模型组合保持不变。'
    : '准备模型包后显示可用参考音频；也可在下方填写手动参考配置。';
  setVoiceControls(voiceBusy);
}

function showVoiceFields(data) {
  for (const id of [
    'ttsUseLocalProfile',
    'ttsBaseUrl',
    'ttsRefAudioPath',
    'ttsPromptText',
    'ttsTimeoutSeconds',
  ]) {
    const field = document.getElementById(id);
    if (field.type === 'checkbox') field.checked = data[id];
    else field.value = data[id];
  }
  syncControls();
  // 即时切换参考音频只更新语音配置基线，保留其他分组的草稿。
  const current = formValues();
  for (const key of Object.keys(current)) if (key.startsWith('tts')) baseline[key] = current[key];
  updateDirty();
}

let profileList = [];
let editingProfile = 'primary';
const profileSelect = document.getElementById('profileId');
const profileFields = [
  'llmBaseUrl',
  'llmModel',
  'memoryText',
  'memoryEnabled',
  'clearKey',
  'apiKey',
];
let originalProfile;
function rememberProfile() {
  const draft = formValues();
  originalProfile = Object.fromEntries(profileFields.map((key) => [key, draft[key]]));
}
profileSelect.addEventListener('change', () => {
  const next = profileList.find((p) => p.profileId === profileSelect.value);
  const draft = formValues();
  if (
    !next ||
    (profileFields.some((key) => draft[key] !== originalProfile[key]) &&
      !window.confirm('切换会放弃当前配置尚未保存的连接和记忆修改。继续吗？'))
  ) {
    profileSelect.value = editingProfile;
    updateDirty();
    return;
  }
  editingProfile = next.profileId;
  for (const key of profileFields) {
    const field = document.getElementById(key);
    if (field.type === 'checkbox') field.checked = Boolean(next[key]);
    else field.value = next[key] ?? '';
  }
  hideHistory();
  showConnectionStatus(next);
  syncControls();
  rememberProfile();
  updateDirty();
  status.textContent = '保存后切换配置。当前聊天仍使用已保存的配置。';
});
function showState(data) {
  profileList = data.aiProfiles || [];
  editingProfile = data.profileId || 'primary';
  data = { ...data, profileId: editingProfile };
  initialLogin = Boolean(data.autoStart);
  data = { ...data, widgetScale: data.widgetScale ?? 100 };
  for (const field of fields) {
    if (field.id === 'apiKey') {
      field.value = '';
      continue;
    }
    if (field.type === 'checkbox') field.checked = Boolean(data[field.id]);
    else field.value = data[field.id] ?? '';
  }
  showConnectionStatus(data);
  showVoiceState(data);
  showVoiceProgress(data.voiceServiceState);
  syncControls();
  baseline = formValues();
  rememberProfile();
  setDirty(false);
  showTimer(data.activeTimer);
  document.getElementById('apiKey').type = 'password';
  document.getElementById('toggleApiKey').textContent = '显示';
  document.getElementById('toggleApiKey').setAttribute('aria-pressed', 'false');
  document.getElementById('toggleApiKey').setAttribute('aria-label', '显示新输入的 API Key');
}

function showConnectionStatus(data) {
  document.getElementById('connectionStatus').dataset.connected = String(
    Boolean(data.apiKeyConfigured && !data.aiSuspended)
  );
  document.getElementById('connectionStatus').textContent = data.apiKeyConfigured
    ? `已配置 Key（${data.keySource || '本地'}） · ${data.aiSuspended ? '连续请求失败，已暂停，可重置后重试' : '可在右键菜单启用 AI'}`
    : '尚未配置 Key，当前使用本地台词';
}

window.settingsAPI
  .get()
  .then((data) => {
    showState(data);
    status.textContent = '更改后点击保存；模型加载和参考音频选择即时生效。';
  })
  .catch(() => {
    status.textContent = '读取失败，请关闭后重试';
  });

discard.addEventListener('click', async () => {
  if (!window.confirm('撤销尚未保存的修改？计时和已加载的语音不会改变。')) return;
  try {
    showState(await window.settingsAPI.get());
    status.textContent = '已恢复保存的设置';
  } catch {
    status.textContent = '读取失败，草稿已保留';
  }
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const invalid = fields.find((field) => !field.checkValidity());
  if (invalid) {
    showPanel(invalid.closest('[data-settings-panel]').dataset.settingsPanel);
    const details = invalid.closest('details');
    if (details) details.open = true;
    invalid.reportValidity();
    invalid.focus();
    status.textContent = '请检查标出的设置项后再保存';
    return;
  }
  const values = formValues();
  try {
    values.autoStartChanged = values.autoStart !== initialLogin;
    const result = await window.settingsAPI.save(values);
    if (!result.ok) throw new Error(result.error);
    showState(result.preferences);
    status.textContent = '已保存，设置已生效';
  } catch (error) {
    status.textContent = error.message;
  }
});

document.getElementById('retry').addEventListener('click', async () => {
  try {
    showConnectionStatus(await window.settingsAPI.retry());
    status.textContent = '连接状态已重置，可以再次点击角色';
  } catch (_) {
    status.textContent = '重置失败，请稍后重试';
  }
});

voiceReference.addEventListener('change', async () => {
  voiceBusy = true;
  stopPreview();
  showVoiceProgress({ stage: 'checking', message: '正在切换参考音频…' });
  try {
    const result = await window.settingsAPI.activateReference(voiceReference.value);
    if (!result.ok) throw new Error(result.error);
    showVoiceState(result.preferences, true);
    showVoiceFields(result.preferences);
    showVoiceProgress(result.preferences.voiceServiceState);
    status.textContent = `参考已切换：${voiceReference.selectedOptions[0]?.textContent}，可点击试听角色声音。`;
  } catch (error) {
    try {
      showVoiceState(await window.settingsAPI.get(), true);
    } catch (_) {
      /* Keep the error visible. */
    }
    status.textContent = error.message;
    showVoiceProgress({ stage: 'error', message: error.message });
  } finally {
    voiceBusy = false;
    setVoiceControls(false);
    document.getElementById('voiceStatus').setAttribute('aria-busy', 'false');
  }
});

document.getElementById('activateVoice').addEventListener('click', async () => {
  voiceBusy = true;
  stopPreview();
  showVoiceProgress({
    stage: 'checking',
    message: '正在检查连接；服务未启动时将自动启动，请稍候…',
  });
  status.textContent = '正在加载并预热所选模型，请稍候…';
  try {
    const result = await window.settingsAPI.activateVoice(voicePreset.value);
    if (!result.ok) throw new Error(result.error);
    showVoiceState(result.preferences);
    showVoiceFields(result.preferences);
    status.textContent = '组合已加载，可以试听或回挂件聊天';
    showVoiceProgress({
      stage: 'ready',
      message: `已加载并预热：${voicePreset.selectedOptions[0]?.textContent || voicePreset.value}。可以试听或回挂件聊天。`,
    });
  } catch (error) {
    status.textContent = error.message;
    showVoiceProgress({ stage: 'error', message: error.message });
  } finally {
    voiceBusy = false;
    setVoiceControls(false);
    document.getElementById('voiceStatus').setAttribute('aria-busy', 'false');
  }
});

function stopPreview() {
  if (previewAudio) previewAudio.pause();
  previewAudio = null;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
}

window.addEventListener('beforeunload', (event) => {
  if (
    document.getElementById('saveState').dataset.dirty === 'true' &&
    !window.confirm('还有未保存的设置，确定放弃修改并关闭吗？')
  ) {
    event.preventDefault();
    event.returnValue = false;
    return;
  }
  stopPreview();
});
document.getElementById('previewVoice').addEventListener('click', async () => {
  voiceBusy = true;
  showVoiceProgress({ stage: 'checking', message: '正在准备角色声音，服务未启动时将自动启动…' });
  stopPreview();
  status.textContent = '正在合成试听，首次调用需要预热…';
  try {
    const result = await window.settingsAPI.previewVoice(formValues());
    if (!result.ok) throw new Error(result.error);
    previewUrl = URL.createObjectURL(
      new Blob([new Uint8Array(result.audio)], { type: 'audio/wav' })
    );
    previewAudio = new Audio(previewUrl);
    previewAudio.addEventListener('ended', stopPreview, { once: true });
    previewAudio.addEventListener('error', stopPreview, { once: true });
    await previewAudio.play();
    status.textContent = '正在播放 GPT-SoVITS 合成的角色声音';
    showVoiceProgress({ stage: 'ready', message: '角色声音合成成功，正在播放试听。' });
  } catch (error) {
    stopPreview();
    status.textContent = error.message;
    showVoiceProgress({ stage: 'error', message: error.message });
  } finally {
    voiceBusy = false;
    setVoiceControls(false);
    document.getElementById('voiceStatus').setAttribute('aria-busy', 'false');
  }
});

const recentChat = document.getElementById('recentChat');
let historyVersion = 0;
let historyRefresh;
function hideHistory() {
  clearTimeout(historyRefresh);
  historyVersion++;
  recentChat.replaceChildren();
  recentChat.hidden = true;
}
async function showHistory(clear) {
  if (clear && !window.confirm('清空本次对话记录？此操作无法撤销。')) return;
  const version = ++historyVersion;
  try {
    const rows = await window.settingsAPI.history(clear);
    if (version !== historyVersion) return;
    recentChat.replaceChildren();
    for (const row of rows) {
      const line = document.createElement('p');
      line.className = row.role;
      line.textContent = (row.role === 'user' ? '我 · ' : '宵宫 · ') + row.content;
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'copy-message';
      copy.textContent = '复制';
      copy.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(row.content);
          copy.textContent = '已复制';
        } catch {
          copy.textContent = '请手动复制';
        }
      });
      line.prepend(copy);
      recentChat.append(line);
    }
    if (!rows.length) recentChat.textContent = '暂无近期对话';
    clearTimeout(historyRefresh);
    if (rows.length) historyRefresh = setTimeout(() => showHistory(false), 60000);
    recentChat.hidden = false;
    recentChat.scrollTop = recentChat.scrollHeight;
    document.getElementById('readChat').textContent = '刷新对话';
  } catch {
    status.textContent = '读取对话失败';
  }
}
document.getElementById('readChat').addEventListener('click', () => showHistory(false));
document.getElementById('clearChat').addEventListener('click', () => showHistory(true));
window.settingsAPI.onHistoryReset?.(hideHistory);

const timerAction = document.getElementById('timerAction');
const timerStop = document.getElementById('timerStop');
const focusInput = document.getElementById('focusMinutes');
const restInput = document.getElementById('restMinutes');
let activeTimer = null;
let clockInterval;
function drawTime() {
  const ms = activeTimer
    ? activeTimer.paused
      ? activeTimer.remaining
      : activeTimer.until - Date.now()
    : focusInput.validity.valid
      ? focusInput.valueAsNumber * 60000
      : 0;
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  document.getElementById('timerClock').textContent =
    String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}
function showTimer(active) {
  activeTimer = active;
  clearInterval(clockInterval);
  const phase = { focus: '专注', rest: '休息', reminder: '提醒' };
  document.getElementById('timerPhase').textContent = active
    ? phase[active.kind] + (active.paused ? ' · 已暂停' : '中')
    : '准备专注';
  timerAction.textContent = active ? (active.paused ? '继续' : '暂停') : '开始专注';
  timerStop.hidden = !active;
  document.getElementById('timerHint').textContent = active
    ? '调整时长只影响下一轮。暂停专注时恢复日常搭话。'
    : '点击开始使用上方时长。保存设置后，右键菜单也会使用这组时长。';
  drawTime();
  if (active && !active.paused) clockInterval = setInterval(drawTime, 1000);
}
async function controlTimer(action) {
  if (action === 'start' && (!focusInput.reportValidity() || !restInput.reportValidity())) return;
  timerAction.disabled = timerStop.disabled = true;
  try {
    const active = await window.settingsAPI.timer(action, {
      focusMinutes: focusInput.valueAsNumber,
      restMinutes: restInput.valueAsNumber,
    });
    showTimer(active);
  } catch {
    status.textContent = '计时操作失败，请重新打开设置后再试。';
  } finally {
    timerAction.disabled = timerStop.disabled = false;
  }
}
focusInput.addEventListener('input', drawTime);
timerAction.addEventListener('click', () =>
  controlTimer(!activeTimer ? 'start' : activeTimer.paused ? 'resume' : 'pause')
);
timerStop.addEventListener('click', () => controlTimer('stop'));
window.settingsAPI.onTimer?.(showTimer);
