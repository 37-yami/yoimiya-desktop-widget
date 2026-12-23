const DEFAULT_PREFERENCES = Object.freeze({
  theme: 'system',
  customLines: '',
  holidayGreetings: true,
  anniversary: '',
  ecoMode: false,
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
  if (!['system', 'light', 'dark'].includes(result.theme)) result.theme = 'system';
  result.customLines = [
    ...new Set(
      result.customLines
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    ),
  ]
    .slice(0, 20)
    .map((line) => Array.from(line).slice(0, 48).join(''))
    .join('\n');
  if (result.anniversary) {
    const date = new Date('2000-' + result.anniversary + 'T00:00:00Z');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(5, 10) !== result.anniversary)
      throw new Error('纪念日请填写有效的月日，例如 08-15');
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

function greetingForDay(p, day = new Date()) {
  if (!p.holidayGreetings) return '';
  const key = [day.getMonth() + 1, day.getDate()].map((v) => String(v).padStart(2, '0')).join('-');
  if (key === p.anniversary) return '今天是你特别标记的日子，给自己留一点庆祝的时间吧！';
  return (
    {
      '01-01': '新年快乐！今年的第一朵烟花，送给你！',
      '05-01': '劳动节快乐！今天也给自己放个小假吧。',
      '10-01': '国庆快乐！今晚一起看烟花吧！',
      '12-31': '一年就要过去啦，记得夸夸今年的自己！',
    }[key] || ''
  );
}

module.exports = {
  greetingForDay,
  DEFAULT_PREFERENCES,
  sanitizePreferences,
  isQuietHour,
  validBaseUrl,
};
