// Lia plays Geometry Dash from her own panel: starts/stops games/gd/lia_gd.py and relays its events.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { complete } from '../../memory.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PYTHON = path.join(here, '..', 'osu', 'venv', 'Scripts', 'python.exe');
const events = [];
let child, nextId = 1, level = '';

function push(event) {
  events.push({id: nextId++, time: Date.now(), ...event});
  events.splice(0, Math.max(0, events.length - 200));
}

function start(name, jump) {
  if (child && child.exitCode == null) return;
  level = name;
  child = spawn(PYTHON, ['-u', path.join(here, 'lia_gd.py'), '--events', '--jump', jump === 'click' ? 'click' : 'space', '--level', name], {cwd: here, windowsHide: true});
  let buffer = '';
  child.stdout.on('data', chunk => {
    buffer += chunk;
    const lines = buffer.split('\n'); buffer = lines.pop();
    for (const line of lines) {
      try { const event = JSON.parse(line); if (event.type === 'level') level = event.level; push(event); } catch {}
    }
  });
  child.stderr.on('data', chunk => { const message = String(chunk).trim().split('\n').pop(); if (message) push({type: 'error', message}); });
  child.on('exit', code => { if (code) push({type: 'error', message: `Geometry Dash helper stopped (code ${code}).`}); child = undefined; });
  process.once('exit', () => child?.kill());
}

function stop() {
  if (!child) return;
  fs.writeFileSync(path.join(here, 'stop.flag'), '');          // she lets go of Space and saves first
  const running = child;
  setTimeout(() => running.exitCode == null && running.kill(), 3000);
}

const describe = e => ({
  level: e.known
    ? `You recognised the Geometry Dash level on screen: you've practised it before (${e.attempts} attempts, best ${e.best} seconds).`
    : 'You are starting a Geometry Dash level you have never practised before.',
  ready: e.level
    ? `You are about to practise the Geometry Dash level "${e.level}". Your best so far: ${e.best} seconds after ${e.attempts} attempts.`
    : 'You are about to play Geometry Dash. Any level the user opens, you will recognise it if you practised it before.',
  attempt: e.improved
    ? `You died in Geometry Dash at ${e.died} seconds, but that is your NEW BEST on this level (attempt ${e.attempt}).`
    : e.close
      ? `You died in Geometry Dash at ${e.died} seconds, SO close to your best of ${e.best} seconds (attempt ${e.attempt}).`
      : `You died in Geometry Dash at ${e.died} seconds on attempt ${e.attempt}${e.streak > 1 ? `, that's ${e.streak} deaths since you last said anything` : ''}. Your best is ${e.best} seconds.`,
  progress: e.t > e.best - 2 && e.best > 0
    ? `You are ${e.t} seconds into a Geometry Dash attempt, close to your best of ${e.best} seconds. Nervous and excited.`
    : `You are alive ${e.t} seconds into Geometry Dash attempt ${e.attempt}. Say something while you play (focus, the music, the level, a joke).`,
  mode: `In Geometry Dash you just switched to ${e.mode} mode${e.mode === 'ship' || e.mode === 'wave' ? ', the part you have to fly by holding' : ''}.`,
  shown: `The user just took over and showed you how to play a part of the Geometry Dash level (${e.presses} presses, up to ${e.died} seconds). Thank them and say you'll copy it.`,
  win: `You BEAT the Geometry Dash level after ${e.attempts} attempts! Celebrate.`,
  stopped: `You stopped practising Geometry Dash. Best: ${e.best} seconds after ${e.attempts} attempts.`,
  error: `Geometry Dash problem: ${e.message}`
})[e.type];

export async function gdRoute(req, res, {model, persona}) {
  if (!req.url.startsWith('/api/gd/')) return false;
  const route = req.url.slice('/api/gd'.length);
  if (req.method === 'POST' && req.headers.origin && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(req.headers.origin)) {
    res.writeHead(403); res.end(); return true;
  }
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 20000) break; }
  const send = (status, data) => { res.writeHead(status, {'content-type': 'application/json', 'cache-control': 'no-store'}); res.end(JSON.stringify(data)); };
  try {
    const data = body ? JSON.parse(body) : {};
    if (route === '/play' && req.method === 'POST') {
      const name = String(data.level || '').trim().slice(0, 80);
      if (!fs.existsSync(PYTHON)) return send(503, {error: 'Python venv missing (games/osu/venv).'}), true;
      start(name, data.jump);
      return send(200, {ok: true}), true;
    }
    if (route === '/stop' && req.method === 'POST') { stop(); return send(200, {ok: true}), true; }
    if (route === '/status') return send(200, {active: Boolean(child), level}), true;
    if (route.startsWith('/events')) {
      const since = Number(new URL(req.url, 'http://x').searchParams.get('since')) || 0;
      return send(200, events.filter(e => e.id > since)), true;
    }
    if (route === '/comment' && req.method === 'POST') {
      const situation = describe(data);
      if (!situation) return send(400, {}), true;
      const code = typeof data.language === 'string' && /^[a-z]{2,3}/i.test(data.language) ? data.language.slice(0, 2).toLowerCase() : '';
      let languageName = 'the same language the user usually speaks';
      try { if (code) languageName = new Intl.DisplayNames(['en'], {type: 'language'}).of(code); } catch {}
      const line = await complete(model, [
        {role: 'system', content: `${persona}\n\nRight now YOU, Lia, are playing Geometry Dash yourself while the user watches. Talk about YOUR OWN play in first person. React in ONE short spoken sentence (max 15 words) in ${languageName}. Be playful and vary it every time, like a streamer: hype yourself on a new best, groan, make excuses or joke when you die, trash-talk the level, mention the attempt count. Never repeat a line you already said. No emojis, no stage directions.`},
        {role: 'user', content: `[Game event] ${situation}\n${Array.isArray(data.recent) && data.recent.length ? `Lines you already said (say something different): ${data.recent.slice(-6).map(String).join(' | ').slice(0, 900)}\n` : ''}Your one-sentence reaction in ${languageName}:`}
      ], {temperature: 0.9, num_predict: 60});
      return send(200, {text: line.trim().replace(/^"|"$/g, '')}), true;
    }
    send(404, {});
  } catch (error) {
    send(500, {error: error.message});
  }
  return true;
}

export function gdContext() {
  return child ? `\nYou are currently practising the Geometry Dash level "${level}" yourself.` : '';
}
