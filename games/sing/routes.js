// Lia sings covers: upload a song, voice/cover.py turns its vocals into her voice.
// Covers stay in data/covers (not committed) and are only served to this computer.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PYTHON = path.join(root, 'voice', 'venv', 'Scripts', 'python.exe');
const COVERS = path.join(root, 'data', 'covers');
const VOICE = () => JSON.parse(fs.readFileSync(path.join(root, 'voice', 'lia_voice.json'), 'utf8'));
const AUDIO = /\.(mp3|wav|flac|ogg|m4a|opus|aac)$/i;
let job;   // {id, song, step, done, error}

const slug = name => name.replace(/\.[^.]+$/, '').replace(/[^\w\- ()]+/g, '').trim().slice(0, 60) || 'song';

function list() {
  if (!fs.existsSync(COVERS)) return [];
  return fs.readdirSync(COVERS).filter(id => fs.existsSync(path.join(COVERS, id, 'cover.wav')))
    .map(id => ({id, redo: fs.existsSync(path.join(COVERS, id, 'stems', 'vocals.wav')), ...JSON.parse(fs.readFileSync(path.join(COVERS, id, 'info.json'), 'utf8')), made: fs.statSync(path.join(COVERS, id, 'cover.wav')).mtimeMs}))
    .sort((a, b) => b.made - a.made);
}

// A short-lived python step (separate / mix); resolves with its stdout lines.
function stage(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(PYTHON, ['-u', path.join(root, 'voice', 'cover.py'), ...args], {cwd: path.join(root, 'voice'), windowsHide: true});
    let out = '', last = '';
    child.stdout.on('data', chunk => {
      out += chunk;
      for (const line of String(chunk).split(/\r?\n/)) if (line.startsWith('COVER_STEP ')) job.step = line.slice(11);
    });
    child.stderr.on('data', chunk => {
      const text = String(chunk).trim().split(/\r?\n/).filter(l => /error|exception|failed/i.test(l) && !/HF_TOKEN|HF Hub/.test(l)).pop();
      if (text) last = text;
    });
    child.on('exit', code => code ? reject(new Error(last || 'code ' + code)) : resolve(out));
  });
}

// A song needs the RAM and GPU that Ollama's loaded model holds; it reloads on the next chat.
async function unloadOllama() {
  const host = process.env.OLLAMA_HOST ? (/^https?:/.test(process.env.OLLAMA_HOST) ? process.env.OLLAMA_HOST : 'http://' + process.env.OLLAMA_HOST) : 'http://127.0.0.1:11434';
  try {
    const {models = []} = await fetch(host + '/api/ps').then(r => r.json());
    for (const {name} of models) await fetch(host + '/api/generate', {method: 'POST', body: JSON.stringify({model: name, keep_alive: 0})});
    if (models.length) await new Promise(done => setTimeout(done, 1500));
  } catch {}
}

// Separate in its own process, re-sing on Lia's already-loaded voice worker (no second
// copy of the model in memory), then mix.
async function makeCover(id, song, pitch, title, rvcWorker, comfort = true) {
  job = {id, song: title, step: 'starting', done: false};
  const out = path.join(COVERS, id);
  try {
    job.step = 'making room (Ollama unloads until your next chat)';
    await unloadOllama();
    const separated = song
      ? await stage(['--stage', 'separate', '--song', song, '--out', out, '--pitch', pitch, '--title', title])
      : await stage(['--stage', 'pitch', '--out', out, '--pitch', pitch]);
    const shift = (separated.match(/COVER_PITCH=(-?\d+)/) || [, '0'])[1];
    const info = path.join(out, 'info.json');
    fs.writeFileSync(info, JSON.stringify({...JSON.parse(fs.readFileSync(info, 'utf8')), pitch: Number(shift)}));
    job.step = 'singing it in her voice';
    rvcWorker.close();   // restart her voice now that the GPU is free, so it runs there
    rvcWorker.onProgress = line => { const [, n, of] = line.match(/(\d+)\/(\d+)/) || []; if (of) job.step = `singing it in her voice (${Math.round(100 * n / of)}%)`; };
    const seconds = fs.statSync(path.join(out, 'stems', 'vocals.wav')).size / 176400;
    await rvcWorker.run(['--input', path.join(out, 'stems', 'vocals.wav'), '--output', path.join(out, 'vocals.wav'),
      '--model', path.join(root, VOICE().model), '--index', VOICE().index ? path.join(root, VOICE().index) : '', '--index-rate', '0.6', '--pitch', shift, '--method', 'rmvpe',
      '--chunk-seconds', '8', '--protect', '0.33', '--rms-mix', '0.25', '--filter-radius', '3', ...(comfort ? ['--fit-range', '230:420'] : [])], Math.max(600000, seconds * 20000));
    await stage(['--stage', 'mix', '--out', out]);
  } catch (error) {
    job.error = 'The cover failed: ' + (error.message || error);
    if (/paging file|memory/i.test(job.error)) job.error += ' — the PC ran out of memory. Close some programs (or unload Ollama models) and try again.';
  } finally {
    rvcWorker.onProgress = undefined;
    job.done = true;
    if (song) fs.rm(song, {force: true}, () => {});
  }
}

