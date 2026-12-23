const { origin, validAiUrl } = require('./desktop');
const { validBaseUrl } = require('./preferences');
const slots = ['primary', 'second', 'third'];

// 第一组沿用原有字段，其他配置独立存储，不能自动继承环境密钥。
function createProfiles({ getSetting, setSetting, safeStorage, loadDefaults }) {
  const active = () =>
    slots.includes(getSetting('profileId')) ? getSetting('profileId') : 'primary';
  const field = (id, name) => (id === 'primary' ? name : id + '_' + name);
  function decrypt(cipher) {
    if (!cipher) return '';
    try {
      return safeStorage.decryptString(Buffer.from(cipher, 'base64'));
    } catch {
      return '';
    }
  }
  function read(id) {
    const get = (name) => getSetting(field(id, name));
    const defaults = id === 'primary' ? loadDefaults() : {};
    const baseUrl = get('llmBaseUrl') || defaults.baseUrl || 'https://api.deepseek.com';
    const model = get('llmModel') || defaults.model || 'deepseek-flash';
    const target = origin(baseUrl);
    const cipher = get('llmApiKeyEncrypted');
    let apiKey = '';
    if (target && validAiUrl(baseUrl)) {
      if (cipher) {
        if ((get('llmKeyOrigin') || target) === target) apiKey = decrypt(cipher);
      } else if (!get('llmKeyDisabled') && target === origin(defaults.baseUrl))
        apiKey = defaults.apiKey || '';
    }
    const memoryText =
      target && get('memoryOrigin') === target ? decrypt(get('memoryEncrypted')) : '';
    return {
      profileId: id,
      baseUrl,
      model,
      apiKey,
      enabled: Boolean(apiKey),
      keySource: apiKey ? (cipher ? 'Windows 加密存储' : '环境变量或 .env.local') : '',
      memoryText,
      memoryEnabled: Boolean(memoryText && get('memoryEnabled')),
    };
  }
  function list() {
    return slots.map((id) => {
      const c = read(id);
      return {
        profileId: id,
        llmBaseUrl: c.baseUrl,
        llmModel: c.model,
        keySource: c.keySource,
        apiKeyConfigured: c.enabled,
        memoryText: c.memoryText,
        memoryEnabled: c.memoryEnabled,
      };
    });
  }
  function prepare(values) {
    const id = values.profileId ?? active();
    if (!slots.includes(id)) throw new Error('请选择已有配置');
    const old = read(id);
    const baseUrl = validBaseUrl(values.llmBaseUrl);
    const model = String(values.llmModel || '')
      .trim()
      .slice(0, 120);
    if (!model) throw new Error('请填写模型名称');
    if (!validAiUrl(baseUrl)) throw new Error('远程 AI 接口请使用 HTTPS，本机可使用 HTTP');
    const key = String(values.apiKey || '').trim();
    const memory = String(values.memoryText ?? old.memoryText)
      .trim()
      .slice(0, 500);
    const target = origin(baseUrl);
    const changes = { llmBaseUrl: baseUrl, llmModel: model };
    if (target !== origin(old.baseUrl)) {
      if (!key && !values.clearKey && (old.enabled || getSetting(field(id, 'llmApiKeyEncrypted'))))
        throw new Error('已更换接口来源，请重新填写 Key 或勾选清除密钥');
      if (memory && old.memoryText) throw new Error('更换接口前请清空原有记忆，或使用其他配置');
    }
    function encrypt(text) {
      if (!text) return '';
      if (!safeStorage.isEncryptionAvailable())
        throw new Error('Windows 加密不可用，无法保存密钥或记忆');
      return safeStorage.encryptString(text).toString('base64');
    }
    if (key || values.clearKey) {
      changes.llmApiKeyEncrypted = encrypt(key);
      changes.llmKeyDisabled = !key;
      changes.llmKeyOrigin = key ? target : '';
    }
    if (memory !== old.memoryText) {
      changes.memoryEncrypted = encrypt(memory);
      changes.memoryOrigin = memory ? target : '';
    }
    changes.memoryEnabled = Boolean(memory && (values.memoryEnabled ?? old.memoryEnabled));
    return () => {
      for (const [name, value] of Object.entries(changes)) setSetting(field(id, name), value);
      setSetting('profileId', id);
    };
  }
  return { active, read, list, prepare };
}
module.exports = { createProfiles };
