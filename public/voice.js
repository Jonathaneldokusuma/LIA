// Lia's voice output: synthesis requests, playback, lip-sync analysis and voice settings.
let currentSpeech;
function startSpeechStream() {
  currentSpeech?.abort();
  const speech = window.liaSpeechStream({
    request: (text, signal) => requestVoiceAudio(text, signal),
    play: (text, response, signal) => speakRvc(text, { audioResponse: response, waitForEnd: true, signal,
      onPlaying: () => window.liaLive?.active && $('#liveStatus') && ($('#liveStatus').textContent = 'Lia is speaking — use Interrupt to take your turn') }),
    onError: error => { if (!window.liaLive?.active) $('#moodText').textContent = error.message; }
  });
  currentSpeech = speech;
  window.liaCurrentSpeech = speech;
  return speech;
}

function connectLipSync(audio) {
  try {
    audioContext ||= new AudioContext();
    const source = audioContext.createMediaElementSource(audio);
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    analyser.connect(audioContext.destination);
    releaseAudio = () => { source.disconnect(); analyser.disconnect(); };
    const samples = new Uint8Array(analyser.fftSize);
    const spectrum = new Uint8Array(analyser.frequencyBinCount);
    window.liaMouthLevel = () => {
      if (audio.paused || audio.ended) return 0;
      analyser.getByteTimeDomainData(samples);
      const energy = samples.reduce((sum, value) => sum + ((value - 128) / 128) ** 2, 0) / samples.length;
      return Math.min(1, Math.sqrt(energy) * 5);
    };
    // Rough vowel shape from the spectrum: bright sounds (i, e) widen, dark ones (o, u) round the mouth.
    window.liaMouthForm = () => {
      if (audio.paused || audio.ended) return 0;
      analyser.getByteFrequencyData(spectrum);
      const hz = audioContext.sampleRate / analyser.fftSize;
      let low = 0, high = 0;
      for (let i = 1; i < spectrum.length; i++) { const f = i * hz; if (f >= 200 && f < 900) low += spectrum[i]; else if (f >= 1500 && f < 3500) high += spectrum[i]; }
      if (low + high < 200) return 0;
      return Math.max(-1, Math.min(1, (high / (low + high) - 0.35) * 3));
    };
    audioContext.resume().catch(() => {});
  } catch { window.liaMouthLevel = () => 0; }
}

