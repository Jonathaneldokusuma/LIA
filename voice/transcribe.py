"""Local speech-to-text with faster-whisper. Worker mode keeps the model loaded.

Model: LIA_WHISPER_MODEL (default "small"; "base" is faster, "medium" more accurate).
It is downloaded once into voice/whisper-models, then runs offline.
Device: CPU int8 by default, so the GPU stays free for Ollama.
"""
import json
import os
import sys
import time
import traceback
from pathlib import Path

ROOT = Path(__file__).resolve().parent
_model = None


def model():
    global _model
    if _model is None:
        from faster_whisper import WhisperModel
        name = os.environ.get('LIA_WHISPER_MODEL', 'small')
        device = os.environ.get('LIA_WHISPER_DEVICE', 'cpu')
        _model = WhisperModel(name, device=device, compute_type='int8' if device == 'cpu' else 'float16',
                              cpu_threads=4, download_root=str(ROOT / 'whisper-models'))
    return _model


def transcribe(path, language=None):
    segments, info = model().transcribe(
        path, language=(language or None), beam_size=1, vad_filter=True,
        vad_parameters={'min_silence_duration_ms': 300}, condition_on_previous_text=False)
    text = ' '.join(segment.text.strip() for segment in segments).strip()
    return {'text': text, 'language': info.language, 'probability': round(info.language_probability, 3)}


def worker():
    for line in sys.stdin:
        job = {}
        started = time.monotonic()
        try:
            job = json.loads(line)
            if job['args'].get('warmup'):
                model()
                result = {'id': job['id'], 'ok': True}
            else:
                result = {'id': job['id'], 'ok': True, **transcribe(job['args']['input'], job['args'].get('language'))}
            result['seconds'] = round(time.monotonic() - started, 3)
        except Exception as error:
            traceback.print_exc(file=sys.stderr)
            result = {'id': job.get('id'), 'ok': False, 'error': str(error)}
        print('LIA_RVC_RESULT ' + json.dumps(result), flush=True)


if __name__ == '__main__':
    if '--worker' in sys.argv:
        worker()
    else:
        print(json.dumps(transcribe(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)))
