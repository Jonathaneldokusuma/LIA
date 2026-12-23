// Bound time to first audio while preserving the order and all spoken text.
window.liaVoiceChunks = text => {
  const chunks = [];
  let rest = text.trim();
  while (rest) {
    const limit = chunks.length ? 240 : 120;
    let end = Math.min(limit, rest.length);
    if (rest.length > limit) {
      const prefix = rest.slice(0, limit);
      const sentence = [...prefix.matchAll(/[.!?。！？](?:\s|$)/gu)].at(-1);
      const space = prefix.lastIndexOf(' ');
      if (sentence) end = sentence.index + 1;
      else if (space > limit / 3) end = space;
    }
    chunks.push(rest.slice(0, end).trim()); rest = rest.slice(end).trim();
  }
  return chunks;
};
