// Images are transient: only the resulting description enters conversation history.
export function validateImage(image) {
  if (image == null) return undefined;
  if (typeof image !== 'string' || image.length > 1500000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) throw new Error('Use a JPEG or PNG image smaller than 1 MB.');
  const bytes = Buffer.from(image, 'base64');
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 || bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])))) throw new Error('Only JPEG and PNG images are supported.');
  return image;
}

// Best installed vision model: real vision-language models read text and HUDs far better than moondream.
const BETTER = [/^qwen2\.5vl/, /^qwen3-vl/, /^gemma3(?!.*:1b)/, /^minicpm-v/, /^llava/];
let picked = {at:0, name:null};
async function visionModel(endpoint) {
  if (process.env.LIA_VISION_MODEL) return process.env.LIA_VISION_MODEL;
  if (Date.now() - picked.at < 60000 && picked.name) return picked.name;
  try {
    const names = ((await (await fetch(endpoint.replace(/\/api\/chat$/, '/api/tags'), {signal:AbortSignal.timeout(2000)})).json()).models || []).map(m => m.name);
    picked = {at:Date.now(), name:BETTER.map(p => names.find(n => p.test(n))).find(Boolean) || 'moondream'};
  } catch { picked = {at:Date.now(), name:'moondream'}; }
  return picked.name;
}

export async function describeImage(image, question, signal, {maxWords = 400, keepAlive = '5m'} = {}) {
  const endpoint = process.env.LIA_OLLAMA_URL || 'http://127.0.0.1:11434/api/chat';
  const model = await visionModel(endpoint);
  const response = await fetch(endpoint, {
    method:'POST', headers:{'content-type':'application/json'},
    signal:AbortSignal.any([signal, AbortSignal.timeout(120000)]),
    body:JSON.stringify({model, stream:false,
      messages:[{role:'user', content:`Describe this image in detail, including visible text and details relevant to this question: ${question.slice(0, 2000)}`, images:[image]}],
      // Same num_ctx as chat/watch, so a model that's already loaded isn't reloaded.
      options:{num_predict:maxWords, num_ctx:Number(process.env.LIA_NUM_CTX || 4096)}, keep_alive:keepAlive})
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`Vision unavailable: ${data.error || response.status}. Install the vision model with ollama pull moondream.`);
  if (!data.message?.content?.trim()) throw new Error('Vision returned no description. Please try another image.');
  return data.message.content.trim().slice(0, 6000);
}
