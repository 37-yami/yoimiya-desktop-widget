/** Start the prepared local Python service when needed. Never stop an external service. */
const fs = require('fs');
const path = require('path');
const { createHash } = require('node:crypto');
const { spawn } = require('child_process');
const { checkTtsHealth } = require('./tts');

// 部分 Windows 整合包缺少 jieba_fast 数据。仅补齐清单可验证的同一份词典。
function restoreJiebaData(python) {
  const site = path.join(path.dirname(python), 'Lib', 'site-packages');
  if (!fs.existsSync(path.join(site, 'jieba_fast', '__init__.py'))) return [];
  const missing = ['dict.txt', 'analyse/idf.txt'].filter(
    (name) => !fs.existsSync(path.join(site, 'jieba_fast', name))
  );
  if (!missing.length) return [];
  const metadata = fs
    .readdirSync(site)
    .filter((name) => /^jieba_fast-[^/]+\.dist-info$/i.test(name));
  const record = metadata.length === 1 ? path.join(site, metadata[0], 'RECORD') : null;
  const lines =
    record && fs.existsSync(record) ? fs.readFileSync(record, 'utf8').split(/\r?\n/) : [];
  const verified = missing.map((name) => {
    const dest = path.join(site, 'jieba_fast', name);
    const src = path.join(site, 'jieba', name);
    const entry = lines.find((line) => line.startsWith('jieba_fast/' + name + ','))?.split(',');
    const data = fs.existsSync(src) ? fs.readFileSync(src) : null;
    if (
      !data ||
      !entry ||
      data.length !== Number(entry[2]) ||
      'sha256=' + createHash('sha256').update(data).digest('base64url') !== entry[1]
    ) {
      throw new Error(
        '中文分词词典缺失，未找到校验一致的本地副本。请从相同版本的 GPT-SoVITS 运行环境恢复文件：' +
          dest
      );
    }
    return { dest, data };
  });
  for (const { dest, data } of verified) fs.writeFileSync(dest, data, { flag: 'wx' });
  return missing;
}

