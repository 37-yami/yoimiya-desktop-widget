/**
 * 角色包加载（主进程）
 * ============================================================
 * 为什么单独成模块：
 *   Electron 20+ 渲染进程默认沙箱化，preload 里只能 require('electron')，
 *   不能加载本地模块（require('./config') 会直接崩）。
 *   因此角色包数据由主进程读取，经同步 IPC 交给 preload。
 */

const fs = require('fs');
const path = require('path');
const { MANIFEST_PATH, CHARACTER_DIR } = require('./config');

/** 渲染层拼 URL 用的相对资源根路径（强制正斜杠） */
const CHARACTER_DIR_NAME = path.relative(__dirname, CHARACTER_DIR).split(path.sep).join('/');

/**
 * 读取角色包 manifest。
 * @param {string} manifestPath
 * @returns {{manifest: object|null, dirName: string}} manifest 读不到时为 null（不抛错）
 */
function loadCharacterPack(manifestPath = MANIFEST_PATH) {
  let manifest = null;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifest = appendLocalVoices(manifest, path.dirname(manifestPath));
  } catch (err) {
    console.warn('⚠️ 角色包 manifest 加载失败，渲染层将使用内置兜底配置:', err.message);
  }
  return { manifest, dirName: CHARACTER_DIR_NAME };
}

/** 本地扩展可选；缺失或损坏时继续使用原有台词，音频和文字始终一起追加。 */
function appendLocalVoices(manifest, characterDir) {
  if (
    !Array.isArray(manifest?.lines) ||
    !Array.isArray(manifest?.voices) ||
    manifest.lines.length !== manifest.voices.length
  )
    return manifest;
  const extraDir = path.join(characterDir, 'voices', 'extra');
  const indexPath = path.join(extraDir, 'manifest.json');
  if (!fs.existsSync(indexPath)) return manifest;
  try {
    if (fs.statSync(indexPath).size > 128 * 1024) throw new Error('扩展清单过大');
    const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    if (index.version !== 1 || !Array.isArray(index.entries) || index.entries.length > 100) {
      throw new Error('不支持的扩展清单');
    }
    const root = fs.realpathSync(extraDir);
    const used = new Set();
    const entries = index.entries.filter((entry) => {
      if (
        !entry ||
        typeof entry.text !== 'string' ||
        !entry.text.trim() ||
        entry.text.length > 300 ||
        typeof entry.file !== 'string' ||
        !/^[a-z0-9-]+\.(mp3|ogg)$/.test(entry.file) ||
        used.has(entry.file) ||
        !['happy', 'shy', 'sad', 'excited', 'sleepy'].includes(entry.emotion) ||
        ![null, 'idle', 'wave', 'jump', 'laugh'].includes(entry.motion) ||
        !Number.isInteger(entry.durationMs) ||
        entry.durationMs < 1000 ||
        entry.durationMs > 30000
      )
        return false;
      const hours = entry.hours;
      if (
        hours != null &&
        !(
          Array.isArray(hours) &&
          hours.length === 2 &&
          hours.every(Number.isInteger) &&
          hours[0] >= 0 &&
          hours[0] < hours[1] &&
          hours[1] <= 24
        )
      )
        return false;
      try {
        const audioPath = fs.realpathSync(path.join(extraDir, entry.file));
        if (path.dirname(audioPath) !== root || !fs.statSync(audioPath).isFile()) return false;
      } catch {
        return false;
      }
      used.add(entry.file);
      return true;
    });
    const n = manifest.lines.length;
    return {
      ...manifest,
      lines: [...manifest.lines, ...entries.map((e) => e.text)],
      voices: [...manifest.voices, ...entries.map((e) => `extra/${e.file}`)],
      lineEmotions: [
        ...Array.from({ length: n }, (_, i) => manifest.lineEmotions?.[i] ?? 'happy'),
        ...entries.map((e) => e.emotion),
      ],
      lineMotions: [
        ...Array.from({ length: n }, (_, i) => manifest.lineMotions?.[i] ?? null),
        ...entries.map((e) => e.motion),
      ],
      lineDurationsMs: [
        ...Array.from({ length: n }, (_, i) => manifest.lineDurationsMs?.[i] ?? 0),
        ...entries.map((e) => e.durationMs),
      ],
      lineHours: [
        ...Array.from({ length: n }, (_, i) => manifest.lineHours?.[i] ?? null),
        ...entries.map((e) => e.hours ?? null),
      ],
    };
  } catch (error) {
    console.warn('⚠️ 本地扩展语音加载失败，继续使用原有台词：', error.message);
    return manifest;
  }
}

/**
 * 注册 preload 启动时使用的同步 IPC 通道。
 * @param {Electron.IpcMain} ipcMain
 * @param {{manifest: object|null, dirName: string}} pack
 */
function registerCharacterIpc(ipcMain, pack) {
  ipcMain.on('get-character-pack', (event) => {
    event.returnValue = pack;
  });
}

/** 情绪立绘集必须齐全的姿势（idle = 待机，其余与 llm.js EMOTIONS 对应） */
const POSES = ['idle', 'happy', 'excited', 'shy', 'sad', 'sleepy'];

/**
 * 解析并校验情绪立绘集（manifest.emotionSprites）。
 * 规则：六个姿势必须全部存在且文件都在，否则整组返回 null
 *（回落到单张 sprite）——半套立绘会导致切换时跳图，宁可不用。
 * @param {{manifest: object|null}} pack
 * @param {string} root 项目根目录（sprite 路径相对它）
 * @returns {Record<string, string>|null} 情绪 → 相对路径
 */
function resolveEmotionSprites(pack, root = __dirname) {
  const sprites = pack && pack.manifest && pack.manifest.emotionSprites;
  if (!sprites || typeof sprites !== 'object') return null;
  const out = {};
  for (const pose of POSES) {
    const rel = sprites[pose];
    if (typeof rel !== 'string' || !rel) return null;
    if (!fs.existsSync(path.join(root, rel))) return null;
    out[pose] = rel;
  }
  return out;
}

/**
 * 构建下发给渲染层的完整角色包：manifest + 目录名 + 已校验的情绪立绘集。
 * @param {string} manifestPath
 * @returns {{manifest: object|null, dirName: string, emotionSprites: Record<string,string>|null}}
 */
function buildCharacterPack(manifestPath = MANIFEST_PATH) {
  const pack = loadCharacterPack(manifestPath);
  pack.emotionSprites = resolveEmotionSprites(pack);
  return pack;
}

/**
 * 归一化形象模式：'ai' 仅在情绪立绘集可用时生效，否则一律 'original'。
 *（避免设置里停在 AI 形态、但立绘文件已缺失时出现空画面）
 * @param {unknown} mode
 * @param {boolean} hasEmotionSprites
 * @returns {'original'|'ai'}
 */
function normalizeSpriteMode(mode, hasEmotionSprites) {
  if (mode === 'original') return 'original';
  return mode === 'ai' && hasEmotionSprites ? 'ai' : 'original';
}

module.exports = {
  CHARACTER_DIR_NAME,
  POSES,
  loadCharacterPack,
  registerCharacterIpc,
  resolveEmotionSprites,
  buildCharacterPack,
  normalizeSpriteMode,
};
