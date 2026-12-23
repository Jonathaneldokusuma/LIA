import assert from 'node:assert/strict';
import { deliverySchema, parseDelivery } from './delivery.js';
for (const [text, expected] of [['Aku sedih karena kehilangan sahabatku.', 'empathetic'], ['I passed my final exam! I am so happy!', 'happy']]) {
  const response = await fetch('http://127.0.0.1:11434/api/chat', {
    method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify({model:'llama3.2:3b', stream:false, format:deliverySchema,
      messages:[{role:'system',content:'Reply naturally as Lia in the user language. Return answer, emotion and language. For grief or distress choose empathetic; for celebration happy.'}, {role:'user',content:text}]})
  });
  assert(response.ok);
  const data = parseDelivery((await response.json()).message.content);
  assert.equal(data.emotion, expected);
  console.log(data);
}
