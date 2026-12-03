# -*- coding: utf-8 -*-
"""Verify current manifest assets, native alpha, dimensions and foot alignment."""
import json
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
POSES = ('idle', 'happy', 'excited', 'shy', 'sad', 'sleepy')


def main():
    manifest = json.loads((ROOT / 'characters/yoimiya/manifest.json').read_text(encoding='utf8'))
    failures, dimensions, feet = [], set(), []
    if not (ROOT / manifest['sprite']).is_file():
        failures.append('Original sprite is missing')
    total = 0
    for pose in POSES:
        path = ROOT / manifest['emotionSprites'][pose]
        if not path.is_file():
            failures.append(f'{pose}: missing file')
            continue
        total += path.stat().st_size
        with Image.open(path) as source:
            frame_count = getattr(source, 'n_frames', 1)
            for index in range(frame_count):
                source.seek(index)
                frame_alpha = source.convert('RGBA').getchannel('A')
                w, h = source.size
                if any(frame_alpha.getpixel(point) for point in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]):
                    failures.append(f'{pose}: frame {index} has nontransparent corner')
            source.seek(0)
            image = source.convert('RGBA')
        if pose == 'idle' and (ROOT / 'characters/yoimiya/source/animation').is_dir() and frame_count < 4:
            failures.append('Idle animation is missing or collapsed to a still image')
        dimensions.add(image.size)
        alpha = image.getchannel('A')
        box = alpha.point(lambda value: 255 if value >= 128 else 0).getbbox()
        if not box:
            failures.append(f'{pose}: empty image')
            continue
        feet.append(box[3])
        w, h = image.size
        corners = [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]
        if any(alpha.getpixel(point) for point in corners):
            failures.append(f'{pose}: nontransparent corner')
        if max(w, h) > 640 or min(w, h) < 100:
            failures.append(f'{pose}: unexpected size {image.size}')
        print(f'PASS {pose}: {w}x{h}, alpha={alpha.getextrema()}, feet={box[3]}, {path.stat().st_size // 1024}KB')
    if len(dimensions) != 1:
        failures.append('Emotion images use different canvas sizes')
    if feet and max(feet) - min(feet) > 4:
        failures.append('Foot baseline differs by more than 4px')
    if total > 5 * 1024 * 1024:
        failures.append('Combined emotion assets exceed 5MB')
    for failure in failures:
        print('FAIL', failure)
    print(f'Total: {total // 1024}KB; failures: {len(failures)}')
    return int(bool(failures))


if __name__ == '__main__':
    raise SystemExit(main())
