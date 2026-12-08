/** Exercise every prepared pair against a running api_v2; restore the initial pair afterward. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { loadVoiceProfile } = require('../tts-profile');
const { checkTtsHealth, switchTtsWeights, ttsLocal } = require('../tts');
const profile = loadVoiceProfile(path.resolve('.'));
if (!profile || profile.variants.length !== 12)
  throw new Error('请先运行 npm.cmd run tts:prepare，准备完整 12 组模型');
if (!(await checkTtsHealth({ baseUrl: profile.ttsBaseUrl }))) throw new Error('请先启动语音服务');
const output = path.resolve('.source-assets/tts-matrix');
fs.mkdirSync(output, { recursive: true });
const results = [];
const original = profile.variants.find((p) => p.id === profile.activePreset);
try {
  for (const variant of profile.variants) {
    const start = Date.now();
    try {
      await switchTtsWeights({ baseUrl: profile.ttsBaseUrl, ...variant, timeoutMs: 180000 });
      const wav = await ttsLocal('你好，我是宵宫。今天也一起开心地度过吧！', {
        baseUrl: profile.ttsBaseUrl,
        refAudioPath: profile.ttsRefAudioPath,
        promptText: profile.ttsPromptText,
        timeoutMs: 180000,
      });
      const file = `${variant.id.replace(':', '-')}.wav`;
      fs.writeFileSync(path.join(output, file), wav);
      results.push({
        id: variant.id,
        ok: true,
        elapsedMs: Date.now() - start,
        bytes: wav.length,
        file,
      });
      console.log(`PASS ${variant.id}: ${wav.length} bytes, ${Date.now() - start} ms`);
    } catch (error) {
      results.push({ id: variant.id, ok: false, error: error.message });
      console.error(`FAIL ${variant.id}: ${error.message}`);
    }
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(results, null, 2));
  }
} finally {
  if (original)
    await switchTtsWeights({ baseUrl: profile.ttsBaseUrl, ...original, timeoutMs: 180000 });
}
if (results.some((r) => !r.ok)) process.exitCode = 1;
