import numpy as np
import soundfile as sf
from scipy.signal import welch

for path in ['amiya-speech-2_output.wav', 'voice/current.wav']:
    x, sr = sf.read(path)
    if x.ndim > 1:
        x = x.mean(axis=1)
    f, power = welch(x, sr, nperseg=2048)
    print(path, 'sample rate', sr, 'seconds', len(x)/sr,
          'rms', np.sqrt(np.mean(x*x)), 'peak', np.max(np.abs(x)),
          'high frequency ratio', power[f > 4000].sum()/power.sum())
