// 使用截止时间，电脑休眠后恢复时也能正确判断剩余时间。
function createTimer(onChange, notify, now = Date.now) {
  let active = null;
  let interval = null;
  function stop() {
    if (interval !== null) clearInterval(interval);
    interval = null;
    active = null;
    onChange(null);
  }
  function tick() {
    if (!active || now() < active.until) return;
    const previous = active;
    stop();
    if (previous.kind === 'focus') start('rest', 5);
    notify(previous);
  }
  function start(kind, minutes) {
    if (
      !['focus', 'rest', 'reminder'].includes(kind) ||
      !Number.isInteger(minutes) ||
      minutes < 1 ||
      minutes > 180
    )
      throw new Error('请输入 1–180 分钟');
    if (active) throw new Error('请先取消当前计时');
    active = { kind, until: now() + minutes * 60000 };
    interval = setInterval(tick, 1000);
    onChange(active);
  }
  return { start, stop, tick, current: () => active };
}
function timerItems(timer) {
  const active = timer.current();
  const title = { focus: '专注', rest: '休息', reminder: '提醒' };
  return {
    label: active
      ? '⏱ ' +
        title[active.kind] +
        ' · 剩余 ' +
        Math.max(0, Math.ceil((active.until - Date.now()) / 60000)) +
        ' 分钟'
      : '⏱ 番茄钟与提醒',
    submenu: active
      ? [{ label: '取消计时', click: timer.stop }]
      : [
          { label: '专注 25 分钟，再休息 5 分钟', click: () => timer.start('focus', 25) },
          ...[5, 10, 15, 30, 60].map((n) => ({
            label: n + ' 分钟后提醒我',
            click: () => timer.start('reminder', n),
          })),
        ],
  };
}
module.exports = { createTimer, timerItems };
