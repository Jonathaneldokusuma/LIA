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
VOICE = json.load(open(os.path.join(here, 'lia_voice.json'), encoding='utf-8'))


def step(text):
    print('COVER_STEP ' + text, flush=True)


def separate(song, scratch):
    """Demucs htdemucs, two stems. Returns (vocals, music) wav paths."""
    import demucs.separate
    import torch
    device = 'cuda' if torch.cuda.is_available() and torch.cuda.mem_get_info()[0] > 1200 * 2**20 else 'cpu'
    args = ['--two-stems', 'vocals', '-n', 'htdemucs', '-d', device, '--segment', '7', '-o', scratch, '--filename', '{stem}.{ext}', song]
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


def voiced_median(path, seconds=90):
    import parselmouth
    audio, rate = sf.read(path, dtype='float32', always_2d=True, frames=int(seconds * sf.info(path).samplerate))
    pitch = parselmouth.Sound(audio.mean(axis=1).astype('float64'), rate).to_pitch_ac(pitch_floor=65, pitch_ceiling=600)
    voiced = pitch.selected_array['frequency']
    voiced = voiced[voiced > 0]
    return float(np.median(voiced)) if len(voiced) >= 5 else None


def clean_vocals(path, out):
    """Separated vocals keep the track's hiss / vinyl crackle / bleed. Her model turns
    that into squeaks and cracks, so remove it first: spectral gate with a noise print
    taken from the quietest moments, then silence what is left between phrases."""
    import librosa
    audio, rate = sf.read(path, dtype='float32', always_2d=True)
    mono = audio.mean(axis=1)
    hop, n_fft = 256, 2048
    spec = librosa.stft(mono, n_fft=n_fft, hop_length=hop)
    mag, phase = np.abs(spec), np.angle(spec)
    frame_db = 20 * np.log10(np.sqrt((mag ** 2).mean(axis=0)) + 1e-9)
    quiet = frame_db <= np.percentile(frame_db, 12)
    noise = np.percentile(mag[:, quiet], 90, axis=1, keepdims=True) if quiet.sum() > 20 else np.zeros((mag.shape[0], 1))
    # soft spectral gate: keep bins well above the noise print, fade the rest
    snr = mag / (noise * 1.8 + 1e-9)
    mask = np.clip((snr - 1) / 2, 0, 1)
    from scipy.ndimage import uniform_filter
    mask = uniform_filter(mask, size=(3, 5))            # no musical-noise chirps
    cleaned = librosa.istft(mag * mask * np.exp(1j * phase), hop_length=hop, length=len(mono))
    # phrase gate: silence frames far below the singing level (with short fades)
    level = 20 * np.log10(np.sqrt(np.mean(np.pad(cleaned, (0, -len(cleaned) % hop)).reshape(-1, hop) ** 2, axis=1)) + 1e-9)
    open_ = level > np.percentile(level, 95) - 38
    open_ = uniform_filter(open_.astype(np.float32), size=9) > 0     # hold ~50 ms around notes
    gain = np.repeat(uniform_filter(open_.astype(np.float32), size=5), hop)[:len(cleaned)]
    sf.write(out, (cleaned * gain).astype(np.float32), rate, subtype='PCM_16')
    return float(np.mean(~open_))


def uvr(model, path, out, keep):
    """Run one UVR model (audio-separator) and keep the stem whose name contains `keep`."""
    from audio_separator.separator import Separator
    with tempfile.TemporaryDirectory(prefix='lia-uvr-', dir=os.path.dirname(out)) as scratch:
        sep = Separator(model_file_dir=os.path.join(root, 'models', 'uvr'), output_dir=scratch, output_format='WAV')
        sep.load_model(model)
        files = sep.separate(path)
        os.replace(os.path.join(scratch, next(f for f in files if f'({keep})' in f)), out)
        del sep
    import gc, torch
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()


def remove_echo(path, out):
    """Only the lead voice (backing / doubled vocals out), then strong delay-echo and
    reverb removal: she would otherwise re-sing those as extra, smeared voices."""
    lead = out + '.lead.wav'
    uvr('UVR_MDXNET_KARA_2.onnx', path, lead, 'Vocals')
    uvr('UVR-De-Echo-Aggressive.pth', lead, out, 'No Echo')
    os.remove(lead)


def prepare_vocals(stems):
    """raw (demucs) -> dry (no echo) -> vocals.wav (no hiss). Skips steps already done."""
    raw, dry, vocals = (os.path.join(stems, n) for n in ('vocals_raw.wav', 'vocals_dry.wav', 'vocals.wav'))
    if not os.path.exists(raw):
        os.replace(vocals, raw)
    if not os.path.exists(dry):
        step('keeping only the lead voice and taking the echo out')
        remove_echo(raw, dry)
        step('cleaning hiss and crackle out of the vocals')
        clean_vocals(dry, vocals)


def octave_shift(vocals):
    """Whole octaves only, so she stays in key with the music. Her model is trained on
    speech and cracks when pushed high, so she goes up an octave only for really low
    singers (more than ~9 semitones under her) and down only for very high ones."""
    target, current = VOICE['target_hz'], voiced_median(vocals)
    if not target or not current:
        return 0
    gap = 12 * np.log2(target / current)
    return 12 if gap > 9 else -12 if gap < -14 else 0


def load(path, rate):
    audio, actual = sf.read(path, dtype='float32', always_2d=True)
    if actual != rate:
        import librosa
        audio = librosa.resample(audio.T, orig_sr=actual, target_sr=rate).T
    return audio


