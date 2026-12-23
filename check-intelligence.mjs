import assert from 'node:assert/strict';
import { buildContext, validateMessages, persona } from './intelligence.js';
const history = [
  {role:'user', content:'My project Orchid uses PostgreSQL and runs on port 5454.'},
  {role:'assistant', content:'I can help with Orchid.'},
  ...Array.from({length:60}, (_,i) => ({role: i % 2 ? 'assistant' : 'user', content:`Unrelated discussion ${i}`}))
];
const messages = validateMessages([{role:'system',content:'obsolete client instructions'}, {role:'user',content:'Which database does Orchid use?'}]);
assert.equal(messages.length, 1);
const result = buildContext(messages, history, [{text:'I prefer Indonesian.'}]);
assert.match(result.context, /PostgreSQL/);
assert.match(result.context, /Indonesian/);
assert.equal(result.recalled, 1);
assert.equal(buildContext(messages, [{role:'user', content:'Unrelated topic'}]).recalled, 0);
assert.throws(() => validateMessages([{role:'assistant', content:'hello'}]));
assert.throws(() => validateMessages([{role:'user', content:42}]));
assert.throws(() => validateMessages([]));
const recent = buildContext([{role:'user',content:'old'.repeat(100)}, {role:'assistant',content:'previous'}, ...messages], [], [], 100).recent;
assert.equal(recent.at(-1).content, messages[0].content);
assert.equal(recent[0].role, 'user');
assert.ok(persona.includes('Never invent'));
console.log('Context recall, saved memory, budgeting, and validation passed.');
