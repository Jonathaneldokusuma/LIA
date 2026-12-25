// Companion features: settings, system check, memory suggestions, reminders.
(() => {
  const el = id => document.getElementById(id);
  const setting = (id, key, fallback) => {
    const box = el(id);
    box.checked = (localStorage.getItem(key) ?? String(fallback)) === 'true';
    box.onchange = () => localStorage.setItem(key, box.checked);
    return () => box.checked;
  };
  window.liaSettings = {
    webSearch: setting('webSearch', 'lia-web-search', false),
    autoMemory: setting('autoMemory', 'lia-auto-memory', true),
    bargeIn: setting('bargeIn', 'lia-barge-in', true),
    get stt() { return el('sttSelect').value; }
  };
  el('sttSelect').value = localStorage.getItem('lia-stt') || 'browser';
  el('sttSelect').onchange = () => localStorage.setItem('lia-stt', el('sttSelect').value);

  // ---- System check ----
  const labels = {ollama:'Local AI (Ollama)', chatModel:'Chat model', embeddings:'Semantic memory', vision:'Image understanding',
    speechPython:'Speech engine', amiyaPython:'Curren voice engine', ffmpeg:'FFmpeg (online Curren voice)', whisper:'Local Whisper'};
  async function health() {
    const list = el('healthList');
    list.textContent = 'Checking…';
    try {
      const data = await (await fetch('/api/health')).json();
      list.replaceChildren(...Object.entries(data).map(([key, value]) => {
        const row = document.createElement('div');
        row.className = value.ok ? 'ok' : 'bad';
        row.textContent = `${value.ok ? '✓' : '✗'} ${labels[key] || key}${value.ok ? (value.model ? ` · ${value.model}` : '') : ` — ${value.error}`}`;
        return row;
      }));
      const broken = Object.entries(data).filter(([key, v]) => !v.ok && ['ollama', 'chatModel'].includes(key));
      if (broken.length) document.getElementById('moodText').textContent = 'Local AI not ready: see Settings → System check';
    } catch { list.textContent = 'Lia server is not responding.'; }
  }
  el('healthRefresh').onclick = health;
  health();

  // ---- Memory suggestions ----
  const toast = el('memoryToast');
  const pendingList = JSON.parse(localStorage.getItem('lia-memory-suggestions') || '[]');
  function saveSuggestions() { localStorage.setItem('lia-memory-suggestions', JSON.stringify(pendingList.slice(-20))); drawSuggestions(); }
  function drawSuggestions() {
    const box = el('memorySuggestions');
    box.hidden = !pendingList.length;
    box.replaceChildren();
    if (!pendingList.length) return;
    const title = document.createElement('strong'); title.textContent = 'Lia suggests remembering:';
    box.append(title, ...pendingList.map((fact, index) => suggestionRow(fact, () => { pendingList.splice(index, 1); saveSuggestions(); })));
  }
  function suggestionRow(fact, done) {
    const row = document.createElement('div'); row.className = 'memory-item row';
    const text = document.createElement('span'); text.textContent = fact;
    const save = document.createElement('button'); save.className = 'text-btn'; save.textContent = 'Remember';
    const skip = document.createElement('button'); skip.className = 'text-btn'; skip.textContent = 'Dismiss';
    save.onclick = () => { addMemory(fact); done(); row.remove(); };
    skip.onclick = () => { done(); row.remove(); };
    row.append(text, save, skip);
    return row;
  }
  function showToast(facts) {
    toast.replaceChildren();
    const title = document.createElement('div'); title.textContent = 'Remember this?';
    toast.append(title, ...facts.map(fact => suggestionRow(fact, () => {
      const i = pendingList.indexOf(fact); if (i >= 0) { pendingList.splice(i, 1); saveSuggestions(); }
      if (!toast.querySelector('.row')) toast.hidden = true;
    })));
    toast.hidden = false;
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => { toast.hidden = true; }, 20000);
  }
  window.addEventListener('lia-reply', async ({detail}) => {
    if (!liaSettings.autoMemory() || detail.user.length < 8) return;
    try {
      const response = await fetch('/api/memory/suggest', {method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify({user:detail.user, assistant:detail.answer, model:detail.model, existing:[...memories.map(m => m.text), ...pendingList]})});
      const {facts = []} = await response.json();
      if (!facts.length) return;
      pendingList.push(...facts); saveSuggestions(); showToast(facts);
    } catch {}
  });
  drawSuggestions();
  document.querySelector('[data-view="memory"]')?.addEventListener('click', async () => {
    drawSuggestions();
    drawSelf();
    try {
      const summary = await (await fetch('/api/memory/summary')).json();
      el('summaryBox').hidden = !summary.text;
      el('summaryBox').textContent = summary.text ? `What Lia remembers from older chats:\n${summary.text}` : '';
    } catch {}
  });

  async function drawSelf(data) {
    try {
      data ||= await (await fetch('/api/self')).json();
      const box = el('selfBox');
      const title = document.createElement('strong'); title.textContent = "Lia's own choices & opinions (she adds these herself):";
      box.replaceChildren(title, ...data.notes.map(note => {
        const row = document.createElement('div'); row.className = 'memory-item row';
        const text = document.createElement('span'); text.textContent = note.text;
        const remove = document.createElement('button'); remove.className = 'text-btn'; remove.textContent = 'Remove';
        remove.onclick = async () => drawSelf(await (await fetch('/api/self?text=' + encodeURIComponent(note.text), {method:'DELETE'})).json());
        row.append(text, remove); return row;
      }));
    } catch {}
  }

  // ---- Reminders ----
  let reminders = JSON.parse(localStorage.getItem('lia-reminders') || '[]').filter(r => Date.parse(r.at) > Date.now() - 3600000);
  const timers = new Map();
  const persist = () => localStorage.setItem('lia-reminders', JSON.stringify(reminders));
  function schedule(reminder) {
    const delay = Math.max(0, Date.parse(reminder.at) - Date.now());
    if (delay > 2 ** 31 - 1) return;
    timers.set(reminder.id, setTimeout(() => fire(reminder), delay));
  }
  async function fire(reminder) {
    reminders = reminders.filter(r => r.id !== reminder.id); persist();
    const text = `⏰ ${reminder.text}`;
    addMessage('lia', text);
    try { if (Notification.permission === 'granted') new Notification('Lia reminder', {body:reminder.text}); } catch {}
    if (voiceReplies && !chatPending) {
      replyDelivery = {emotion:'neutral', language:replyLanguage === 'auto' ? (reminder.language || 'auto') : replyLanguage};
      speakRvc(reminder.text).catch?.(() => {});
    }
  }
  window.addEventListener('lia-reminder', ({detail}) => {
    const reminder = {id:crypto.randomUUID(), at:detail.at, text:detail.text};
    reminders.push(reminder); persist(); schedule(reminder);
    try { if (Notification.permission === 'default') Notification.requestPermission(); } catch {}
  });
  window.addEventListener('lia-tool', ({detail}) => { if (detail.label) document.getElementById('moodText').textContent = detail.label; });
  reminders.forEach(schedule); persist();
})();
