const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

/** Compare actual foreground bounds with display bounds, never the taskbar work area. */
function coversDisplay(rect, display, tolerance = 3) {
  if (
    !rect ||
    !display ||
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height)
  )
    return false;
  return (
    Math.abs(rect.x - display.x) <= tolerance &&
    Math.abs(rect.y - display.y) <= tolerance &&
    Math.abs(rect.width - display.width) <= tolerance &&
    Math.abs(rect.height - display.height) <= tolerance
  );
}

function createFullscreenMonitor({
  onChange = () => {},
  spawnImpl = spawn,
  platform = process.platform,
} = {}) {
  let child = null;
  let rect = null;
  let updatedAt = 0;
  let buffer = '';
  return {
    start() {
      if (child || platform !== 'win32') return;
      // Read through Electron's asar filesystem; PowerShell cannot open an asar path.
      const source = fs.readFileSync(
        path.join(__dirname, 'scripts', 'fullscreen-monitor.ps1'),
        'utf8'
      );
      const command = `& { ${source} } -OwnerPid ${process.pid}`;
      const proc = spawnImpl(
        'powershell.exe',
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-EncodedCommand',
          Buffer.from(command, 'utf16le').toString('base64'),
        ],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }
      );
      child = proc;
      buffer = '';
      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk) => {
        buffer += chunk;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop();
        for (const line of lines) {
          try {
            rect = JSON.parse(line);
            updatedAt = Date.now();
            onChange(true);
          } catch (_) {
            /* Ignore incomplete or diagnostic output. */
          }
        }
        if (buffer.length > 8192) buffer = '';
      });
      const clear = () => {
        if (child !== proc) return;
        child = null;
        rect = null;
        updatedAt = 0;
        onChange(false);
      };
      proc.on('error', clear);
      proc.on('exit', clear);
    },
    getBounds() {
      return Date.now() - updatedAt < 4000 ? rect : null;
    },
    stop() {
      const proc = child;
      child = null;
      rect = null;
      updatedAt = 0;
      proc?.stdin.destroy();
      proc?.kill();
    },
  };
}

module.exports = { coversDisplay, createFullscreenMonitor };
