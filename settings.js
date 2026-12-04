const form = document.getElementById('preferences');
const status = document.getElementById('status');
const fields = [...form.querySelectorAll('input')];

function showState(data) {
  for (const field of fields) {
    if (field.id === 'apiKey') {
      field.value = '';
      continue;
    }
    if (field.type === 'checkbox') field.checked = Boolean(data[field.id]);
    else field.value = data[field.id] ?? '';
  }
  showConnectionStatus(data);
}

function showConnectionStatus(data) {
  document.getElementById('connectionStatus').textContent = data.apiKeyConfigured
    ? `已配置 Key · ${data.aiSuspended ? '连续请求失败，已暂停，可重置后重试' : '可在右键菜单启用 AI'}`
    : '尚未配置 Key，当前使用本地台词';
}

window.settingsAPI
  .get()
  .then((data) => {
    showState(data);
    status.textContent = '设置会立即生效';
  })
  .catch(() => {
    status.textContent = '读取失败，请关闭后重试';
  });

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const values = Object.fromEntries(
    fields.map((field) => [
      field.id,
      field.type === 'checkbox'
        ? field.checked
        : field.type === 'number'
          ? Number(field.value)
          : field.value,
    ])
  );
  try {
    const result = await window.settingsAPI.save(values);
    if (!result.ok) throw new Error(result.error);
    showState(result.preferences);
    status.textContent = '已保存，设置已生效';
  } catch (error) {
    status.textContent = error.message;
  }
});

document.getElementById('retry').addEventListener('click', async () => {
  try {
    showConnectionStatus(await window.settingsAPI.retry());
    status.textContent = '连接状态已重置，可以再次点击角色';
  } catch (_) {
    status.textContent = '重置失败，请稍后重试';
  }
});
