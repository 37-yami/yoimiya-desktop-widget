"""Offline checks for the optional BWIKI downloader; no models or network required."""
import importlib.util
import json
import hashlib
import sys
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('voice_downloads', ROOT / 'scripts/fetch_bwiki_voices.py')
voices = importlib.util.module_from_spec(spec)
spec.loader.exec_module(voices)
sys.path.insert(0, str(ROOT / 'scripts'))
import prepare_widget_voices as widget_voices

MP3 = b'ID3' + bytes(100)
OGG = b'OggS' + bytes(24) + b'\x01vorbis' + bytes(100)


class VoiceDownloadsTests(unittest.TestCase):
    def test_selection_is_a_subset_of_the_74_sources_and_has_no_default_duplicates(self):
        entries = widget_voices.read_selection(widget_voices.CATALOG)
        jobs = voices.read_download_list(ROOT / 'docs/voices/2026-12-04-yoimiya-zh-links.txt', ROOT / '.source-assets/test')
        sources = {(url, stem) for url, stem in jobs}
        self.assertEqual(len(entries), 18)
        for entry in entries:
            self.assertIn((entry['url'], Path(entry['sourceFile']).with_suffix('').as_posix()), sources)
        self.assertFalse({'闲聊·烟花', '下雪的时候…', '刮大风了…', '加入队伍·其二'} & {e['title'] for e in entries})

    def test_prepare_preserves_real_format_and_does_not_publish_partial_index(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            cache, output = root / 'cache', root / 'runtime'
            catalog = root / 'selection.json'
            entry = dict(widget_voices.read_selection(widget_voices.CATALOG)[0])
            entry.update(sourceFile='gift.ogg', md5=hashlib.md5(OGG).hexdigest())
            catalog.write_text(json.dumps({'entries': [entry]}), encoding='utf8')
            with patch('fetch_bwiki_voices.http_get', return_value=OGG), patch('builtins.print'):
                result = widget_voices.prepare(catalog, cache, output)
            self.assertTrue(result[0]['file'].endswith('.ogg'))
            self.assertEqual((output / result[0]['file']).read_bytes(), OGG)
            previous = (output / 'manifest.json').read_bytes()
            entry['md5'] = '0' * 32
            catalog.write_text(json.dumps({'entries': [entry]}), encoding='utf8')
            with self.assertRaisesRegex(ValueError, 'checksum'):
                widget_voices.prepare(catalog, cache, output)
            self.assertEqual((output / 'manifest.json').read_bytes(), previous)
            self.assertFalse(list(output.glob('*.part')))

    def test_snapshot_has_74_distinct_named_files_and_defaults_stay_local(self):
        jobs = voices.read_download_list(ROOT / 'docs/voices/2026-12-04-yoimiya-zh-links.txt', ROOT / '.source-assets/test')
        self.assertEqual(len(jobs), 74)
        self.assertEqual(len({stem.casefold() for _, stem in jobs}), 74)
        self.assertTrue(voices.OUT_ROOT.is_relative_to(ROOT / '.source-assets'))

    def test_list_supports_bom_comments_and_keeps_unicode_names(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            listing = root / 'links.txt'
            listing.write_text('# source\nhttps://example.com/one.mp3\t问候/早上好.mp3\n', encoding='utf-8-sig')
            self.assertEqual(voices.read_download_list(listing, root / 'out'), [('https://example.com/one.mp3', '问候/早上好')])

    def test_list_rejects_escaping_paths_duplicates_and_non_http_urls_before_download(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            listing = root / 'links.txt'
            for name in ['../escape.mp3', '..\\escape.mp3', '/escape.mp3', 'C:\\escape.mp3', 'C:escape.mp3']:
                listing.write_text(f'https://example.com/one.mp3\t{name}\n', encoding='utf8')
                with self.subTest(name=name), self.assertRaises(ValueError):
                    voices.read_download_list(listing, root / 'out')
            listing.write_text('file:///private.mp3\tx.mp3\n', encoding='utf8')
            with self.assertRaises(ValueError):
                voices.read_download_list(listing, root / 'out')
            listing.write_text('https://example.com/one.mp3\tA.mp3\nhttps://example.com/two.mp3\ta.ogg\n', encoding='utf8')
            with self.assertRaises(ValueError):
                voices.read_download_list(listing, root / 'out')

    def test_real_format_wins_over_url_suffix_and_valid_files_are_not_redownloaded(self):
        with tempfile.TemporaryDirectory() as directory:
            stem = Path(directory) / 'greeting'
            with patch.object(voices, 'http_get', return_value=OGG) as get:
                state, size, _, fmt = voices.download_one('https://example.com/voice.mp3', stem, None, False)
                self.assertEqual((state, size, fmt), ('下载', len(OGG), 'ogg-vorbis'))
                self.assertEqual(stem.with_suffix('.ogg').read_bytes(), OGG)
                self.assertFalse(stem.with_suffix('.mp3').exists())
                self.assertEqual(voices.download_one('https://example.com/voice.mp3', stem, None, False)[0], '跳过')
                self.assertEqual(get.call_count, 1)

    def test_html_error_page_never_becomes_audio(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with patch.object(voices, 'http_get', return_value=b'<html>denied</html>'), self.assertRaises(RuntimeError):
                voices.download_one('https://example.com/voice.mp3', root / 'voice', None, False)
            self.assertEqual(list(root.iterdir()), [])

    def test_failed_atomic_replace_preserves_old_file_and_removes_partial(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            target = root / 'voice.mp3'
            target.write_bytes(MP3)
            with patch.object(voices, 'http_get', return_value=MP3 + b'new'), patch.object(Path, 'replace', side_effect=OSError('disk error')):
                with self.assertRaises(OSError):
                    voices.download_one('https://example.com/voice.mp3', root / 'voice', None, True)
            self.assertEqual(target.read_bytes(), MP3)
            self.assertFalse((root / 'voice.mp3.part').exists())

    def test_batch_reports_failures_and_does_not_claim_missing_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            listing = root / 'links.txt'
            listing.write_text('https://example.com/voice.mp3\tgreeting.mp3\n', encoding='utf8')
            with patch.object(voices, 'http_get', side_effect=RuntimeError('offline')), patch('builtins.print'):
                self.assertTrue(voices.download_list(listing, root / 'out'))
            report = json.loads((root / 'out/download-report.json').read_text(encoding='utf8'))
            self.assertEqual(report['files'], [])
            self.assertEqual(len(report['failures']), 1)

    def test_missing_languages_keep_their_slots_and_desktop_mobile_are_not_duplicated(self):
        desktop = [{'title': '测试', 'urls': ['zh', '', 'en', ''], 'texts': {'zh': '测试台词'}}]
        mobile = [{'title': '测试', 'langs': ['zh', 'ja', 'en', 'ko'], 'urls': ['zh', '', 'en', ''], 'texts': {'zh': '测试台词'}}]
        entries = voices.merge_entries(desktop, mobile)
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]['audio'], {'zh': 'zh', 'en': 'en'})


if __name__ == '__main__':
    unittest.main()
