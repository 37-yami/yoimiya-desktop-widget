"""Compile imagegen animation drawings into a registered transparent WebP loop."""
from pathlib import Path
from PIL import Image


def build_idle_animation(source_dir, crop, size, out_path, preview=None):
    source_dir = Path(source_dir)
    files = {
        'idle': source_dir / 'idle.png',
        'half': source_dir / 'animation/blink-half.png',
        'closed': source_dir / 'animation/blink-closed.png',
        'wave': source_dir / 'animation/wave-out.png',
    }
    if not all(path.is_file() for path in files.values()):
        return False
    frames = {}
    feet = []
    for name, path in files.items():
        with Image.open(path) as image:
            image = image.convert('RGBA')
        if image.getchannel('A').getextrema()[0] != 0:
            raise ValueError(f'{path}: animation frame must have native alpha')
        frame = image.crop(crop).resize(size, Image.Resampling.LANCZOS)
        box = frame.getchannel('A').point(lambda value: 255 if value >= 128 else 0).getbbox()
        if not box:
            raise ValueError(f'{path}: empty animation frame')
        feet.append(box[3])
        frames[name] = frame
    if max(feet) - min(feet) > 4:
        raise ValueError(f'Animation feet jitter exceeds 4px: {feet}')
    sequence = ['idle', 'half', 'closed', 'half', 'idle', 'wave', 'idle', 'wave', 'idle']
    durations = [1800, 70, 110, 70, 600, 120, 120, 120, 600]
    images = [frames[name] for name in sequence]
    images[0].save(out_path, 'WEBP', save_all=True, append_images=images[1:],
                   duration=durations, loop=0, quality=85, method=6, minimize_size=True)
    if preview:
        preview = Path(preview)
        preview.parent.mkdir(parents=True, exist_ok=True)
        palette_frames = []
        for image in images:
            image = image.resize((round(size[0] * 320 / size[1]), 320), Image.Resampling.LANCZOS)
            palette = image.convert('RGB').quantize(colors=255)
            palette.paste(255, mask=image.getchannel('A').point(lambda value: 255 if value < 128 else 0))
            palette_frames.append(palette)
        palette_frames[0].save(preview, 'GIF', save_all=True, append_images=palette_frames[1:],
                               duration=durations, loop=0, transparency=255, disposal=2, optimize=False)
    with Image.open(out_path) as image:
        print(f'Animation: {image.n_frames} frames, {sum(durations)}ms loop, {size}, {Path(out_path).stat().st_size // 1024}KB')
    return True
