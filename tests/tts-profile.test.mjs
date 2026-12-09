import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const {
  loadVoiceProfile,
  applyVoiceProfile,
  saveActivePreset,
  saveActiveReference,
} = require('../tts-profile');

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
  assert.equal(applied.references, undefined);
  assert.equal(loaded.references[0].id, 'current');
  saveActivePreset(root, 'v2ProPlus:original');
  assert.equal(loadVoiceProfile(root).activePreset, 'v2ProPlus:original');
  assert.throws(() => saveActivePreset(root, 'invalid'), /未找到/);
  fs.writeFileSync(path.join(root, 'yoimiya-voice.local.json'), '{broken');
  assert.equal(loadVoiceProfile(root), null);
});

function makeWav(seconds, { channels = 1, extraChunk = false } = {}) {
  const dataSize = Math.round(seconds * 16000) * channels * 2;
  const header = Buffer.alloc(44 + (extraChunk ? 10 : 0));
  header.write('RIFF');
  header.writeUInt32LE(header.length + dataSize - 8, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000 * channels, 28);
  header.writeUInt16LE(2 * channels, 32);
  header.writeUInt16LE(16, 34);
  if (extraChunk) {
    header.write('JUNK', 36);
    header.writeUInt32LE(1, 40);
  }
  header.write('data', header.length - 8);
  header.writeUInt32LE(dataSize, header.length - 4);
  return Buffer.concat([header, Buffer.alloc(dataSize)]);
}

test('references pair real WAV durations and text, persist independently of models, and reject invalid choices', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-references-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const r2 = path.join(root, 'R2.wav'),
    long = path.join(root, 'full.wav');
  fs.writeFileSync(r2, makeWav(7.71));
  fs.writeFileSync(long, makeWav(9.9, { extraChunk: true }));
  const entries = [
    { id: 'R2', name: '温暖聊天', refAudioPath: r2, promptText: '原参考', durationSeconds: 999 },
    { id: 'full', name: '完整台词', refAudioPath: long, promptText: '完整参考文字' },
  ];
  for (const [id, content] of [
    ['too-long', makeWav(14.8)],
    ['too-short', makeWav(2)],
    ['stereo', makeWav(4, { channels: 2 })],
    ['broken', Buffer.from('RIFF')],
  ]) {
    const file = path.join(root, id + '.wav');
    fs.writeFileSync(file, content);
    entries.push({ id, name: id, refAudioPath: file, promptText: '文字' });
  }
  entries.push(
    { ...entries[0] },
    { ...entries[0], id: 'relative', refAudioPath: 'relative.wav' },
    { ...entries[0], id: 'no-text', promptText: '' }
  );
  const file = path.join(root, 'yoimiya-voice.local.json');
  fs.writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      name: 'Yoimiya',
      ttsBaseUrl: 'http://127.0.0.1:9880',
      activePreset: 'v4:long',
      variants: [
        {
          id: 'v4:long',
          name: 'v4 + GPT long',
          gptWeights: path.join(root, 'g.ckpt'),
          sovitsWeights: path.join(root, 's.pth'),
          configPath: path.join(root, 'v4.yaml'),
        },
      ],
      activeReference: 'R2',
      references: entries,
      ttsRefAudioPath: r2,
      ttsPromptText: '原参考',
    })
  );
  assert.deepEqual(
    loadVoiceProfile(root).references.map((r) => [r.id, r.durationSeconds]),
    [
      ['R2', 7.71],
      ['full', 9.9],
    ]
  );
  saveActiveReference(root, 'full');
  const selected = loadVoiceProfile(root);
  assert.equal(selected.activeReference, 'full');
  assert.equal(selected.referenceDurationSeconds, 9.9);
  assert.equal(selected.ttsPromptText, '完整参考文字');
  assert.equal(selected.ttsRefAudioPath, long);
  assert.equal(selected.name, 'v4 + GPT long');
  assert.equal(selected.activePreset, 'v4:long');
  saveActivePreset(root, 'v4:long');
  assert.equal(loadVoiceProfile(root).activeReference, 'full');
  assert.equal(JSON.parse(fs.readFileSync(file)).ttsRefAudioPath, long);
  const before = fs.readFileSync(file);
  assert.throws(() => saveActiveReference(root, 'too-long'), /参考音频不可用/);
  assert.throws(() => saveActiveReference(root, 'does-not-exist'), /参考音频不可用/);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(fs.existsSync(file + '.part'), false);
  fs.unlinkSync(long);
  assert.throws(() => saveActiveReference(root, 'full'), /参考音频不可用/);
});
