import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const response = await fetch('http://127.0.0.1:4173/api/voice', {
  method:'POST', headers:{'content-type':'application/json'},
  body:JSON.stringify({text:'\u3053\u3093\u306b\u3061\u306f\u3002',language:'auto',mode:'amiya-online',emotion:'happy'})
});
assert.equal(response.status,200, response.ok ? '' : await response.text());
assert.equal(response.headers.get('content-type'),'audio/wav');
const audio = Buffer.from(await response.arrayBuffer());
assert.equal(audio.toString('ascii',0,4),'RIFF');
assert(audio.length > 1000);
const success = JSON.parse(await readFile('voice/last-success.json','utf8'));
assert.equal(success.mode,'amiya-online');
const browser = await chromium.launch({channel:'msedge',headless:true});
try {
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:4173');
  assert.equal(await page.locator('#voiceSelect').inputValue(),'amiya-online');
  const decoded = await page.evaluate(async bytes => {
    const context = new AudioContext();
    try {
      const buffer = await context.decodeAudioData(new Uint8Array(bytes).buffer);
      const samples = buffer.getChannelData(0);
      return {duration:buffer.duration, rms:Math.sqrt(samples.reduce((sum,value) => sum+value*value,0)/samples.length)};
    } finally { await context.close(); }
  }, Array.from(audio));
  assert(decoded.duration > .3);
  assert(decoded.rms > .001);
  await page.click('[data-view="settings"]');
  await page.selectOption('#voiceSelect','amiya');
  await page.reload();
  assert.equal(await page.locator('#voiceSelect').inputValue(),'amiya');
  console.log('PASS Japanese online synthesis -> local Amiya conversion -> playable WAV',decoded);
  console.log('PASS multilingual default and saved offline preference');
} finally { await browser.close(); }
