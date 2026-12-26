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
      <label title="On: she eases the song's highest and deepest notes into her own voice (no squeaky highs or forced deep voice), a little auto-tune-like on very wide songs. Off: she follows the song's range exactly."><input id="singComfort" type="checkbox"> Keep her in her comfortable range</label>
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
  el('singComfort').checked = localStorage.getItem('lia-sing-comfort') !== '0';
  el('singComfort').onchange = () => localStorage.setItem('lia-sing-comfort', el('singComfort').checked ? '1' : '0');
  const comfort = () => el('singComfort').checked ? '1' : '0';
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
        const response = await fetch(`/api/sing/remake/${encodeURIComponent(cover.id)}?pitch=${el('singPitch').value}&comfort=${comfort()}`, {method: 'POST'});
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
  // Mouth track: loudness + brightness of her own vocals every 20 ms, read once before
  // she sings, then followed by the song's clock (no live analyser that can stall).
  async function mouthTrack(url) {
    const data = await fetch(url).then(r => r.arrayBuffer());
    const context = new OfflineAudioContext(1, 1, 44100);
    const audio = (await context.decodeAudioData(data)).getChannelData(0);
    const step = Math.round(context.sampleRate * 0.02), frames = Math.floor(audio.length / step);
    const level = new Float32Array(frames), form = new Float32Array(frames);
    let peak = 1e-6;
    for (let f = 0; f < frames; f++) {
      let energy = 0, crossings = 0;
      for (let i = f * step, end = i + step; i < end; i++) { energy += audio[i] * audio[i]; if (i && (audio[i] >= 0) !== (audio[i - 1] >= 0)) crossings++; }
      level[f] = Math.sqrt(energy / step); peak = Math.max(peak, level[f]);
      form[f] = crossings / step;               // bright vowels (i, e) cross zero more often than o, u
    }
    for (let f = 0; f < frames; f++) {
      const open = level[f] / (peak * 0.8);
      level[f] = open < 0.08 ? 0 : Math.min(1, Math.pow(open, 1.3) * 1.2);
      form[f] = Math.max(-1, Math.min(1, (form[f] - 0.04) * 25));
    }
    return {level, form};
  }

  async function perform(cover, startAt = 0) {
    if (!cover) return;
    stop();
    const base = '/api/sing/file/' + encodeURIComponent(cover.id);
    status('Warming up her voice…');
    let mouth;
    try { mouth = await mouthTrack(base + '/vocals.wav'); } catch { mouth = {level: new Float32Array(1), form: new Float32Array(1)}; }
    const song = new Audio(base + '/cover.wav');
    if (startAt) song.currentTime = startAt;
    const at = track => { const f = Math.floor(song.currentTime / 0.02); return f < track.length ? track[f] : 0; };
    const before = {level: window.liaMouthLevel, form: window.liaMouthForm};
    let smooth = 0;
    const sing = () => {                       // keep her in "speaking" pose while the song plays
      if (!song.paused) window.liaSpeaking = true;
      window.liaMouthLevel = () => song.paused ? 0 : (smooth += (at(mouth.level) - smooth) * 0.5);
      window.liaMouthForm = () => song.paused ? 0 : at(mouth.form);
    };
    const keep = setInterval(sing, 250);
    playing = () => {
      clearInterval(keep); song.pause();
      window.liaMouthLevel = before.level || (() => 0); window.liaMouthForm = before.form || (() => 0);
      window.liaSpeaking = false; el('singStop').hidden = true; playing = undefined;
    };
    song.onended = () => { playing?.(); status('That was fun! Want another one?'); };
    el('singStop').hidden = false;
    status(`Lia is singing “${cover.song.replace(/\.[^.]+$/, '')}” ♪`);
    const mood = document.getElementById('moodText'); if (mood) mood.textContent = 'singing ♪';
    song.play().then(sing).catch(error => { playing?.(); status('Could not play: ' + error.message + ' — press Sing it.'); });
  }
  function stop() { playing?.(); }
  el('singStop').onclick = () => { stop(); status('Stopped.'); };

  el('singPick').onclick = () => el('singFile').click();
  el('singFile').onchange = async () => {
    const file = el('singFile').files[0]; el('singFile').value = '';
    if (!file) return;
    status(`Sending “${file.name}” to her…`);
    const response = await fetch(`/api/sing/make?name=${encodeURIComponent(file.name)}&pitch=${el('singPitch').value}&comfort=${comfort()}`, {method: 'POST', body: file});
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return status(data.error || 'Could not start the cover.');
    poll = setTimeout(refresh, 500);
  };
  window.liaSing = {perform, stop, refresh};
})();
