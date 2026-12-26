import argparse
import os
import tempfile
import warnings
import logging
import sys
import json
import time
import traceback

# These two legacy APIs are required by the supplied RVC/fairseq checkpoint.
# Suppress only their deprecation notices; runtime warnings/errors remain visible.
warnings.filterwarnings('ignore', message=r'`torch.jit.script` is deprecated.*', category=FutureWarning)
warnings.filterwarnings('ignore', message=r'`torch.nn.utils.weight_norm` is deprecated.*', category=FutureWarning)
logging.getLogger('fairseq').setLevel(logging.WARNING)
import torch
import numpy as np
import soundfile as sf
from audio_chunks import chunk_ranges, join_chunks

# rvc-python/fairseq expects the pre-PyTorch-2.6 checkpoint loading behavior.
# The checkpoint is local and explicitly supplied by the user.
_torch_load = torch.load

def _legacy_load(*args, **kwargs):
    kwargs.setdefault("weights_only", False)
    return _torch_load(*args, **kwargs)

torch.load = _legacy_load

from rvc_python.infer import RVCInference
import parselmouth
import importlib


def require_local_models(lib_dir):
    for filename in ('hubert_base.pt', 'rmvpe.pt', 'rmvpe.onnx'):
        if not os.path.isfile(os.path.join(lib_dir, 'base_model', filename)):
            raise FileNotFoundError(f'Offline RVC model missing: {filename}')


# The upstream constructor auto-downloads missing files. Runtime must stay offline.
importlib.import_module('rvc_python.infer').download_rvc_models = require_local_models


def tidy_f0(f0, rate=100):
    """Breaths and leftover noise get tiny lone 'notes' (<80 ms, nothing sung within 120 ms) at random pitches, and
    note edges get one- or two-frame pitch spikes: both come out as squeaks. Unvoice
    the tiny islands and replace spikes with the surrounding pitch."""
    f0 = np.asarray(f0, dtype=np.float32).copy()
    voiced = f0 > 0
    edges = np.flatnonzero(np.diff(np.r_[0, voiced.astype(np.int8), 0]))
    starts, ends = edges[::2], edges[1::2]
    for n, (start, end) in enumerate(zip(starts, ends)):
        # only lone blips: a fast syllable has other singing right next to it
        alone = (n == 0 or start - ends[n - 1] > rate * .12) and (n == len(starts) - 1 or starts[n + 1] - end > rate * .12)
        if end - start < rate * .08 and alone:
            f0[start:end] = 0
    voiced = f0 > 0
    semis = 12 * np.log2(np.where(voiced, f0, 1))
    for i in range(1, len(f0) - 3):
        if voiced[i - 1] and voiced[i] and abs(semis[i] - semis[i - 1]) > 4:
            for k in range(1, 4):
                j = i + k
                if j < len(f0) and voiced[j] and abs(semis[j] - semis[i - 1]) < 1.5:
                    f0[i:j] = np.geomspace(f0[i - 1], f0[j], j - i + 2)[1:-1]
                    semis[i:j] = 12 * np.log2(f0[i:j])
                    break
    return f0


_fit = None   # (shift, low_hz, high_hz) while singing a cover
_plan = None  # whole-song (offset, voiced) from song_plan
_plan_at = None  # frame of the song where the current chunk's padded audio starts


def fit_range(f0, shift, low, high, rate=100, limit=True):
    """Keep her in her own, comfortable voice: a phrase moves by an octave only when
    the song's octave would push its high notes over `high` (where she squeaks) or
    its low notes under `low`; otherwise it stays put.
    Whole octaves keep the key; a phrase = notes with gaps under 250 ms."""
    f0 = f0.copy(); voiced = f0 > 0
    idx = np.flatnonzero(voiced)
    if not len(idx):
        return f0
    center = np.sqrt(low * high)
    for part in np.split(idx, np.flatnonzero(np.diff(idx) > rate * .25) + 1):
        target = f0[part] * 2 ** (shift / 12)
        mid, top, bottom = np.median(target), np.percentile(target, 90), np.percentile(target, 10)
        def cost(k):
            m = 2.0 ** k
            over = max(0, np.log2(top * m / high)) + max(0, np.log2(low / (bottom * m)))
            # stay where the song puts her unless that phrase leaves her range;
            # moving octaves phrase to phrase is itself audible
            return 3 * over + 0.15 * abs(np.log2(mid * m / center)) + (0.6 if k else 0)
        best = min((-2, -1, 0, 1), key=cost)
        f0[part] *= 2.0 ** best
    return soft_limit(f0, shift, low, high) if limit else f0


