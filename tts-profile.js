/** The deployment profile lives beside the source/outer exe; model files stay outside asar. */
const fs = require('fs');
const path = require('path');
const { validBaseUrl } = require('./preferences');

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
    return {
      name: variants.find((v) => v.id === p.activePreset)?.name || p.name.slice(0, 200),
      activePreset: p.activePreset,
      variants,
      ttsBaseUrl: validBaseUrl(p.ttsBaseUrl),
      ttsRefAudioPath: p.ttsRefAudioPath,
      ttsPromptText: p.ttsPromptText,
      ttsTimeoutSeconds: Math.min(180, Math.max(5, Number(p.ttsTimeoutSeconds) || 120)),
    };
  } catch {
    return null;
  }
}

function applyVoiceProfile(preferences, profile) {
  if (!preferences.ttsUseLocalProfile || !profile) return preferences;
  const { name: _name, activePreset: _active, variants: _variants, ...voice } = profile;
  return { ...preferences, ...voice };
}

function saveActivePreset(directory, id) {
  const file = path.join(directory, 'yoimiya-voice.local.json');
  const p = JSON.parse(fs.readFileSync(file, 'utf8'));
  const selected = p.variants?.find((v) => v.id === id);
  if (!selected) throw new Error('未找到所选语音组合');
  const part = file + '.part';
  try {
    fs.writeFileSync(
      part,
      JSON.stringify({ ...p, activePreset: id, configPath: selected.configPath }, null, 2)
    );
    fs.renameSync(part, file);
  } finally {
    if (fs.existsSync(part)) fs.unlinkSync(part);
  }
}

module.exports = { loadVoiceProfile, applyVoiceProfile, saveActivePreset };
