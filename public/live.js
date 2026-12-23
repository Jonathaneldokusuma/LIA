(() => {
  const el = id => document.getElementById(id);
  const browserRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const recognitionClass = () => window.liaSettings?.stt === 'whisper' && window.LiaWhisperRecognition ? window.LiaWhisperRecognition : browserRecognition;
  let active = false, paused = false, recognizer, timer, image, generation = 0, voiceController;
  let bargeText = '';   // reply currently being spoken; used to ignore Lia's own echo
  const wordsOf = text => (text.toLowerCase().match(/[\p{L}\p{N}']+/gu) || []);
  function isEcho(transcript) {
    if (!bargeText) return false;
    const heard = wordsOf(transcript), said = new Set(wordsOf(bargeText));
    return heard.length && heard.filter(w => said.has(w)).length / heard.length >= 0.6;
  }
  const status = text => { el('liveStatus').textContent = text; };
  function cancelSpeech() {
    voiceController?.abort(); voiceController = undefined;
    window.liaCurrentSpeech?.abort();
    ++voiceRequest; rvcAudio?.pause();
    window.liaSpeaking = false;
  }
  function pause() {
    paused = true; clearTimeout(timer);
    if (recognizer) { recognizer.onend = null; recognizer.abort(); recognizer = undefined; }
  }
  function stop() {
    bargeText = ''; active = false; generation++; pause(); cancelSpeech();
    el('liveToggle').textContent = 'Start live conversation';
    el('liveToggle').setAttribute('aria-pressed', 'false');
    el('liveInterrupt').hidden = true;
    status('Live conversation off');
  }
  function listenAgain() {
    // While she's watching you play, Lia's window is behind the game: keep listening anyway.
    if (!active || paused || (document.hidden && !window.liaWatch?.active) || recognizer) return;
    const Recognition = recognitionClass();
    const current = new Recognition(); recognizer = current;
    current.lang = languageOptions[replyLanguage]?.locale || navigator.language || 'en-US';
    current.interimResults = true; current.continuous = false;
    let submitted = false;
    current.onstart = () => { if (!bargeText) status('Listening — speak naturally'); };
    current.onresult = event => {
      if (!active || paused || submitted) return;
      const transcript = Array.from(event.results).map(r => r[0].transcript).join(' ').trim();
      const final = event.results[event.results.length - 1].isFinal;
      if (bargeText) {
        // Lia is talking: only a real, non-echo phrase interrupts her.
        if (wordsOf(transcript).length < 2 || isEcho(transcript)) return;
        bargeText = ''; generation++; cancelSpeech();
        status('Listening — go ahead');
      }
      el('prompt').value = transcript;
      if (final && transcript) {
        submitted = true; status('Lia is thinking…'); sendMessage(transcript);
      }
    };
    current.onerror = event => {
      if (event.error === 'no-speech' || event.error === 'aborted') return;
      if (bargeText) return;
      stop(); status(`Microphone: ${event.error}. Check permissions or use Chrome / Edge.`);
    };
    current.onend = () => { if (recognizer === current) recognizer = undefined; if (active && !paused) timer = setTimeout(listenAgain, bargeText ? 150 : 500); };
    try { current.start(); } catch { stop(); status('Could not start microphone. Try again.'); }
  }
  async function reply(text, language, enabled, speech) {
    const token = generation;
    if (active && enabled) {
      if (!window.liaSpeaking) status('Preparing selected voice — use Interrupt to take your turn');
      voiceController = new AbortController();
      if (window.liaSettings?.bargeIn()) { bargeText = text; paused = false; listenAgain(); }
      try {
        if (speech) {
          voiceController.signal.addEventListener('abort', () => speech.abort(), {once:true});
          await speech.done;
        } else await speakChunked(text, {signal:voiceController.signal, onPlaying:() => status('Lia is speaking — use Interrupt to take your turn')});
      }
      catch (error) {
        if (token !== generation || error.name === 'AbortError') return;
        bargeText = ''; stop(); status(error.message); return;
      }
      if (token === generation) voiceController = undefined;
    }
    bargeText = '';
    if (active && token === generation) { paused = false; if (recognizer) status('Listening — speak naturally'); else timer = setTimeout(listenAgain, 350); }
  }
  el('liveToggle').onclick = () => {
    if (active) { stop(); chatController?.abort(); return; }
    if (!recognitionClass()) { status('Live conversation needs Chrome or Edge, or select Local Whisper in Settings.'); return; }
    // Unlock Web Audio during the user gesture, before voice generation finishes.
    try { audioContext ||= new AudioContext(); audioContext.resume().catch(() => {}); } catch {}
    recognition?.abort(); ++voiceRequest; rvcAudio?.pause();
    active = true; generation++; paused = chatPending;
    el('liveToggle').textContent = 'End live conversation';
    el('liveToggle').setAttribute('aria-pressed', 'true');
    el('liveInterrupt').hidden = false;
    if (!paused) listenAgain(); else status('Waiting for the current reply…');
  };
  el('liveInterrupt').onclick = () => {
    generation++; cancelSpeech();
    if (chatPending) { chatController?.abort(); stop(); status('Reply stopped. Start live conversation to continue.'); return; }
    pause(); paused = false; listenAgain();
  };
  el('voiceBtn').addEventListener('click', () => { if (active) stop(); }, true);
  el('speakToggle').addEventListener('change', () => { if (!el('speakToggle').checked && active) cancelSpeech(); });
  el('clearBtn').addEventListener('click', () => { if (active) stop(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && active && !window.liaWatch?.active) stop(); });
  window.addEventListener('pagehide', stop);
  function clearImage() { image = undefined; el('imagePreview').hidden = true; el('imagePreview').querySelector('img').removeAttribute('src'); }
  async function attach(source) {
    let canvas = document.createElement('canvas');
    const width = source.videoWidth || source.naturalWidth, height = source.videoHeight || source.naturalHeight;
    if (!width || !height) throw Error('The image is not ready. Try again.');
    const ratio = Math.min(1, 1280 / Math.max(width, height));
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
    let url = canvas.toDataURL('image/png');
    while (url.length > 1500000 && canvas.width > 240 && canvas.height > 240) {
      const smaller = document.createElement('canvas');
      smaller.width = Math.round(canvas.width * .75); smaller.height = Math.round(canvas.height * .75);
      smaller.getContext('2d').drawImage(canvas, 0, 0, smaller.width, smaller.height);
      canvas = smaller; url = canvas.toDataURL('image/png');
    }
    if (url.length > 1500000) throw Error('Image is too large. Try a smaller photo.');
    image = url.split(',')[1];
    el('imagePreview').querySelector('img').src = url; el('imagePreview').hidden = false;
    status('Snapshot ready — ask a question and send');
  }
  el('imageAttach').onclick = () => el('imageInput').click();
  el('clearImage').onclick = clearImage;
  el('imageInput').onchange = async event => {
    const file = event.target.files[0]; event.target.value = '';
    if (!file) return;
    if (file.size > 15000000) { status('Choose an image under 15 MB.'); return; }
    const url = URL.createObjectURL(file);
    try { const img = new Image(); img.src = url; await img.decode(); await attach(img); }
    catch (error) { status(`Could not attach image: ${error.message}`); }
    finally { URL.revokeObjectURL(url); }
  };
  async function capture(screen) {
    let stream;
    try {
      if (!navigator.mediaDevices) throw Error('Camera and screen capture require localhost or HTTPS.');
      stream = screen ? await navigator.mediaDevices.getDisplayMedia({video:true, audio:false}) : await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}, audio:false});
      const video = document.createElement('video'); video.muted = true; video.srcObject = stream;
      await video.play();
      if (video.requestVideoFrameCallback) await new Promise(resolve => video.requestVideoFrameCallback(resolve));
      await attach(video);
    } catch (error) { status(`Snapshot unavailable: ${error.message}`); }
    finally { stream?.getTracks().forEach(track => track.stop()); }
  }
  el('cameraCapture').onclick = () => capture(false);
  el('screenCapture').onclick = () => capture(true);
  function beginTurn() { bargeText = ''; generation++; pause(); cancelSpeech(); }
  // Game commentary: treat her own words as echo, so the mic doesn't send them back as your message;
  // real speech from you (2+ words that aren't hers) still interrupts her, like normal barge-in.
  function commentary(text) { if (!active) return; bargeText = text; paused = false; listenAgain(); }
  function commentaryDone(text) { if (bargeText === text) bargeText = ''; }
  window.liaLive = {get active() {return active;}, get image() {return image;}, pause, beginTurn, stop, reply, clearImage, commentary, commentaryDone};
})();
