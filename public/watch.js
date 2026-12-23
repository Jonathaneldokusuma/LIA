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

  const GAP_MS = 4000;              // pause between looks, so the game keeps most of the PC
  const thumb = document.createElement('canvas'); thumb.width = 32; thumb.height = 18;
  let lastThumb = null, sameCount = 0;
  // Cheap check before asking the AI anything: has the picture actually changed?
  function changed() {
    const ctx = thumb.getContext('2d', {willReadFrequently:true});
    ctx.drawImage(video, 0, 0, 32, 18);
    const now = ctx.getImageData(0, 0, 32, 18).data;
    const previous = lastThumb;
    let diff = 0;
    if (previous) for (let i = 0; i < now.length; i += 4) diff += Math.abs(now[i] - previous[i]) + Math.abs(now[i + 1] - previous[i + 1]);
    lastThumb = now;
    const moved = !previous || diff / (32 * 18) > 18;
    sameCount = moved ? 0 : sameCount + 1;
    return moved || sameCount >= 4;   // still look now and then, even on a quiet screen
  }
  let stream = null, video = null, timer = null, busy = false, startedLive = false, failures = 0, ambient = false;
  const gap = () => ambient ? 45000 + Math.random() * 45000 : GAP_MS;   // glances: every 45-90 s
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
    if (typeof chatPending !== 'undefined' && chatPending) { clearTimeout(timer); timer = setTimeout(look, gap()); return; }
    const image = video.videoWidth && (changed() || ambient) ? grab() : null;
    if (!image) { clearTimeout(timer); timer = setTimeout(look, gap()); return; }
    busy = true;
    try {
      const language = typeof replyLanguage !== 'undefined' && replyLanguage !== 'auto' ? replyLanguage : ((typeof replyDelivery !== 'undefined' && replyDelivery?.language) || 'auto');
      const game = stream?.getVideoTracks()[0]?.label?.replace(/^(window|screen):?\s*/i, '').slice(0, 60) || 'a game';
      const response = await fetch('/api/watch/comment', {method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify({image, language, recent, game, ambient})});
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Lia could not look at the screen.');
      failures = 0;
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
      // A slow or failed look (model still loading, PC busy) is not fatal: try again a bit later.
      failures = (failures || 0) + 1;
      console.warn('Watch', error.message);
      if (failures === 1 && !ambient) addMessage('lia', 'Give me a second, my eyes are still loading...');
      if (failures >= 5) {
        stop();
        addMessage('lia', /model|not found|pull/i.test(error.message)
          ? 'I need my eyes for that: run "ollama pull qwen2.5vl:3b" (or moondream) and try again.' : 'I keep losing the picture, so I stopped watching. ' + error.message);
      }
      return;
    } finally {
      busy = false;
      if (stream) { clearTimeout(timer); timer = setTimeout(look, gap()); }
    }
  }

  async function start({ambient: quiet = false} = {}) {
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({video:{frameRate:2}, audio:false});   // she only needs a still now and then
    } catch { return; }   // user cancelled the picker
    video = document.createElement('video');
    video.muted = true; video.srcObject = stream; await video.play();
    stream.getVideoTracks()[0].addEventListener('ended', stop);
    ambient = quiet;
    if (ambient) { timer = setTimeout(look, 20000); return; }   // glancing: no button change, no live mic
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
    stream?.getTracks().forEach(t => t.stop()); stream = null; video = null; ambient = false;
    button.textContent = 'Watch me play'; button.classList.remove('active');
  }

  // Watch me play takes over from quiet glancing; stopping it goes back to glancing if that's on.
  button.addEventListener('click', async () => {
    if (stream && !ambient) { stop(); if (document.getElementById('glanceToggle')?.checked && window.liaDesktop) start({ambient:true}); return; }
    if (ambient) stop();
    start();
  });
  window.liaWatch = {start, stop, get active() { return !!stream; }, get ambient() { return ambient; }};
})();
