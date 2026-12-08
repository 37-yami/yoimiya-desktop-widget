"""Launch the explicitly configured local api_v2, without changing its default YAML."""
import argparse
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import http.client
from urllib.error import URLError
from urllib.request import urlopen
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Validate configuration without loading models')
    parser.add_argument('--stop', action='store_true', help='Stop the configured local api_v2 service')
    parser.add_argument('--preset', help='Combination ID, e.g. v4:long or v5turbo:sched')
    args = parser.parse_args()
    try:
        profile = json.loads((ROOT / 'yoimiya-voice.local.json').read_text(encoding='utf-8'))
        if profile.get('version') != 1:
            raise ValueError('Unsupported local voice profile')
        if args.stop:
            url = urlsplit(profile['ttsBaseUrl'])
            if url.scheme != 'http' or url.hostname != '127.0.0.1' or url.username or url.password:
                raise ValueError('Only the configured loopback service can be stopped')
            with urlopen(profile['ttsBaseUrl'].rstrip('/') + '/openapi.json', timeout=3) as response:
                schema = json.load(response)
            if '/tts' not in schema.get('paths', {}) or '/control' not in schema.get('paths', {}):
                raise ValueError('The configured server is not a GPT-SoVITS api_v2 service')
            try:
                with urlopen(profile['ttsBaseUrl'].rstrip('/') + '/control?command=exit', timeout=3):
                    pass
            except (http.client.RemoteDisconnected, ConnectionResetError):
                pass  # api_v2 may exit before sending an HTTP response.
            print('Local voice service stop requested.')
            return 0
        preset_id = args.preset or profile.get('activePreset')
        preset = next((item for item in profile['variants'] if item['id'] == preset_id), None)
        if not preset:
            raise ValueError('Unknown model combination')
        from prepare_finetuned_tts import check_runtime
        check_runtime(profile['runtimePath'], preset_id.split(':', 1)[0])
        profile['configPath'] = preset['configPath']
        runtime, python, config = (Path(profile[key]).resolve() for key in ('runtimePath', 'pythonPath', 'configPath'))
        for file in (runtime / 'api_v2.py', python, config, Path(profile['ttsRefAudioPath'])):
            if not file.is_file():
                raise ValueError(f'Missing file: {file}')
        print(preset['name'], flush=True)
        if args.check:
            print('Configuration check passed (model loading is not tested).')
            return 0
        url = urlsplit(profile['ttsBaseUrl'])
        if url.scheme != 'http' or url.hostname != '127.0.0.1':
            raise ValueError('Local launcher only supports http://127.0.0.1:<port>')
        port = url.port or 80
        with socket.socket() as probe:
            if probe.connect_ex(('127.0.0.1', port)) == 0:
                raise ValueError(f'Port {port} is occupied; stop the old service before loading the selected model')
        env = dict(os.environ, PYTHONUTF8='1', PYTHONIOENCODING='utf-8')
        from prepare_finetuned_tts import atomic_json, inference_config
        # api_v2 persists runtime weight switches into its startup YAML. Rebuild it
        # from the selected pair, so an earlier switch cannot silently change a preset.
        atomic_json(config, inference_config(runtime, preset_id.split(':', 1)[0],
                    preset['gptWeights'], preset['sovitsWeights'], profile.get('device', 'cuda')))
        if args.preset:
            profile['activePreset'] = preset_id
            atomic_json(ROOT / 'yoimiya-voice.local.json', profile)
        env['PATH'] = str(python.parent) + os.pathsep + str(runtime) + os.pathsep + env.get('PATH', '')
        return subprocess.call([str(python), 'api_v2.py', '-a', '127.0.0.1', '-p', str(port), '-c', str(config)],
                               cwd=runtime, env=env)
    except (OSError, ValueError, KeyError, URLError) as error:
        print(f'Voice service: {error}\nRun npm.cmd run tts:prepare first; see docs/gpt-sovits-setup.md.', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
