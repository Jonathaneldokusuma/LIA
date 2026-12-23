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

  const GAP_MS = 1500;              // look again soon after each comment (no fixed slow timer)
  let stream = null, video = null, timer = null, busy = false, startedLive = false;
  const recent = [];
  const canvas = document.createElement('canvas');

  function grab() {
    const w = video.videoWidth, h = video.videoHeight;
    if (!w || !h) return null;
    const scale = Math.min(1, 640 / w);     // vision models shrink it anyway; smaller = faster upload
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.72).split(',')[1];
  }

  async function look() {
    // While you're talking to her (or she's answering you), hold the commentary.
    if (busy || !video) return;
    if (typeof chatPending !== 'undefined' && chatPending) { clearTimeout(timer); timer = setTimeout(look, GAP_MS); return; }
    const image = grab();
    if (!image) { clearTimeout(timer); timer = setTimeout(look, GAP_MS); return; }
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
        window.liaLive?.commentary(data.text);
        try { await speakRvc(data.text, {waitForEnd:true}); }
        catch (error) { console.error('Watch voice', error); }
        finally { setTimeout(() => window.liaLive?.commentaryDone(data.text), 800); }   // room for the echo tail
      }
    } catch (error) {
      stop();
      addMessage('lia', error.message.includes('moondream') || error.message.includes('Vision')
        ? 'I need my eyes for that: run "ollama pull moondream" and try again.' : error.message);
    } finally {
      busy = false;
      if (stream) { clearTimeout(timer); timer = setTimeout(look, GAP_MS); }
    }
  }

  async function start() {
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({video:{frameRate:5}, audio:false});
    } catch { return; }   // user cancelled the picker
    video = document.createElement('video');
    video.muted = true; video.srcObject = stream; await video.play();
    stream.getVideoTracks()[0].addEventListener('ended', stop);
    button.textContent = 'Stop watching'; button.classList.add('active');
    addMessage('lia', "Okay, I'm watching. Talk to me any time.");
    // Live voice: just speak while you play; she hears you through local Whisper and can interrupt-free reply.
    const live = document.getElementById('liveToggle');
    if (live && window.liaLive && !window.liaLive.active) { live.click(); startedLive = true; }
    timer = setTimeout(look, 1500);
  }

  function stop() {
    clearTimeout(timer); timer = null;
    if (startedLive && window.liaLive?.active) document.getElementById('liveToggle')?.click();
    startedLive = false;
    stream?.getTracks().forEach(t => t.stop()); stream = null; video = null;
    button.textContent = 'Watch me play'; button.classList.remove('active');
  }

  button.addEventListener('click', () => (stream ? stop() : start()));
  window.liaWatch = {start, stop, get active() { return !!stream; }};
})();
