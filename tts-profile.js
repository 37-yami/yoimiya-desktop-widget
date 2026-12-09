/** The deployment profile lives beside the source/outer exe; model files stay outside asar. */
const fs = require('fs');
const path = require('path');
const { validBaseUrl } = require('./preferences');

// Read RIFF chunks rather than assuming a 44-byte header (exporters can add LIST/JUNK).
function wavDuration(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    if (size < 44 || size > 128 * 1024 * 1024) return null;
    const header = Buffer.alloc(12);
    if (fs.readSync(fd, header, 0, 12, 0) !== 12) return null;
    if (header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8) !== 'WAVE')
      return null;
    const end = header.readUInt32LE(4) + 8;
    if (end > size || end < 44) return null;
    let byteRate = 0,
      blockAlign = 0,
      dataSize = 0;
    const chunk = Buffer.alloc(8);
    let chunks = 0;
    for (let offset = 12; offset + 8 <= end;) {
      if (++chunks > 1000) return null;
      if (fs.readSync(fd, chunk, 0, 8, offset) !== 8) return null;
      const length = chunk.readUInt32LE(4);
      if (offset + 8 + length > end) return null;
      const type = chunk.toString('ascii', 0, 4);
      if (type === 'fmt ') {
        if (length < 16) return null;
        const fmt = Buffer.alloc(16);
        if (fs.readSync(fd, fmt, 0, 16, offset + 8) !== 16) return null;
        const bits = fmt.readUInt16LE(14);
        if (
          fmt.readUInt16LE(0) !== 1 ||
          fmt.readUInt16LE(2) !== 1 ||
          ![8, 16, 24, 32].includes(bits)
        )
          return null;
        blockAlign = fmt.readUInt16LE(12);
        byteRate = fmt.readUInt32LE(8);
        if (
          blockAlign !== bits / 8 ||
          !fmt.readUInt32LE(4) ||
          byteRate !== fmt.readUInt32LE(4) * blockAlign
        )
          return null;
      }
      if (type === 'data') dataSize += length;
      offset += 8 + length + (length % 2);
    }
    return byteRate && dataSize && dataSize % blockAlign === 0 ? dataSize / byteRate : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function normalizeReference(item) {
  if (
    !item ||
    typeof item.id !== 'string' ||
    !/^[a-zA-Z0-9._-]{1,64}$/.test(item.id) ||
    typeof item.name !== 'string' ||
    !item.name.trim() ||
    item.name.length > 200 ||
    typeof item.refAudioPath !== 'string' ||
    !path.isAbsolute(item.refAudioPath) ||
    typeof item.promptText !== 'string' ||
    !item.promptText.trim() ||
    item.promptText.length > 2000
  )
    return null;
  const durationSeconds = wavDuration(item.refAudioPath);
  if (durationSeconds === null || durationSeconds < 3 || durationSeconds > 10) return null;
  return {
    id: item.id,
    name: item.name.trim(),
    refAudioPath: item.refAudioPath,
    promptText: item.promptText,
    durationSeconds,
  };
}

function loadVoiceProfile(directory) {
  try {
    const file = path.join(directory, 'yoimiya-voice.local.json');
    if (!fs.existsSync(file)) return null;
    if (fs.statSync(file).size > 64 * 1024) return null;
    const p = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (
      p.version !== 1 ||
      typeof p.name !== 'string' ||
      !p.name.trim() ||
      typeof p.ttsRefAudioPath !== 'string' ||
      !path.isAbsolute(p.ttsRefAudioPath) ||
      !fs.existsSync(p.ttsRefAudioPath) ||
      typeof p.ttsPromptText !== 'string' ||
      !p.ttsPromptText.trim() ||
      p.ttsPromptText.length > 2000
    )
      return null;
    const variants = Array.isArray(p.variants)
      ? p.variants.filter(
          (v) =>
            v &&
            typeof v.id === 'string' &&
            /^[a-zA-Z0-9-]+:(original|long|sched)$/.test(v.id) &&
            typeof v.name === 'string' &&
            typeof v.gptWeights === 'string' &&
            path.isAbsolute(v.gptWeights) &&
            typeof v.sovitsWeights === 'string' &&
            path.isAbsolute(v.sovitsWeights) &&
            typeof v.configPath === 'string' &&
            path.isAbsolute(v.configPath)
        )
      : [];
    const references = [];
    for (const item of Array.isArray(p.references) ? p.references.slice(0, 100) : []) {
      const reference = normalizeReference(item);
      if (reference && !references.some((r) => r.id === reference.id)) references.push(reference);
    }
    let reference = references.find((r) => r.id === p.activeReference);
    if (!reference) {
      reference = references.find(
        (r) => r.refAudioPath === p.ttsRefAudioPath && r.promptText === p.ttsPromptText
      );
    }
    if (!reference) {
      // Old deployment profiles remain usable and retain their exact reference.
      let id = 'current';
      while (references.some((r) => r.id === id)) id += '-legacy';
      reference = {
        id,
        name: '当前参考音频',
        refAudioPath: p.ttsRefAudioPath,
        promptText: p.ttsPromptText,
        durationSeconds: wavDuration(p.ttsRefAudioPath),
      };
      references.push(reference);
    }
    return {
      name: variants.find((v) => v.id === p.activePreset)?.name || p.name.slice(0, 200),
      activePreset: p.activePreset,
      variants,
      references,
      activeReference: reference.id,
      referenceName: reference.name,
      referenceDurationSeconds: reference.durationSeconds,
      ttsBaseUrl: validBaseUrl(p.ttsBaseUrl),
      ttsRefAudioPath: reference.refAudioPath,
      ttsPromptText: reference.promptText,
      ttsTimeoutSeconds: Math.min(180, Math.max(5, Number(p.ttsTimeoutSeconds) || 120)),
    };
  } catch {
    return null;
  }
}

function applyVoiceProfile(preferences, profile) {
  if (!preferences.ttsUseLocalProfile || !profile) return preferences;
  const { ttsBaseUrl, ttsRefAudioPath, ttsPromptText, ttsTimeoutSeconds } = profile;
  return { ...preferences, ttsBaseUrl, ttsRefAudioPath, ttsPromptText, ttsTimeoutSeconds };
}

function writeProfile(file, profile) {
  const part = file + '.part';
  try {
    fs.writeFileSync(part, JSON.stringify(profile, null, 2));
    fs.renameSync(part, file);
  } finally {
    if (fs.existsSync(part)) fs.unlinkSync(part);
  }
}

function saveActivePreset(directory, id) {
  const file = path.join(directory, 'yoimiya-voice.local.json');
  const p = JSON.parse(fs.readFileSync(file, 'utf8'));
  const selected = p.variants?.find((v) => v.id === id);
  if (!selected) throw new Error('未找到所选语音组合');
  writeProfile(file, { ...p, activePreset: id, configPath: selected.configPath });
}

function saveActiveReference(directory, id) {
  const selected = loadVoiceProfile(directory)?.references.find((r) => r.id === id);
  if (!normalizeReference(selected))
    throw new Error('参考音频不可用：请选择有效的 3–10 秒单声道 PCM WAV，并提供对应文字');
  const file = path.join(directory, 'yoimiya-voice.local.json');
  const p = JSON.parse(fs.readFileSync(file, 'utf8'));
  writeProfile(file, {
    ...p,
    activeReference: id,
    reference: id,
    ttsRefAudioPath: selected.refAudioPath,
    ttsPromptText: selected.promptText,
  });
}

module.exports = { loadVoiceProfile, applyVoiceProfile, saveActivePreset, saveActiveReference };
