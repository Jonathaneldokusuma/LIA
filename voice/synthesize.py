"""Offline neural speech. Models must already be installed by download_voices.py."""
import gc
import json
import os
from pathlib import Path
import re
import wave

import numpy as np
import onnxruntime as ort
from langdetect import DetectorFactory, detect_langs, LangDetectException
from piper import PiperVoice, SynthesisConfig
from piper.config import PiperConfig

ROOT = Path(__file__).resolve().parent
LANGUAGES = json.loads((ROOT / 'languages.json').read_text(encoding='utf-8'))
DetectorFactory.seed = 0


def detect_language(text, fallback='en'):
    # Short Indonesian chat and greetings are unreliable in statistical detection.
    if re.search(r'\b(aku|kamu|nggak|gak|iya|halo|makasih|terima kasih|selamat|suaranya|bahasa|kabarmu)\b', text, re.I):
        return 'id'
    if re.search(r'\b(hello|hi|thanks|thank you)\b', text, re.I):
        return 'en'
    if re.search(r'\b(hola|gracias|buenos días)\b', text, re.I):
        return 'es'
    if re.search(r'\b(bonjour|merci|bonsoir)\b', text, re.I):
        return 'fr'
    try:
        candidates = detect_langs(text)
        best = candidates[0]
        code = 'id' if best.lang == 'tl' and fallback == 'id' else best.lang
        if code in LANGUAGES and best.prob >= .7:
            return code
    except LangDetectException:
        pass
    return fallback


def segments(text, language):
    if language not in ('auto', *LANGUAGES):
        raise ValueError('Unsupported language')
    if re.search(r'[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0400-\u04ff\u0600-\u06ff]', text):
        raise ValueError('Offline voices currently support Indonesian, English, Spanish and French. Choose one of these reply languages in Settings.')
    fallback = detect_language(text)
    result = []
    for sentence in re.split(r'(?<=[.!?])\s+|\n+', text):
        if not sentence.strip():
            continue
        code = language if language != 'auto' else detect_language(sentence, fallback)
        if result and result[-1][0] == code:
            result[-1] = (code, result[-1][1] + ' ' + sentence)
        else:
            result.append((code, sentence))
    return result


_VOICES = {}
_KEEP_LOADED = False


def load_voice(code):
    if code in _VOICES:
        return _VOICES[code]
    model = ROOT / 'piper-models' / (LANGUAGES[code]['model'] + '.onnx')
    if not model.is_file():
        raise FileNotFoundError(f'Offline {code} voice is missing. Run voice/download_voices.py.')
    config = PiperConfig.from_dict(json.loads(Path(str(model) + '.json').read_text(encoding='utf-8')))
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    voice = PiperVoice(config=config, session=ort.InferenceSession(str(model), sess_options=options, providers=['CPUExecutionProvider']))
    if _KEEP_LOADED:
        # Worker mode: keep at most two voices resident (Piper medium is ~60 MB each).
        while len(_VOICES) >= 2:
            _VOICES.pop(next(iter(_VOICES)))
        _VOICES[code] = voice
    return voice


def synthesize(text, language, output, emotion='neutral'):
    groups = segments(text, language)
    with wave.open(str(output), 'wb') as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(22050)
        for code, sentence in groups:
            voice = load_voice(code)
            pace = {'happy': .96, 'empathetic': 1.09, 'curious': 1.0,
                    'surprised': .98, 'serious': 1.05, 'affectionate': 1.06}.get(emotion, 1.0)
            synthesis = SynthesisConfig(length_scale=pace, noise_scale=.667,
                                        noise_w_scale=.8, volume=.85)
            for chunk in voice.synthesize(sentence, syn_config=synthesis):
                if chunk.sample_rate != 22050:
                    raise ValueError('Voice sample rate must be 22050 Hz')
                wav.writeframes(chunk.audio_int16_bytes)
                pause = .22 if emotion in ('empathetic', 'serious') else .14
                wav.writeframes(np.zeros(round(22050 * pause), dtype=np.int16).tobytes())
            if not _KEEP_LOADED:
                del voice
                gc.collect()
    return [code for code, _ in groups]


def worker():
    """Persistent mode: one JSON job per stdin line; avoids Python/ONNX startup per chunk."""
    global _KEEP_LOADED
    import sys
    import time
    import traceback
    _KEEP_LOADED = True
    for line in sys.stdin:
        job = {}
        started = time.monotonic()
        try:
            job = json.loads(line)
            a = job['args']
            if a.get('warmup'):
                for code in a.get('languages', ['id', 'en'])[:2]:
                    if code in LANGUAGES:
                        load_voice(code)
                print('LIA_RVC_RESULT ' + json.dumps({'id': job['id'], 'ok': True, 'seconds': round(time.monotonic() - started, 3)}), flush=True)
                continue
            synthesize(a['text'], a.get('language', 'auto'), a['output'], a.get('emotion', 'neutral'))
            result = {'id': job['id'], 'ok': True, 'seconds': round(time.monotonic() - started, 3)}
        except Exception as error:
            traceback.print_exc(file=sys.stderr)
            result = {'id': job.get('id'), 'ok': False, 'error': str(error)}
        print('LIA_RVC_RESULT ' + json.dumps(result), flush=True)


if __name__ == '__main__':
    import sys
    if '--worker' in sys.argv:
        worker()
        raise SystemExit
    text = os.environ.get('LIA_VOICE_TEXT', '').strip()
    if not text:
        raise ValueError('Missing speech text')
    used = synthesize(text, os.environ.get('LIA_VOICE_LANGUAGE', 'auto'), os.environ['LIA_VOICE_INPUT'], os.environ.get('LIA_VOICE_EMOTION', 'neutral'))
    print(json.dumps({'languages': used}))
