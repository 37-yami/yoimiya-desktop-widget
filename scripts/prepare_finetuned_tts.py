#!/usr/bin/env python3
"""Import a Yoimiya public or full model ZIP and configure api_v2 (stdlib only)."""
import argparse
import hashlib
import json
import sys
import wave
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_ARCHIVE = ROOT / 'GPT-SoVITS/yoimiya_最终包.zip'
PUBLIC_ARCHIVE = ROOT / 'GPT-SoVITS/yoimiya_GPT-e120_v2ProPlus_R2.zip'
PROFILE_NAME = 'yoimiya-voice.local.json'
SOVITS = {
    'v2ProPlus': 'SoVITS_weights_v2ProPlus/yoimiya_v2ProPlus_e8_s136.pth',
    'v4': 'SoVITS_weights_v4/yoimiya_v4_e3_s186_l32.pth',
    'v4-r128': 'SoVITS_weights_v4/yoimiya_v4_r128_e3_s186_l128.pth',
    'v5turbo': 'GPT_SoVITS/pretrained_models/gsv-v5-pretrained/s2Gv5turbo.pth',
}
REFERENCES = {
    'R0': ('平静', '烟花易逝，人情长存。'),
    'R1': ('兴奋', '我们来玩石头剪刀布吧！听我口令：石头，剪刀，布！好欸，我赢了！我赢了！'),
    'R2': ('温暖聊天', '要听我讲故事啊？好呀好呀，这边坐，我给你讲讲最让我自豪的、「长野原」家的故事吧！'),
    'R3': ('惊喜', '哇，你做点心的手艺很不一般啊！去祭典上摆摊的话，肯定会成为最热门的那一个吧！'),
    'R2-full': ('完整台词', '要听我讲故事啊？好呀好呀，这边坐，我给你讲讲最让我自豪的、「长野原」家的故事吧！是难得的正经话题哟。'),
}


def reference_seconds(data):
    import io
    with wave.open(io.BytesIO(data)) as audio:
        seconds = audio.getnframes() / audio.getframerate()
        if (not 3 <= seconds <= 10 or audio.getnchannels() != 1 or
                len(audio.readframes(audio.getnframes())) != audio.getnframes() * audio.getsampwidth()):
            raise ValueError('Reference must be a complete mono PCM WAV between 3 and 10 seconds')
    return seconds


def bundled_references(root):
    directory = Path(root) / 'resources/voice-references'
    manifest = directory / 'manifest.json'
    if not manifest.exists():
        return {}  # Compatibility with standalone deployments using only their model archive.
    catalog = json.loads(manifest.read_text(encoding='utf-8'))
    if catalog.get('version') != 1 or not isinstance(catalog.get('entries'), list):
        raise ValueError('Unsupported bundled reference catalog')
    result = {}
    for item in catalog['entries']:
        key, filename = item['id'], item['file']
        if key not in REFERENCES or key in result or not isinstance(filename, str):
            raise ValueError('Invalid or duplicate bundled reference')
        source = (directory / filename).resolve()
        if source.parent != directory.resolve() or source.suffix != '.wav':
            raise ValueError('Invalid bundled reference filename')
        data = source.read_bytes()
        seconds = reference_seconds(data)
        if (hashlib.sha256(data).hexdigest() != item['sha256'] or
                item['promptText'] != REFERENCES[key][1] or
                abs(seconds - item['durationSeconds']) > 0.001):
            raise ValueError(f'Bundled reference metadata does not match: {key}')
        result[key] = dict(path=source, seconds=seconds)
    return result


def copy_reference(source, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    data = Path(source).read_bytes()
    part = target.with_name(target.name + '.part')
    try:
        part.write_bytes(data)
        part.replace(target)
    finally:
        part.unlink(missing_ok=True)
    return hashlib.sha256(data).hexdigest()


def atomic_json(dest, value):
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + '.part')
    try:
        part.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        part.replace(dest)
    finally:
        part.unlink(missing_ok=True)


