/**
 * GPT-SoVITS 语音合成实测脚本（api_v2 /tts）
 * ============================================================
 * 用法（先启动 GPT-SoVITS 的 api_v2.py）：
 *   node scripts/test-tts.mjs --ref <参考音频.wav> --prompt "参考音频里说的话"
 *   node scripts/test-tts.mjs --ref ... --prompt ... --text "要合成的话" --out 试听.wav
 *
 * 验证内容：
 *   ① 服务在线（checkTtsHealth）
 *   ② 用挂件同一条代码路径（ttsLocal）合成一句，保存成 wav 供试听
 *   ③ 打印耗时——服务刚启动时第一句会明显偏慢（CUDA 预热），属于正常现象
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { DEFAULT_TTS_BASE_URL, ttsLocal, checkTtsHealth } = require('../tts.js');
const { loadVoiceProfile } = require('../tts-profile.js');
const profile = loadVoiceProfile(path.resolve('.'));

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const refAudioPath = arg('ref') || profile?.ttsRefAudioPath;
const promptText = arg('prompt') || profile?.ttsPromptText;
if (!refAudioPath || !promptText) {
  console.error(
    '用法: node scripts/test-tts.mjs --ref <参考音频.wav> --prompt "参考音频里说的话" [--text "要合成的话"] [--out 输出.wav] [--base 服务地址]'
  );
  process.exit(1);
}
const baseUrl = arg('base') || profile?.ttsBaseUrl || DEFAULT_TTS_BASE_URL;
const text = arg('text') || '今晚一起去河边看烟花吧，我准备了新的配方哦！';
const out = path.resolve(arg('out') || path.join('.source-assets', 'tts-test', 'tts-preview.wav'));

/** 标准 44 字节头的 PCM wav：数据大小 ÷ 每秒字节数 */
function wavSeconds(buffer) {
  let byteRate = 0;
  for (let offset = 12; offset + 8 <= buffer.length;) {
    const chunk = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (chunk === 'fmt ' && size >= 16) byteRate = buffer.readUInt32LE(offset + 16);
    if (chunk === 'data' && byteRate) return size / byteRate;
    offset += 8 + size + (size % 2);
  }
  return null;
}

if (!(await checkTtsHealth({ baseUrl }))) {
  console.error(`FAIL: 连不上 ${baseUrl}，请先启动 GPT-SoVITS 的 api_v2.py`);
  process.exit(1);
}

const voice = {
  baseUrl,
  refAudioPath: path.resolve(refAudioPath),
  promptText,
  // 预留预热时间：服务刚启动、或刚换参考音频时，头一两次合成明显偏慢（实测 8~17 秒）
  timeoutMs: 120000,
};
// 先各来一遍短的把服务"焐热"，下面报出的才是日常使用的真实速度
try {
  for (const warm of ['你好。', '晚上好。']) {
    const warmStartedAt = Date.now();
    await ttsLocal(warm, voice);
    console.log(`预热：${((Date.now() - warmStartedAt) / 1000).toFixed(1)} 秒`);
  }
  const startedAt = Date.now();
  const wav = await ttsLocal(text, voice);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, wav);
  const seconds = wavSeconds(wav);
  console.log(
    `合成成功: 用时 ${((Date.now() - startedAt) / 1000).toFixed(1)} 秒，${(wav.length / 1024).toFixed(0)} KB` +
      (seconds ? `，时长 ${seconds.toFixed(1)} 秒` : '') +
      ` → ${out}`
  );
  console.log('请打开输出文件试听；挂件启用本地微调配置后，使用同一段参考音频朗读 AI 的实际回复。');
} catch (err) {
  console.error(`FAIL: ${err.message}`);
  process.exit(1);
}
