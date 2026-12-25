"""Lia sings a cover: split a song into vocals + music (demucs), turn the vocals
into Lia's voice (RVC), and mix them back together.

    python cover.py --song song.mp3 --out D:/Lia/data/covers/song

Prints COVER_STEP lines for progress and COVER_OUTPUT=<folder> at the end. The folder
holds cover.wav (the mix), vocals.wav (only Lia, used for lip sync) and info.json."""
import argparse
import json
import os
import sys
import tempfile

import numpy as np
import soundfile as sf

here = os.path.dirname(os.path.abspath(__file__))
root = os.path.dirname(here)
MODEL = os.path.join(root, 'amiya_255e_9690s.pth')
REFERENCE = os.path.join(root, 'amiya-speech-2_output.wav')


def step(text):
    print('COVER_STEP ' + text, flush=True)


def separate(song, scratch):
    """Demucs htdemucs, two stems. Returns (vocals, music) wav paths."""
    import demucs.separate
    import torch
    device = 'cuda' if torch.cuda.is_available() and torch.cuda.mem_get_info()[0] > 1500 * 2**20 else 'cpu'
    args = ['--two-stems', 'vocals', '-n', 'htdemucs', '-d', device, '-o', scratch, '--filename', '{stem}.{ext}', song]
    try:
        demucs.separate.main(args)
    except RuntimeError as error:
        if device == 'cpu':
            raise
        print(f'demucs GPU failed ({error}); using CPU', file=sys.stderr, flush=True)
        demucs.separate.main(args[:4] + ['-d', 'cpu'] + args[6:])
    import gc
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()   # hand the GPU back so RVC can use it too
    folder = os.path.join(scratch, 'htdemucs')
    return os.path.join(folder, 'vocals.wav'), os.path.join(folder, 'no_vocals.wav')


def octave_shift(vocals):
    """Whole octaves only, so her voice stays in key with the music."""
    from rvc_convert import _voiced_median
    target, current = _voiced_median(REFERENCE), _voiced_median(vocals)
    if not target or not current:
        return 0
    return int(np.clip(round(np.log2(target / current)), -1, 1)) * 12


def load(path, rate):
    audio, actual = sf.read(path, dtype='float32', always_2d=True)
    if actual != rate:
        import librosa
        audio = librosa.resample(audio.T, orig_sr=actual, target_sr=rate).T
    return audio


def mix(lia_vocals, music, out, vocal_gain=1.0):
    rate = sf.info(music).samplerate
    backing = load(music, rate)
    voice = load(lia_vocals, rate).mean(axis=1, keepdims=True) * vocal_gain
    length = min(len(backing), len(voice))
    song = backing[:length] + voice[:length]
    peak = float(np.max(np.abs(song))) or 1
    if peak > .95:
        song *= .95 / peak
    sf.write(out, song, rate, subtype='PCM_16')


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument('--song', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--pitch', default='auto', help='auto, or semitones (use 12/-12 to stay in key)')
    parser.add_argument('--title')
    parser.add_argument('--vocal-gain', type=float, default=1.0)
    args = parser.parse_args(argv)
    os.makedirs(args.out, exist_ok=True)
    sys.path.insert(0, here)
    with tempfile.TemporaryDirectory(prefix='lia-cover-', dir=args.out) as scratch:
        step('separating the vocals from the music')
        vocals, music = separate(os.path.abspath(args.song), scratch)
        pitch = octave_shift(vocals) if args.pitch == 'auto' else int(args.pitch)
        step(f'singing it in her voice (pitch {pitch:+d})')
        import rvc_convert
        import torch
        rvc_convert._thread_setup = True        # a whole song: use every core if it ends up on the CPU
        torch.set_num_threads(max(2, (os.cpu_count() or 4) - 1))
        lia = os.path.join(args.out, 'vocals.wav')
        rvc_convert.main(['--input', vocals, '--output', lia, '--model', MODEL, '--pitch', str(pitch), '--method', 'rmvpe'])
        step('mixing her voice with the music')
        mix(lia, music, os.path.join(args.out, 'cover.wav'), args.vocal_gain)
    with open(os.path.join(args.out, 'info.json'), 'w', encoding='utf-8') as f:
        json.dump({'song': args.title or os.path.basename(args.song), 'pitch': pitch}, f)
    print('COVER_OUTPUT=' + os.path.abspath(args.out), flush=True)


if __name__ == '__main__':
    main()
