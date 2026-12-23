// Takes README screenshots from a throwaway Lia server with empty memory (no personal chats).
// Usage: node tools/screenshots.mjs
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const port = 4199;
const data = await mkdtemp(path.join(os.tmpdir(), 'lia-shots-'));
await writeFile(path.join(data, 'chatlog.json'), JSON.stringify([
  {role:'user', content:'Pick a song for tonight. Your choice, not mine.', date:new Date().toISOString()},
  {role:'assistant', content:"Uso by SID. It's fast, a little sad, and I want to try it in osu! later. Want to hear me fail the stream at the end?", date:new Date().toISOString()}
]));
const server = spawn('node', ['server.js'], {cwd:root, env:{...process.env, LIA_PORT:String(port), LIA_DATA_DIR:data}, stdio:'ignore'});
const url = `http://127.0.0.1:${port}`;
for (let i = 0; i < 60; i++) { try { if ((await fetch(url + '/api/voice/languages')).ok) break; } catch {} await new Promise(r => setTimeout(r, 500)); }

const out = path.join(root, 'docs');
await mkdir(out, {recursive:true});
const browser = await chromium.launch({channel:'msedge', headless:true});
try {
  const page = await browser.newPage({viewport:{width:1280, height:760}});
  await page.goto(url + '/');
  await page.waitForTimeout(6000);                   // Live2D model + history
  await page.screenshot({path:path.join(out, 'chat.png')});
  await page.click('[data-view="osu"]').catch(() => {});
  await page.waitForTimeout(1500);
  await page.screenshot({path:path.join(out, 'osu.png')});
  await page.click('[data-view="settings"]').catch(() => {});
  await page.waitForTimeout(1200);
  await page.screenshot({path:path.join(out, 'settings.png')});
} finally {
  await browser.close();
  server.kill();
}
console.log('saved to', out);
