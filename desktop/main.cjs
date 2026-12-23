// Lia as a desktop app: a normal app window with the full Lia UI (no browser needed),
// plus an optional transparent always-on-top overlay that shows only Lia on your desktop.
// Start with --overlay to open straight into the overlay.
const { app, BrowserWindow, Tray, Menu, ipcMain, screen, shell, nativeImage, session, globalShortcut, desktopCapturer } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.LIA_PORT || 4173);
const BASE = `http://127.0.0.1:${PORT}`;
const OVERLAY_URL = `${BASE}/?overlay=1`;
const STATE = path.join(app.getPath('userData'), 'overlay.json');
const ICON = path.join(ROOT, 'assets', 'avatar', 'TUBASA_014', 'icon.jpg');
let appWin, win, tray, server, quitting = false;

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => showApp());   // opening Lia.exe again brings the window back
// Survive graphics-driver hiccups (sleep/wake, low memory): don't quit after repeated GPU crashes.
app.commandLine.appendSwitch('disable-gpu-process-crash-limit');
app.on('child-process-gone', (_, details) => console.error('Lia desktop:', details.type, details.reason));

function load() { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; } }
function save(patch) { fs.mkdirSync(path.dirname(STATE), {recursive:true}); fs.writeFileSync(STATE, JSON.stringify({...load(), ...patch})); }
function icon(size) {
  const image = fs.existsSync(ICON) ? nativeImage.createFromPath(ICON) : nativeImage.createEmpty();
  return size && !image.isEmpty() ? image.resize({width:size, height:size}) : image;
}

async function serverUp() {
  try { return (await fetch(`${BASE}/api/voice/languages`, {signal:AbortSignal.timeout(1000)})).ok; } catch { return false; }
}
async function ensureServer() {
  if (await serverUp()) return;
  server = spawn(process.platform === 'win32' ? 'node.exe' : 'node', ['server.js'], {cwd:ROOT, windowsHide:true, stdio:'ignore'});
  for (let i = 0; i < 60 && !(await serverUp()); i++) await new Promise(r => setTimeout(r, 500));
}

function keepAlive(target, url) {
  // If the page crashes or hangs, reload it instead of leaving an empty window.
  target.webContents.on('render-process-gone', () => setTimeout(() => !target.isDestroyed() && target.loadURL(url), 1500));
  target.on('unresponsive', () => target.webContents.reload());
  target.webContents.on('did-fail-load', () => setTimeout(() => !target.isDestroyed() && target.loadURL(url), 3000));
  // Links to other sites open in the real browser, never inside Lia.
  target.webContents.setWindowOpenHandler(({url: link}) => { if (/^https?:/.test(link)) shell.openExternal(link); return {action:'deny'}; });
}

// ---------- the app window ----------
function createApp() {
  const state = load();
  appWin = new BrowserWindow({
    width:state.appW || 1280, height:state.appH || 800, minWidth:760, minHeight:520,
    title:'Lia', icon:icon(), backgroundColor:'#0f1117', autoHideMenuBar:true, show:false,
    // Keep timers, mic and voice at full speed when the game is in front (Watch me play).
    webPreferences:{preload:path.join(__dirname, 'preload.cjs'), backgroundThrottling:false}
  });
  if (state.appMax) appWin.maximize();
  appWin.once('ready-to-show', () => appWin.show());
  appWin.loadURL(BASE + '/');
  keepAlive(appWin, BASE + '/');
  appWin.on('resize', () => { if (!appWin.isMaximized()) { const [appW, appH] = appWin.getSize(); save({appW, appH}); } });
  appWin.on('maximize', () => save({appMax:true}));
  appWin.on('unmaximize', () => save({appMax:false}));
  // With Lia on the desktop, closing the app window just hides it; otherwise closing quits.
  appWin.on('close', event => { if (!quitting && win && win.isVisible()) { event.preventDefault(); appWin.hide(); } });
  appWin.on('closed', () => { appWin = null; });
}
function showApp() {
  if (!appWin) createApp();
  if (appWin.isMinimized()) appWin.restore();
  appWin.show(); appWin.focus();
}

// ---------- the desktop overlay ----------
const SIZES = {small:[300, 440], medium:[380, 560], large:[480, 700]};

