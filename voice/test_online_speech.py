import asyncio
import json
from pathlib import Path
import tempfile
import unittest

from online_speech import CATALOG, choose_locale, synthesize


class OnlineSpeechTests(unittest.TestCase):
    def test_routing(self):
        catalog = json.loads(CATALOG.read_text(encoding='utf-8'))
        self.assertEqual(choose_locale('Hello', 'en', catalog), 'en-US')
        self.assertEqual(choose_locale('\u3053\u3093\u306b\u3061\u306f', 'auto', catalog), 'ja-JP')
        self.assertEqual(choose_locale('\uc548\ub155\ud558\uc138\uc694', 'auto', catalog), 'ko-KR')
        with self.assertRaises(ValueError):
            choose_locale('Hello', 'xx', catalog)

    def test_real_online_audio(self):
        with tempfile.TemporaryDirectory() as directory:
            for code, text in [('ja-JP', '\u3053\u3093\u306b\u3061\u306f\u3002'), ('ar-SA', '\u0645\u0631\u062d\u0628\u0627'), ('id-ID', 'Halo, apa kabarmu hari ini?')]:
                output = Path(directory) / 'sample.mp3'
                asyncio.run(synthesize(text, code, output, 'happy'))
                self.assertGreater(output.stat().st_size, 1000)
                print('PASS online synthesis:', code, flush=True)


if __name__ == '__main__':
    unittest.main()
