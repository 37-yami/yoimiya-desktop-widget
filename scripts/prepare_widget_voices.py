#!/usr/bin/env python3
"""Prepare the optional widget voices from the checked-in selection, without model services.

Uses complete recordings, preserving the source encoding (MP3/Ogg). No ffmpeg or pip
dependencies are required. Cached originals and generated runtime files stay local.
"""

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

from fetch_bwiki_voices import AUDIO_EXTS, OUT_ROOT, WIKI_BASE, download_one

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / 'docs/voices/widget-voice-selection.json'
OUTPUT = ROOT / 'characters/yoimiya/voices/extra'


def read_selection(catalog):
    entries = json.loads(Path(catalog).read_text(encoding='utf-8'))['entries']
    if not isinstance(entries, list) or not 1 <= len(entries) <= 100:
        raise ValueError('Expected 1–100 voice entries')
    seen = set()
    for entry in entries:
        ident = entry['id']
        source = entry['sourceFile']
        url = urlsplit(entry['url'])
        if not re.fullmatch(r'[a-z0-9-]+', ident) or ident in seen:
            raise ValueError(f'Invalid or duplicate voice id: {ident}')
        seen.add(ident)
        if ('\\' in source or ':' in source or source.startswith('/')
                or '..' in Path(source).parts or Path(source).suffix not in ('.mp3', '.ogg')):
            raise ValueError(f'Unsafe source filename: {source}')
        if url.scheme != 'https' or url.hostname != 'patchwiki.biligame.com' or url.username or url.password:
            raise ValueError(f'Invalid voice URL for {ident}')
        if not re.fullmatch(r'[a-f0-9]{32}', entry['md5']):
            raise ValueError(f'Invalid source hash for {ident}')
        if not isinstance(entry['text'], str) or not 1 <= len(entry['text']) <= 300:
            raise ValueError(f'Invalid transcript for {ident}')
        if type(entry['durationMs']) is not int or not 1000 <= entry['durationMs'] <= 30000:
            raise ValueError(f'Invalid duration for {ident}')
        if entry['emotion'] not in ('happy', 'shy', 'sad', 'excited', 'sleepy'):
            raise ValueError(f'Invalid emotion for {ident}')
        if entry['motion'] not in (None, 'idle', 'wave', 'jump', 'laugh'):
            raise ValueError(f'Invalid motion for {ident}')
        hours = entry.get('hours')
        if hours is not None and not (isinstance(hours, list) and len(hours) == 2
                and all(type(h) is int for h in hours) and 0 <= hours[0] < hours[1] <= 24):
            raise ValueError(f'Invalid active hours for {ident}')
    return entries


def atomic_write(dest, data):
    part = dest.with_name(dest.name + '.part')
    try:
        part.write_bytes(data)
        part.replace(dest)
    finally:
        part.unlink(missing_ok=True)


def prepare(catalog=CATALOG, cache=OUT_ROOT / '宵宫', output=OUTPUT):
    entries = read_selection(catalog)
    cache, output = Path(cache).resolve(), Path(output).resolve()
    if cache == output or cache.is_relative_to(output) or output.is_relative_to(cache):
        raise ValueError('Cache and runtime output must be separate directories')
    prepared = []
    for entry in entries:
        source = cache / entry['sourceFile']
        if not source.resolve().is_relative_to(cache):
            raise ValueError('Source file escapes cache')
        _, _, digest, fmt = download_one(entry['url'], source.with_suffix(''), WIKI_BASE, False)
        if digest != entry['md5']:
            raise ValueError(f"Source checksum changed: {entry['id']}; refresh the catalog before using it")
        source = source.with_suffix(AUDIO_EXTS[fmt])
        data = source.read_bytes()
        if hashlib.md5(data).hexdigest() != entry['md5']:
            raise ValueError(f"Source changed while preparing: {entry['id']}")
        filename = f"{entry['id']}-{entry['md5'][:12]}{AUDIO_EXTS[fmt]}"
        output.mkdir(parents=True, exist_ok=True)
        dest = output / filename
        if not dest.resolve().is_relative_to(output):
            raise ValueError('Runtime file escapes output')
        atomic_write(dest, data)
        prepared.append(dict(text=entry['text'], file=filename,
                             emotion=entry['emotion'], motion=entry['motion'],
                             durationMs=entry['durationMs'], hours=entry.get('hours')))
    # Publish the index only after every audio file succeeds; an old usable index survives failure.
    atomic_write(output / 'manifest.json',
                 (json.dumps(dict(version=1, entries=prepared), ensure_ascii=False, indent=2) + '\n').encode('utf-8'))
    print(f'Prepared {len(prepared)} optional voices in {output}')
    return prepared


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', type=Path, default=OUT_ROOT / '宵宫')
    parser.add_argument('--out', type=Path, default=OUTPUT)
    args = parser.parse_args()
    try:
        prepare(cache=args.cache, output=args.out)
    except (OSError, ValueError, KeyError, TypeError, RuntimeError) as error:
        print(f'Voice preparation failed: {error}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
