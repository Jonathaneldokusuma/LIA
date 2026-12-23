// Lia on your desktop: a transparent, always-on-top window showing only Lia.
// Empty space is click-through; drag Lia to move her; tray icon for options.
const { app, BrowserWindow, Tray, Menu, ipcMain, screen, shell, nativeImage, session, globalShortcut } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.LIA_PORT || 4173);
const URL = `http://127.0.0.1:${PORT}/?overlay=1`;
const STATE = path.join(app.getPath('userData'), 'overlay.json');
let win, tray, server;

if (!app.requestSingleInstanceLock()) app.quit();
// Survive graphics-driver hiccups (sleep/wake, low memory): don't quit after repeated GPU crashes.
app.commandLine.appendSwitch('disable-gpu-process-crash-limit');
app.on('child-process-gone', (_, details) => console.error('Lia desktop:', details.type, details.reason));

function load() { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; } }
function save(patch) { fs.mkdirSync(path.dirname(STATE), {recursive:true}); fs.writeFileSync(STATE, JSON.stringify({...load(), ...patch})); }

async function serverUp() {
  try { return (await fetch(`http://127.0.0.1:${PORT}/api/voice/languages`, {signal:AbortSignal.timeout(1000)})).ok; } catch { return false; }
}
async function ensureServer() {
  if (await serverUp()) return;
  server = spawn(process.platform === 'win32' ? 'node.exe' : 'node', ['server.js'], {cwd:ROOT, windowsHide:true, stdio:'ignore'});
  for (let i = 0; i < 60 && !(await serverUp()); i++) await new Promise(r => setTimeout(r, 500));
}

const SIZES = {small:[300, 440], medium:[380, 560], large:[480, 700]};

function createWindow() {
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
  win.loadURL(URL);
  // If the page crashes or hangs, reload it instead of leaving an empty window.
  win.webContents.on('render-process-gone', () => setTimeout(() => win && !win.isDestroyed() && win.loadURL(URL), 1500));
  win.on('unresponsive', () => win.webContents.reload());
  win.webContents.on('did-fail-load', () => setTimeout(() => win && !win.isDestroyed() && win.loadURL(URL), 3000));
  win.on('moved', () => { const [nx, ny] = win.getPosition(); save({x:nx, y:ny}); });
}

function setSize(size) {
  const [width, height] = SIZES[size];
  const [x, y] = win.getPosition(), [ow, oh] = win.getSize();
  win.setBounds({x:x + ow - width, y:y + oh - height, width, height});   // grow from the bottom-right corner
  save({size, x:x + ow - width, y:y + oh - height});
  buildTray();
}

function buildTray() {
  const size = load().size || 'medium';
  const menu = Menu.buildFromTemplate([
    {label:'Talk to Lia (Ctrl+Alt+L)', click:() => win.webContents.send('lia', 'chat')},
    {label:'Open full Lia page', click:() => shell.openExternal(`http://127.0.0.1:${PORT}/`)},
    {type:'separator'},
    {label:'Size', submenu:Object.keys(SIZES).map(s => ({label:s[0].toUpperCase() + s.slice(1), type:'radio', checked:s === size, click:() => setSize(s)}))},
    {label:'Hide Lia', type:'checkbox', checked:!win.isVisible(), click:item => item.checked ? win.hide() : win.show()},
    {label:'Reset position', click:() => { save({x:undefined, y:undefined}); const area = screen.getPrimaryDisplay().workArea; const [w, h] = win.getSize(); win.setPosition(area.x + area.width - w - 16, area.y + area.height - h); }},
    {type:'separator'},
    {label:'Quit Lia desktop', click:() => app.quit()}
  ]);
  tray.setContextMenu(menu);
}

app.whenReady().then(async () => {
  // Microphone for local Whisper speech input; only for Lia's own local page.
  session.defaultSession.setPermissionRequestHandler((wc, permission, done, details) =>
    done(permission === 'media' && (details.requestingUrl || '').startsWith(`http://127.0.0.1:${PORT}`)));
  await ensureServer();
  createWindow();
  const icon = nativeImage.createFromPath(path.join(ROOT, 'assets', 'avatar', 'TUBASA_014', 'icon.jpg')).resize({width:16, height:16});
  tray = new Tray(icon);
  tray.setToolTip('Lia');
  tray.on('click', () => { win.isVisible() ? win.focus() : win.show(); });
  buildTray();
  globalShortcut.register('Control+Alt+L', () => { win.show(); win.focus(); win.webContents.send('lia', 'chat'); });
});

ipcMain.on('lia:ignore-mouse', (_, ignore) => win?.setIgnoreMouseEvents(ignore, {forward:true}));
ipcMain.on('lia:move-by', (_, dx, dy) => {
  if (!win) return;
  const [x, y] = win.getPosition();
  win.setPosition(Math.round(x + dx), Math.round(y + dy));
});
ipcMain.on('lia:focus', () => { win?.focus(); });
ipcMain.on('lia:menu', () => tray && tray.popUpContextMenu());

app.on('will-quit', () => { globalShortcut.unregisterAll(); server?.kill(); });
app.on('window-all-closed', () => app.quit());
