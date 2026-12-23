// Desktop overlay behaviour: click-through outside Lia, drag to move, click to chat.
(() => {
  // In the Lia app (Electron) there is no browser speech service: the mic always uses local Whisper.
  if (window.liaDesktop && window.liaSettings) {
    const select = document.getElementById('sttSelect');
    if (select) select.value = 'whisper';
    Object.defineProperty(window.liaSettings, 'stt', {get: () => 'whisper', configurable: true});
  }
  if (!new URLSearchParams(location.search).has('overlay')) return;
  const root = document.documentElement;
  root.classList.add('overlay');
  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/overlay.css'; document.head.append(css);
  const desktop = window.liaDesktop;
  // Electron has no browser speech service: use local Whisper for the microphone.

  const form = document.getElementById('chatForm');
  const input = document.getElementById('prompt');
  const openChat = () => { root.classList.add('chatting'); desktop?.ignoreMouse(false); desktop?.focus(); setTimeout(() => input.focus(), 30); };
  const closeChat = () => { root.classList.remove('chatting'); input.blur(); };
  desktop?.on(message => { if (message === 'chat') openChat(); });
  input.addEventListener('keydown', event => { if (event.key === 'Escape') closeChat(); });
  form.addEventListener('submit', () => setTimeout(closeChat, 0));

  // Is the pointer over Lia herself (her model's bounds) or over the chat bubble?
  function overLia(x, y) {
    const model = window.liaLive2D;
    if (model) {
      const b = model.getBounds();
      const insetX = b.width * 0.18;                       // ignore the transparent margin beside her
      if (x > b.x + insetX && x < b.x + b.width - insetX && y > b.y && y < b.y + b.height) return true;
    }
    const caption = document.getElementById('liaCaption');
    for (const el of [form, document.getElementById('memoryToast'), caption?.classList.contains('on') ? caption : null]) {
      if (!el || el.hidden || getComputedStyle(el).display === 'none') continue;
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
    }
    return false;
  }

  let interactive = false, drag = null;
  window.addEventListener('mousemove', event => {
    if (drag) return;
    const over = overLia(event.clientX, event.clientY) || root.classList.contains('chatting') && form.matches(':hover');
    if (over !== interactive) { interactive = over; desktop?.ignoreMouse(!over); document.body.style.cursor = over ? 'grab' : ''; }
  });
  const stage = document.querySelector('.stage');
  stage.addEventListener('pointerdown', event => {
    if (event.button === 2) { desktop?.menu(); return; }
    if (event.button !== 0 || !overLia(event.clientX, event.clientY)) return;
    drag = {x:event.screenX, y:event.screenY, moved:0};
    stage.setPointerCapture(event.pointerId);
    document.body.style.cursor = 'grabbing';
  });
  stage.addEventListener('pointermove', event => {
    if (!drag) return;
    const dx = event.screenX - drag.x, dy = event.screenY - drag.y;
    if (!dx && !dy) return;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    drag.x = event.screenX; drag.y = event.screenY;
    desktop?.moveBy(dx, dy);
  });
  stage.addEventListener('pointerup', event => {
    if (!drag) return;
    const clicked = drag.moved < 6;
    drag = null; stage.releasePointerCapture(event.pointerId); document.body.style.cursor = 'grab';
    if (clicked) root.classList.contains('chatting') ? closeChat() : openChat();
  });
  window.addEventListener('contextmenu', event => event.preventDefault());

  // Show the nameplate while she thinks or talks; show replies as a caption when voice is off.
  const busy = () => root.classList.toggle('busy', Boolean(window.liaThinking || window.liaSpeaking));
  setInterval(busy, 200);
  window.addEventListener('lia-reply', ({detail}) => {
    if (!voiceReplies) { showCaption(detail.answer.slice(0, 220)); setTimeout(hideCaption, 6000 + detail.answer.length * 40); }
  });
})();
