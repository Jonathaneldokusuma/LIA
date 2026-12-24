// Lia's own initiative: random thoughts when it's quiet, and (in the Lia app) glancing at your screen
// on her own. Both are switches next to "Voice replies" and are remembered.
(() => {
  const voice = document.getElementById('speakToggle')?.closest('label');
  if (!voice) return;
  const toggle = (id, key, label, title, fallback) => {
    const wrap = document.createElement('label'); wrap.className = 'voice-setting'; wrap.title = title;
    const box = document.createElement('input'); box.type = 'checkbox'; box.id = id;
    box.checked = (localStorage.getItem(key) ?? String(fallback)) === 'true';
    box.onchange = () => { localStorage.setItem(key, box.checked); changed(); };
    wrap.append(box, ' ' + label); voice.after(wrap);
    return box;
  };
  const desktop = !!window.liaDesktop;
  const glanceBox = toggle('glanceToggle', 'lia-glance', 'Glance at screen',
    'Lia looks at your screen on her own about once a minute and comments when something is interesting. Pictures stay on this PC and are never saved.', false);
  const thoughtBox = toggle('thoughtToggle', 'lia-thoughts', 'Random thoughts',
    'When it is quiet for a few minutes, Lia says something on her own. She never repeats a thought.', true);

  // ---------------------------------------------------------------- random thoughts
  let lastActivity = Date.now(), nextGap = gap(), thinking = false;
  function gap() { return (3 + Math.random() * 6) * 60000; }             // 3 to 9 minutes of quiet, varies each time
  const bump = () => { lastActivity = Date.now(); };
  ['keydown', 'pointerdown'].forEach(type => document.addEventListener(type, bump, {passive:true}));
  window.addEventListener('lia-reply', bump);

  async function think() {
    if (thinking || !thoughtBox.checked) return;
    const busy = (typeof chatPending !== 'undefined' && chatPending) || window.liaSpeaking || (window.liaWatch?.active && !window.liaWatch.ambient);
    if (busy || Date.now() - lastActivity < nextGap) return;
    thinking = true;
    try {
      const language = typeof replyLanguage !== 'undefined' && replyLanguage !== 'auto' ? replyLanguage : ((typeof replyDelivery !== 'undefined' && replyDelivery?.language) || 'auto');
      const saved = (typeof memories !== 'undefined' ? memories : []).map(m => m?.text).filter(Boolean).slice(-12);
      const response = await fetch('/api/thought', {method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify({language, memories:saved})});
      const thought = await response.json();
      if (!thought.text || (typeof chatPending !== 'undefined' && chatPending)) return;
      addMessage('lia', thought.text);
      if (typeof voiceReplies !== 'undefined' && voiceReplies && typeof speakRvc === 'function') {
        if (typeof replyDelivery !== 'undefined') replyDelivery = {emotion:thought.mood === 'excited' || thought.mood === 'proud' ? 'happy' : 'curious', language};
        window.liaLive?.commentary(thought.text);
        try { await speakRvc(thought.text, {waitForEnd:true}); } catch {}
        setTimeout(() => window.liaLive?.commentaryDone(thought.text), 800);
      }
    } catch (error) { console.warn('Thought', error.message); }
    finally { thinking = false; lastActivity = Date.now(); nextGap = gap(); }
  }
  setInterval(think, 20000);

  // ---------------------------------------------------------------- glancing at the screen
  // Only in the Lia app: there the screen is shared without a picker. A browser must ask every time.
  function changed() {
    if (!glanceBox.checked) { if (window.liaWatch?.ambient) window.liaWatch.stop(); return; }
    if (!desktop) {
      glanceBox.checked = false; localStorage.setItem('lia-glance', 'false');
      addMessage('lia', 'I can only glance at your screen on my own in the Lia app (Lia.exe). In the browser, use "Watch me play".');
      return;
    }
    if (!window.liaWatch?.active) window.liaWatch?.start({ambient:true});
  }
  // Screen capture may need one click/keypress in the window first (browser rule): retry on the next one.
  async function glanceSoon() {
    if (!glanceBox.checked || !desktop || window.liaWatch?.active) return;
    await window.liaWatch?.start({ambient:true});
    if (!window.liaWatch?.active) document.addEventListener('pointerdown', glanceSoon, {once:true});
  }
  if (glanceBox.checked && desktop) setTimeout(glanceSoon, 8000);
  if (!desktop) glanceBox.closest('label').title += ' (Lia app only)';
})();
