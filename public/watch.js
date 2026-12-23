// "Watch me play": share your game window and Lia comments like a co-host.
// Read-only: Lia only looks at the picture. She never presses keys or moves the mouse in the game.
(() => {
  const anchor = document.getElementById('screenCapture');
  if (!anchor) return;
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'text-btn'; button.id = 'watchToggle';
  button.textContent = 'Watch me play';
  button.title = 'Share your game window; Lia watches and reacts. She never controls the game.';
  anchor.after(button);

  const EVERY_MS = 9000;            // one look every ~9 s (vision + reply take a few seconds on this PC)
  let stream = null, video = null, timer = null, busy = false;
  const recent = [];
  const canvas = document.createElement('canvas');

  function grab() {
    const w = video.videoWidth, h = video.videoHeight;
    if (!w || !h) return null;
    const scale = Math.min(1, 768 / w);
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.72).split(',')[1];
  }

  async function look() {
    if (busy || !video || (typeof chatPending !== 'undefined' && chatPending)) return;
    const image = grab();
    if (!image) return;
    busy = true;
    try {
      const language = typeof replyLanguage !== 'undefined' && replyLanguage !== 'auto' ? replyLanguage : ((typeof replyDelivery !== 'undefined' && replyDelivery?.language) || 'auto');
      const game = stream?.getVideoTracks()[0]?.label?.replace(/^(window|screen):?\s*/i, '').slice(0, 60) || 'a game';
      const response = await fetch('/api/watch/comment', {method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify({image, language, recent, game})});
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Lia could not look at the screen.');
      if (!data.text) return;
      recent.push(data.text); if (recent.length > 6) recent.shift();
      addMessage('lia', data.text);
      if (typeof voiceReplies !== 'undefined' && voiceReplies && typeof speakRvc === 'function') {
        if (typeof replyDelivery !== 'undefined') replyDelivery = {emotion:/nice|gg|clutch|ace|yes|wow|mantap|keren/i.test(data.text) ? 'happy' : 'curious', language};
        await speakRvc(data.text).catch(() => {});
      }
    } catch (error) {
      stop();
      addMessage('lia', error.message.includes('moondream') || error.message.includes('Vision')
        ? 'I need my eyes for that: run "ollama pull moondream" and try again.' : error.message);
    } finally { busy = false; }
  }

  async function start() {
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({video:{frameRate:5}, audio:false});
    } catch { return; }   // user cancelled the picker
    video = document.createElement('video');
    video.muted = true; video.srcObject = stream; await video.play();
    stream.getVideoTracks()[0].addEventListener('ended', stop);
    button.textContent = 'Stop watching'; button.classList.add('active');
    addMessage('lia', "Okay, I'm watching. Show me what you've got.");
    setTimeout(look, 2500);
    timer = setInterval(look, EVERY_MS);
  }

  function stop() {
    clearInterval(timer); timer = null;
    stream?.getTracks().forEach(t => t.stop()); stream = null; video = null;
    button.textContent = 'Watch me play'; button.classList.remove('active');
  }

  button.addEventListener('click', () => (stream ? stop() : start()));
  window.liaWatch = {start, stop, get active() { return !!stream; }};
})();
