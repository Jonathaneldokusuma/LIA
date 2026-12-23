import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { validateImage } from './vision.js';
import { readFile } from 'node:fs/promises';
assert.throws(() => validateImage('not an image'));
assert.throws(() => validateImage(Buffer.from('fake').toString('base64')));
assert.throws(() => validateImage('a'.repeat(1500001)));
const browser = await chromium.launch({headless:true});
// A real WAV exercises playback and Web Audio; only recognition and the server are mocked.
const sampleRate = 22050, samples = sampleRate * 4;
const wav = Buffer.alloc(44 + samples * 2);
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8,4); wav.write('WAVEfmt ',8);
wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
wav.writeUInt32LE(sampleRate,24); wav.writeUInt32LE(sampleRate * 2,28); wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34);
wav.write('data',36); wav.writeUInt32LE(samples * 2,40);
for (let i=0;i<samples;i++) wav.writeInt16LE(Math.round(Math.sin(i * 440 * 2 * Math.PI / sampleRate) * 9000),44+i*2);
const playbackAudio = process.env.LIA_VOICE_FIXTURE ? await readFile(process.env.LIA_VOICE_FIXTURE) : wav;
try {
  const page = await browser.newPage({viewport:{width:1280,height:900}});
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    window.SpeechRecognition = window.webkitSpeechRecognition = class {
      start() { window.testRecognition = this; this.onstart?.(); }
      abort() { if (window.testRecognition === this) window.testRecognition = undefined; this.onend?.(); }
      stop() { this.onend?.(); }
    };
    window.browserSpeechCalls = 0;
    window.speechSynthesis.speak = () => { window.browserSpeechCalls++; };
    window.speechSynthesis.cancel = () => {};
  });
  await page.route('**/api/history', route => route.fulfill({json:[]}));
  let voiceSent;
  let voiceRequests = [];
  await page.route('**/api/voice', route => { voiceSent = route.request().postDataJSON(); voiceRequests.push(voiceSent); return route.fulfill({contentType:'audio/wav',body:playbackAudio}); });
  let sent;
  await page.route('**/api/chat', route => {
    sent = route.request().postDataJSON();
    return route.fulfill({json:{answer:'A red square.', language:'en', model:'test', emotion:'happy'}});
  });
  await page.goto('http://127.0.0.1:4173');
  await page.waitForFunction(() => !!window.liaLive2D);
  await page.evaluate(() => window.liaLive2D.internalModel.on('beforeModelUpdate', () => {
    window.renderedMouthOpen = window.liaLive2D.internalModel.coreModel.getParameterValueById('ParamMouthOpenY');
  }));
  // Generate a real decodable image without requiring external fixtures.
  const png = await page.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width=80; canvas.height=80; const c=canvas.getContext('2d'); c.fillStyle='red'; c.fillRect(0,0,80,80); return canvas.toDataURL().split(',')[1]; });
  await page.locator('#imageInput').setInputFiles({name:'red.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await page.waitForFunction(() => !!window.liaLive.image);
  await page.locator('#liveToggle').click();
  await page.evaluate(() => { const result = [{transcript:'What do you see?'}]; result.isFinal=true; window.testRecognition.onresult({results:[result]}); });
  await page.waitForFunction(() => window.liaSpeaking && window.liaMouthLevel?.() > .05);
  await page.waitForFunction(() => window.renderedMouthOpen > .05);
  assert.equal(voiceSent.mode,'amiya-online');
  assert.equal(voiceSent.text,'A red square.');
  assert.equal(await page.evaluate(() => window.browserSpeechCalls),0);
  assert.equal(await page.evaluate(() => !!window.testRecognition),false, 'Microphone must remain off during voice playback');
  assert.ok(sent.image); validateImage(sent.image);
  assert.equal(await page.locator('#imagePreview').isVisible(),false);
  assert.equal(await page.evaluate(() => window.liaLive.active),true);
  await page.waitForFunction(() => !!window.testRecognition);
  await page.evaluate(() => { const result=[{transcript:'Say hello again'}];result.isFinal=true;window.testRecognition.onresult({results:[result]}); });
  await page.waitForFunction(() => window.liaSpeaking);
  await page.locator('#liveInterrupt').click();
  await page.waitForFunction(() => !!window.testRecognition && !window.liaSpeaking);
  assert.equal(await page.evaluate(() => document.querySelector('audio').paused),true);
  await page.locator('#liveToggle').click();
  assert.equal(await page.evaluate(() => window.liaLive.active),false);
  assert.equal(await page.locator('#liveInterrupt').isVisible(),false);
  const longAnswer = 'This is the first spoken sentence. '.repeat(7).trim();
  await page.route('**/api/chat', route => route.fulfill({json:{answer:longAnswer,language:'en',model:'test',emotion:'happy'}}));
  voiceRequests = [];
  await page.locator('#liveToggle').click();
  await page.evaluate(() => { const result=[{transcript:'Tell me more'}];result.isFinal=true;window.testRecognition.onresult({results:[result]}); });
  await page.waitForFunction(() => window.liaSpeaking);
  assert.ok(voiceRequests.length >= 2, 'Next audio must be prefetched while the first chunk plays');
  assert.ok(voiceRequests[0].text.length <= 120);
  await page.waitForFunction(() => !!window.testRecognition);
  assert.equal(voiceRequests.map(r => r.text).join(' ').replace(/\s+/g,' '),longAnswer);
  await page.locator('#liveToggle').click();
  await page.route('**/api/voice', route => route.fulfill({status:500,json:{error:'Voice provider unavailable'}}));
  await page.locator('#liveToggle').click();
  await page.evaluate(() => { const result=[{transcript:'Try voice'}];result.isFinal=true;window.testRecognition.onresult({results:[result]}); });
  await page.waitForFunction(() => !window.liaLive.active);
  assert.match(await page.locator('#liveStatus').textContent(), /Voice provider unavailable/);
  for (const viewport of [{width:1280,height:900},{width:390,height:844}]) {
    await page.setViewportSize(viewport);
    const box = await page.locator('#chatForm').boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= viewport.height);
  }
  assert.deepEqual(errors, []);
  await page.screenshot({path:'data/live-upgrade-preview.png'});
  console.log('Live checks passed: image encoding and forwarding, hands-free turn, speech, automatic re-listening, stop, desktop/mobile composer layout.');
} finally { await browser.close(); }
