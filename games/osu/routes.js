// Bridges Lia's server to the local osu! helper (games/osu/service.py on 127.0.0.1:47823).
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { complete } from '../../memory.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const HELPER = 'http://127.0.0.1:47823';
let child;

async function ensureHelper() {
  try { await fetch(HELPER + '/status', {signal:AbortSignal.timeout(800)}); return; } catch {}
  if (!child || child.exitCode != null) {
    child = spawn(path.join(here, 'venv', 'Scripts', 'python.exe'), ['-u', path.join(here, 'service.py')], {cwd:here, windowsHide:true, stdio:'ignore'});
    process.once('exit', () => child?.kill());
  }
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 200));
    try { await fetch(HELPER + '/status', {signal:AbortSignal.timeout(500)}); return; } catch {}
  }
  throw new Error('osu! helper did not start. Check games/osu/venv.');
}

const describe = e => ({
  armed: `You are about to play osu! (skill: ${e.skill}). Waiting for the user to pick a map.`,
  start: `You just started playing the osu! map "${e.title}" [${e.version}], ${e.objects} notes.`,
  miss: `You just missed a note in osu! and broke your combo. Misses so far: ${e.misses}. Accuracy ${Number(e.accuracy).toFixed(1)}%.`,
  result: `You finished an osu! map: ${e.map}. Accuracy ${Number(e.accuracy).toFixed(2)}%, ${e.misses} misses, max combo ${e.maxCombo}.`,
  retry: 'The map was restarted in osu!. You are adjusting your timing from the last attempt.',
  learned: `You have played this exact osu! map ${e.plays} time(s) before and remember your timing fixes from last time (general ${e.offset} ms, streams ${e.stream} ms), so you expect to do better.`,
  quit: 'You quit the osu! map halfway.',
  stopped: 'You stopped playing osu!.',
  error: `osu! problem: ${e.message}`
})[e.type];

export async function osuRoute(req, res, {model, persona}) {
  if (!req.url.startsWith('/api/osu/')) return false;
  const route = req.url.slice('/api/osu'.length);
  if (req.method === 'POST' && req.headers.origin && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(req.headers.origin)) {
    res.writeHead(403); res.end(); return true;
  }
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 20000) break; }
  try {
    if (route === '/comment') {
      // One short in-character reaction, not stored in chat history.
      const event = JSON.parse(body || '{}');
      const situation = describe(event);
      const code = typeof event.language === 'string' && /^[a-z]{2,3}/i.test(event.language) ? event.language.slice(0, 2).toLowerCase() : '';
      let languageName = 'the same language the user usually speaks';
      try { if (code) languageName = new Intl.DisplayNames(['en'], {type:'language'}).of(code); } catch {}
      if (!situation) { res.writeHead(400); res.end('{}'); return true; }
      const line = await complete(model, [
        {role:'system', content:`${persona}\n\nRight now YOU, Lia, are the one playing osu! with your own hands while the user watches your stream. Talk about YOUR OWN play in first person ("I", "my combo"). Never praise or encourage the user; they are only watching. React in ONE short spoken sentence (max 15 words) written in ${languageName}. Be playful: brag when you do well, make excuses or tease yourself when you miss. No emojis, no stage directions.`},
        {role:'user', content:`[Game event] ${situation}\nYour one-sentence reaction in ${languageName}:`}
      ], {temperature:0.9, num_predict:60});
      res.writeHead(200, {'content-type':'application/json'});
      res.end(JSON.stringify({text:line.trim().replace(/^"|"$/g, '')}));
      return true;
    }
    if (!['/status', '/play', '/stop', '/calibrate'].includes(route) && !route.startsWith('/events')) { res.writeHead(404); res.end(); return true; }
    await ensureHelper();
    const response = await fetch(HELPER + route, {method:req.method, headers:{'content-type':'application/json'},
      ...(req.method === 'POST' ? {body:body || '{}'} : {}), signal:AbortSignal.timeout(15000)});
    res.writeHead(response.status, {'content-type':'application/json', 'cache-control':'no-store'});
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    res.writeHead(503, {'content-type':'application/json'});
    res.end(JSON.stringify({error:error.message}));
  }
  return true;
}

export async function osuContext() {
  try {
    const s = await (await fetch(HELPER + '/status', {signal:AbortSignal.timeout(800)})).json();
    if (!s.active && !s.playing) return '';
    return `\nYou are currently playing osu! yourself (${s.skill}). Live state: ${s.map}, combo ${s.combo}, misses ${s.misses}, accuracy ${Number(s.accuracy).toFixed(1)}%.`;
  } catch { return ''; }
}
