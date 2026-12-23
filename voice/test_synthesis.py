"""Exercise real offline models, language routing, Unicode and sentence switching."""
import socket
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

import numpy as np
from synthesize import LANGUAGES, detect_language, segments, synthesize


class OfflineSpeechTests(unittest.TestCase):
    def test_language_routing(self):
        for code, config in LANGUAGES.items():
            self.assertEqual(detect_language(config['sample']), code)
        self.assertEqual([code for code, _ in segments('Hello, I am Lia. Halo, aku Lia. Bonjour, je suis Lia. Hola, soy Lia.', 'auto')], ['en', 'id', 'fr', 'es'])
        self.assertEqual(segments('Hi.', 'id')[0][0], 'id')
        with self.assertRaises(ValueError):
            segments('こんにちは', 'auto')
        with self.assertRaises(ValueError):
            segments('Hello.', '../bad')

    def test_real_models_without_network(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(socket.socket, 'connect', side_effect=AssertionError('Speech must stay offline')):
            for code, config in LANGUAGES.items():
                with self.subTest(language=code):
                    output = Path(directory) / (code + '.wav')
                    self.assertEqual(synthesize(config['sample'], code, output), [code])
                    with wave.open(str(output), 'rb') as wav:
                        self.assertEqual(wav.getframerate(), 22050)
                        self.assertEqual(wav.getnchannels(), 1)
                        self.assertGreater(wav.getnframes(), 11025)
                        audio = np.frombuffer(wav.readframes(wav.getnframes()), dtype=np.int16).astype(float) / 32768
                        self.assertGreater(np.sqrt(np.mean(audio * audio)), .005)
                        self.assertLess(np.max(np.abs(audio)), .99)
                    print('PASS offline synthesis:', code, flush=True)


if __name__ == '__main__':
    unittest.main()
