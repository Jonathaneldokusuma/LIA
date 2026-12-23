import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { partialAnswer, readJsonLines } from './ollama-client.js';

assert.equal(partialAnswer('{"answer":"Hello\\nworld\\u00e9'), 'Hello\nworldé');
assert.equal(partialAnswer('{"answer":"Hi\\u00'), 'Hi');
assert.equal(partialAnswer('{"answer":"say \\"hi\\""}'), 'say "hi"');
assert.equal(partialAnswer('{"emotion":"neutral"'), '');
const bytes = new TextEncoder().encode('{"text":"日本語"}\n{"done":true}');
const split = new ReadableStream({start(c) { for (const byte of bytes) c.enqueue(Uint8Array.of(byte)); c.close(); }});
const decoded = []; for await (const line of readJsonLines(split)) decoded.push(line);
assert.equal(decoded[0].text, '日本語'); assert.equal(decoded[1].done, true);

let cancelled = false;
let imageSeen = false;
let observationSeen = false;
const mock = http.createServer(async (req, res) => {
  let raw = ''; for await (const chunk of req) raw += chunk;
  const request = raw ? JSON.parse(raw) : {};   // GET /api/tags (vision model lookup) has no body
  if (!request.messages?.length) { res.writeHead(404); res.end('{"error":"not supported by mock"}'); return; }
  if (request.model === 'moondream') {
    imageSeen = request.messages[0].images?.[0]?.startsWith('/9j/');
    res.end(JSON.stringify({message:{content:'A red square is visible.'}})); return;
  }
  if (request.messages.some(m => m.content.includes('A red square is visible.'))) observationSeen = true;
  if (request.model === 'missing') { res.writeHead(404); res.end('{"error":"model not found"}'); return; }
  if (request.model === 'slow') {
    res.on('close', () => { cancelled = true; });
    res.writeHead(200, {'content-type':'application/x-ndjson'});
    res.write(JSON.stringify({message:{content:'{"answer":"Starting'}}) + '\n');
    return;
  }
  res.writeHead(200, {'content-type':'application/x-ndjson'});
  for (const content of ['{"answer":"Hello', '\\n世界', '","emotion":"happy","language":"en"}']) {
    res.write(JSON.stringify({message:{content}}) + '\n');
  }
  res.end(JSON.stringify({done:true, eval_count:20, eval_duration:1e9}) + '\n');
});
mock.listen(0, '127.0.0.1'); await once(mock, 'listening');
const dataDir = await mkdtemp(path.join(tmpdir(), 'lia-stream-'));
const port = 14173;
const child = spawn(process.execPath, ['server.js'], {cwd:process.cwd(), windowsHide:true, env:{...process.env, LIA_PORT:String(port), LIA_DATA_DIR:dataDir, LIA_OLLAMA_URL:`http://127.0.0.1:${mock.address().port}`}, stdio:'pipe'});
const base = `http://127.0.0.1:${port}`;
const post = (body, signal) => fetch(base + '/api/chat', {method:'POST',headers:{'content-type':'application/json'}, body:JSON.stringify({messages:[{role:'user',content:'Hello'}], ...body}), signal});
try {
  await new Promise((resolve,reject) => { const timeout = setTimeout(() => reject(Error('Server startup timed out')), 10000); child.stdout.once('data', () => {clearTimeout(timeout);resolve();}); child.once('error',reject); });
  const response = await post({stream:true});
  const events = []; for await (const event of readJsonLines(response.body)) events.push(event);
  assert.equal(events[0].type, 'status');
  assert.ok(events.some(e => e.type === 'draft' && e.answer === 'Hello'));
  assert.equal(events.at(-1).answer, 'Hello\n世界');
  assert.equal(events.at(-1).stats.tokensPerSecond, 20);
  const history = JSON.parse(await readFile(path.join(dataDir,'chatlog.json')));
  assert.equal(history.length, 2);
  assert.equal((await post({image:'invalid'})).status, 400);
  const image = Buffer.from([255,216,255,224,1,2,3]).toString('base64');
  assert.equal((await (await post({image})).json()).answer, 'Hello\n世界');
  assert.ok(imageSeen && observationSeen, 'Vision image must reach vision model and its observation must reach the chat model');
  assert.equal((await (await post({stream:false})).json()).answer, 'Hello\n世界');
  const failed = []; for await (const e of readJsonLines((await post({stream:true, model:'missing'})).body)) failed.push(e);
  assert.equal(failed.at(-1).type,'error');
  const abort = new AbortController();
  const slow = await post({stream:true, model:'slow'}, abort.signal);
  const iterator = readJsonLines(slow.body)[Symbol.asyncIterator]();
  await iterator.next(); await iterator.next(); abort.abort();
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(cancelled,true);
  const savedHistory = await readFile(path.join(dataDir,'chatlog.json'), 'utf8');
  assert.equal(JSON.parse(savedHistory).length,6, 'Cancelled and failed replies must not enter history');
  assert.ok(!savedHistory.includes(image), 'Raw images must not be persisted');
  console.log('Streaming integration passed: partial text, Unicode, final metadata, regular JSON, errors, cancellation, and history integrity.');
} finally {
  child.kill(); mock.closeAllConnections(); mock.close();
  await once(child,'exit'); await rm(dataDir,{recursive:true,force:true});
}
