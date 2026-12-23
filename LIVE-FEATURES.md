Lia voice and vision
====================

Open http://127.0.0.1:4173 and refresh after updating.

Start live conversation enables hands-free turns: speak, wait for Lia's reply,
and speak again when the status says Listening. This mode uses the selected reply voice, including Amiya character conversion.
Listening resumes only after the generated audio finishes. The avatar mouth
follows the audio waveform. Live replies are split into short speech chunks;
the next chunk is generated while the current one plays. All chunks use the
selected voice. Interrupt cancels queued browser requests.

Amiya's RVC model stays loaded in a worker between requests. The worker exits
after five idle minutes to release RAM and restarts automatically after a crash.
The existing CPU backend and neural pitch detection are preserved. On this
machine, a 3.7-second sample measured 50.2 seconds cold and 31.0 seconds warm
for conversion alone; this is still slower than real time. The first request
after startup or an idle timeout has a model loading cost.
Use Interrupt & listen to stop speech and take your turn. During generation,
Interrupt cancels the reply; start live conversation again to resume.
End live conversation stops listening and speech. Switching tabs also ends it.

Chrome or Edge with SpeechRecognition and speech synthesis is required. Allow
microphone permission. Browser speech recognition may use an online provider.
This is turn-based conversation, not simultaneous full-duplex audio. The usual
single-message microphone and Amiya voices remain available outside live mode.

Add photo attaches an image. Camera snapshot briefly opens the camera and closes
it immediately after capture. Screen snapshot lets you choose a screen or window;
sharing stops after the snapshot. Preview the image, type your question, and send.
Only one snapshot accompanies a message; these are not continuous video feeds.
The preview is cleared after a successful reply and retained when a reply fails.

Images are resized to a maximum of 1280 pixels on their longest side and encoded
as PNG (further reduced if needed to fit the upload limit). The server sends the image to the local vision model, then supplies its
description to the selected chat model. Raw image bytes are not saved in chat
history; the description and answer are saved. Small text and fine visual details
can be misread, especially by the compact default vision model.

The default vision model is moondream. Install it with `ollama pull moondream`.
Set LIA_VISION_MODEL before starting the server to use another Ollama vision
model. LIA_OLLAMA_URL controls the chat endpoint for both models; the default
is http://127.0.0.1:11434/api/chat.

Verification: `npm test` and `npm run test:browser` (the latter requires Lia
running at port 4173). Browser tests simulate speech hardware and providers;
actual microphone recognition and audible playback require a manual device test.
