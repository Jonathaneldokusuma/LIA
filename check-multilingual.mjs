import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
const base = process.env.LIA_TEST_URL || 'http://127.0.0.1:4174';
const languages = await fetch(`${base}/api/voice/languages`).then(r => r.json());
assert.deepEqual(Object.keys(languages), ['en','id','es','fr']);
for (const body of [{text:'Hello',language:'ja'}, {text:'Hello',mode:'invalid'}, {text:''}]) {
  const response = await fetch(`${base}/api/voice`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal(response.status,400);
}
for (const [language, config] of Object.entries(languages)) {
  const response = await fetch(`${base}/api/voice`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:config.sample,language,mode:'amiya'})});
  const audio = Buffer.from(await response.arrayBuffer());
  assert.equal(response.status,200,audio.toString());
  assert.equal(audio.toString('ascii',0,4),'RIFF');
  assert.ok(audio.length > 10000);
  await writeFile(`voice/preview-${language}-amiya.wav`,audio);
  console.log(`PASS Amiya API: ${language}, ${audio.length} bytes`);
}
const response = await fetch(`${base}/api/voice`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:'Hello, I am Lia. Halo, aku Lia.',language:'auto',mode:'natural'})});
assert.equal(response.status,200,await response.clone().text());
assert.equal(Buffer.from(await response.arrayBuffer()).toString('ascii',0,4),'RIFF');
console.log('PASS mixed-language natural API');
