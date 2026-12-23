"""Optional Microsoft online speech; offline synthesis never imports this module."""
import asyncio
import json
import os
from pathlib import Path
import re
import sys
import tempfile

import edge_tts
from langdetect import DetectorFactory, detect_langs, LangDetectException

ROOT = Path(__file__).resolve().parent
CATALOG = ROOT / 'online-voices.json'
DetectorFactory.seed = 0


async def refresh_catalog():
    voices = await edge_tts.list_voices()
    catalog = {}
    for voice in sorted(voices, key=lambda item: (item['Gender'] != 'Female', item['ShortName'])):
        locale = voice['Locale']
        catalog.setdefault(locale, {'locale': locale, 'voice': voice['ShortName'], 'label': locale})
    if not catalog:
        raise RuntimeError('Online voice catalog is empty')
    CATALOG.write_text(json.dumps(catalog, indent=2), encoding='utf-8')
    return catalog


def choose_locale(text, language, catalog):
    if language == 'auto':
        if re.search(r'[\u3040-\u30ff]', text):
            language = 'ja'
        elif re.search(r'[\uac00-\ud7af]', text):
            language = 'ko'
        else:
            try:
                language = detect_langs(text)[0].lang
            except LangDetectException:
                raise ValueError('Choose a speech language for this text')
    aliases = {'zh-cn': 'zh-CN', 'zh-tw': 'zh-TW', 'tl': 'fil', 'en': 'en-US',
               'es': 'es-MX', 'pt': 'pt-BR', 'id': 'id-ID', 'zh': 'zh-CN'}
    language = aliases.get(language, language)
    match = next((code for code in catalog if code.lower() == language.lower()), None)
    match = match or next((code for code in catalog if code.split('-')[0] == language.split('-')[0]), None)
    if not match:
        raise ValueError(f'No online voice available for {language}. Select a supported language.')
    return match


async def synthesize(text, language, output, emotion='neutral'):
    catalog = json.loads(CATALOG.read_text(encoding='utf-8')) if CATALOG.exists() else await refresh_catalog()
    rate, pitch = {'happy': ('+3%', '+2Hz'), 'empathetic': ('-7%', '-2Hz'),
                   'serious': ('-4%', '-1Hz'), 'affectionate': ('-4%', '+1Hz'),
                   'surprised': ('+2%', '+3Hz')}.get(emotion, ('+0%', '+0Hz'))
    fallback = choose_locale(text, language, catalog)
    groups = []
    for sentence in re.split(r'(?<=[.!?\u3002\uff01\uff1f])\s*|\n+', text):
        if not sentence.strip():
            continue
        code = fallback
        if language == 'auto' and len(sentence.strip()) > 12:
            code = choose_locale(sentence, 'auto', catalog)
        if groups and groups[-1][0] == code:
            groups[-1] = (code, groups[-1][1] + ' ' + sentence)
        else:
            groups.append((code, sentence))
    # MP3 frames can be concatenated; each request keeps the provider's natural prosody.
    with tempfile.TemporaryDirectory(prefix='lia-online-') as directory:
        with open(output, 'wb') as destination:
            for index, (code, sentence) in enumerate(groups):
                chunk = Path(directory) / f'{index}.mp3'
                await edge_tts.Communicate(sentence, catalog[code]['voice'], rate=rate, pitch=pitch).save(str(chunk))
                destination.write(chunk.read_bytes())


def worker():
    """Persistent mode: skips Python/edge_tts import cost for every voice chunk."""
    import time
    import traceback
    loop = asyncio.new_event_loop()
    for line in sys.stdin:
        job = {}
        started = time.monotonic()
        try:
            job = json.loads(line)
            a = job['args']
            loop.run_until_complete(synthesize(a['text'], a.get('language', 'auto'), a['output'], a.get('emotion', 'neutral')))
            result = {'id': job['id'], 'ok': True, 'seconds': round(time.monotonic() - started, 3)}
        except Exception as error:
            traceback.print_exc(file=sys.stderr)
            result = {'id': job.get('id'), 'ok': False, 'error': str(error)}
        print('LIA_RVC_RESULT ' + json.dumps(result), flush=True)


if __name__ == '__main__':
    if '--worker' in sys.argv:
        worker()
    elif '--catalog' in sys.argv:
        result = asyncio.run(refresh_catalog())
        print(f'Available locales: {len(result)}')
    else:
        asyncio.run(synthesize(os.environ['LIA_VOICE_TEXT'], os.environ.get('LIA_VOICE_LANGUAGE', 'auto'),
                               os.environ['LIA_VOICE_INPUT'], os.environ.get('LIA_VOICE_EMOTION', 'neutral')))
