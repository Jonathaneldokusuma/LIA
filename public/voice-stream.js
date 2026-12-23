// Speak a reply while it is still streaming: complete sentences are synthesized
// as soon as they appear, and the next chunk is prepared while the current one plays.
window.liaSpeechStream = ({request, play, onError} = {}) => {
  const controller = new AbortController();
  const pending = [];      // text chunks waiting for synthesis
  const ready = [];        // {text, result} waiting for playback
  let offset = 0, latest = '', finished = false, producerDone = false, produced = 0, inFence = false;
  let wakeProducer, wakePlayer;
  const wake = () => { wakeProducer?.(); wakeProducer = undefined; wakePlayer?.(); wakePlayer = undefined; };

  const clean = text => text
    .replace(/```[\s\S]*?(```|$)/g, ' ')          // never read code aloud
    .replace(/[*_#>`]+/g, '')
    .replace(/\[(.*?)\]\((.*?)\)/g, '$1')
    .replace(/\s+/g, ' ').trim();

  function enqueue(text) {
    // Skip anything inside an unfinished code fence.
    const fences = (text.match(/```/g) || []).length;
    const spoken = inFence ? '' : text;
    if (fences % 2) inFence = !inFence;
    const value = clean(spoken);
    if (value && /[\p{L}\p{N}]/u.test(value)) { pending.push(value); produced++; wake(); }
  }

  function cut(final) {
    while (true) {
      const rest = latest.slice(offset);
      if (!rest.trim()) return;
      // First chunk is short so audio starts quickly; later chunks are longer for natural prosody.
      const min = produced ? 60 : 18, max = produced ? 260 : 140;
      const boundary = /[.!?…。！？](?=\s|$)|\n/gu;
      let end = -1, match;
      while ((match = boundary.exec(rest))) {
        const at = match.index + match[0].length;
        if (at > max && end > 0) break;
        if (at >= min || (final && at === rest.length)) { end = at; if (at >= min) break; }
      }
      if (end < 0 && rest.length > max) {
        const space = rest.lastIndexOf(' ', max);
        end = space > max / 3 ? space : max;
      }
      if (end < 0) { if (!final) return; end = rest.length; }
      enqueue(rest.slice(0, end));
      offset += end;
    }
  }

  async function producer() {
    while (!controller.signal.aborted) {
      if (!pending.length) {
        if (finished) break;
        await new Promise(resolve => { wakeProducer = resolve; });
        continue;
      }
      const text = pending.shift();
      // Catch here: a failed prefetch must not reject while earlier audio plays.
      const result = await request(text, controller.signal).then(response => ({response}), error => ({error}));
      ready.push({text, result}); wake();
      if (result.error) break;
    }
    finished = true; producerDone = true; pending.length = 0; wake();
  }

  async function player() {
    while (!controller.signal.aborted) {
      if (!ready.length) {
        if (producerDone) return;
        await new Promise(resolve => { wakePlayer = resolve; });
        continue;
      }
      const {text, result} = ready.shift();
      if (result.error) throw result.error;
      await play(text, result.response, controller.signal);
    }
    if (controller.signal.aborted) throw new DOMException('Voice stopped', 'AbortError');
  }

  const produce = producer();
  const done = player().finally(() => { finished = true; pending.length = 0; controller.abort(); wake(); return produce; });
  done.catch(error => { if (error.name !== 'AbortError') onError?.(error); });

  return {
    push(text) { if (finished || controller.signal.aborted) return; latest = text; cut(false); },
    finish(answer) {
      if (controller.signal.aborted) return;
      // The final answer is the trimmed draft; keep what was already spoken.
      if (answer && !latest.trim()) latest = answer;
      else if (answer && latest.trim() !== answer) {
        const lead = latest.length - latest.trimStart().length;
        latest = latest.slice(0, offset) + answer.slice(Math.max(0, offset - lead));
      }
      cut(true); finished = true; wake();
    },
    abort() { finished = true; pending.length = 0; ready.length = 0; controller.abort(); wake(); },
    get signal() { return controller.signal; },
    done
  };
};
