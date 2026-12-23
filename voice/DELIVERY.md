# Voice And Expressions

Amiya multilingual uses Microsoft online pronunciation, decodes it to mono PCM
with FFmpeg, then runs the existing local Amiya RVC model. It returns only converted
WAV audio, never the unconverted voice as a fallback. Internet and FFmpeg on PATH
are required. This installation's approved mode is enabled once on browser reload;
later voice choices remain saved. Test with `node check-amiya-multilingual.mjs`.

The local chat model returns a structured reply, language code and one of seven
expressions: neutral, happy, empathetic, curious, surprised, serious, affectionate.
The avatar blends its actual face parameters before each Cubism render. Web Audio
amplitude drives lip sync; expressions return to neutral after inactivity.

Offline Piper and Amiya speech still support English, Indonesian, Spanish and
French. Piper pacing and sentence pauses vary modestly by expression.

Settings also offers Natural multilingual - Microsoft online. This is opt-in:
spoken text is sent to Microsoft and requires internet. It uses edge-tts, with
female voices where available, native pronunciation, and subtle rate/pitch changes.
The current catalog contains 142 locales, not every language in the world.
Chat quality and language fluency still depend on the selected Ollama model.

Install dependencies with `voice/tts-venv/Scripts/python.exe -m pip install -r voice/requirements-tts.txt`.
Refresh the online catalog with `voice/tts-venv/Scripts/python.exe voice/online_speech.py --catalog`,
then restart the server. Offline modes do not contact this service or silently
fall back to it. Online failures surface in the voice status.

Checks: `node check-delivery.mjs`, `node check-expressions.mjs`,
`node check-model-delivery.mjs`, and `node check-voice-delivery-api.mjs`.
The model check talks directly to Ollama without adding test messages to history.
The API check sends only fixed sample phrases to the online speech provider.
Python synthesis tests live in `test_synthesis.py` and `test_online_speech.py`;
the latter explicitly requires internet.
