// 新图加载成功后才切换可见层。每次请求只尝试每张图片一次。
window.createSpriteLayers = function createSpriteLayers(sources, initialPose) {
  const layers = [document.getElementById('spriteA'), document.getElementById('spriteB')];
  let active = 0;
  let current = null;
  let generation = 0;
  function setPose(pose) {
    const token = ++generation;
    const candidates = [...new Set([pose, 'idle', 'original'])].filter((name) => sources[name]);
    if (!candidates.length) return false;
    function load() {
      if (token !== generation) return;
      const name = candidates.shift();
      if (!name) {
        if (!current) layers[active].alt = '形象加载失败，请检查角色资源';
        return;
      }
      if (name === current) return;
      const index = current ? 1 - active : active;
      const image = layers[index];
      image.onload = () => {
        if (token !== generation) return;
        if (index !== active) layers[active].classList.remove('is-active');
        image.classList.add('is-active');
        active = index;
        current = name;
      };
      image.onerror = load;
      image.src = sources[name];
    }
    load();
    return true;
  }
  setPose(initialPose);
  return { setPose, getPose: () => current };
};
