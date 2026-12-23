// Drop-in replacement for the browser SpeechRecognition API, backed by local Whisper.
// Records with echo cancellation, detects the end of speech by volume, then transcribes on this PC.
(() => {
  class LiaWhisperRecognition {
    constructor() { this.lang = ''; this.interimResults = false; this.continuous = false; this.state = 'idle'; }
    async start() {
      if (this.state !== 'idle') throw new Error('Already started');
      this.state = 'starting';
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true, noiseSuppression:true, autoGainControl:true}});
      } catch (error) {
        this.state = 'idle';
        this.onerror?.({error: error.name === 'NotAllowedError' ? 'not-allowed' : 'audio-capture'}); this.onend?.(); return;
      }
      if (this.state === 'aborted') return this.cleanup();
      this.context = new AudioContext();
      const source = this.context.createMediaStreamSource(this.stream);
      const analyser = this.context.createAnalyser(); analyser.fftSize = 1024; source.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      this.chunks = [];
      this.recorder = new MediaRecorder(this.stream, MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? {mimeType:'audio/webm;codecs=opus'} : {});
      this.recorder.ondataavailable = event => { if (event.data.size) this.chunks.push(event.data); };
      this.recorder.onstop = () => this.finish();
      this.recorder.start(250);
      this.state = 'listening'; this.onstart?.();
      let noise = 0.01, voiced = 0, silence = 0, heard = false;
      const begin = performance.now(); let last = begin;
      const tick = () => {
        if (this.state !== 'listening') return;
        const now = performance.now(), dt = now - last; last = now;
        analyser.getFloatTimeDomainData(samples);
        const rms = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
        const threshold = Math.max(0.015, noise * 3);
        if (rms > threshold) { voiced += dt; silence = 0; if (voiced > 250 && !heard) { heard = true; this.onspeechstart?.(); } }
        else { silence += dt; if (!heard) { voiced = Math.max(0, voiced - dt); noise = noise * 0.95 + rms * 0.05; } }
        if (heard && silence > 750) return this.stop();
        if (!heard && now - begin > 8000) { this.noSpeech = true; return this.stop(); }
        if (now - begin > 30000) return this.stop();
        this.frame = requestAnimationFrame(tick);
      };
      // rAF pauses in background tabs; a timer keeps VAD running there.
      this.frame = requestAnimationFrame(tick);
      this.backup = setInterval(() => { if (document.hidden) tick(); }, 100);
    }
    stop() { if (this.state === 'listening') { this.state = 'stopping'; this.recorder?.state === 'recording' ? this.recorder.stop() : this.finish(); } }
    abort() { const was = this.state; this.state = 'aborted'; this.cleanup(); if (was === 'listening' || was === 'stopping') this.onend?.(); }
    cleanup() {
      cancelAnimationFrame(this.frame); clearInterval(this.backup);
      if (this.recorder?.state === 'recording') { this.recorder.onstop = null; this.recorder.stop(); }
      this.stream?.getTracks().forEach(track => track.stop()); this.context?.close().catch(() => {});
    }
    async finish() {
      if (this.state === 'aborted') return;
      this.cleanup();
      if (this.noSpeech) { this.state = 'idle'; this.onerror?.({error:'no-speech'}); this.onend?.(); return; }
      const blob = new Blob(this.chunks, {type:'audio/webm'});
      try {
        const language = (this.lang || '').split('-')[0].toLowerCase();
        const response = await fetch('/api/transcribe' + (language ? `?language=${language}` : ''), {method:'POST', body:blob});
        const data = await response.json();
        if (this.state === 'aborted') return;
        if (!response.ok) throw new Error(data.error || 'Transcription failed');
        if (data.text?.trim()) {
          const alternative = [{transcript:data.text.trim(), confidence:1}]; alternative.isFinal = true;
          this.onresult?.({results:[alternative], resultIndex:0});
        } else this.onerror?.({error:'no-speech'});
      } catch (error) {
        if (this.state !== 'aborted') { console.error('Whisper', error); this.onerror?.({error:'network', message:error.message}); }
      }
      if (this.state !== 'aborted') { this.state = 'idle'; this.onend?.(); }
    }
  }
  window.LiaWhisperRecognition = LiaWhisperRecognition;
  // Load the model in the background when selected, so the first phrase is not slow.
  const select = document.getElementById('sttSelect');
  const warm = () => { if (select.value === 'whisper') fetch('/api/transcribe/warmup', {method:'POST'}).catch(() => {}); };
  select.addEventListener('change', warm); warm();
})();