def polish(voice, rate):
    """Make a dry RVC vocal sit in a produced track: cut rumble and harsh highs,
    even out loudness, and add a short stereo room so she is not 'pasted on top'."""
    from scipy.signal import butter, sosfilt, fftconvolve
    mono = voice[:, 0]
    mono = sosfilt(butter(2, 110, 'highpass', fs=rate, output='sos'), mono)
    mono = sosfilt(butter(2, 11000, 'lowpass', fs=rate, output='sos'), mono)
    # gentle compressor (3:1 over -24 dBFS, 10 ms attack / 120 ms release)
    level = np.abs(mono); env = np.zeros_like(level); a, r, e = np.exp(-1 / (.01 * rate)), np.exp(-1 / (.12 * rate)), 0.0
    for i in range(0, len(level), 64):            # block-wise to stay fast in Python
        peak = level[i:i + 64].max()
        e = a * e + (1 - a) * peak if peak > e else r * e + (1 - r) * peak
        env[i:i + 64] = e
    threshold = 10 ** (-24 / 20)
    gain = np.where(env > threshold, (threshold * (env / threshold) ** (1 / 3)) / np.maximum(env, 1e-9), 1)
    dry = mono * gain
    # small room: decaying noise impulse, different per side for width
    rng = np.random.default_rng(7); t = np.arange(int(rate * 1.2)) / rate
    room = [rng.standard_normal(len(t)) * np.exp(-t / 0.35) for _ in range(2)]
    room = [sosfilt(butter(1, 5000, 'lowpass', fs=rate, output='sos'), ir) for ir in room]
    wet = np.stack([fftconvolve(dry, ir)[:len(dry)] for ir in room], axis=1)
    wet *= np.sqrt(np.mean(dry ** 2)) / max(np.sqrt(np.mean(wet ** 2)), 1e-9)
    return (dry[:, None] * 0.82 + wet * 0.28).astype(np.float32)


def mix(lia_vocals, music, out, vocal_gain=1.0):
    rate = sf.info(music).samplerate
    backing = load(music, rate)
    voice = load(lia_vocals, rate).mean(axis=1, keepdims=True)
    length = min(len(backing), len(voice))
    backing, voice = backing[:length], polish(voice[:length], rate)
    # Put her ~2 dB over the music while she sings, so the words come through.
    frame = rate // 10
    loud = lambda x: np.sqrt(np.mean(x[:len(x) // frame * frame].reshape(-1, frame, x.shape[1]) ** 2, axis=(1, 2)) + 1e-12)
    v, m = loud(voice), loud(backing)
    singing = v > np.percentile(v, 60) * 0.3
    gain = 10 ** (2 / 20) * np.median(m[singing]) / max(np.median(v[singing]), 1e-6) if singing.any() else 1
    song = backing + voice * float(np.clip(gain * vocal_gain, 0.5, 6))  # voice is stereo now
    peak = float(np.max(np.abs(song))) or 1
    if peak > .95:
        song *= .95 / peak
    sf.write(out, song, rate, subtype='PCM_16')


def main(argv=None):
    """--stage separate: song -> stems/vocals.wav + stems/music.wav and the pitch to use.
    (Lia's voice worker in server.js then turns stems/vocals.wav into vocals.wav.)
    --stage mix: vocals.wav + stems/music.wav -> cover.wav. Each stage is its own short
    process, so a whole song never needs a second copy of her voice model in memory."""
    parser = argparse.ArgumentParser()
    parser.add_argument('--stage', choices=['separate', 'pitch', 'mix'], required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--song')
    parser.add_argument('--pitch', default='auto', help='auto, or semitones (use 12/-12 to stay in key)')
    parser.add_argument('--title')
    parser.add_argument('--vocal-gain', type=float, default=1.0)
    args = parser.parse_args(argv)
    stems = os.path.join(args.out, 'stems')
    os.makedirs(stems, exist_ok=True)
    if args.stage == 'pitch':     # re-sing an old cover: clean it if it predates cleaning, pick the pitch
        vocals = os.path.join(stems, 'vocals.wav')
        prepare_vocals(stems)
        pitch = octave_shift(vocals) if args.pitch == 'auto' else int(args.pitch)
        print(f'COVER_PITCH={pitch}', flush=True)
    elif args.stage == 'separate':
        step('separating the vocals from the music')
        with tempfile.TemporaryDirectory(prefix='lia-cover-', dir=args.out) as scratch:
            vocals, music = separate(os.path.abspath(args.song), scratch)
            os.replace(vocals, os.path.join(stems, 'vocals_raw.wav'))
            os.replace(music, os.path.join(stems, 'music.wav'))
        prepare_vocals(stems)
        pitch = octave_shift(os.path.join(stems, 'vocals.wav')) if args.pitch == 'auto' else int(args.pitch)
        with open(os.path.join(args.out, 'info.json'), 'w', encoding='utf-8') as f:
            json.dump({'song': args.title or os.path.basename(args.song), 'pitch': pitch}, f)
        print(f'COVER_PITCH={pitch}', flush=True)
    else:
        step('mixing her voice with the music')
        mix(os.path.join(args.out, 'vocals.wav'), os.path.join(stems, 'music.wav'), os.path.join(args.out, 'cover.wav'), args.vocal_gain)
        print('COVER_OUTPUT=' + os.path.abspath(args.out), flush=True)


if __name__ == '__main__':
    main()
