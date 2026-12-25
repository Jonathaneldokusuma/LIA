// Lia sings covers: upload a song, voice/cover.py turns its vocals into her voice.
// Covers stay in data/covers (not committed) and are only served to this computer.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PYTHON = path.join(root, 'voice', 'venv', 'Scripts', 'python.exe');
const COVERS = path.join(root, 'data', 'covers');
const AUDIO = /\.(mp3|wav|flac|ogg|m4a|opus|aac)$/i;
let job;   // {id, song, step, done, error}

const slug = name => name.replace(/\.[^.]+$/, '').replace(/[^\w\- ()]+/g, '').trim().slice(0, 60) || 'song';

function list() {
  if (!fs.existsSync(COVERS)) return [];
  return fs.readdirSync(COVERS).filter(id => fs.existsSync(path.join(COVERS, id, 'cover.wav')))
    .map(id => ({id, ...JSON.parse(fs.readFileSync(path.join(COVERS, id, 'info.json'), 'utf8')), made: fs.statSync(path.join(COVERS, id, 'cover.wav')).mtimeMs}))
    .sort((a, b) => b.made - a.made);
}

function makeCover(id, song, pitch, title) {
  job = {id, song: title, step: 'starting', done: false};
  const child = spawn(PYTHON, ['-u', path.join(root, 'voice', 'cover.py'), '--song', song, '--out', path.join(COVERS, id), '--pitch', pitch, '--title', title],
    {cwd: path.join(root, 'voice'), windowsHide: true});
  let buffer = '', last = '';
  child.stdout.on('data', chunk => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/); buffer = lines.pop();
    for (const line of lines) {
      if (line.startsWith('COVER_STEP ')) job.step = line.slice(11);
      const part = line.match(/^RVC_CHUNK (\d+)\/(\d+)/);
      if (part) job.step = `singing it in her voice (${Math.round(100 * part[1] / part[2])}%)`;
    }
  });
  child.stderr.on('data', chunk => { const text = String(chunk).trim().split(/\r?\n/).pop(); if (text && !/%\||it\/s|INFO/.test(text)) last = text; });
  child.on('exit', code => {
    job.done = true;
    if (code) job.error = `The cover failed: ${last || 'code ' + code}`;
    fs.rm(song, {force: true}, () => {});
  });
}

export async function singRoute(req, res) {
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
    makeCover(id, song, pitch, name);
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
  if (route.startsWith('/delete/') && req.method === 'POST') {
    const id = route.slice(8);
    if (!/^[\w\- ()]+$/.test(id)) return send(400, {error: 'Bad cover'}), true;
    fs.rmSync(path.join(COVERS, id), {recursive: true, force: true});
    return send(200, {ok: true}), true;
  }
  return send(404, {error: 'Unknown sing route'}), true;
}
