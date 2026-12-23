import { deliverySchema, parseDelivery, partialDelivery } from './delivery.js';

// Decode only the answer string; incomplete escapes remain buffered until complete.
export function partialAnswer(json) {
  const match = /"answer"\s*:\s*"/.exec(json);
  if (!match) return '';
  let output = '';
  for (let i = match.index + match[0].length; i < json.length; i++) {
    const c = json[i];
    if (c === '"') break;
    if (c !== '\\') { output += c; continue; }
    const escaped = json[++i];
    if (!escaped) break;
    if (escaped === 'u') {
      const hex = json.slice(i + 1, i + 5);
      if (!/^[a-f\d]{4}$/i.test(hex)) break;
      output += String.fromCharCode(parseInt(hex, 16)); i += 4;
    } else output += ({n:'\n', r:'\r', t:'\t', b:'\b', f:'\f', '"':'"', '\\':'\\', '/':'/'})[escaped] ?? escaped;
  }
  return output;
}

export async function* readJsonLines(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, {stream:true});
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim(); buffer = buffer.slice(newline + 1);
      if (line) yield JSON.parse(line);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) yield JSON.parse(buffer);
}

export async function generateReply(messages, model, {signal, onDraft, deep = false, numCtx = Number(process.env.LIA_NUM_CTX) || 4096} = {}) {
  const start = performance.now();
  const response = await fetch(process.env.LIA_OLLAMA_URL || 'http://127.0.0.1:11434/api/chat', {
    method:'POST', headers:{'content-type':'application/json'},
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(180000)]) : AbortSignal.timeout(180000),
    body:JSON.stringify({model, messages, format:deliverySchema, stream:true, think:deep, keep_alive:'30m',
      options:{temperature:0.6, num_ctx:deep ? Math.max(numCtx, 8192) : numCtx, num_predict:deep ? 2400 : 1200, repeat_penalty:1.1}})
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw new Error(problem.error || `Ollama returned ${response.status}`);
  }
  let content = '', lastDraft = '', final;
  for await (const chunk of readJsonLines(response.body)) {
    if (chunk.error) throw new Error(chunk.error);
    content += chunk.message?.content || '';
    if (onDraft) {
      const draft = partialAnswer(content);
      if (draft !== lastDraft) { onDraft(draft, partialDelivery(content)); lastDraft = draft; }
    }
    if (chunk.done) final = chunk;
  }
  if (!final || !content.trim()) throw new Error('The model did not finish a reply. Please retry.');
  let parsed;
  try { parsed = JSON.parse(content); } catch { throw new Error('The reply was incomplete. Please retry or turn off deeper thinking.'); }
  if (typeof parsed.answer !== 'string' || !parsed.answer.trim()) throw new Error('The model returned an empty answer. Please retry.');
  return {...parseDelivery(content), stats:{seconds:Math.round((performance.now() - start) / 100) / 10,
    tokens:final.eval_count || 0, tokensPerSecond:final.eval_duration ? Math.round(final.eval_count / final.eval_duration * 1e10) / 10 : 0}};
}
