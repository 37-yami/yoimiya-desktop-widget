"""Offline deployment tests; synthetic weights are never deserialized."""
import importlib.util
import io
import json
import shutil
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import wave
import zipfile

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('finetuned', ROOT / 'scripts/prepare_finetuned_tts.py')
setup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(setup)


class FinetunedTests(unittest.TestCase):
    def test_public_archive_prepares_only_its_two_combinations_without_full_package_assets(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            runtime = root / 'runtime'
            (runtime / 'runtime').mkdir(parents=True)
            (runtime / 'runtime/python.exe').write_bytes(b'python')
            data = io.BytesIO()
            with wave.open(data, 'wb') as audio:
                audio.setnchannels(1); audio.setsampwidth(2); audio.setframerate(16000)
                audio.writeframes(bytes(16000 * 2 * 4))
            archive = root / 'public.zip'
            with zipfile.ZipFile(archive, 'w') as z:
                prefix = 'yoimiya_GPT-e120_v2ProPlus_R2/'
                z.writestr(prefix + setup.SOVITS['v2ProPlus'], b'v2ProPlus')
                for key in ('long', 'sched'):
                    z.writestr(prefix + f'GPT_weights_v2ProPlus/yoimiya_{key}-e120.ckpt', key.encode())
                z.writestr(prefix + 'ref_audio/R2_warm.wav', data.getvalue())
            with patch.object(setup, 'check_runtime', return_value=runtime), patch('builtins.print'):
                result = setup.prepare(archive, runtime, root=root)
            self.assertEqual([v['id'] for v in result['variants']], ['v2ProPlus:long', 'v2ProPlus:sched'])
            self.assertEqual(result['activeReference'], 'R2')
            self.assertEqual([r['id'] for r in result['references']], ['R2'])
            self.assertEqual(result['references'][0]['durationSeconds'], 4)
            self.assertFalse((runtime / 'GPT_SoVITS/pretrained_models/gsv-v5-pretrained').exists())
            profile_before = (root / setup.PROFILE_NAME).read_bytes()
            with self.assertRaisesRegex(ValueError, 'not in this archive'):
                setup.prepare(archive, runtime, model='v4', root=root)
            self.assertEqual((root / setup.PROFILE_NAME).read_bytes(), profile_before)
            # A normal clone supplies all five WAVs even with the small public weights ZIP.
            shutil.copytree(ROOT / 'resources/voice-references', root / 'resources/voice-references')
            with patch.object(setup, 'check_runtime', return_value=runtime), patch('builtins.print'):
                bundled = setup.prepare(archive, runtime, root=root, reference='R2-full')
            self.assertEqual(len(bundled['variants']), 2)
            self.assertEqual(len(bundled['references']), 5)
            self.assertEqual(bundled['activeReference'], 'R2-full')
            self.assertEqual(bundled['references'][-1]['durationSeconds'], 9.9)
            for item in bundled['references']:
                self.assertTrue(Path(item['refAudioPath']).resolve().is_relative_to((root / 'GPT-SoVITS').resolve()))
                self.assertEqual(Path(item['refAudioPath']).read_bytes(),
                                 (ROOT / 'resources/voice-references' / (item['id'] + '.wav')).read_bytes())

    def test_final_archive_generates_all_twelve_combinations_and_a_valid_reference(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            runtime = root / 'runtime'
            (runtime / 'runtime').mkdir(parents=True)
            python = runtime / 'runtime/python.exe'
            python.write_bytes(b'python')
            data = io.BytesIO()
            with wave.open(data, 'wb') as audio:
                audio.setnchannels(1); audio.setsampwidth(2); audio.setframerate(16000)
                audio.writeframes(bytes(16000 * 2 * 4))
            archive = root / 'models.zip'
            with zipfile.ZipFile(archive, 'w') as z:
                prefix = 'release/final/'
                for relative in setup.SOVITS.values():
                    z.writestr(prefix + relative, b'fake weights')
                for gpt in ('long', 'sched'):
                    z.writestr(prefix + f'GPT_weights_v2ProPlus/yoimiya_{gpt}-e120.ckpt', b'fake GPT')
                z.writestr(prefix + 'GPT_SoVITS/pretrained_models/s1v3.ckpt', b'original')
                z.writestr(prefix + 'GPT_SoVITS/pretrained_models/gsv-v5-pretrained/vocoder.pth', b'vocoder')
                for key in setup.REFERENCES:
                    z.writestr(prefix + f'ref_audio/{key}_sample.wav', data.getvalue())
                z.writestr('../../outside.txt', b'never extract')
            with patch.object(setup, 'check_runtime', return_value=runtime), patch('builtins.print'):
                profile = setup.prepare(archive, runtime, root=root)
            self.assertEqual(len(profile['variants']), 12)
            self.assertEqual(len({v['id'] for v in profile['variants']}), 12)
            self.assertEqual(profile['activePreset'], 'v2ProPlus:long')
            for variant in profile['variants']:
                cfg = json.loads(Path(variant['configPath']).read_text(encoding='utf8'))['custom']
                self.assertEqual(cfg['t2s_weights_path'], variant['gptWeights'])
                self.assertEqual(cfg['vits_weights_path'], variant['sovitsWeights'])
                self.assertTrue(Path(variant['gptWeights']).is_file())
            self.assertFalse((root.parent / 'outside.txt').exists())
            self.assertTrue(Path(profile['ttsRefAudioPath']).is_file())
            self.assertEqual(len(profile['sha256']), 12)
            self.assertEqual([r['id'] for r in profile['references']], list(setup.REFERENCES))
            for reference in profile['references']:
                self.assertTrue(Path(reference['refAudioPath']).is_file())
                self.assertEqual(reference['promptText'], setup.REFERENCES[reference['id']][1])
                self.assertEqual(reference['durationSeconds'], 4)

    def test_bundled_library_has_all_five_verified_references_and_rejects_a_corrupt_download(self):
        self.assertEqual(list(setup.bundled_references(ROOT)), list(setup.REFERENCES))
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            dest = root / 'resources/voice-references'
            shutil.copytree(ROOT / 'resources/voice-references', dest)
            content = bytearray((dest / 'R2-full.wav').read_bytes())
            content[-2] ^= 1
            (dest / 'R2-full.wav').write_bytes(content)
            with self.assertRaisesRegex(ValueError, 'metadata does not match'):
                setup.bundled_references(root)

    def test_old_runtime_is_rejected_without_importing_models(self):
        with tempfile.TemporaryDirectory() as directory:
            runtime = Path(directory)
            (runtime / 'api_v2.py').write_text('old')
            infer = runtime / 'GPT_SoVITS/TTS_infer_pack/TTS.py'
            infer.parent.mkdir(parents=True)
            infer.write_text('supported = ["v1", "v2"]')
            with self.assertRaisesRegex(ValueError, 'upgrade'):
                setup.check_runtime(runtime, 'v2ProPlus')


if __name__ == '__main__':
    unittest.main()
