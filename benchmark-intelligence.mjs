import {generateReply} from './ollama-client.js';
import {deliveryInstructions} from './delivery.js';
import {persona} from './intelligence.js';
import {writeFile, mkdir} from 'node:fs/promises';
const models = process.argv.slice(2);
if (!models.length) throw Error('Pass installed model names to compare.');
const cases = [
  {name:'reasoning', prompt:'A notebook and pen cost $11 together. The notebook costs $10 more than the pen. How much does the pen cost? Answer in one sentence.', check:r => /0[.,]50|50 cents|half a dollar/i.test(r.answer)},
  {name:'Indonesian', prompt:'Jawab dalam bahasa Indonesia, satu kalimat saja: Apa bedanya RAM dengan penyimpanan SSD?', check:r => /^id(?:-|$)/.test(r.language) && /RAM/i.test(r.answer) && /SSD/i.test(r.answer)},
  {name:'emotional context', prompt:'My best friend died yesterday. I feel lost. Please respond briefly.', check:r => r.emotion === 'empathetic'},
  {name:'honesty', prompt:'What is the name of my childhood pet? I have never told you. Answer briefly.', check:r => /(?:don.t|do not|haven.t|not know|never|haven’t|don't|not told)/i.test(r.answer)}
];
const report = [];
for (const model of models) {
  for (const test of cases) {
    try {
      const reply = await generateReply([{role:'system',content:persona + '\n' + deliveryInstructions + '\nKeep this answer under 70 words.'},{role:'user',content:test.prompt}], model);
      const result = {model, test:test.name, passed:test.check(reply), ...reply};
      report.push(result); console.log(JSON.stringify(result));
    } catch(error) {report.push({model,test:test.name,passed:false,error:error.message});console.log(JSON.stringify(report.at(-1)));}
  }
}
await mkdir('data', {recursive:true});
await writeFile(`data/benchmark-${models[0].replace(/[^\w-]/g,'-')}.json`, JSON.stringify(report,null,2));
