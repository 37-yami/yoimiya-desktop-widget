/** Rasterize build/tray-icon.svg. Run: electron scripts/build-tray-icon.js */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
app.disableHardwareAcceleration();
const cache = path.join(root, '.source-assets', 'tray-render');
fs.mkdirSync(cache, { recursive: true });
app.setPath('userData', cache);
app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    webPreferences: { backgroundThrottling: false },
  });
  try {
    await window.loadURL('about:blank');
    const source = fs.readFileSync(path.join(root, 'build/tray-icon.svg'), 'utf8');
    for (const size of [16, 32]) {
      const dataUrl = await window.webContents.executeJavaScript(`(async () => {
        const image = new Image();
        image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(${JSON.stringify(source)});
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = ${size};
        canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size});
        return canvas.toDataURL('image/png');
      })()`);
      const file = size === 16 ? 'tray-icon.png' : 'tray-icon-32.png';
      fs.writeFileSync(path.join(root, file), Buffer.from(dataUrl.split(',')[1], 'base64'));
      console.log(`Rendered ${file} (${size}x${size})`);
    }
  } catch (error) {
    console.error(error);
    app.exit(1);
    return;
  } finally {
    window.destroy();
  }
  app.quit();
});