// Only the explicitly selected online mode sends speech text to Microsoft.
function requestVoiceAudio(text, signal) {
  const spokenLanguage = replyLanguage === 'auto' ? replyDelivery.language : replyLanguage;
  const language = languageOptions[spokenLanguage] ? spokenLanguage : (languageOptions[spokenLanguage.split('-')[0]] ? spokenLanguage.split('-')[0] : replyLanguage);
  return fetch('/api/voice', { method:'POST', headers:{'content-type':'application/json'}, signal,
    body:JSON.stringify({text, language, mode:voiceMode, emotion:replyDelivery.emotion}) });
}
async function speakChunked(text, options) {
  const chunks = window.liaVoiceChunks(text);
  // Catch immediately: a prefetched request may fail while the current audio plays.
  const prepare = chunk => requestVoiceAudio(chunk, options.signal).then(response => ({response}), error => ({error}));
  let pending = chunks.length ? prepare(chunks[0]) : undefined;
  for (let index = 0; index < chunks.length; index++) {
    if (options.signal?.aborted) throw new DOMException('Voice stopped', 'AbortError');
    const result = await pending;
    if (result.error) throw result.error;
    if (result.response.ok && index + 1 < chunks.length) pending = prepare(chunks[index + 1]);
    await speakRvc(chunks[index], {...options, audioResponse:result.response, waitForEnd:true});
  }
}
async function speakRvc(text, { waitForEnd = false, signal, onPlaying, audioResponse } = {}) {
  voiceNeedsSettings = false;
  const request = ++voiceRequest;
  const status = $('#moodText');
  $('#audioAction').hidden = true;
  if (rvcAudio) { rvcAudio.pause(); URL.revokeObjectURL(rvcAudio.src); rvcAudio.remove(); }
  releaseAudio?.();
  releaseAudio = undefined;
  status.textContent = 'Preparing Lia voice...';
  try {
  const emotion = replyDelivery.emotion;
  const response = audioResponse || await requestVoiceAudio(text, signal);
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    if (request !== voiceRequest) return;
    if (problem.code === 'OFFLINE_LANGUAGE_UNSUPPORTED') {
      voiceNeedsSettings = true;
      status.textContent = 'Language unavailable offline';
      $('#voiceTestStatus').textContent = problem.error;
      $('#audioAction').hidden = false;
      setButtonIcon($('#audioAction'), 'settings-2', 'Choose a voice for this language');
      if (waitForEnd) throw new Error(problem.error);
      return;
    }
    throw new Error(problem.error || `Lia voice unavailable (${response.status})`);
  }
  if (!['audio/wav', 'audio/mpeg'].some(type => response.headers.get('content-type')?.includes(type))) throw new Error('Invalid audio response');
  const url = URL.createObjectURL(await response.blob());
  if (request !== voiceRequest) { URL.revokeObjectURL(url); return; }
  rvcAudio = new Audio(url);
  connectLipSync(rvcAudio);
  rvcAudio.controls = false;
  rvcAudio.hidden = true;
  rvcAudio.setAttribute('aria-label', 'Lia RVC voice');
  $('#chatForm').after(rvcAudio);
  const action = $('#audioAction');
  action.hidden = !voiceReplies;
  setButtonIcon(action, 'play', 'Play voice');
  rvcAudio.onplaying = () => { showCaption(text); setExpression(emotion); window.liaSpeaking = true; status.textContent = 'Lia speaking'; setButtonIcon(action, 'pause', 'Pause voice'); onPlaying?.(); };
  rvcAudio.onpause = rvcAudio.onended = () => { hideCaption(); window.liaSpeaking = false; status.textContent = 'quietly present'; setButtonIcon(action, 'play', 'Play voice'); };
  rvcAudio.onerror = () => { window.liaSpeaking = false; status.textContent = 'Unable to play RVC audio'; };
  if (waitForEnd) {
    const audio = rvcAudio;
    await new Promise((resolve, reject) => {
      const cleanup = () => { audio.removeEventListener('ended', ended); audio.removeEventListener('error', failed); audio.removeEventListener('pause', paused); signal?.removeEventListener('abort', aborted); };
      const ended = () => { cleanup(); resolve(); };
      const failed = () => { cleanup(); reject(new Error('Unable to play Curren audio. Check your audio output and try Test voice.')); };
      const paused = () => { if (!audio.ended) { cleanup(); reject(new Error('Voice playback paused. Press Play to replay, or restart live conversation.')); } };
      const aborted = () => { cleanup(); audio.pause(); window.liaSpeaking = false; reject(new DOMException('Voice stopped', 'AbortError')); };
      audio.addEventListener('ended', ended); audio.addEventListener('error', failed); audio.addEventListener('pause', paused);
      signal?.addEventListener('abort', aborted, {once:true});
      if (signal?.aborted) { aborted(); return; }
      audio.play().catch(() => { cleanup(); reject(new Error('Curren voice is ready. Press Play to allow audio, then restart live conversation.')); });
    });
  } else {
    try { if (voiceReplies) await rvcAudio.play(); }
    catch { status.textContent = 'Lia voice ready - press Play'; }
  }
  } catch (error) { if (request === voiceRequest) status.textContent = error.message; if (waitForEnd) throw error; console.error('RVC', error); }
}