def copy_member(archive, member, dest):
    """Only import explicitly selected members; never extract ZIP-provided paths."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + '.part')
    digest = hashlib.sha256()
    try:
        with archive.open(member) as src, part.open('wb') as out:
            while block := src.read(1024 * 1024):
                digest.update(block)
                out.write(block)
        part.replace(dest)
    finally:
        part.unlink(missing_ok=True)
    return digest.hexdigest()


def check_runtime(runtime, model):
    runtime = Path(runtime).resolve()
    version = 'v4' if model == 'v4-r128' else model
    api, inference = runtime / 'api_v2.py', runtime / 'GPT_SoVITS/TTS_infer_pack/TTS.py'
    if not api.is_file() or not inference.is_file():
        raise ValueError(f'Not an api_v2 runtime: {runtime}')
    source = inference.read_text(encoding='utf-8-sig')
    if version not in source:
        raise ValueError(f'Runtime does not support {version}; upgrade the old v3lora-20250228 runtime first')
    missing = []
    for name in ('chinese-roberta-wwm-ext-large', 'chinese-hubert-base'):
        directory = runtime / 'GPT_SoVITS/pretrained_models' / name
        if not (directory / 'config.json').is_file() or not (any(directory.glob('*.bin')) or any(directory.glob('*.safetensors'))):
            missing.append(str(directory))
    if model == 'v2ProPlus':
        required = ['sv/pretrained_eres2netv2w24s4ep4.ckpt']
    elif version == 'v4':
        required = ['gsv-v4-pretrained/s2Gv4.pth', 'gsv-v4-pretrained/vocoder.pth']
    else:
        required = []  # v5 model and vocoder are included in the final ZIP.
    for rel in required:
        file = runtime / 'GPT_SoVITS/pretrained_models' / rel
        if not file.is_file():
            missing.append(str(file))
    if missing:
        raise ValueError('Missing runtime dependencies:\n' + '\n'.join(missing))
    pronunciation = runtime / 'GPT_SoVITS/text/G2PWModel/g2pW.onnx'
    if not pronunciation.is_file():
        raise ValueError(f'Missing Chinese pronunciation model: {pronunciation}')
    return runtime


def inference_config(runtime, model, gpt_file, sovits_file, device='cuda'):
    runtime = Path(runtime)
    return {'custom': {
        'version': 'v4' if model == 'v4-r128' else model, 'device': device, 'is_half': device != 'cpu',
        'bert_base_path': str(runtime / 'GPT_SoVITS/pretrained_models/chinese-roberta-wwm-ext-large'),
        'cnhuhbert_base_path': str(runtime / 'GPT_SoVITS/pretrained_models/chinese-hubert-base'),
        't2s_weights_path': str(gpt_file), 'vits_weights_path': str(sovits_file),
    }}


def prepare(archive_path=DEFAULT_ARCHIVE, runtime=None, model='v2ProPlus', gpt='long', reference='R2',
            python_path=None, root=ROOT, device='cuda'):
    root = Path(root).resolve()
    bundled = bundled_references(root)
    dest = root / 'GPT-SoVITS/yoimiya-finetuned'
    with zipfile.ZipFile(archive_path) as archive:
        identity = json.dumps([(item.filename, item.CRC, item.file_size) for item in archive.infolist()])
        dest = dest / hashlib.sha256(identity.encode('utf-8')).hexdigest()[:12]
        names = archive.namelist()
        markers = [name for name in names if name.endswith('/SoVITS_weights_v2ProPlus/yoimiya_v2ProPlus_e8_s136.pth')]
        if len(markers) != 1:
            raise ValueError('Expected one Yoimiya model package in the ZIP')
        prefix = markers[0].split('SoVITS_weights_v2ProPlus/')[0]
        gpt_sources = {key: prefix + ('GPT_SoVITS/pretrained_models/s1v3.ckpt' if key == 'original' else f'GPT_weights_v2ProPlus/yoimiya_{key}-e120.ckpt')
                       for key in ('original', 'long', 'sched')}
        gpt_sources = {key: member for key, member in gpt_sources.items() if member in names}
        sovits_sources = {key: prefix + rel for key, rel in SOVITS.items() if prefix + rel in names}
        ref_sources = {}
        for key in REFERENCES:
            matches = [name for name in names if name.startswith(prefix + f'ref_audio/{key}_') and name.endswith('.wav')]
            if len(matches) > 1:
                raise ValueError(f'Ambiguous reference in archive: {key}')
            if matches:
                ref_sources[key] = matches[0]
        if (reference not in ref_sources and reference not in bundled) or gpt not in gpt_sources or model not in sovits_sources:
            raise ValueError(f'Selected combination/reference is not in this archive or bundled library. GPT: {list(gpt_sources)}, SoVITS: {list(sovits_sources)}')
        vocoder_member = prefix + 'GPT_SoVITS/pretrained_models/gsv-v5-pretrained/vocoder.pth'
        if 'v5turbo' in sovits_sources and vocoder_member not in names:
            raise ValueError('The v5turbo model requires its matching vocoder in the archive')
        runtime = check_runtime(runtime or root / 'GPT-SoVITS/runtime-current', model)
        python_path = Path(python_path or runtime / 'runtime/python.exe').resolve()
        if not python_path.is_file():
            raise ValueError(f'Python runtime missing: {python_path}')
        # Bundled curated references take priority; weights still come from the model ZIP.
        references = []
        for key in REFERENCES:
            if key not in bundled and key not in ref_sources:
                continue
            try:
                seconds = bundled[key]['seconds'] if key in bundled else reference_seconds(archive.read(ref_sources[key]))
            except (wave.Error, ValueError, EOFError):
                if key == reference:
                    raise ValueError('Reference must be a mono PCM WAV between 3 and 10 seconds') from None
                continue
            references.append(dict(id=key, name=f'{key} {REFERENCES[key][0]}',
                                   refAudioPath=str(dest / 'ref_audio' / f'{key}.wav'),
                                   promptText=REFERENCES[key][1], durationSeconds=seconds))
        gpt_paths = {key: dest / Path(member).name for key, member in gpt_sources.items()}
        sovits_paths = {key: dest / Path(member).name for key, member in sovits_sources.items()}
        ref_path = dest / 'ref_audio' / f'{reference}.wav'
        members = [(gpt_sources[key], target) for key, target in gpt_paths.items()]
        members += [(sovits_sources[key], target) for key, target in sovits_paths.items()]
        digests = {str(target): copy_member(archive, member, target) for member, target in members}
        for item in references:
            target, key = Path(item['refAudioPath']), item['id']
            digests[str(target)] = (copy_reference(bundled[key]['path'], target) if key in bundled
                                    else copy_member(archive, ref_sources[key], target))
        if 'v5turbo' in sovits_sources:
            vocoder = runtime / 'GPT_SoVITS/pretrained_models/gsv-v5-pretrained/vocoder.pth'
            copy_member(archive, vocoder_member, vocoder)
    variants = []
    for sovits_name, sovits_file in sovits_paths.items():
        for gpt_name, gpt_file in gpt_paths.items():
            config_file = dest / f'tts-{sovits_name}-{gpt_name}.yaml'
            atomic_json(config_file, inference_config(runtime, sovits_name, gpt_file, sovits_file, device))
            variants.append(dict(id=f'{sovits_name}:{gpt_name}', name=f'{sovits_name} + GPT {gpt_name}',
                                 gptWeights=str(gpt_file), sovitsWeights=str(sovits_file), configPath=str(config_file)))
    config = dest / f'tts-{model}-{gpt}.yaml'
    profile = dict(version=1, name=f'宵宫 · {model} + GPT {gpt} · {reference} {REFERENCES[reference][0]}',
                   runtimePath=str(runtime), pythonPath=str(python_path), configPath=str(config),
                   ttsBaseUrl='http://127.0.0.1:9880', ttsRefAudioPath=str(ref_path),
                   ttsPromptText=REFERENCES[reference][1], ttsTimeoutSeconds=120,
                   model=model, gpt=gpt, reference=reference, sha256=digests,
                   activePreset=f'{model}:{gpt}', variants=variants, device=device,
                   activeReference=reference, references=references)
    atomic_json(root / PROFILE_NAME, profile)
    print(f'Prepared {len(variants)} combinations: {profile["name"]}\nProfile: {root / PROFILE_NAME}\nStart: scripts\\start-gpt-sovits.cmd')
    return profile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', type=Path, default=DEFAULT_ARCHIVE if DEFAULT_ARCHIVE.exists() else PUBLIC_ARCHIVE)
    parser.add_argument('--runtime', type=Path, default=ROOT / 'GPT-SoVITS/runtime-current')
    parser.add_argument('--python', type=Path)
    parser.add_argument('--model', choices=SOVITS, default='v2ProPlus')
    parser.add_argument('--gpt', choices=['original', 'long', 'sched'], default='long')
    parser.add_argument('--reference', choices=REFERENCES, default='R2')
    parser.add_argument('--device', choices=['cuda', 'cpu'], default='cuda')
    args = parser.parse_args()
    try:
        prepare(args.archive, args.runtime, args.model, args.gpt, args.reference, args.python, device=args.device)
    except (OSError, ValueError, KeyError, TypeError, EOFError, zipfile.BadZipFile, wave.Error) as error:
        print(f'Preparation failed: {error}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