def soft_limit(f0, shift, low, high, give=1.2):
    """Notes past her comfortable range bend back smoothly (no hard corner): inside
    low..high nothing changes; past an edge the extra distance saturates, so she
    goes at most `give` semitones beyond it."""
    f0 = f0.copy(); voiced = f0 > 0
    if not voiced.any():
        return f0
    k = 2 ** (shift / 12)
    semis = 12 * np.log2(f0[voiced] * k)
    top, bottom = 12 * np.log2(high), 12 * np.log2(low)
    over, under = semis > top, semis < bottom
    semis[over] = top + give * np.tanh((semis[over] - top) / give / 3)
    semis[under] = bottom - give * np.tanh((bottom - semis[under]) / give / 3)
    f0[voiced] = 2 ** (semis / 12) / k
    return f0


def song_plan(raw, shift, low, high, rate=100):
    """Whole song at once: stay in the song's octave (no phrase-by-phrase octave moves,
    they are audible jumps) and only ease single notes back into her range. The limit
    reads a steadied pitch line, so tracker blips an octave off are ignored, and the
    correction is smoothed so a note moves as a whole and keeps its vibrato.
    Returns (correction in semitones, voiced-after-tidy) per 10 ms frame."""
    from scipy.ndimage import median_filter, uniform_filter1d
    tidy = tidy_f0(raw, rate)
    voiced = tidy > 0
    offset = np.zeros(len(raw), np.float32)
    idx = np.flatnonzero(voiced)
    if not len(idx):
        return offset, voiced
    for part in np.split(idx, np.flatnonzero(np.diff(idx) > 1) + 1):    # each sung run
        semis = 12 * np.log2(tidy[part])
        steady = median_filter(semis, size=min(9, len(semis) | 1), mode='nearest') if len(semis) > 2 else semis
        hz = 2 ** (steady / 12)
        limited = 12 * np.log2(soft_limit(hz, shift, low, high))
        change = limited - steady
        if len(change) > 3:
            change = uniform_filter1d(median_filter(change, size=min(15, len(change) | 1), mode='nearest'), size=min(9, len(change)), mode='nearest')
        offset[part] = change
    return offset, voiced


def _install_f0_tidy():
    from rvc_python.lib import rmvpe
    if getattr(rmvpe.RMVPE.infer_from_audio, '_lia', False):
        return
    original = rmvpe.RMVPE.infer_from_audio
    global _raw_infer
    _raw_infer = original

    def infer(self, audio, thred=0.03):
        f0 = original(self, audio, thred=thred)
        if _plan is not None and _plan_at is not None:
            offset, voiced = _plan
            frames = _plan_at + np.arange(len(f0))
            inside = (frames >= 0) & (frames < len(offset))
            at = np.clip(frames, 0, len(offset) - 1)
            out = f0 * 2 ** (offset[at] / 12)
            out[inside & ~voiced[at]] = 0                  # breath blips the plan dropped
            return out.astype(np.float32)
        f0 = tidy_f0(f0)
        return fit_range(f0, *_fit) if _fit else f0
    infer._lia = True
    rmvpe.RMVPE.infer_from_audio = infer


_install_f0_tidy()


_reference_medians = {}


def _voiced_median(path):
    sound = parselmouth.Sound(path)
    pitch = sound.to_pitch_ac(pitch_floor=65, pitch_ceiling=600)
    voiced = pitch.selected_array['frequency']
    voiced = voiced[voiced > 0]
    return float(np.median(voiced)) if len(voiced) >= 5 else None


