"""Train Lia's own singing voice (RVC v2, 40 kHz) from licensed singing datasets.

Data (data/datasets, not committed):
  CSD (CC BY-NC-SA 4.0, Choi et al. 2020): one female singer, soft songs.
  VocalSet (CC BY 4.0, Wilkins et al. 2018): female singers only, full range + techniques.
All voices are trained as ONE speaker, so the result is Lia's own blended voice.

    python voice/train_lia_voice.py prepare      # unzip + gather female singing
    python voice/train_lia_voice.py train        # preprocess, features, train, index
Runs with the training venv: models/rvc-train/.venv (Python 3.12, torch cu128).
Progress goes to models/rvc-train/logs/lia/train.log."""
import glob
import json
import os
import shutil
import subprocess
import sys
import zipfile

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
data = os.path.join(root, 'data', 'datasets')
rvc = os.path.join(root, 'models', 'rvc-train')
py = os.path.join(rvc, '.venv', 'Scripts', 'python.exe')
trainset = os.environ.get('LIA_TRAINSET', os.path.join(data, 'lia_trainset'))
EXP = os.environ.get('LIA_EXP', 'lia')
EPOCHS = int(os.environ.get('LIA_EPOCHS', 24))
SAVE_EVERY = int(os.environ.get('LIA_SAVE_EVERY', 4))
BATCH = int(os.environ.get('LIA_BATCH', 4))


def log(text):
    print(text, flush=True)
    os.makedirs(os.path.join(rvc, 'logs', EXP), exist_ok=True)
    with open(os.path.join(rvc, 'logs', EXP, 'lia_steps.log'), 'a', encoding='utf-8') as f:
        f.write(text + '\n')


def unzip(name):
    target = os.path.join(data, name.replace('.zip', ''))
    if not os.path.isdir(target):
        log(f'unzipping {name}')
        with zipfile.ZipFile(os.path.join(data, name)) as z:
            z.extractall(target)
    return target


def prepare():
    os.makedirs(trainset, exist_ok=True)
    count = 0
    csd = unzip('CSD.zip')
    for wav in glob.glob(os.path.join(csd, '**', 'wav', '*.wav'), recursive=True):
        shutil.copy(wav, os.path.join(trainset, 'csd_' + os.path.basename(wav))); count += 1
    for name in ('VocalSet11.zip', 'VocalSet1-2.zip'):
        if not os.path.exists(os.path.join(data, name)):
            continue
        folder = unzip(name)
        for wav in glob.glob(os.path.join(folder, '**', '*.wav'), recursive=True):
            parts = wav.replace('\\', '/').split('/')
            singer = next((p for p in parts if p.lower().startswith('female')), None)
            skip = ('spoken', 'inhaled', 'lip_trill')    # not singing: would teach her odd sounds
            if singer and not any(s in wav.lower() for s in skip):   # female singers only
                shutil.copy(wav, os.path.join(trainset, f'vs_{singer}_{os.path.basename(wav)}')); count += 1
    seconds = 0.0
    import soundfile as sf
    for wav in glob.glob(os.path.join(trainset, '*.wav')):
        try:
            seconds += sf.info(wav).duration
        except Exception:
            os.remove(wav)
    log(f'trainset: {count} files, {seconds / 3600:.2f} hours')


def run(*args):
    log('$ ' + ' '.join(map(str, args)))
    env = {**os.environ, 'PYTHONPATH': rvc, 'PYTHONSAFEPATH': '1', 'PYTHONIOENCODING': 'utf-8', 'RVC_CUDA_GRAPH': '0'}
    code = subprocess.call([py, *map(str, args)], cwd=rvc, env=env)
    if code:
        raise SystemExit(f'step failed ({code}): {args[0]}')


def train():
    exp = os.path.join(rvc, 'logs', EXP)
    os.makedirs(exp, exist_ok=True)
    if not os.path.isdir(os.path.join(exp, '0_gt_wavs')) or not os.listdir(os.path.join(exp, '0_gt_wavs')):
        run('train/preprocess.py', trainset, 40000, 4, exp, False, 3.7)
    if not os.path.isdir(os.path.join(exp, '2b-f0nsf')) or len(os.listdir(os.path.join(exp, '2b-f0nsf'))) < len(os.listdir(os.path.join(exp, '0_gt_wavs'))) * .95:
        run('train/dataset/extract_f0.py', 'cuda', 1, 0, 0, exp, True)
    if not os.path.isdir(os.path.join(exp, '3_feature768')) or len(os.listdir(os.path.join(exp, '3_feature768'))) < len(os.listdir(os.path.join(exp, '0_gt_wavs'))) * .95:
        run('train/dataset/extract_hubert_feature.py', 'cuda', 1, 0, 0, exp, 'v2', True)
    names = set(n.split('.')[0] for n in os.listdir(os.path.join(exp, '0_gt_wavs')))
    for sub in ('3_feature768', '2a_f0', '2b-f0nsf'):
        names &= set(n.split('.')[0] for n in os.listdir(os.path.join(exp, sub)))
    esc = lambda p: p.replace('\\', '/')
    lines = [f'{esc(exp)}/0_gt_wavs/{n}.wav|{esc(exp)}/3_feature768/{n}.npy|{esc(exp)}/2a_f0/{n}.wav.npy|{esc(exp)}/2b-f0nsf/{n}.wav.npy|0' for n in sorted(names)]
    mute = esc(os.path.join(rvc, 'logs', 'mute'))
    lines += [f'{mute}/0_gt_wavs/mute40k.wav|{mute}/3_feature768/mute.npy|{mute}/2a_f0/mute.wav.npy|{mute}/2b-f0nsf/mute.wav.npy|0'] * 2
    import random
    random.shuffle(lines)
    with open(os.path.join(exp, 'filelist.txt'), 'w', encoding='utf8') as f:
        f.write('\n'.join(lines))
    config = os.path.join(exp, 'config.json')
    if not os.path.exists(config):
        shutil.copy(os.path.join(rvc, 'configs', 'v1', '40k.json'), config)
    log(f'training {len(names)} clips, {EPOCHS} epochs, batch {BATCH}')
    run('train/train.py', '-e', EXP, '-sr', '40k', '-f0', 1, '-bs', BATCH, '-g', 0, '-te', EPOCHS, '-se', SAVE_EVERY,
        '-pg', 'assets/pretrained_v2/f0G40k.pth', '-pd', 'assets/pretrained_v2/f0D40k.pth', '-l', 1, '-c', 0, '-sw', 1, '-v', 'v2')
    run('train/train_index.py', EXP, 'v2', os.path.join(rvc, 'assets', 'indices'), 4, 'single')
    log('done')


if __name__ == '__main__':
    {'prepare': prepare, 'train': train}[sys.argv[1]]()
