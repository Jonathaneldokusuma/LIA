// "Watch me play": Lia looks at screenshots of the game YOU are playing and reacts like a co-host.
// Read-only: nothing here sends input to any game. Screenshots are never stored; only the last
// short description is kept in memory so she can talk about the match in normal chat.
import { describeImage, validateImage } from '../../vision.js';
import { complete } from '../../memory.js';

let latest = {text:'', at:0, game:''};
const OLLAMA = (process.env.LIA_OLLAMA_URL || 'http://127.0.0.1:11434/api/chat').replace(/\/api\/chat$/, '');
// Vision-language models that can look and comment in one step, best first.
const SMART_EYES = [/^qwen2\.5vl/, /^qwen3-vl/, /^gemma3(?!.*:1b)/, /^minicpm-v/, /^llava-phi3/, /^llava/];
let eyesCache = {at:0, name:null};

async function visionModel() {
  if (process.env.LIA_WATCH_MODEL) return process.env.LIA_WATCH_MODEL;
  if (Date.now() - eyesCache.at < 60000) return eyesCache.name;
  try {
    const names = ((await (await fetch(OLLAMA + '/api/tags', {signal:AbortSignal.timeout(2000)})).json()).models || []).map(m => m.name);
    eyesCache = {at:Date.now(), name:SMART_EYES.map(p => names.find(n => p.test(n))).find(Boolean) || null};
  } catch { eyesCache = {at:Date.now(), name:null}; }
  return eyesCache.name;
}

async function ollamaChat(name, messages, seconds) {
  const response = await fetch(OLLAMA + '/api/chat', {method:'POST', headers:{'content-type':'application/json'},
    signal:AbortSignal.timeout(seconds * 1000),
    body:JSON.stringify({model:name, messages, stream:false, keep_alive:'30m', // Same num_ctx as normal chat: any different load option makes Ollama reload the whole model.
    options:{temperature:0.8, num_predict:90, num_ctx:Number(process.env.LIA_NUM_CTX || 4096)}})});
  const data = await response.json();
  if (!response.ok) throw new Error(`Vision unavailable: ${data.error || response.status}`);
  return data.message?.content?.trim() || '';
}

const LOOK = `This is a screenshot of a video game the user is playing right now (often a Roblox first-person shooter).
Describe briefly and factually: is the player alive, dead/spectating, in a menu, buy screen or scoreboard?
Any visible enemies, kill feed text, score, round number, timer, health, ammo, money, or messages like "bomb planted", "round won/lost", "defused", "ace"?
Only report what is visible.`;

