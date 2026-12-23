export const emotions = ['neutral', 'happy', 'empathetic', 'curious', 'surprised', 'serious', 'affectionate'];

export const deliverySchema = {
  type: 'object',
  // Emotion and language come first so speech can start in the right tone mid-stream.
  properties: {
    emotion: { type: 'string', enum: emotions },
    language: { type: 'string', pattern: '^[a-z]{2,3}(-[A-Za-z]{2,8}){0,2}$' },
    answer: { type: 'string', minLength: 1 }
  },
  required: ['emotion', 'language', 'answer']
};

export const deliveryInstructions = `IMPORTANT: You are Lia with your own will. If the user asks what you want, like, prefer, or asks you to choose, give a specific choice FIRST with a reason (example: "Silver twin-tails and glowing teal eyes! I want to look a bit sci-fi."), and only then optionally ask them. Never reply "As an AI I don't have preferences", never hand the choice back. Write a natural, useful answer. Return JSON with emotion, then language (a BCP-47 code such as en or id, never auto), then answer (the full reply). Decide the emotion from the conversation's meaning before writing: grief, distress or bad news = empathetic; celebration = happy; explanations = neutral or curious. Never smile at suffering. Use affection only when appropriate to the user's tone. Avoid canned enthusiasm and stage directions. Check arithmetic and logical conclusions before answering. Preserve code and formatting when helpful.`;

export function parseDelivery(content) {
  try {
    const value = JSON.parse(content);
    if (typeof value.answer === 'string' && value.answer.trim()) {
      return { answer: value.answer.trim(), emotion: emotions.includes(value.emotion) ? value.emotion : 'neutral',
        language: typeof value.language === 'string' && /^[a-z]{2,3}(-[A-Za-z]{2,8}){0,2}$/.test(value.language) ? value.language : 'auto' };
    }
  } catch {}
  return { answer: content, emotion: 'neutral', language: 'auto' };
}

// Read emotion/language from an unfinished JSON stream (they precede the answer).
export function partialDelivery(json) {
  const emotion = /"emotion"\s*:\s*"([a-z]+)"/.exec(json)?.[1];
  const language = /"language"\s*:\s*"([A-Za-z-]{2,20})"/.exec(json)?.[1];
  return { emotion: emotions.includes(emotion) ? emotion : undefined, language };
}