function createVoiceService({
  health = checkTtsHealth,
  spawnImpl = spawn,
  onProgress = () => {},
  timeoutMs = 180000,
  intervalMs = 750,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
} = {}) {
  let pending = null;
  let owned = null;
  let stopping = false;
  let state = { stage: 'idle', message: '点击“启动并加载所选组合”即可自动启动语音服务。' };
  const report = (stage, message, extra = {}) => {
    state = { stage, message, ...extra };
    onProgress(state);
  };
  const tail = (file) => {
    try {
      const fd = fs.openSync(file, 'r');
      try {
        const size = fs.fstatSync(fd).size;
        const data = Buffer.alloc(Math.min(5000, size));
        fs.readSync(fd, data, 0, data.length, Math.max(0, size - data.length));
        return data.toString('utf8').trim().split(/\r?\n/).slice(-10).join('\n');
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      return '';
    }
  };

  async function start(directory, presetId, baseUrl) {
    report('checking', '正在检查语音服务连接…');
    if (await health({ baseUrl })) {
      report('online', '语音服务已连接，可以加载模型或合成语音。');
      return;
    }
    // A loaded service can briefly stop answering health requests during synthesis.
    // Keep ownership and wait for it instead of starting a second Python process.
    if (owned) {
      const child = owned;
      const started = now();
      while (owned === child && !stopping && now() - started < timeoutMs) {
        report('checking', '语音服务已启动，正在等待当前任务完成并恢复连接…');
        await sleep(intervalMs);
        if (await health({ baseUrl })) {
          report('online', '语音服务已连接，可以加载模型或合成语音。');
          return;
        }
      }
      throw new Error('语音服务暂未恢复连接，请稍后重试；若持续无响应，可退出挂件后重新打开');
    }
    const url = new URL(baseUrl);
    if (
      url.protocol !== 'http:' ||
      url.hostname !== '127.0.0.1' ||
      url.username ||
      url.password ||
      url.pathname !== '/'
    ) {
      throw new Error('远程或自定义服务无法自动启动，请先启动该地址对应的 GPT-SoVITS 服务');
    }
    const deployment = JSON.parse(
      fs.readFileSync(path.join(directory, 'yoimiya-voice.local.json'), 'utf8')
    );
    if (deployment.version !== 1) throw new Error('本地语音配置版本不支持，请重新准备模型');
    const selected = deployment.variants?.find((v) => v.id === presetId);
    if (!selected) throw new Error('所选模型组合不存在，请重新运行 tts:prepare');
    const runtime = path.resolve(deployment.runtimePath);
    const python = path.resolve(deployment.pythonPath);
    for (const file of [
      python,
      path.join(runtime, 'api_v2.py'),
      selected.gptWeights,
      selected.sovitsWeights,
      deployment.ttsRefAudioPath,
    ]) {
      if (typeof file !== 'string' || !path.isAbsolute(file) || !fs.existsSync(file)) {
        throw new Error(`语音服务文件缺失：${file}。请运行 tts:prepare 检查部署配置`);
      }
    }
    const restored = restoreJiebaData(python);
    if (restored.length) report('checking', '已校验并补齐中文分词词典：' + restored.join('、'));
    // api_v2 rewrites its startup config after switching weights. Generate a dedicated
    // config for this launch rather than trusting a previously rewritten preset YAML.
    const config = path.join(directory, 'yoimiya-voice-runtime.local.json');
    const model = presetId.split(':')[0];
    fs.writeFileSync(
      config,
      JSON.stringify(
        {
          custom: {
            version: model === 'v4-r128' ? 'v4' : model,
            device: deployment.device || 'cuda',
            is_half: deployment.device !== 'cpu',
            bert_base_path: path.join(
              runtime,
              'GPT_SoVITS/pretrained_models/chinese-roberta-wwm-ext-large'
            ),
            cnhuhbert_base_path: path.join(
              runtime,
              'GPT_SoVITS/pretrained_models/chinese-hubert-base'
            ),
            t2s_weights_path: selected.gptWeights,
            vits_weights_path: selected.sovitsWeights,
          },
        },
        null,
        2
      )
    );
    const logPath = path.join(directory, 'yoimiya-voice-service.log');
    const fd = fs.openSync(logPath, 'w');
    let child;
    try {
      child = spawnImpl(
        python,
        [
          '-u',
          path.join(runtime, 'api_v2.py'),
          '-a',
          '127.0.0.1',
          '-p',
          url.port || '80',
          '-c',
          config,
        ],
        {
          cwd: runtime,
          windowsHide: true,
          stdio: ['ignore', fd, fd],
          env: {
            ...process.env,
            PYTHONUTF8: '1',
            PYTHONIOENCODING: 'utf-8',
            PATH: `${path.dirname(python)}${path.delimiter}${runtime}${path.delimiter}${process.env.PATH || ''}`,
          },
        }
      );
    } finally {
      fs.closeSync(fd);
    }
    owned = child;
    stopping = false;
    let exited = false;
    let ready = false;
    let failure = '';
    child.once('error', (error) => {
      failure = error.message;
      exited = true;
    });
    child.once('exit', (code) => {
      exited = true;
      failure ||= `语音服务已退出（退出码 ${code}）`;
      const current = owned === child;
      if (current) owned = null;
      if (!stopping && current && ready) report('error', failure, { logPath });
    });
    const started = now();
    report('starting', '未检测到语音服务，正在自动启动并载入模型，首次启动可能需要 1–3 分钟…', {
      logPath,
    });
    while (now() - started < timeoutMs) {
      if (exited || stopping)
        throw new Error(`${failure || '语音服务启动已取消'}\n${tail(logPath)}\n日志：${logPath}`);
      if (await health({ baseUrl })) {
        ready = true;
        report('online', '语音服务启动成功，可以加载模型或合成语音。', { logPath });
        return;
      }
      report(
        'starting',
        `正在启动语音服务并载入模型（已等待 ${Math.floor((now() - started) / 1000)} 秒）…`,
        { logPath }
      );
      await sleep(intervalMs);
    }
    child.kill();
    throw new Error(`语音服务启动超时，请查看日志：${logPath}\n${tail(logPath)}`);
  }

  return {
    ensure({ directory, presetId, baseUrl }) {
      if (pending) return pending;
      pending = start(directory, presetId, baseUrl)
        .catch((error) => {
          report('error', error.message);
          throw error;
        })
        .finally(() => {
          pending = null;
        });
      return pending;
    },
    report,
    getState: () => ({ ...state }),
    stop() {
      stopping = true;
      owned?.kill();
      owned = null;
    },
  };
}

module.exports = { createVoiceService, restoreJiebaData };
