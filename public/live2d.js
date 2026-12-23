async function loadLive2D() {
  const Live2DModel = window.PIXI?.live2d?.Live2DModel;
  const status = document.createElement('span');
  status.id = 'avatarStatus';
  document.querySelector('.stage').appendChild(status);
  status.textContent = 'Loading Live2D...';
  if (!window.PIXI || !Live2DModel) {
    status.textContent = 'Live2D runtime unavailable';
    return;
  }
  const canvas = document.querySelector('#live2dCanvas');
  const stage = document.querySelector('.stage');
  let app;
  const started = performance.now();
  const progress = setInterval(() => {
    status.textContent = `Loading avatar... ${Math.round((performance.now() - started) / 1000)}s`;
  }, 1000);
  try {
    app = new PIXI.Application({ view: canvas, transparent: true, backgroundAlpha: 0, autoStart: false, antialias: true, resolution: Math.min(2, Math.max(1.5, window.devicePixelRatio || 1)) });
    const pending = Live2DModel.from('/assets/avatar/TUBASA_014/TUBASA_014.model3.json', { autoInteract: false, autoUpdate: true });
    let timeout;
    const model = await Promise.race([pending, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Avatar loading timed out. Reload to retry.')), 30000);
    })]).finally(() => clearTimeout(timeout));
    const nativeModel = model.internalModel.coreModel._model;
    if (!nativeModel.drawables.renderOrders && nativeModel.renderOrders) {
      if (nativeModel.offscreens?.count) throw new Error('This model requires a Cubism 6 offscreen renderer');
      Object.defineProperty(nativeModel.drawables, 'renderOrders', { get: () => nativeModel.renderOrders });
    }
    app.stage.addChild(model);
    model.anchor.set(0.5, 0.5);
    document.querySelector('#avatar').style.display = 'none';
    const overlay = document.documentElement.classList.contains('overlay') || location.search.includes('overlay');
    let zoom = overlay ? 1 : 1.65;
    if (!overlay) try { const saved = Number(localStorage.getItem('lia-avatar-zoom')); if (saved >= 1 && saved <= 2.5) zoom = saved; } catch {}
    const controls = document.createElement('label');
    controls.className = 'avatar-zoom';
    controls.innerHTML = 'Zoom <input type="range" min="1" max="2.5" step="0.05" aria-label="Avatar zoom"><output></output>';
    stage.appendChild(controls);
    const slider = controls.querySelector('input');
    const output = controls.querySelector('output');
    slider.value = zoom;
    const resize = () => {
      const width = stage.clientWidth || 400;
      const height = stage.clientHeight || 330;
      app.renderer.resize(width, height);
      const sourceWidth = model.internalModel?.originalWidth || model.width || 400;
      const sourceHeight = model.internalModel?.originalHeight || model.height || 500;
      const fit = Math.min(width / sourceWidth, (height - (overlay ? 36 : 88)) / sourceHeight) * 0.96;
      const scale = (Number.isFinite(fit) && fit > 0 ? fit : 0.35) * zoom;
      model.scale.set(scale);
      model.x = width / 2;
      model.y = 40 + sourceHeight * scale / 2;
      output.value = `${Math.round(zoom * 100)}%`;
    };
    slider.addEventListener('input', () => {
      zoom = Number(slider.value);
      try { localStorage.setItem('lia-avatar-zoom', String(zoom)); } catch {}
      resize();
    });
    resize();
    new ResizeObserver(resize).observe(stage);
    model.visible = true;
    model.alpha = 1;
    window.liaLive2D = model;
    installExpressions(model);
    app.render();
    app.start();
    status.textContent = `Lia ready (${((performance.now() - started) / 1000).toFixed(1)}s)`;
  } catch (error) { app?.stop(); status.textContent = `Live2D failed: ${error.message || error}`; console.error('Live2D failed', error); }
  finally { clearInterval(progress); }
}
loadLive2D();
function installExpressions(model) {
  const internal = model.internalModel;
  const core = internal.coreModel;
  const presets = {
    neutral: [0, 0, 0, 0, 0, 0],
    happy: [.85, .65, .2, .15, 3, .15],
    empathetic: [-.35, 0, -.25, .5, -4, 0],
    curious: [.1, 0, .35, .1, 5, 0],
    surprised: [-.15, 0, .65, .2, -2, 0],
    serious: [-.25, 0, -.2, -.25, 0, 0],
    affectionate: [.5, .4, .1, .2, -5, .45]
  };
  const smooth = {};
  let last = performance.now();
  // Apply after motion/physics, before Cubism renders the final parameters.
  internal.on('beforeModelUpdate', () => {
    const now = performance.now();
    const elapsed = Math.min(now - last, 100);
    const blend = 1 - Math.exp(-elapsed / 180);
    last = now;
    const active = window.liaSpeaking || now - (window.liaEmotionAt || 0) < 14000;
    const [mouth, smile, brow, inner, tilt, cheek] = presets[active ? window.liaEmotion : 'neutral'] || presets.neutral;
    const t = now / 1000;
    const thinking = window.liaThinking && !window.liaSpeaking;
    const speaking = window.liaSpeaking;
    const values = {
      ParamMouthForm: speaking ? Math.max(-1, Math.min(1, mouth * .5 + (window.liaMouthForm?.() || 0) * .6)) : mouth,
      ParamEyeLSmile: smile, ParamEyeRSmile: smile,
      ParamBrowRY: thinking ? .3 : brow, ParamBrowRY2: thinking ? .3 : brow, Param35: inner, Param36: inner,
      ParamCheek: cheek, ParamAngleZ: thinking ? 6 : tilt,
      ParamAngleX: thinking ? 8 + Math.sin(t * .9) * 2 : Math.sin(t * .7) * 3,
      ParamAngleY: thinking ? 7 : Math.sin(t * .5) * 2,
      ParamEyeBallX: thinking ? .45 : 0, ParamEyeBallY: thinking ? .5 : 0,
      ParamBodyAngleX: Math.sin(t * .4) * 2,
      ParamMouthOpenY: speaking ? (window.liaMouthLevel?.() || 0) : 0
    };
    // The mouth needs a fast response (~45 ms) or it lags behind the words.
    const fast = 1 - Math.exp(-elapsed / 45);
    for (const [id, target] of Object.entries(values)) {
      const k = id === 'ParamMouthOpenY' || (speaking && id === 'ParamMouthForm') ? Math.max(fast, blend) : blend;
      smooth[id] = (smooth[id] || 0) + (target - (smooth[id] || 0)) * k;
      core.setParameterValueById(id, smooth[id]);
    }
  });
}