function createOverlay() {
  const state = load();
  const [width, height] = SIZES[state.size] || SIZES.medium;
  const area = screen.getPrimaryDisplay().workArea;
  const x = Number.isFinite(state.x) ? state.x : area.x + area.width - width - 16;
  const y = Number.isFinite(state.y) ? state.y : area.y + area.height - height;
  win = new BrowserWindow({
    x, y, width, height, transparent:true, frame:false, resizable:false, hasShadow:false,
    alwaysOnTop:true, skipTaskbar:true, backgroundColor:'#00000000', title:'Lia',
    webPreferences:{preload:path.join(__dirname, 'preload.cjs'), backgroundThrottling:false}
  });
  win.setAlwaysOnTop(true, 'floating');
  win.setVisibleOnAllWorkspaces(true);
  win.setIgnoreMouseEvents(true, {forward:true});   // click-through until the cursor is over Lia
  win.loadURL(OVERLAY_URL);
  keepAlive(win, OVERLAY_URL);
  win.on('moved', () => { const [nx, ny] = win.getPosition(); save({x:nx, y:ny}); });
  win.on('closed', () => { win = null; });
}
function setOverlay(on) {
  save({overlay:on});
  if (on) { if (!win) createOverlay(); else win.show(); }
  else if (win) { win.close(); if (!appWin) showApp(); }
  buildTray();
}

function setSize(size) {
  if (!win) return;
  const [width, height] = SIZES[size];
  const [x, y] = win.getPosition(), [ow, oh] = win.getSize();
  win.setBounds({x:x + ow - width, y:y + oh - height, width, height});   // grow from the bottom-right corner
  save({size, x:x + ow - width, y:y + oh - height});
  buildTray();
}

function buildTray() {
  const size = load().size || 'medium';
  const menu = Menu.buildFromTemplate([
    {label:'Open Lia', click:showApp},
    {label:'Lia on desktop', type:'checkbox', checked:!!win, click:item => setOverlay(item.checked)},
    {label:'Talk to Lia (Ctrl+Alt+L)', enabled:!!win, click:() => win?.webContents.send('lia', 'chat')},
    {type:'separator'},
    {label:'Desktop size', enabled:!!win, submenu:Object.keys(SIZES).map(s => ({label:s[0].toUpperCase() + s.slice(1), type:'radio', checked:s === size, click:() => setSize(s)}))},
    {label:'Reset desktop position', enabled:!!win, click:() => { save({x:undefined, y:undefined}); const area = screen.getPrimaryDisplay().workArea; const [w, h] = win.getSize(); win.setPosition(area.x + area.width - w - 16, area.y + area.height - h); }},
    {type:'separator'},
    {label:'Quit Lia', click:() => { quitting = true; app.quit(); }}
  ]);
  tray.setContextMenu(menu);
}

app.whenReady().then(async () => {
  // Microphone for local Whisper speech input; only for Lia's own local page.
  session.defaultSession.setPermissionRequestHandler((wc, permission, done, details) =>
    done(['media', 'notifications'].includes(permission) && (details.requestingUrl || '').startsWith(BASE)));
  // "Watch me play": share the game window with Lia's page (read-only; she never controls it).
  // Picks the Roblox window if one is open, otherwise the whole primary screen.
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    if (!(request.securityOrigin || request.frame?.url || '').startsWith(BASE)) return callback({});
    const sources = await desktopCapturer.getSources({types:['window', 'screen']});
    const game = sources.find(s => /roblox/i.test(s.name) && !/studio/i.test(s.name)) || sources.find(s => /roblox|osu/i.test(s.name));
    callback({video: game || sources.find(s => s.id.startsWith('screen')) || sources[0]});
  });
  tray = new Tray(icon(16));
  tray.setToolTip('Lia');
  tray.on('click', showApp);
  await ensureServer();
  const overlayOnly = process.argv.includes('--overlay');
  if (!overlayOnly) createApp();
  if (overlayOnly || load().overlay) createOverlay();
  buildTray();
  globalShortcut.register('Control+Alt+L', () => {
    if (win) { win.show(); win.focus(); win.webContents.send('lia', 'chat'); } else showApp();
  });
});

ipcMain.on('lia:ignore-mouse', (_, ignore) => win?.setIgnoreMouseEvents(ignore, {forward:true}));
ipcMain.on('lia:move-by', (_, dx, dy) => {
  if (!win) return;
  const [x, y] = win.getPosition();
  win.setPosition(Math.round(x + dx), Math.round(y + dy));
});
ipcMain.on('lia:focus', () => { win?.focus(); });
ipcMain.on('lia:menu', () => tray && tray.popUpContextMenu());

app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => { globalShortcut.unregisterAll(); server?.kill(); });
app.on('window-all-closed', () => app.quit());
