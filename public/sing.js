// Lia sings covers: pick a song, she re-sings its vocals in her own voice, then performs it with lip sync.
(() => {
  const nav = document.createElement('button');
  nav.className = 'nav-item'; nav.dataset.view = 'sing'; nav.title = 'Sing';
  nav.innerHTML = '<i data-lucide="mic-vocal"></i><span>Sing</span>';
  document.querySelector('.rail nav').append(nav);
  const view = document.createElement('section');
  view.id = 'singView'; view.className = 'view';
  view.innerHTML = `
    <div class="section-heading"><div><span class="eyebrow">LIA SINGS</span><h2>Covers</h2></div></div>
    <div class="osu-toolbar">
      <button id="singPick" type="button"><i data-lucide="music"></i>Choose a song…</button>
      <input id="singFile" type="file" accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a,.opus" hidden>
      <label title="Auto moves her by whole octaves so she stays in key with the music">Pitch <select id="singPitch">
        <option value="auto">Auto (her natural range)</option><option value="12">Octave up (male singer)</option><option value="24">Two octaves up (deep male singer)</option><option value="0">Same as singer</option><option value="-12">Octave down</option></select></label>
      <button id="singStop" type="button" hidden><i data-lucide="square"></i>Stop singing</button>
    </div>
    <p class="osu-safety"><span>Everything runs on this computer: the song is split into vocals and music, and the vocals are re-sung in Lia's voice. A 4-minute song takes a few minutes. Keep covers for yourself: posting them can break the song's copyright.</span></p>
    <p id="singStatus" role="status"></p>
    <h3>Her covers</h3>
    <ol id="singList"></ol>`;
  document.querySelector('main').append(view);
  const el = id => document.getElementById(id);
  el('singPitch').value = localStorage.getItem('lia-sing-pitch') || 'auto';
  el('singPitch').onchange = () => localStorage.setItem('lia-sing-pitch', el('singPitch').value);
  nav.onclick = () => {
    document.querySelectorAll('.nav-item').forEach(item => item.classList.toggle('active', item === nav));
    document.querySelectorAll('.view').forEach(item => item.classList.toggle('active-view', item === view));
    refresh();
  };
  window.lucide?.createIcons();
  const status = text => { el('singStatus').textContent = text; };
  let poll, playing;

  async function refresh() {
    const data = await fetch('/api/sing/list').then(r => r.json()).catch(() => ({covers: []}));
    const job = data.job;
    if (job && !job.done) { status(`Learning “${job.song}”: ${job.step}…`); clearTimeout(poll); poll = setTimeout(refresh, 2000); }
    else if (job?.error) status(job.error);
    else if (job?.done && poll) { status(`“${job.song}” is ready.`); poll = undefined; perform(data.covers.find(c => c.id === job.id)); }
    el('singList').replaceChildren(...data.covers.map(cover => {
      const item = document.createElement('li');
      const play = document.createElement('button'); play.className = 'text-btn'; play.textContent = 'Sing it';
      play.onclick = () => perform(cover);
      const remove = document.createElement('button'); remove.className = 'text-btn'; remove.textContent = 'Delete';
      remove.onclick = async () => { await fetch('/api/sing/delete/' + encodeURIComponent(cover.id), {method: 'POST'}); refresh(); };
      const redo = document.createElement('button'); redo.className = 'text-btn'; redo.textContent = 'Re-sing';
      redo.title = 'Sing it again with the Pitch chosen above'; redo.hidden = !cover.redo;
      redo.onclick = async () => {
        const response = await fetch(`/api/sing/remake/${encodeURIComponent(cover.id)}?pitch=${el('singPitch').value}`, {method: 'POST'});
        const data = await response.json().catch(() => ({}));
        if (!response.ok) return status(data.error || 'Could not re-sing it.');
        stop(); poll = setTimeout(refresh, 500);
      };
      const pitch = cover.pitch ? ` (${{24: 'two octaves up', 12: 'octave up', '-12': 'octave down'}[cover.pitch] || cover.pitch})` : '';
      item.append(cover.song.replace(/\.[^.]+$/, '') + pitch + ' ', play, redo, remove);
      return item;
    }));
  }

  // The mix goes to the speakers; her separate vocal track (silent) drives the mouth.
  function perform(cover) {
    if (!cover) return;
    stop();
    const base = '/api/sing/file/' + encodeURIComponent(cover.id);
    const song = new Audio(base + '/cover.wav'), vocals = new Audio(base + '/vocals.wav');
    const context = new AudioContext(), analyser = context.createAnalyser(), silent = context.createGain();
    analyser.fftSize = 256; silent.gain.value = 0;
    context.createMediaElementSource(vocals).connect(analyser); analyser.connect(silent); silent.connect(context.destination);
    const samples = new Uint8Array(analyser.fftSize), spectrum = new Uint8Array(analyser.frequencyBinCount);
    const before = {level: window.liaMouthLevel, form: window.liaMouthForm};
    window.liaMouthLevel = () => {
      if (song.paused) return 0;
      analyser.getByteTimeDomainData(samples);
      return Math.min(1, Math.sqrt(samples.reduce((s, v) => s + ((v - 128) / 128) ** 2, 0) / samples.length) * 5);
    };
    window.liaMouthForm = () => {
      if (song.paused) return 0;
      analyser.getByteFrequencyData(spectrum);
      const hz = context.sampleRate / analyser.fftSize; let low = 0, high = 0;
      for (let i = 1; i < spectrum.length; i++) { const f = i * hz; if (f >= 200 && f < 900) low += spectrum[i]; else if (f >= 1500 && f < 3500) high += spectrum[i]; }
      return low + high < 200 ? 0 : Math.max(-1, Math.min(1, (high / (low + high) - 0.35) * 3));
    };
    const keep = setInterval(() => { if (Math.abs(vocals.currentTime - song.currentTime) > 0.08) vocals.currentTime = song.currentTime; }, 1000);
    playing = () => {
      clearInterval(keep); song.pause(); vocals.pause(); context.close();
      window.liaMouthLevel = before.level || (() => 0); window.liaMouthForm = before.form || (() => 0);
      window.liaSpeaking = false; el('singStop').hidden = true; playing = undefined;
    };
    song.onended = () => { playing?.(); status('That was fun! Want another one?'); };
    window.liaSpeaking = true; el('singStop').hidden = false;
    status(`Lia is singing “${cover.song.replace(/\.[^.]+$/, '')}” ♪`);
    const mood = document.getElementById('moodText'); if (mood) mood.textContent = 'singing ♪';
    Promise.all([song.play(), vocals.play()]).catch(error => { playing?.(); status('Could not play: ' + error.message); });
  }
  function stop() { playing?.(); }
  el('singStop').onclick = () => { stop(); status('Stopped.'); };

  el('singPick').onclick = () => el('singFile').click();
  el('singFile').onchange = async () => {
    const file = el('singFile').files[0]; el('singFile').value = '';
    if (!file) return;
    status(`Sending “${file.name}” to her…`);
    const response = await fetch(`/api/sing/make?name=${encodeURIComponent(file.name)}&pitch=${el('singPitch').value}`, {method: 'POST', body: file});
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return status(data.error || 'Could not start the cover.');
    poll = setTimeout(refresh, 500);
  };
  window.liaSing = {perform, stop, refresh};
})();