export async function watchRoute(req, res, {model, persona}) {
  if (req.url !== '/api/watch/comment') return false;
  if (req.method !== 'POST' || (req.headers.origin && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(req.headers.origin))) {
    res.writeHead(403); res.end(); return true;
  }
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 2_000_000) break; }
  try {
    const input = JSON.parse(body || '{}');
    const image = validateImage(input.image);
    if (!image) throw new Error('No screenshot.');
    const game = typeof input.game === 'string' ? input.game.slice(0, 60) : 'a shooter';
    const recent = Array.isArray(input.recent) ? input.recent.filter(l => typeof l === 'string').slice(-4).map(l => l.slice(0, 200)) : [];
    const code = typeof input.language === 'string' && /^[a-z]{2,3}/i.test(input.language) ? input.language.slice(0, 2).toLowerCase() : '';
    let languageName = 'the language the user usually speaks';
    try { if (code) languageName = new Intl.DisplayNames(['en'], {type:'language'}).of(code); } catch {}

    const ambient = input.ambient === true;
    const role = ambient ? `${persona}

You just glanced at the user's computer screen on your own (they did not ask). You do not control anything.
Only speak if something is genuinely interesting, funny, or worth a friendly remark: a game, a video, music, art, code, a page they are reading.
ONE short spoken sentence (max 16 words), in ${languageName}, natural and specific, like a friend looking over their shoulder.
PRIVACY: never read out or mention passwords, codes, bank or payment details, private messages, emails, names of contacts, or anything that looks personal. If the screen shows any of that, reply exactly: SKIP
Don't repeat or paraphrase your recent lines. Most of the time, reply exactly: SKIP
No emojis, no stage directions, no quotation marks.` : `${persona}

Right now the USER is playing ${game} and you, Lia, are watching their screen like a stream co-host sitting next to them. You do not control the game.
React to what is happening in ONE short spoken sentence (max 16 words), in ${languageName}. Talk TO the user ("you", "nice shot", "watch left").
Be lively and specific: hype kills and round wins, tease deaths and misses kindly, give quick callouts if you see an enemy, comment on money/buys.
Don't repeat or paraphrase your recent lines. If nothing new or interesting is visible, reply with exactly: SKIP
No emojis, no stage directions, no quotation marks.`;
    const eyes = await visionModel();
    if (!ambient) lighten(eyes || 'moondream:latest');
    let line;
    if (eyes) {
      // One step: a real vision-language model looks and talks at once (faster, reads HUD text better).
      const answer = await ollamaChat(eyes, [
        {role:'system', content:role},
        {role:'user', content:`This is their screen right now. First line (never include private details): a short factual note of what you see (HUD, kill feed, round, money, enemies). Second line: your one sentence in ${languageName}, or SKIP.\nYour recent lines (don't repeat): ${recent.join(' | ') || 'none'}`, images:[image]}
      ], 180);   // first load of the model can take a while on a busy PC
      const [note, ...rest] = answer.split('\n').map(s => s.trim()).filter(Boolean);
      latest = {text:note || answer, at:Date.now(), game, ambient};
      line = rest.join(' ') || note || '';
    } else {
      // Fallback: moondream describes, the chat model writes the line.
      const seen = await describeImage(image, LOOK, AbortSignal.timeout(90000), {maxWords:140, keepAlive:'30m'});
      const changed = seen !== latest.text;
      latest = {text:seen, at:Date.now(), game, ambient};
      line = await complete(model, [
        {role:'system', content:role},
        {role:'user', content:`What you see on their screen now:\n${seen}\n\nYour recent lines (don't repeat): ${recent.join(' | ') || 'none'}\n${changed ? '' : 'The screen looks the same as last time.\n'}Your one sentence in ${languageName}, or SKIP:`}
      ], {temperature:0.9, num_predict:60});
    }
    const text = line.trim().replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '').trim().replace(/^(line\s*2|second line)\s*:\s*/i, '').replace(/^["']|["']$/g, '');
    res.writeHead(200, {'content-type':'application/json'});
    res.end(JSON.stringify({text:/^skip\b/i.test(text) || !text ? '' : text}));
  } catch (error) {
    res.writeHead(error.message?.includes('Vision') ? 503 : 400, {'content-type':'application/json'});
    res.end(JSON.stringify({error:error.message}));
  }
  return true;
}

// While she watches, Lia keeps ONE model in memory and stays out of the game's way.
export function watchingNow() { return !latest.ambient && Date.now() - latest.at < 45000; }
export async function watchChatModel() { return watchingNow() ? visionModel() : null; }

let lightened = 0;
async function lighten(keep) {
  if (Date.now() - lightened < 60000) return;
  lightened = Date.now();
  try {
    // Unload every other model (chat, embeddings, moondream) so Roblox gets the RAM and VRAM.
    const running = ((await (await fetch(OLLAMA + '/api/ps', {signal:AbortSignal.timeout(2000)})).json()).models || []).map(m => m.name);
    await Promise.all(running.filter(n => n !== keep).map(n => fetch(OLLAMA + '/api/generate', {method:'POST',
      headers:{'content-type':'application/json'}, body:JSON.stringify({model:n, keep_alive:0})}).catch(() => {})));
  } catch {}
  // Let the game win CPU fights: Ollama and the voice workers run below normal priority.
  const { exec } = await import('node:child_process');
  exec('powershell -NoProfile -Command "Get-Process ollama*,python -ErrorAction SilentlyContinue | ForEach-Object { try { $_.PriorityClass = \'BelowNormal\' } catch {} }"', {windowsHide:true});
}

// Lets normal chat know what she last saw ("did you see that clutch?").
export function watchContext() {
  if (!latest.text || Date.now() - latest.at > 120000) return '';
  return latest.ambient ? `\nYou glanced at the user's screen a moment ago: ${latest.text.slice(0, 400)}` : `\nYou are watching the user play ${latest.game}. Last thing you saw on their screen: ${latest.text.slice(0, 600)}`;
}
