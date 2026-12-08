import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { loadVoiceProfile, applyVoiceProfile, saveActivePreset } = require('../tts-profile');

test('optional local profile applies reference and persists model selection without changing manual mode', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-profile-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.equal(loadVoiceProfile(root), null);
  const ref = path.join(root, 'R2.wav');
  fs.writeFileSync(ref, 'RIFF');
  const profile = {
    version: 1,
    name: 'Yoimiya',
    ttsBaseUrl: 'http://127.0.0.1:9880',
    ttsRefAudioPath: ref,
    ttsPromptText: '真实参考文字',
    activePreset: 'v4:long',
    variants: ['v4:long', 'v2ProPlus:original'].map((id) => ({
      id,
      name: id,
      gptWeights: path.join(root, 'gpt.ckpt'),
      sovitsWeights: path.join(root, 'voice.pth'),
      configPath: path.join(root, id.replace(':', '-') + '.yaml'),
    })),
  };
  fs.writeFileSync(path.join(root, 'yoimiya-voice.local.json'), JSON.stringify(profile));
  const loaded = loadVoiceProfile(root);
  assert.equal(loaded.variants.length, 2);
  const manual = { ttsUseLocalProfile: false, ttsPromptText: 'manual' };
  assert.equal(applyVoiceProfile(manual, loaded), manual);
  const applied = applyVoiceProfile({ ttsUseLocalProfile: true }, loaded);
  assert.equal(applied.ttsRefAudioPath, ref);
  assert.equal(applied.ttsPromptText, '真实参考文字');
  assert.equal(applied.variants, undefined);
  saveActivePreset(root, 'v2ProPlus:original');
  assert.equal(loadVoiceProfile(root).activePreset, 'v2ProPlus:original');
  assert.throws(() => saveActivePreset(root, 'invalid'), /未找到/);
  fs.writeFileSync(path.join(root, 'yoimiya-voice.local.json'), '{broken');
  assert.equal(loadVoiceProfile(root), null);
});