export async function singRoute(req, res, {rvcWorker}) {
  if (!req.url.startsWith('/api/sing/')) return false;
  const url = new URL(req.url, 'http://x');
  const route = decodeURIComponent(url.pathname).slice('/api/sing'.length);
  const send = (status, data) => { res.writeHead(status, {'content-type': 'application/json', 'cache-control': 'no-store'}); res.end(JSON.stringify(data)); };
  if (req.method === 'POST' && req.headers.origin && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(req.headers.origin)) {
    res.writeHead(403); res.end(); return true;
  }
  if (route === '/list') return send(200, {covers: list(), job}), true;
  if (route === '/make' && req.method === 'POST') {
    if (job && !job.done) return send(409, {error: 'She is still singing the last song.'}), true;
    const name = url.searchParams.get('name') || '';
    if (!AUDIO.test(name)) return send(400, {error: 'Pick an audio file (mp3, wav, flac, ogg, m4a).'}), true;
    const id = slug(name) + '-' + Date.now().toString(36);
    fs.mkdirSync(path.join(COVERS, id), {recursive: true});
    const song = path.join(COVERS, id + path.extname(name).toLowerCase());
    let size = 0;
    const file = fs.createWriteStream(song);
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 200 * 2 ** 20) { file.destroy(); fs.rmSync(song, {force: true}); return send(413, {error: 'That file is over 200 MB.'}), true; }
      file.write(chunk);
    }
    await new Promise(done => file.end(done));
    const pitch = /^(auto|-?\d{1,2})$/.test(url.searchParams.get('pitch') || '') ? url.searchParams.get('pitch') : 'auto';
    makeCover(id, song, pitch, name, rvcWorker, url.searchParams.get('comfort') !== '0');
    return send(200, {ok: true, id}), true;
  }
  const file = route.match(/^\/file\/([\w\- ()]+)\/(cover|vocals)\.wav$/);
  if (file && req.method === 'GET') {
    const target = path.join(COVERS, file[1], file[2] + '.wav');
    if (!fs.existsSync(target)) return send(404, {error: 'Not found'}), true;
    const size = fs.statSync(target).size, range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
    if (range) {
      const start = Number(range[1] || 0), end = Math.min(size - 1, Number(range[2] || size - 1));
      res.writeHead(206, {'content-type': 'audio/wav', 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes', 'content-length': end - start + 1});
      fs.createReadStream(target, {start, end}).pipe(res);
    } else {
      res.writeHead(200, {'content-type': 'audio/wav', 'accept-ranges': 'bytes', 'content-length': size});
      fs.createReadStream(target).pipe(res);
    }
    return true;
  }
  if (route.startsWith('/remake/') && req.method === 'POST') {
    const id = route.slice(8);
    if (!/^[\w\- ()]+$/.test(id) || !fs.existsSync(path.join(COVERS, id, 'stems', 'vocals.wav'))) return send(404, {error: 'That cover is too old to re-sing: choose the song again.'}), true;
    if (job && !job.done) return send(409, {error: 'She is still singing the last song.'}), true;
    const pitch = /^(auto|-?\d{1,2})$/.test(url.searchParams.get('pitch') || '') ? url.searchParams.get('pitch') : 'auto';
    makeCover(id, null, pitch, JSON.parse(fs.readFileSync(path.join(COVERS, id, 'info.json'), 'utf8')).song, rvcWorker, url.searchParams.get('comfort') !== '0');
    return send(200, {ok: true, id}), true;
  }
  if (route.startsWith('/delete/') && req.method === 'POST') {
    const id = route.slice(8);
    if (!/^[\w\- ()]+$/.test(id)) return send(400, {error: 'Bad cover'}), true;
    fs.rmSync(path.join(COVERS, id), {recursive: true, force: true});
    return send(200, {ok: true}), true;
  }
  return send(404, {error: 'Unknown sing route'}), true;
}
