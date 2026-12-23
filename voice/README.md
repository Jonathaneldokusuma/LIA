# Offline multilingual voice

Lia now synthesizes speech with local Piper neural models, then optionally
converts it through the supplied Amiya RVC checkpoint. Windows Zira is no longer
used by the server. No speech text goes to a remote TTS service.

Settings provides:

- **Amiya**: neural source speech plus character conversion. Pitch is matched to
  the voiced median of `amiya-speech-2_output.wav`, bounded to one octave.
- **Natural**: neural speech without RVC. This has a different timbre per language
  and can be used to compare whether roughness comes from the conversion.
- **Auto / Indonesian / English / Spanish / French**: controls reply language,
  pronunciation and the selected microphone locale. Auto speech detection works
  per sentence; select a language for short or ambiguous mixed phrases. Auto
  microphone input uses the browser's locale.

The earlier low-pass blend and RMS envelope mixing were removed. The new pipeline
does not claim to clone the reference exactly; RVC quality still depends on the
supplied checkpoint, the source language, and listening judgment.

## Installation

The models are already installed in `voice/piper-models`. On a fresh machine:

```powershell
& voice/venv/Scripts/python.exe -m venv voice/tts-venv
& voice/tts-venv/Scripts/python.exe -m pip install -r voice/requirements-tts.txt
Invoke-WebRequest https://huggingface.co/rhasspy/piper-voices/raw/main/voices.json -OutFile voice/piper-catalog.json
& voice/tts-venv/Scripts/python.exe voice/download_voices.py
```

Only installation downloads require internet. Downloads are checked against the
catalog hashes. Model cards and their dataset licenses are stored alongside the
voice files. Runtime does not download missing models. The existing RVC Python
environment and checkpoint are still required for Amiya mode.

Piper runs on CPU with two inference threads in an isolated environment to avoid
changing the legacy RVC dependencies. Each voice is released before loading the
next, and the server serializes voice jobs. This avoids keeping several large
models resident alongside Ollama on this 8 GB machine.

## Verification

```powershell
& voice/tts-venv/Scripts/python.exe voice/test_synthesis.py
# With Lia running (defaults below target a temporary test server on 4174):
$env:LIA_TEST_URL = 'http://127.0.0.1:4173'
node check-multilingual.mjs
node check-voice-settings.mjs
```

The Python test generates all four languages with socket connections blocked.
The API test converts all four through Amiya, checks validation, and exercises
mixed-language natural speech. Browser tests cover saved settings and request
routing. Preview WAVs are written locally for listening; file validity and
non-clipping checks do not prove perceived smoothness.

Sources: [Piper Python API](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/API_PYTHON.md),
[voice catalog](https://huggingface.co/rhasspy/piper-voices/blob/main/voices.json).
