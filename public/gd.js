// Lia plays Geometry Dash: her own sidebar page, live attempts, spoken reactions.
(() => {
  const nav = document.createElement('button');
  nav.className = 'nav-item'; nav.dataset.view = 'gd'; nav.title = 'Geometry Dash';
  nav.innerHTML = '<i data-lucide="square-play"></i><span>Dash</span>';
  document.querySelector('.rail nav').append(nav);
  const view = document.createElement('section');
  view.id = 'gdView'; view.className = 'view';
  view.innerHTML = `
    <div class="section-heading"><div><span class="eyebrow">LIA PLAYS</span><h2>Geometry Dash</h2></div></div>
    <div class="osu-toolbar">
      <label>Level <input id="gdLevel" type="text" maxlength="80" placeholder="optional — she recognises it"></label>
      <label title="If she presses but nothing happens in the game, try the other one">Jump with <select id="gdJump"><option value="space">Space</option><option value="click">Mouse click</option></select></label>
      <button id="gdPlay" type="button"><i data-lucide="play"></i>Let Lia practise</button>
      <button id="gdStop" type="button" hidden><i data-lucide="square"></i>Stop (F10)</button>
    </div>
    <p class="osu-safety"><span>Open the level yourself in <strong>normal mode</strong>, windowed or borderless, and keep Geometry Dash in front. She learns from every death and remembers each level. Stuck on a hard part? Press jump yourself during her attempt: she hands you control and copies what you do. She recognises the level by its name if you type one, or by how it starts if you don't. Don't use her runs for leaderboards or verifying levels.</span></p>
    <p id="gdStatus" role="status"></p>
    <p id="gdEyes" class="gd-eyes"></p>
    <div class="osu-grid">
      <div class="osu-stat"><small>Attempt</small><strong id="gdAttempt">–</strong></div>
      <div class="osu-stat"><small>Last death</small><strong id="gdDied">–</strong></div>
      <div class="osu-stat"><small>Best</small><strong id="gdBest">–</strong></div>
    </div>
    <h3>Lia's reactions</h3>
    <ol id="gdLog"></ol>`;
  document.querySelector('main').append(view);
  const el = id => document.getElementById(id);
  el('gdLevel').value = localStorage.getItem('lia-gd-level') || '';
  el('gdJump').value = localStorage.getItem('lia-gd-jump') || 'space';
  el('gdJump').onchange = () => localStorage.setItem('lia-gd-jump', el('gdJump').value);
  nav.onclick = () => {
    document.querySelectorAll('.nav-item').forEach(item => item.classList.toggle('active', item === nav));
    document.querySelectorAll('.view').forEach(item => item.classList.toggle('active-view', item === view));
    refresh();
  };
  window.lucide?.createIcons();

  const said = [];
  let lastEvent = 0, poll, lastComment = 0, deathsSinceComment = 0, speaking = Promise.resolve();
  const status = text => { el('gdStatus').textContent = text; };

  async function api(route, body) {
    const response = await fetch('/api/gd' + route, body ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)} : {});
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Geometry Dash helper error ${response.status}`);
    return data;
  }

  async function react(event) {
    // Chatty, like a streamer: every new best and near miss, every couple of deaths, and now and
    // then while she's alive. Never faster than her voice can keep up with.
    if (event.type === 'look') return;
    const quiet = Date.now() - lastComment;
    if (event.type === 'attempt') {
      deathsSinceComment++;
      if (!event.improved && !event.close && (deathsSinceComment < 2 || quiet < 6000)) return;
    }
    if (event.type === 'progress' && quiet < 9000) return;
    if (event.type === 'mode' && (quiet < 6000 || event.mode === 'cube')) return;
    event = {...event, streak: deathsSinceComment};
    deathsSinceComment = 0; lastComment = Date.now();
    try {
      const language = replyLanguage === 'auto' ? (replyDelivery.language || 'auto') : replyLanguage;
      const {text} = await api('/comment', {...event, language, recent: said.slice(-6)});
      if (!text) return;
      said.push(text);
      addMessage('lia', text);
      const item = document.createElement('li'); item.textContent = text; el('gdLog').prepend(item);
      if (voiceReplies && !chatPending) {
        speaking = speaking.then(() => {
          replyDelivery = {emotion: event.improved ? 'happy' : event.type === 'attempt' ? 'surprised' : 'curious', language};
          return speakRvc(text);
        }).catch(() => {});
      }
    } catch {}
  }

  async function pollEvents() {
    try {
      for (const event of await api('/events?since=' + lastEvent)) {
        lastEvent = Math.max(lastEvent, event.id);
        if (event.type === 'ready') { status(event.level ? `Practising ${event.level}. Open it in Geometry Dash — F10 stops her.` : 'Open any level in Geometry Dash, she will recognise it. F10 stops her.'); el('gdBest').textContent = event.best + ' s'; }
        if (event.type === 'level') { status((event.known ? 'She remembers this level: ' : 'New level, saved as: ') + event.level); el('gdBest').textContent = event.best + ' s'; el('gdAttempt').textContent = event.attempts || '–'; }
        if (event.type === 'attempt') {
          el('gdAttempt').textContent = event.attempt;
          el('gdDied').textContent = event.died + ' s';
          el('gdBest').textContent = event.best + ' s';
          if (event.improved) status(`New best: ${event.best} s on attempt ${event.attempt}!`);
        }
        if (event.type === 'stopped') status(`Stopped. Best ${event.best} s after ${event.attempts} attempts.`);
        if (event.type === 'error') status(event.message);
        if (event.type === 'mode') status(`Mode: ${event.mode}`);
        if (event.type === 'shown') status(`Learned from you: ${event.presses} presses, up to ${event.died} s. Your run is her new best if it went further.`);
        if (event.type === 'win') status(`She beat it after ${event.attempts} attempts!`);
        if (event.type === 'ready' && event.bridge) el('gdEyes').textContent = 'Connected to the Lia Bridge mod: exact deaths and modes.';
        if (event.type === 'look' && !event.bridge) el('gdEyes').textContent = event.bright < 8
          ? 'She sees a black screen: switch Geometry Dash to windowed or borderless.'
          : `What she sees: brightness ${event.bright}, movement ${event.change}, ${event.playing ? `in an attempt (${event.t} s)` : 'waiting for a level to start'}`;
        react(event);
      }
      const now = await api('/status');
      el('gdPlay').hidden = now.active; el('gdStop').hidden = !now.active;
      if (!now.active) { clearInterval(poll); poll = undefined; el('gdEyes').textContent = ''; }
    } catch (error) { status(error.message); }
  }

  async function refresh() {
    try {
      const now = await api('/status');
      el('gdPlay').hidden = now.active; el('gdStop').hidden = !now.active;
      if (now.active && !poll) poll = setInterval(pollEvents, 700);
    } catch {}
  }

  el('gdPlay').onclick = async () => {
    const level = el('gdLevel').value.trim();
    localStorage.setItem('lia-gd-level', level);
    try {
      await api('/play', {level, jump: el('gdJump').value});
      status('Starting…');
      if (!poll) poll = setInterval(pollEvents, 700);
      refresh();
    } catch (error) { status(error.message); }
  };
  el('gdStop').onclick = async () => { try { await api('/stop', {}); status('Stopping…'); } catch (error) { status(error.message); } };
})();