def reference_pitch(source, reference):
    """Match voiced median pitch, rather than shifting every language by +2."""
    # The reference never changes while the worker runs; analyse it once.
    key = (os.path.abspath(reference), os.path.getmtime(reference))
    if key not in _reference_medians:
        _reference_medians[key] = _voiced_median(reference)
    target = _reference_medians[key]
    current = _voiced_median(source)
    if not target or not current:
        return 0
    return int(np.clip(np.rint(12 * np.log2(target / current)), -12, 12))


_rvc = None
_thread_setup = False


def pick_device():
    """LIA_RVC_DEVICE=cpu|cuda|auto. Auto uses the GPU only with enough free VRAM
    (Ollama shares the same 4 GB card), otherwise stays on CPU."""
    wanted = os.environ.get('LIA_RVC_DEVICE', 'auto').lower()
    if wanted == 'cpu' or not torch.cuda.is_available():
        return 'cpu:0'
    if wanted == 'auto':
        try:
            free, _ = torch.cuda.mem_get_info()
            if free < 900 * 1024 * 1024:
                return 'cpu:0'
        except Exception:
            return 'cpu:0'
    return 'cuda:0'


def main(argv=None):
    global _rvc, _thread_setup
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--version", default="v2", choices=["v1", "v2"])
    parser.add_argument("--pitch", type=int, default=0)
    parser.add_argument("--reference")
    parser.add_argument("--target-hz", type=float, help="her natural speaking pitch, instead of --reference")
    parser.add_argument("--index", default="")
    parser.add_argument("--index-rate", type=float, default=0)
    parser.add_argument("--method", default="rmvpe", choices=["harvest", "rmvpe", "crepe", "pm"])
    # Singing: longer chunks keep held notes whole; protect keeps consonants clear;
    # a low rms mix follows the singer's own loudness; the filter smooths pitch cracks.
    parser.add_argument("--chunk-seconds", type=float, default=4)
    parser.add_argument("--protect", type=float, default=0.33)
    parser.add_argument("--rms-mix", type=float, default=1)
    parser.add_argument("--filter-radius", type=int, default=3)
    parser.add_argument("--fit-range", help="low:high Hz she can sing; phrases outside move by an octave")
    args = parser.parse_args(argv)

    # Keep only one generated voice file to avoid accumulating large WAVs.
    output_dir = os.path.dirname(os.path.abspath(args.output))
    os.makedirs(output_dir, exist_ok=True)
    if os.path.abspath(args.input) == os.path.abspath(args.output):
        raise ValueError('Input and output paths must differ')
    if not _thread_setup:
        torch.set_num_threads(2)
        torch.set_num_interop_threads(1)
        _thread_setup = True
    # Avoid the native CPU convolution path that crashed with 0xC0000005.
    torch.backends.mkldnn.enabled = False
    source, source_rate = sf.read(args.input, dtype='float32', always_2d=True)
    source = source.mean(axis=1)
    if not len(source) or not np.isfinite(source).all():
        raise ValueError('Input audio is empty or non-finite')

    key = (args.model, args.index, args.version)
    if _rvc is None or _rvc[0] != key:
        device = pick_device()
        try:
            _rvc = (key, RVCInference(device=device, model_path=args.model, index_path=args.index, version=args.version))
        except Exception as error:
            if device == 'cpu:0':
                raise
            print(f'RVC GPU unavailable ({error}); using CPU', file=sys.stderr, flush=True)
            _rvc = (key, RVCInference(device='cpu:0', model_path=args.model, index_path=args.index, version=args.version))
    rvc = _rvc[1]
    if args.target_hz:
        current = _voiced_median(args.input)
        pitch = int(np.clip(np.rint(12 * np.log2(args.target_hz / current)), -12, 12)) if current else 0
    else:
        pitch = reference_pitch(args.input, args.reference) if args.reference else args.pitch
    global _fit, _plan, _plan_at
    _fit = (pitch, *map(float, args.fit_range.split(':'))) if args.fit_range else None
    _plan = _plan_at = None
    if _fit:
        import librosa
        from rvc_python.lib import rmvpe as rmvpe_mod
        pipe = rvc.vc.pipeline if hasattr(rvc.vc, 'pipeline') else None
        if pipe is None or not hasattr(pipe, 'model_rmvpe'):
            model = rmvpe_mod.RMVPE(os.path.join(os.path.dirname(rmvpe_mod.__file__), '..', 'base_model', 'rmvpe.pt'),
                                    is_half=False, device=str(rvc.device) if hasattr(rvc, 'device') else 'cpu')
        else:
            model = pipe.model_rmvpe
        whole = librosa.resample(source, orig_sr=source_rate, target_sr=16000) if source_rate != 16000 else source
        raw = _raw_infer(model, whole.astype(np.float32), thred=0.03)
        _plan = song_plan(raw, *_fit)
        _pad_frames = (pipe.t_pad // 160) if pipe is not None else 0
    rvc.set_params(f0method=args.method, index_rate=args.index_rate if args.index else 0, protect=args.protect,
                   rms_mix_rate=args.rms_mix, f0up_key=pitch, filter_radius=args.filter_radius)
    ranges = list(chunk_ranges(len(source), source_rate, seconds=args.chunk_seconds,
                               overlap_seconds=.12 if args.chunk_seconds <= 4 else .5))
    sample_rate = rvc.vc.tgt_sr
    print(f'RVC_START seconds={len(source)/source_rate:.2f} chunks={len(ranges)} backend={rvc.device if hasattr(rvc, "device") else "cpu"}', flush=True)
    with tempfile.TemporaryDirectory(prefix='lia-rvc-', dir=output_dir) as scratch:
        chunk_input = os.path.join(scratch, 'input.wav')
        chunk_output = os.path.join(scratch, 'output.wav')

        def converted_chunks():
            for number, (start, end) in enumerate(ranges, 1):
                sf.write(chunk_input, source[start:end], source_rate, subtype='FLOAT')
                if _plan is not None:
                    _plan_at = int(round(start / source_rate * 100)) - _pad_frames
                if os.path.exists(chunk_output):
                    os.unlink(chunk_output)
                with torch.inference_mode():
                    rvc.infer_file(chunk_input, chunk_output)
                audio, actual_rate = sf.read(chunk_output, dtype='float32')
                if actual_rate != sample_rate or audio.ndim != 1 or not len(audio):
                    raise RuntimeError('RVC produced an invalid audio chunk')
                print(f'RVC_CHUNK {number}/{len(ranges)}', flush=True)
                yield start, end, audio

        audio = join_chunks(converted_chunks(), len(source), source_rate, sample_rate)
    if not len(audio) or not np.isfinite(audio).all() or not np.any(audio):
        raise RuntimeError('RVC produced empty or invalid audio')
    peak = np.max(np.abs(audio))
    if peak > .9:
        audio *= .9 / peak
    sf.write(args.output, audio, sample_rate, subtype='PCM_16')
    print(f'RVC_PITCH={pitch}')
    print(f"RVC_OUTPUT={os.path.abspath(args.output)}")


if __name__ == "__main__":
    if '--worker' in sys.argv:
        for line in sys.stdin:
            job = {}
            started = time.monotonic()
            try:
                job = json.loads(line)
                if isinstance(job['args'], dict) and job['args'].get('warmup'):
                    # Load HuBERT + the Amiya checkpoint now so the first reply is fast.
                    warm = job['args']
                    key = (warm['warmup'], warm.get('index', ''), 'v2')
                    if _rvc is None or _rvc[0] != key:
                        _rvc = (key, RVCInference(device=pick_device(), model_path=key[0], index_path=key[1], version='v2'))
                else:
                    main(job['args'])
                result = {'id': job['id'], 'ok': True, 'seconds': round(time.monotonic() - started, 3)}
            except Exception as error:
                traceback.print_exc(file=sys.stderr)
                result = {'id': job.get('id'), 'ok': False, 'error': str(error)}
            print('LIA_RVC_RESULT ' + json.dumps(result), flush=True)
    else:
        main()
