import assert from 'node:assert/strict';
const base = 'http://127.0.0.1:4173';
for (const [mode, language, text, type] of [
  ['natural','en-US','It is good to see you. How was your day?','audio/wav'],
  ['online','ja-JP','\u3053\u3093\u306b\u3061\u306f\u3002','audio/mpeg']
]) {
  const response = await fetch(`${base}/api/voice`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode,language,text,emotion:'happy'})});
  assert.equal(response.status,200,await response.clone().text().then(t => t.slice(0,200)));
  assert.equal(response.headers.get('content-type'),type);
  assert((await response.arrayBuffer()).byteLength > 1000);
  console.log('PASS API',mode,language);
}
const unsupported = await fetch(`${base}/api/voice`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'natural',language:'ja-JP',text:'Hello'})});
assert.equal(unsupported.status,422);
assert.equal((await unsupported.json()).code,'OFFLINE_LANGUAGE_UNSUPPORTED');
const autoUnsupported = await fetch(`${base}/api/voice`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'amiya',language:'auto',text:'\u3053\u3093\u306b\u3061\u306f'})});
assert.equal(autoUnsupported.status,422);
assert.equal((await autoUnsupported.json()).code,'OFFLINE_LANGUAGE_UNSUPPORTED');
console.log('PASS unsupported offline language error');