$('#testVoice').onclick = async () => {
  if (window.liaLive?.active) window.liaLive.stop();
  const code = replyLanguage === 'auto' ? 'id' : replyLanguage;
  replyDelivery = { emotion: 'happy', language: code };
  $('#testVoice').disabled = true;
  $('#voiceTestStatus').textContent = 'Preparing voice...';
  currentSpeech?.abort();
  try { await speakRvc(languageOptions[code]?.sample || 'Hello, I am Lia. It is good to see you.'); }
  finally { $('#testVoice').disabled = false; if (!voiceNeedsSettings) $('#voiceTestStatus').textContent = $('#moodText').textContent; }
};
$('#voiceSelect').replaceChildren(new Option('Curren multilingual · online', 'amiya-online'), new Option('Curren · offline', 'amiya'), new Option('Natural · offline', 'natural'), new Option('Natural multilingual · Microsoft online', 'online'));
if (!['amiya', 'amiya-online', 'natural', 'online'].includes(voiceMode)) voiceMode = 'amiya-online';
$('#voiceSelect').value = voiceMode;
function updateVoiceNotice() {
  document.querySelector('#settingsView .voice-note').textContent = voiceMode === 'amiya-online'
    ? 'Microsoft receives spoken text; Curren voice conversion stays on this computer. Internet required.'
    : voiceMode === 'online'
    ? 'Online speech sends spoken text to Microsoft. Internet required.'
    : 'Speech stays on this computer. Available offline: English, Indonesian, Spanish, French.';
  document.querySelector('.rail-foot span:last-child').textContent = ['online', 'amiya-online'].includes(voiceMode) ? 'Online voice' : 'Fully offline';
}
updateVoiceNotice();
$('#voiceSelect').onchange = () => { ++voiceRequest; currentSpeech?.abort(); rvcAudio?.pause(); voiceMode = $('#voiceSelect').value; localStorage.setItem('lia-voice-mode', voiceMode); updateVoiceNotice(); };
$('#languageSelect').onchange = () => { replyLanguage = $('#languageSelect').value; localStorage.setItem('lia-reply-language', replyLanguage); };
async function loadVoiceLanguages() {
  try {
    const response = await fetch('/api/voice/languages');
    if (!response.ok) throw new Error('Restart Lia to load offline language settings.');
    languageOptions = await response.json();
    $('#languageSelect').replaceChildren(new Option('Auto · follow conversation', 'auto'), ...Object.entries(languageOptions).map(([code, value]) => new Option(value.label, code)));
    if (replyLanguage !== 'auto' && !languageOptions[replyLanguage]) replyLanguage = 'auto';
    $('#languageSelect').value = replyLanguage;
  } catch (error) { $('#voiceTestStatus').textContent = error.message; }
}
loadVoiceLanguages();
$('#speakToggle').addEventListener('change', () => {
  if (!voiceReplies) { ++voiceRequest; window.liaSpeaking = false; }
});
setButtonIcon($('#voiceBtn'), 'mic', 'Microphone');
setButtonIcon(document.querySelector('.send-btn'), 'arrow-up', 'Send message');
setButtonIcon($('#clearBtn'), 'trash-2', 'Clear conversation');
document.querySelectorAll('.nav-item').forEach((button) => {
  const label = button.querySelector('span').textContent;
  const icon = {chat:'messages-square', memory:'notebook', settings:'settings-2'}[button.dataset.view];
  button.innerHTML = `<i data-lucide="${icon}"></i><span>${label}</span>`;
  button.title = label;
  button.setAttribute('aria-label', label);
});
window.lucide?.createIcons();
$('#audioAction').onclick = async () => {
  if (voiceNeedsSettings) {
    document.querySelector('[data-view="settings"]').click();
    $('#voiceSelect').focus();
    return;
  }
  await audioContext?.resume();
  if (!rvcAudio) return;
  if (!rvcAudio.paused) { rvcAudio.pause(); return; }
  try { await rvcAudio.play(); } catch { $('#moodText').textContent = 'Unable to play voice'; }
};


// Prepare only the selected voice engine in the background.
const warmVoice = () => fetch('/api/voice/warmup?mode=' + encodeURIComponent(voiceMode) + '&language=' + encodeURIComponent(replyLanguage), {method:'POST'}).catch(() => {});
warmVoice();
$('#voiceSelect').addEventListener('change', warmVoice);

// Live subtitles on the stage while Lia speaks.
let captionTimer;
function showCaption(text) {
  const caption = document.getElementById('liaCaption');
  if (!caption) return;
  clearTimeout(captionTimer);
  caption.textContent = String(text).replace(/[*_`#]+/g, '').slice(0, 220);
  caption.classList.add('on');
}
function hideCaption() { captionTimer = setTimeout(() => document.getElementById('liaCaption')?.classList.remove('on'), 400); }
