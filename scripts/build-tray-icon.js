/** Build all icon sizes from build/icon-source.png. Optionally pass a new source PNG. */
const { app, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
app.disableHardwareAcceleration();
const cache = path.join(root, '.source-assets', 'tray-render');
fs.mkdirSync(cache, { recursive: true });
app.setPath('userData', cache);
app.whenReady().then(() => {
  try {
    const sourceFile = path.join(root, 'build/icon-source.png');
    const input = nativeImage.createFromPath(
      process.argv[2] ? path.resolve(process.argv[2]) : sourceFile
    );
    if (input.isEmpty()) throw new Error('Cannot read source icon');
    const { width, height } = input.getSize();
    if (width !== height) throw new Error('Source icon must be square');
    const source = input.resize({ width: 512, height: 512, quality: 'best' });
    fs.writeFileSync(sourceFile, source.toPNG());
    const pngAt = (size) => source.resize({ width: size, height: size, quality: 'best' }).toPNG();
    for (const [file, size] of [
      ['tray-icon.png', 16],
      ['tray-icon-32.png', 32],
      ['app-icon.png', 256],
    ]) {
      fs.writeFileSync(path.join(root, file), pngAt(size));
      console.log(`Rendered ${file} (${size}x${size})`);
    }
    // PNG-compressed ICO frames preserve alpha and cover Explorer, shortcuts and high DPI.
    const sizes = [16, 24, 32, 48, 64, 128, 256];
    const frames = sizes.map(pngAt);
    const directory = Buffer.alloc(6 + 16 * frames.length);
    directory.writeUInt16LE(1, 2);
    directory.writeUInt16LE(frames.length, 4);
    let offset = directory.length;
    frames.forEach((frame, index) => {
      const entry = 6 + index * 16;
      directory[entry] = directory[entry + 1] = sizes[index] % 256;
      directory.writeUInt16LE(1, entry + 4);
      directory.writeUInt16LE(32, entry + 6);
      directory.writeUInt32LE(frame.length, entry + 8);
      directory.writeUInt32LE(offset, entry + 12);
      offset += frame.length;
    });
    fs.writeFileSync(path.join(root, 'build/icon.ico'), Buffer.concat([directory, ...frames]));
    console.log('Rendered build/icon.ico (7 sizes)');
  } catch (error) {
    console.error(error);
    app.exit(1);
    return;
  }
  app.quit();
});
