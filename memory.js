// Semantic recall, rolling conversation summaries and memory suggestions.
// Everything runs on the local Ollama server; if the embedding model is missing,
// callers fall back to keyword recall automatically.
import { createHash } from 'node:crypto';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';

const ollama = () => (process.env.LIA_OLLAMA_URL || 'http://127.0.0.1:11434/api/chat').replace(/\/api\/chat$/, '');
const EMBED_MODEL = process.env.LIA_EMBED_MODEL || 'nomic-embed-text';
const MAX_CACHE = 6000;

async function atomicWrite(file, value) {
  await mkdir(path.dirname(file), {recursive:true});
  await writeFile(file + '.tmp', JSON.stringify(value), 'utf8');
  await rename(file + '.tmp', file);
}

export class Memory {
  constructor(dataDir) {
    this.cacheFile = path.join(dataDir, 'embeddings.json');
    this.summaryFile = path.join(dataDir, 'summary.json');
    this.cache = undefined; this.dirty = false; this.available = undefined; this.summarizing = false;
  }
  async load() {
    if (this.cache) return;
    try { this.cache = new Map(Object.entries(JSON.parse(await readFile(this.cacheFile, 'utf8')))); }
    catch { this.cache = new Map(); }
  }
  async save() {
    if (!this.dirty) return;
    this.dirty = false;
    const entries = [...this.cache].slice(-MAX_CACHE);
    this.cache = new Map(entries);
    await atomicWrite(this.cacheFile, Object.fromEntries(entries)).catch(() => {});
  }
  key(text) { return createHash('sha1').update(text).digest('base64url').slice(0, 20); }

  async embed(texts, signal) {
    await this.load();
    const keys = texts.map(t => this.key(t));
    const missing = [...new Set(texts.filter((t, i) => !this.cache.has(keys[i])))];
    for (let i = 0; i < missing.length; i += 48) {
      const batch = missing.slice(i, i + 48);
      const response = await fetch(ollama() + '/api/embed', {method:'POST', headers:{'content-type':'application/json'},
        signal: AbortSignal.any([AbortSignal.timeout(i ? 20000 : 6000), ...(signal ? [signal] : [])]),
        body: JSON.stringify({model:EMBED_MODEL, input:batch.map(t => t.slice(0, 2000)), keep_alive:'30m'})});
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.embeddings)) throw new Error(data.error || 'Embedding failed');
      batch.forEach((text, n) => this.cache.set(this.key(text), data.embeddings[n].map(v => Math.round(v * 1e4) / 1e4)));
      this.dirty = true;
    }
    return keys.map(k => this.cache.get(k));
  }

  // Returns a sync relevance(text) function for buildContext, or undefined to use keywords.
  async relevance(query, texts, signal) {
    if (this.available === false && Date.now() - this.checkedAt < 300000) return undefined;
    try {
      const unique = [...new Set(texts)].slice(-2500);
      const [q, ...vectors] = await this.embed([query, ...unique], signal);
      this.available = true;
      const scores = new Map(unique.map((t, i) => [t, cosine(q, vectors[i])]));
      this.save();
      return text => scores.get(text);
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      this.available = false; this.checkedAt = Date.now();
      return undefined;
    }
  }

  async summary() {
    try { return JSON.parse(await readFile(this.summaryFile, 'utf8')); } catch { return {upTo:0, text:''}; }
  }

  // Fold older turns (outside the recent window) into one short rolling summary.
  async summarize(log, model, keepRecent = 30) {
    if (this.summarizing) return;
    const state = await this.summary();
    const end = log.length - keepRecent;
    if (end - state.upTo < 20) return;
    this.summarizing = true;
    try {
      const chunk = log.slice(state.upTo, end).map(m => `${m.role === 'user' ? 'User' : 'Lia'}: ${String(m.content).slice(0, 600)}`).join('\n');
      const text = await complete(model, [
        {role:'system', content:'You maintain a compact memory of a long-running chat between a user and their AI companion Lia. Merge the previous summary with the new conversation. Keep durable facts about the user (name, preferences, projects, plans, important events), open tasks, and running topics. Drop small talk. Write at most 12 short bullet points in the user\'s main language. Output only the bullets.'},
        {role:'user', content:`Previous summary:\n${state.text || '(none)'}\n\nNew conversation:\n${chunk.slice(-12000)}`}
      ], {num_predict:450});
      if (text.trim()) await atomicWrite(this.summaryFile, {upTo:end, text:text.trim().slice(0, 2500), date:new Date().toISOString()});
    } catch (error) { console.error('Summary:', error.message); }
    finally { this.summarizing = false; }
  }
  async resetSummary() { await atomicWrite(this.summaryFile, {upTo:0, text:''}); }
}

export async function suggestMemories(model, user, assistant, existing = []) {
  const text = await complete(model, [
    {role:'system', content:'Extract durable facts worth remembering long-term about the USER from their message: name, preferences, relationships, goals, projects, important dates, recurring needs. Ignore questions, small talk, temporary moods, and anything Lia said. Do not repeat facts already known. Write each fact as one short third-person sentence in the user\'s language, e.g. "User\'s name is Eldo." Return JSON {"facts": [...]} with 0 to 3 items; usually 0.'},
    {role:'user', content:`Already known:\n${JSON.stringify(existing.slice(-40))}\n\nUser message:\n${user.slice(0, 3000)}\n\nLia reply (context only):\n${assistant.slice(0, 1000)}`}
  ], {num_predict:200}, {type:'object', properties:{facts:{type:'array', items:{type:'string'}, maxItems:3}}, required:['facts']});
  const known = new Set(existing.map(e => e.toLowerCase()));
  return (JSON.parse(text).facts || []).map(f => String(f).trim()).filter(f => f.length > 3 && f.length < 300 && !known.has(f.toLowerCase())).slice(0, 3);
}

export async function complete(model, messages, options = {}, format) {
  const response = await fetch(ollama() + '/api/chat', {method:'POST', headers:{'content-type':'application/json'},
    signal:AbortSignal.timeout(90000),
    body:JSON.stringify({model, messages, stream:false, keep_alive:'30m', ...(format ? {format} : {}), options:{temperature:0.2, num_ctx:4096, ...options}})});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Ollama ${response.status}`);
  return data.message?.content || '';
}

function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0, x = 0, y = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; }
  return dot / (Math.sqrt(x * y) || 1);
}
