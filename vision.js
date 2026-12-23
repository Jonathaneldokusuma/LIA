// Images are transient: only the resulting description enters conversation history.
export function validateImage(image) {
  if (image == null) return undefined;
  if (typeof image !== 'string' || image.length > 1500000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) throw new Error('Use a JPEG or PNG image smaller than 1 MB.');
  const bytes = Buffer.from(image, 'base64');
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 || bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])))) throw new Error('Only JPEG and PNG images are supported.');
  return image;
}

export async function describeImage(image, question, signal, {maxWords = 400, keepAlive = '5m'} = {}) {
  const endpoint = process.env.LIA_OLLAMA_URL || 'http://127.0.0.1:11434/api/chat';
  const response = await fetch(endpoint, {
    method:'POST', headers:{'content-type':'application/json'},
    signal:AbortSignal.any([signal, AbortSignal.timeout(120000)]),
    body:JSON.stringify({model:process.env.LIA_VISION_MODEL || 'moondream', stream:false,
      messages:[{role:'user', content:`Describe this image in detail, including visible text and details relevant to this question: ${question.slice(0, 2000)}`, images:[image]}],
      options:{num_predict:maxWords}, keep_alive:keepAlive})
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`Vision unavailable: ${data.error || response.status}. Install the vision model with ollama pull moondream.`);
  if (!data.message?.content?.trim()) throw new Error('Vision returned no description. Please try another image.');
  return data.message.content.trim().slice(0, 6000);
}
