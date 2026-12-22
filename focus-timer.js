const titles = { focus: '专注', rest: '休息', reminder: '提醒' };

function checkMinutes(value) {
  if (!Number.isInteger(value) || value < 1 || value > 180)
    throw new Error('请输入 1–180 分钟的整数');
}

// 倒计时按截止时间计算。暂停时只保留剩余毫秒，避免休眠或延迟回调造成漂移。
function createTimer(onChange, notify, now = Date.now) {
  let active = null;
  let timeout = null;

  function transition(next) {
    clearTimeout(timeout);
    timeout = null;
    active = next;
    if (active && !active.paused) schedule();
    onChange(active);
  }

  function schedule() {
    // 定期校正系统时间变化；系统唤醒时也会主动调用 tick。
    timeout = setTimeout(tick, Math.min(60000, Math.max(0, active.until - now())));
  }

  function tick() {
    if (!active || active.paused) return;
    clearTimeout(timeout);
    if (now() < active.until) return schedule();
    const previous = active;
    if (previous.kind === 'focus') {
      const until = previous.until + previous.restMinutes * 60000;
      if (until > now()) {
        transition({ kind: 'rest', until, paused: false });
        notify(previous);
        return;
      }
      // 休眠跨过整轮时只提醒一次，不再额外启动一轮休息。
      transition(null);
      notify({ kind: 'rest' });
      return;
    }
    transition(null);
    notify(previous);
  }

  function start(kind, minutes, restMinutes = 5) {
    if (!Object.hasOwn(titles, kind)) throw new Error('未知计时类型');
    checkMinutes(minutes);
    checkMinutes(restMinutes);
    if (active) throw new Error('请先取消当前计时');
    transition({ kind, until: now() + minutes * 60000, restMinutes, paused: false });
  }

  function pause() {
    if (!active || active.paused) return;
    const remaining = active.until - now();
    if (remaining <= 0) return tick();
    transition({ ...active, paused: true, remaining, until: null });
  }

  function resume() {
    if (!active?.paused) return;
    transition({ ...active, paused: false, until: now() + active.remaining, remaining: null });
  }

  function stop() {
    if (active) transition(null);
  }
  function remainingMs() {
    if (!active) return 0;
    return active.paused ? active.remaining : Math.max(0, active.until - now());
  }
  return { start, stop, pause, resume, tick, remainingMs, current: () => active };
}

function timerItems(timer, { focusMinutes = 25, restMinutes = 5 } = {}) {
  const active = timer.current();
  // 菜单打开期间可能恰好换到下一阶段，过期的菜单操作失效。
  const guard = (fn) => () => {
    if (timer.current() === active) fn();
  };
  if (active) {
    const minutes = Math.ceil(timer.remainingMs() / 60000);
    return {
      label:
        '⏱ ' +
        titles[active.kind] +
        (active.paused ? '（已暂停）' : '') +
        ' · 剩余 ' +
        minutes +
        ' 分钟',
      submenu: [
        {
          label: active.paused ? '继续计时' : '暂停计时',
          click: guard(active.paused ? timer.resume : timer.pause),
        },
        { label: '取消计时', click: guard(timer.stop) },
      ],
    };
  }
  return {
    label: '⏱ 番茄钟与提醒',
    submenu: [
      {
        label: '专注 ' + focusMinutes + ' 分钟，再休息 ' + restMinutes + ' 分钟',
        click: guard(() => timer.start('focus', focusMinutes, restMinutes)),
      },
      ...[5, 10, 15, 30, 60].map((n) => ({
        label: n + ' 分钟后提醒我',
        click: guard(() => timer.start('reminder', n)),
      })),
    ],
  };
}
module.exports = { createTimer, timerItems };
