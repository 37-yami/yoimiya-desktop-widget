const DEFAULT_PREFERENCES = Object.freeze({
  widgetScale: 100,
  focusMinutes: 25,
  restMinutes: 5,
  proactiveEnabled: true,
  proactiveIdleMinutes: 15,
  proactiveCooldownMinutes: 20,
  quietHoursEnabled: false,
  quietStartHour: 23,
  quietEndHour: 7,
  systemVoiceEnabled: true,
  ttsBaseUrl: 'http://127.0.0.1:9880',
  ttsRefAudioPath: '',
  ttsPromptText: '',
  ttsUseLocalProfile: true,
  ttsTimeoutSeconds: 120,
});

function validBaseUrl(value) {
  const url = new URL(String(value).trim());
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error('接口地址需为 HTTP(S) 地址，不能包含密码、查询参数或片段');
  }
  return url.href.replace(/\/+$/, '');
}

function sanitizePreferences(input = {}) {
  const result = {};
  for (const [key, fallback] of Object.entries(DEFAULT_PREFERENCES)) {
    const value = input[key];
    if (typeof fallback === 'boolean') result[key] = typeof value === 'boolean' ? value : fallback;
    else if (typeof fallback === 'number') {
      if (value == null || String(value).trim() === '') {
        result[key] = fallback;
        continue;
      }
      if (key === 'widgetScale') {
        result[key] = Number.isFinite(Number(value))
          ? Math.min(200, Math.max(50, Math.round(Number(value))))
          : fallback;
        continue;
      }
      const max = key.endsWith('Hour') ? 23 : 180;
      const min = key.endsWith('Hour') ? 0 : 1;
      result[key] = Number.isFinite(Number(value))
        ? Math.min(max, Math.max(min, Math.round(Number(value))))
        : fallback;
    } else result[key] = typeof value === 'string' ? value.trim().slice(0, 2000) : fallback;
  }
  result.ttsBaseUrl = validBaseUrl(result.ttsBaseUrl);
  return result;
}

function isQuietHour(preferences, hour = new Date().getHours()) {
  if (!preferences.quietHoursEnabled) return false;
  const start = preferences.quietStartHour,
    end = preferences.quietEndHour;
  if (start === end) return true;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

module.exports = { DEFAULT_PREFERENCES, sanitizePreferences, isQuietHour, validBaseUrl };
