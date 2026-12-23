import assert from 'node:assert/strict';
const results = await Promise.all(['Hello, I am Lia.', 'Lia says "hello". I\'m here & ready.'].map(async text => {
  const response = await fetch('http://127.0.0.1:4173/api/voice', {method:'POST', headers:{'content-type':'application/json'},body:JSON.stringify({text})});
  const body = Buffer.from(await response.arrayBuffer());
  assert.equal(response.status,200,body.toString());
  assert.equal(body.toString('ascii',0,4),'RIFF');
  assert.ok(body.length > 44);
  return {status:response.status, bytes:body.length};
}));
console.log(results);
