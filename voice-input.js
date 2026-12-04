const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

/**
 * 语音输入（Windows 自带语音识别）
 * ============================================================
 * 通过 PowerShell 辅助进程调用 System.Speech 的听写语法，
 * 把识别结果按 JSON 行输出到 stdout，由这里解析后转发给调用方。
 *
 * 麦克风不能一直开着，所以每一处等待都有兜底：
 *   - stop()：默认先留一小段宽限期（等最后一个词说完）再写 stop 文件请它退出；
 *     immediate 立刻写（挂件隐藏 / 页面重载时用）。
 *   - 启动看门狗：迟迟不 ready 就当启动失败，直接结束它。
 *   - 退出看门狗：写了 stop 文件还不退，到时间强制结束。
 *   - 辅助进程自己也在监控属主进程，主进程崩溃时不会留下一直占着麦克风的孤儿。
 *
 * 事件（onEvent）：
 *   { type: 'ready', culture }                  麦克风已打开，开始监听
 *   { type: 'hypothesis', text }                识别中的临时结果
 *   { type: 'final', text, confidence }         一段话的最终结果
 *   { type: 'error', message }                  启动失败、超时或异常退出
 *   { type: 'end' }                             辅助进程已结束（错误之后一定还会再有 end）
 */
function createVoiceInput({
  onEvent = () => {},
  spawnImpl = spawn,
  platform = process.platform,
  ownerPid = process.pid,
  stopFile = path.join(os.tmpdir(), `yoimiya-voice-stop-${process.pid}.flag`),
  graceMs = 1200,
  readyTimeoutMs = 15000,
  exitTimeoutMs = 3000,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
} = {}) {
  let child = null;
  let stopping = false;
  let stopTimer = null;
  let watchdogTimer = null;
  let buffer = '';
  let stderrTail = '';
  let sawReady = false;
  let sawError = false;

  function reset() {
    // 旧会话的定时器必须一起清掉，否则残留的宽限期会提前结束新会话
    if (stopTimer !== null) clearTimeoutImpl(stopTimer);
    if (watchdogTimer !== null) clearTimeoutImpl(watchdogTimer);
    child = null;
    stopping = false;
    stopTimer = null;
    watchdogTimer = null;
    buffer = '';
    stderrTail = '';
    sawReady = false;
    sawError = false;
    try {
      fs.unlinkSync(stopFile);
    } catch (_) {
      // 没有遗留的 stop 文件
    }
  }

  /** 强制结束辅助进程（只在它被要求退出却不退、或启动失败时使用） */
  function kill(proc) {
    try {
      proc.kill();
    } catch (_) {
      // 进程可能已经退出
    }
  }

  function armWatchdog(proc, ms) {
    if (watchdogTimer !== null) clearTimeoutImpl(watchdogTimer);
    watchdogTimer = setTimeoutImpl(() => {
      watchdogTimer = null;
      if (child === proc) kill(proc);
    }, ms);
  }

  /** 写 stop 文件请辅助进程退出；它不退的话由看门狗强制结束 */
  function requestExit(proc) {
    if (child !== proc || !stopping) return;
    if (stopTimer !== null) {
      clearTimeoutImpl(stopTimer);
      stopTimer = null;
    }
    try {
      fs.writeFileSync(stopFile, '');
    } catch (_) {
      // 写不了 stop 文件：同样靠看门狗兜底
    }
    armWatchdog(proc, exitTimeoutMs);
  }

  return {
    /**
     * 启动监听，返回是否已启动。
     * 正在启动 / 正在监听的会话不会被替换（返回 false）；
     * 已经被要求退出、但还没退干净的旧进程会被直接结束，换成新的——
     * 对应"点一下停、马上再点继续"。
     */
    start() {
      if (platform !== 'win32') return false;
      let source;
      try {
        // PowerShell 打不开 asar 内的路径，所以读出脚本内容随命令一起传入
        source = fs.readFileSync(path.join(__dirname, 'scripts', 'speech-to-text.ps1'), 'utf8');
      } catch (_) {
        return false;
      }
      if (child && !stopping) return false;
      const stale = child;
      reset();
      if (stale) kill(stale);
      const escapedStopFile = stopFile.replace(/'/g, "''");
      const command = `& { ${source} } -OwnerPid ${ownerPid} -StopFile '${escapedStopFile}'`;
      const proc = spawnImpl(
        'powershell.exe',
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-EncodedCommand',
          Buffer.from(command, 'utf16le').toString('base64'),
        ],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
      );
      child = proc;

      // 启动看门狗：迟迟不开麦就当启动失败，直接结束它，免得占着麦克风
      watchdogTimer = setTimeoutImpl(() => {
        watchdogTimer = null;
        if (child !== proc || sawReady) return;
        sawError = true;
        kill(proc);
        onEvent({
          type: 'error',
          message: `语音识别启动超时（${readyTimeoutMs / 1000} 秒内没有就绪）`,
        });
      }, readyTimeoutMs);

      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk) => {
        if (child !== proc) return;
        buffer += chunk;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop();
        for (const line of lines) {
          let event;
          try {
            event = JSON.parse(line);
          } catch (_) {
            continue; // 诊断输出或半行，忽略
          }
          if (!event || typeof event.type !== 'string') continue;
          if (event.type === 'ready') {
            sawReady = true;
            if (watchdogTimer !== null) {
              clearTimeoutImpl(watchdogTimer);
              watchdogTimer = null;
            }
          }
          if (event.type === 'error') sawError = true;
          onEvent(event);
          // 宽限期内等到最终结果（或已出错）就可以立即收尾
          if (event.type === 'final' || event.type === 'error') requestExit(proc);
        }
        if (buffer.length > 8192) buffer = '';
      });
      proc.stderr?.setEncoding?.('utf8');
      proc.stderr?.on('data', (chunk) => {
        if (child !== proc) return;
        stderrTail = (stderrTail + chunk).slice(-400);
      });
      proc.on('error', (err) => {
        if (child !== proc) return;
        reset();
        onEvent({ type: 'error', message: `无法启动语音识别进程：${err.message}` });
        onEvent({ type: 'end' });
      });
      // 用 close 而不是 exit：close 保证 stdio 里剩下的输出都已读完
      proc.on('close', (code) => {
        if (child !== proc) return; // 已被新的会话取代
        // 先取出诊断信息——reset() 会把它清空
        const failed = !sawReady && !sawError;
        const detail = stderrTail.trim().slice(0, 200);
        reset();
        if (failed) {
          onEvent({
            type: 'error',
            message: detail
              ? `语音识别进程异常退出（代码 ${code ?? '未知'}）：${detail}`
              : `语音识别进程异常退出（代码 ${code ?? '未知'}）`,
          });
        }
        onEvent({ type: 'end' });
      });
      return true;
    },

    /**
     * 停止监听。
     * @param {{immediate?: boolean}} [options] immediate：跳过宽限期立刻请它退出
     *   （挂件隐藏、页面重载时用，麦克风不必再多开一秒多）
     */
    stop({ immediate = false } = {}) {
      if (!child) return;
      if (!stopping) {
        stopping = true;
        if (immediate) {
          requestExit(child);
          return;
        }
        stopTimer = setTimeoutImpl(() => {
          stopTimer = null;
          requestExit(child);
        }, graceMs);
        return;
      }
      // 已经在收尾：可以升级成立刻退出
      if (immediate) requestExit(child);
    },
  };
}

module.exports = { createVoiceInput };
