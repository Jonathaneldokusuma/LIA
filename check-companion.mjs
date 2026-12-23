// Offline checks for streaming speech, tools, semantic memory and emotion-first delivery.
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { wantsTools, runTools, clockContext } from './tools.js';
import { partialDelivery, deliverySchema } from './delivery.js';
import { buildContext } from './intelligence.js';

// --- Speech stream: order, nothing lost, code skipped, abort stops playback ---
globalThis.window = {};
await import('./public/voice-stream.js');
async function speakAll(full, step = 5) {
  const spoken = [];
  const stream = window.liaSpeechStream({request: async t => t, play: async t => { await new Promise(r => setTimeout(r, 1)); spoken.push(t); }});
  for (let i = step; i < full.length; i += step) stream.push(full.slice(0, i));
  stream.push(full); stream.finish(full.trim()); await stream.done;
  return spoken;
}
let spoken = await speakAll(' Halo! Aku Lia, senang bertemu kamu. Ini kalimat kedua yang cukup panjang untuk diuji ya. Kode:\n```js\nconsole.log(1)\n```\nSelesai.');
assert.deepEqual(spoken, ['Halo! Aku Lia, senang bertemu kamu.', 'Ini kalimat kedua yang cukup panjang untuk diuji ya. Kode:', 'Selesai.']);
spoken = await speakAll('Short.');
assert.deepEqual(spoken, ['Short.']);
const long = 'word '.repeat(300).trim();
spoken = await speakAll(long, 17);
assert.equal(spoken.join(' ').split(' ').length, 300, 'Long text without punctuation must be spoken completely');
assert.ok(spoken.every(chunk => chunk.length <= 260));
{
  const played = [];
  const stream = window.liaSpeechStream({request: async t => t, play: async t => { played.push(t); await new Promise(r => setTimeout(r, 30)); }});
  stream.push('First sentence is here now. Second sentence also here. ');
  setTimeout(() => stream.abort(), 10);
  await assert.rejects(stream.done, error => error.name === 'AbortError');
  assert.equal(played.length, 1, 'Abort must stop before the next chunk');
}
{
  const stream = window.liaSpeechStream({request: async () => { throw new Error('voice down'); }, play: async () => {}});
  stream.finish('Hello there, this will fail.');
  await assert.rejects(stream.done, /voice down/);
}

// --- Delivery: emotion is readable before the answer finishes ---
assert.deepEqual(Object.keys(deliverySchema.properties), ['emotion', 'language', 'answer']);
assert.deepEqual(partialDelivery('{"emotion":"happy","language":"id","answer":"Hal'), {emotion:'happy', language:'id'});
assert.equal(partialDelivery('{"emotion":"evil"').emotion, undefined);

// --- Tools ---
assert.ok(wantsTools('Ingatkan aku 10 menit lagi untuk minum', {webSearch:false}));
assert.ok(wantsTools('what is the latest news about Arknights', {webSearch:true}));
assert.ok(!wantsTools('what is the latest news about Arknights', {webSearch:false}), 'Search must be opt-in');
assert.ok(!wantsTools('hai lia apa kabar', {webSearch:true}));
assert.match(clockContext(new Date('2026-12-22T10:00:00')), /2026/);
const mock = http.createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  const body = JSON.parse(raw);
  if (!body.messages) { res.writeHead(404); res.end('{}'); return; }
  const toolResult = body.messages.find(m => m.role === 'tool');
  res.end(JSON.stringify({message: toolResult ? {content:'ok'} : {content:'', tool_calls:[{function:{name:'set_reminder', arguments:{minutes:10, text:'Minum air'}}}]}}));
});
mock.listen(0, '127.0.0.1'); await once(mock, 'listening');
process.env.LIA_OLLAMA_URL = `http://127.0.0.1:${mock.address().port}/api/chat`;
const events = [];
const extra = await runTools([{role:'user', content:'remind me in 10 minutes to drink water'}], 'x', {emit:e => events.push(e)});
assert.equal(events[0].type, 'reminder'); assert.equal(events[0].text, 'Minum air');
const minutes = (Date.parse(events[0].at) - Date.now()) / 60000;
assert.ok(minutes > 9.9 && minutes <= 10.01);
assert.equal(extra.at(-1).role, 'tool');

// --- Semantic memory falls back to keywords when embeddings are unavailable ---
const { Memory } = await import('./memory.js');
const dir = await mkdtemp(path.join(tmpdir(), 'lia-memory-'));
try {
  const memory = new Memory(dir);
  const relevance = await memory.relevance('database Orchid', ['Orchid uses PostgreSQL']);
  assert.equal(relevance, undefined, 'Mock has no /api/embed, so keyword recall must be used');
  const history = [{role:'user', content:'My project Orchid uses PostgreSQL.'}, {role:'assistant', content:'Noted.'}];
  const semantic = text => text.includes('PostgreSQL') ? 0.8 : 0.1;
  const result = buildContext([{role:'user', content:'which db do I use?'}], history, [], 12000, {relevance:semantic, summary:'- User likes tea'});
  assert.match(result.context, /PostgreSQL/, 'Semantic score must recall without shared keywords');
  assert.match(result.context, /User likes tea/);
} finally { mock.close(); await rm(dir, {recursive:true, force:true}); }
console.log('Companion checks passed: streaming speech, emotion-first delivery, tools, reminders, semantic recall fallback, summaries.');
