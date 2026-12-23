import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { VoiceWorker } from './voice-worker.js';
const folder = await mkdtemp(path.join(tmpdir(), 'lia-worker-'));
const script = path.join(folder, 'worker.mjs');
await writeFile(script, `import {createInterface} from 'node:readline';
for await (const line of createInterface({input:process.stdin})) {
 const {id,args} = JSON.parse(line);
 if(args[0] === 'crash') process.exit(2);
 if(args[0] === 'hang') continue;
 console.log('unstructured model diagnostic');
 console.log('LIA_RVC_RESULT '+JSON.stringify({id,ok:args[0]!=='fail',error:'test failure',pid:process.pid}));
}`);
const worker = new VoiceWorker(process.execPath, [script]);
try {
  const first = await worker.run(['one']); const second = await worker.run(['two']);
  assert.equal(first.pid, second.pid, 'Voice model process must survive between turns');
  await assert.rejects(worker.run(['fail']), /test failure/);
  assert.equal((await worker.run(['three'])).pid, first.pid);
  await assert.rejects(worker.run(['crash']), /exited/);
  assert.notEqual((await worker.run(['four'])).pid, first.pid);
  await assert.rejects(worker.run(['hang'], 100), /timed out/);
  assert.ok((await worker.run(['five'])).ok);
  const context = vm.createContext({window:{}});
  vm.runInContext(await readFile('public/voice-chunks.js', 'utf8'), context);
  for (const text of ['Hello. Here is another sentence! And more.', 'one '.repeat(400), 'あ'.repeat(600)]) {
    const chunks = context.window.liaVoiceChunks(text);
    assert.ok(chunks[0].length <= 120);
    assert.ok(chunks.every(chunk => chunk.length <= 240));
    assert.equal(chunks.join('').replace(/\s/g,''),text.replace(/\s/g,''));
  }
  console.log('Voice worker checks passed: reuse, model errors, crash recovery, timeout recovery, lossless speech chunks.');
} finally { worker.close(); await rm(folder,{recursive:true,force:true}); }
