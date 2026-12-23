const { WIDGET_WIDTH, WIDGET_HEIGHT } = require('./config');

function widgetSize(percent, area) {
  const scale = Math.min(percent / 100, area.width / WIDGET_WIDTH, area.height / WIDGET_HEIGHT);
  return {
    width: Math.floor(WIDGET_WIDTH * scale),
    height: Math.floor(WIDGET_HEIGHT * scale),
    scale,
  };
}

function fitPosition(x, y, width, height, area) {
  const clamp = (n, min, span) => Math.round(Math.max(min, Math.min(n, min + span)));
  return [clamp(x, area.x, area.width - width), clamp(y, area.y, area.height - height)];
}

function loginOptions(app, env, exe, root) {
  return {
    name: 'YoimiyaDesktopWidget',
    path: app.isPackaged ? env.PORTABLE_EXECUTABLE_FILE || exe : exe,
    args: app.isPackaged ? [] : [root],
  };
}

function loginEnabled(app, options) {
  return Boolean(app.getLoginItemSettings?.(options).openAtLogin);
}

function updateLogin(app, options, enabled) {
  if (typeof enabled !== 'boolean' || loginEnabled(app, options) === enabled) return;
  app.setLoginItemSettings({ ...options, openAtLogin: enabled });
  if (loginEnabled(app, options) !== enabled)
    throw new Error('未能更改开机自启，请检查 Windows 启动应用设置');
}

function origin(address) {
  try {
    return new URL(address).origin;
  } catch {
    return null;
  }
}

function validAiUrl(address) {
  const url = new URL(address);
  return (
    url.protocol === 'https:' ||
    (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
  );
}

module.exports = {
  fitPosition,
  widgetSize,
  loginOptions,
  loginEnabled,
  updateLogin,
  origin,
  validAiUrl,
};
