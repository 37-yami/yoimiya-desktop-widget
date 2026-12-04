import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../scripts/speech-to-text.ps1', import.meta.url));
const source = fs.readFileSync(SCRIPT, 'utf8');
const onWindows = process.platform === 'win32';
/** Windows 命令行上限 32767 个字符；-EncodedCommand 是 UTF-16LE 再 Base64 */
const COMMAND_LINE_LIMIT = 32767;

test('the helper stays ASCII-only and has no BOM: it is embedded into an encoded PowerShell command', () => {
  assert.notEqual(source.charCodeAt(0), 0xfeff, 'a BOM would travel through two code pages');
  const nonAscii = [...source].findIndex((ch) => ch.charCodeAt(0) > 0x7f);
  assert.equal(nonAscii, -1, `non-ASCII character at offset ${nonAscii}`);
});

test('the encoded command fits comfortably in a Windows command line', () => {
  const stopFile = path.join(
    os.tmpdir(),
    `yoimiya-voice-stop-${process.pid}-${'x'.repeat(120)}.flag`
  );
  const command = `& { ${source} } -OwnerPid ${process.pid} -StopFile '${stopFile}'`;
  const encoded = Buffer.from(command, 'utf16le').toString('base64');
  assert.ok(encoded.length < COMMAND_LINE_LIMIT * 0.9, `${encoded.length} chars`);
});

test('PowerShell parses the helper without errors', { skip: !onWindows }, () => {
  const result = spawnSync(
    'powershell.exe',
    [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `$tokens = $null; $errors = $null; ` +
        `[void][System.Management.Automation.Language.Parser]::ParseFile('${SCRIPT.replace(/'/g, "''")}', [ref]$tokens, [ref]$errors); ` +
        '$errors.Count; $errors | ForEach-Object { $_.Message }',
    ],
    { encoding: 'utf8', timeout: 60000 }
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), '0');
});

test(
  'the real helper reports ready and exits on its own once its input ends',
  { skip: !onWindows },
  async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'speech-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    // 1 秒 16bit 单声道静音：44 字节头 + 16000 帧 × 2 字节
    const frames = 16000;
    const wav = Buffer.alloc(44 + frames * 2);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); // PCM
    wav.writeUInt16LE(1, 22); // 单声道
    wav.writeUInt32LE(16000, 24);
    wav.writeUInt32LE(32000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(frames * 2, 40);
    fs.writeFileSync(path.join(dir, 'silence.wav'), wav);

    const started = Date.now();
    const { code, events } = await new Promise((resolve, reject) => {
      const proc = spawn(
        'powershell.exe',
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          SCRIPT,
          '-OwnerPid',
          String(process.pid),
          '-StopFile',
          path.join(dir, 'stop.flag'),
          '-WaveFile',
          path.join(dir, 'silence.wav'),
          '-MaxSeconds',
          '40',
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );
      let out = '';
      let err = '';
      // MaxSeconds 是 40：脚本必须因为"输入结束"自己退出，而不是等到上限
      const watchdog = setTimeout(() => {
        proc.kill();
        reject(new Error(`helper did not exit on its own; stderr: ${err.slice(0, 300)}`));
      }, 30000);
      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk) => {
        out += chunk;
      });
      proc.stderr.setEncoding('utf8');
      proc.stderr.on('data', (chunk) => {
        err += chunk;
      });
      proc.on('error', reject);
      proc.on('close', (exitCode) => {
        clearTimeout(watchdog);
        resolve({
          code: exitCode,
          events: out
            .split(/\r?\n/)
            .filter(Boolean)
            .map((line) => {
              try {
                return JSON.parse(line);
              } catch {
                return { type: 'noise', line };
              }
            }),
        });
      });
    });

    if (events[0]?.type === 'error' && /No speech recognizer/i.test(events[0].message)) {
      t.diagnostic('这台机器没有安装 System.Speech 识别引擎，跳过');
      return;
    }
    assert.deepEqual(
      events.map((event) => event.type),
      ['ready'],
      'ready, then nothing but a clean exit when the input ends'
    );
    assert.equal(code, 0);
    assert.ok(Date.now() - started < 20000, 'it must not sit around until MaxSeconds');
  }
);
