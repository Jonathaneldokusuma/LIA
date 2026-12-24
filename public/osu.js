// Lia plays osu! (offline / unranked): controls, live events, spoken reactions.
(() => {
  // Own sidebar page, like Arknights.
  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/osu.css'; document.head.append(css);
  const nav = document.createElement('button');
  nav.className = 'nav-item'; nav.dataset.view = 'osu'; nav.title = 'osu!';
  nav.innerHTML = '<i data-lucide="mouse-pointer-click"></i><span>osu!</span>';
  document.querySelector('.rail nav').append(nav);
  const view = document.createElement('section');
  view.id = 'osuView'; view.className = 'view';
  view.innerHTML = `
    <div class="section-heading"><div><span class="eyebrow">LIA PLAYS</span><h2>osu!</h2></div></div>
    <div class="osu-toolbar">
      <button id="osuPlay" type="button"><i data-lucide="play"></i>Let Lia play</button>
      <button id="osuStop" type="button" hidden><i data-lucide="square"></i>Stop (F10)</button>
      <label>Skill <select id="osuSkill"><option value="beginner">Beginner</option><option value="casual">Casual</option><option value="good">Good</option><option value="pro">Pro</option><option value="perfect">Perfect challenge</option></select></label>
      <button id="osuCalibrate" type="button" title="Moves the cursor to the playfield corners"><i data-lucide="crosshair"></i>Calibrate aim</button>
      <label title="She hums along in music breaks (needs Voice replies on)"><input type="checkbox" id="osuSing"> Hum in breaks</label>
    </div>
    <label class="osu-safety"><input type="checkbox" id="osuOffline"><span><strong>Offline / no score submission.</strong> osu! bans accounts that submit bot scores. Sign out of osu! (or stay offline) before letting Lia play.</span></label>
    <p id="osuStatus" role="status"></p>
    <h3>Now playing</h3>
    <p id="osuMap">—</p>
    <div class="osu-grid">
      <div class="osu-stat"><small>Accuracy</small><strong id="osuAcc">–</strong></div>
      <div class="osu-stat"><small>Combo</small><strong id="osuCombo">–</strong></div>
      <div class="osu-stat"><small>Misses</small><strong id="osuMisses">–</strong></div>
      <div class="osu-stat"><small>Mods</small><strong id="osuMods">–</strong></div>
    </div>
    <h3>Setup</h3>
    <ul class="osu-checks" id="osuChecks"><li>Checking…</li></ul>
    <h3>Lia's reactions</h3>
    <ol id="osuLog"></ol>`;
  document.querySelector('main').append(view);
  nav.onclick = () => {
    document.querySelectorAll('.nav-item').forEach(item => item.classList.toggle('active', item === nav));
    document.querySelectorAll('.view').forEach(item => item.classList.toggle('active-view', item === view));
    refresh();
  };
  window.lucide?.createIcons();
  const el = id => document.getElementById(id);
  const status = text => { el('osuStatus').textContent = text; };
  let lastEvent = 0, poll, lastComment = 0, speaking = Promise.resolve();
  el('osuSkill').value = localStorage.getItem('lia-osu-skill') || 'casual';
  el('osuSkill').onchange = () => localStorage.setItem('lia-osu-skill', el('osuSkill').value);
  el('osuSing').checked = localStorage.getItem('lia-osu-sing') !== 'false';
  el('osuSing').onchange = () => localStorage.setItem('lia-osu-sing', el('osuSing').checked);
  el('osuOffline').checked = localStorage.getItem('lia-osu-offline') === 'true';
  el('osuOffline').onchange = () => localStorage.setItem('lia-osu-offline', el('osuOffline').checked);

  async function api(route, body) {
    const response = await fetch('/api/osu' + route, body ? {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body)} : {});
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `osu! helper error ${response.status}`);
    return data;
  }

  // Music break: she hums along. Her voice is text-to-speech, so it is rhythm, not the real
  // melody or lyrics: a few syllables, about one per beat, sized to the length of the break.
  function humAlong(event) {
    if (!voiceReplies || chatPending || localStorage.getItem('lia-osu-sing') === 'false') return;
    const beats = Math.max(4, Math.min(8, Math.floor((event.ms || 3000) / (60000 / (event.bpm || 120)) * 0.6)));
    const sets = [['la', 'la', 'la~'], ['na', 'na', 'na~'], ['da', 'da', 'dum~'], ['mm', 'hmm', 'hmm~'], ['doo', 'doo', 'doo~'], ['ta', 'ra', 'ra~']];
    const pick = () => sets[Math.floor(Math.random() * sets.length)];
    const words = [];
    while (words.length < beats) words.push(...pick());
    const line = words.slice(0, beats).join(' ').replace(/([^~])$/, '$1~') + (Math.random() < 0.4 ? ' ♪' : '');
    const item = document.createElement('li'); item.textContent = '♪ ' + line; el('osuLog').prepend(item);
    speaking = speaking.then(() => {
      replyDelivery = {emotion: 'happy', language: 'en'};
      return speakRvc(line.replace(' ♪', ''));
    }).catch(() => {});
  }

  async function react(event) {
    if (event.type === 'break') return humAlong(event);
    const important = ['start', 'result', 'quit', 'error', 'armed'].includes(event.type);
    if (!important && Date.now() - lastComment < 8000) return;      // don't chatter on every miss
    lastComment = Date.now();
    try {
      const language = replyLanguage === 'auto' ? (replyDelivery.language || 'auto') : replyLanguage;
      const {text} = await api('/comment', {...event, language});
      if (!text) return;
      addMessage('lia', text);
      const item = document.createElement('li'); item.textContent = text; el('osuLog').prepend(item);
      if (voiceReplies && !chatPending) {
        speaking = speaking.then(() => {
          replyDelivery = {emotion: event.type === 'miss' ? 'surprised' : event.type === 'result' && event.misses === 0 ? 'happy' : 'curious', language};
          return speakRvc(text);
        }).catch(() => {});
      }
    } catch {}
  }

  async function pollEvents() {
    try {
      const events = await api('/events?since=' + lastEvent);
      for (const event of events) {
        lastEvent = Math.max(lastEvent, event.id);
        if (event.type === 'error') status(event.message);
        if (event.type === 'start') status(`Playing: ${event.title} [${event.version}] — press F10 to stop`);
        if (event.type === 'miss') status(`Combo broken! ${event.misses} misses · ${Number(event.accuracy).toFixed(1)}%`);
        if (event.type === 'result') status(`Finished: ${Number(event.accuracy).toFixed(2)}% · ${event.misses} misses · ${event.maxCombo}x`);
        react(event);
      }
      const now = await api('/status');
      el('osuPlay').hidden = now.active; el('osuStop').hidden = !now.active;
      if (!now.active) { clearInterval(poll); poll = undefined; }
    } catch (error) { status(error.message); }
  }

  async function start() {
    if (!el('osuOffline').checked) {
      status('Tick "offline / no score submission" first: bots on online scores get osu! accounts banned.');
      nav.click(); el('osuOffline').focus(); return;
    }
    status('Starting osu! helper…');
    try {
      const before = await api('/status');
      if (!before.connected) { status(before.error || 'Start tosu first, then osu!.'); return; }
      if (!before.window) { status(before.minimized ? 'osu! is minimized — restore its window first.' : 'Open osu! first.'); return; }
      const result = await api('/play', {offline_confirmed:true, skill:el('osuSkill').value, keep:true});
      status(result.message);
      el('osuPlay').hidden = true; el('osuStop').hidden = false;
      const events = await api('/events?since=0'); lastEvent = events.at(-1)?.id || 0;
      react({type:'armed', skill:el('osuSkill').value});
      poll ||= setInterval(pollEvents, 1000);
    } catch (error) { status(error.message); }
  }
  async function stop() {
    try { await api('/stop', {}); } catch {}
    status('Lia stopped playing.'); el('osuPlay').hidden = false; el('osuStop').hidden = true;
  }
  const check = (ok, text) => `<li><span class="${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✗'}</span><span>${text}</span></li>`;
  async function refresh() {
    try {
      const s = await api('/status');
      el('osuChecks').innerHTML = [
        check(s.window, s.window ? 'osu! is open' : s.minimized ? 'osu! is minimized — restore its window' : 'Open osu! (stable or lazer)'),
        check(s.connected, s.connected ? 'tosu connected (song timing)' : 'Start tosu — Lia reads the song time from it'),
        check(el('osuOffline').checked, 'Offline / no score submission confirmed')
      ].join('');
      el('osuMap').textContent = s.playing || s.active ? (s.map.trim() === '-  []' ? '—' : s.map) : '—';
      el('osuAcc').textContent = s.playing ? Number(s.accuracy).toFixed(2) + '%' : '–';
      el('osuCombo').textContent = s.playing ? s.combo + 'x' : '–';
      el('osuMisses').textContent = s.playing ? s.misses : '–';
      el('osuMods').textContent = s.mods || 'NM';
      if (s.playing) el('osuMap').textContent += `  ·  timing: ${s.clock}, learned timing ${s.syncOffset > 0 ? '+' : ''}${s.syncOffset} ms, streams ${s.streamOffset > 0 ? '+' : ''}${s.streamOffset ?? 0} ms`;
      el('osuPlay').hidden = s.active; el('osuStop').hidden = !s.active;
    } catch (error) { el('osuChecks').innerHTML = check(false, error.message); }
  }
  setInterval(() => { if (view.classList.contains('active-view')) refresh(); }, 1000);
  el('osuOffline').addEventListener('change', refresh);
  el('osuPlay').onclick = start;
  el('osuStop').onclick = stop;
  el('osuCalibrate').onclick = async () => {
    status('Watch the cursor: it should touch the 4 corners of the playfield, then the centre.');
    try { await api('/calibrate', {}); status('Calibration done. If it was off, tell me and I will adjust the offset.'); }
    catch (error) { status(error.message); }
  };
  // Chat commands: "play osu", "main osu", "stop osu".
  window.addEventListener('lia-reply', ({detail}) => {
    if (/\b(stop|berhenti|udahan)\b.*\bosu\b|\bosu\b.*\b(stop|berhenti)\b/i.test(detail.user)) stop();
    else if (/\b(play|main(in|kan)?|ayo)\b.*\bosu\b/i.test(detail.user)) start();
  });
})();
