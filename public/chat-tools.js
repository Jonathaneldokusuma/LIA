// All model text is inserted with textContent, including code blocks.
window.liaChat = {
  render(container, text) {
    container.replaceChildren();
    const sections = String(text).split(/```/);
    sections.forEach((section, index) => {
      if (index % 2) {
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = section.replace(/^[\w+-]*\n/, '');
        const copy = document.createElement('button');
        copy.type = 'button'; copy.className = 'copy-code'; copy.textContent = 'Copy';
        copy.onclick = async () => { try { await navigator.clipboard.writeText(code.textContent); copy.textContent = 'Copied'; } catch { copy.textContent = 'Copy unavailable'; } };
        pre.append(copy, code); container.append(pre);
      } else {
        const p = document.createElement('p');
        // A deliberately small inline formatter; no generated HTML is evaluated.
        const tokens = section.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
        tokens.forEach(token => {
          const kind = token.startsWith('**') ? 'strong' : token.startsWith('`') ? 'code' : null;
          if (!kind) p.append(document.createTextNode(token));
          else { const node = document.createElement(kind); node.textContent = token.slice(kind === 'strong' ? 2 : 1, kind === 'strong' ? -2 : -1); p.append(node); }
        });
        container.append(p);
      }
    });
  },
  async consume(response, onDraft) {
    if (!response.ok || !response.headers.get('content-type')?.includes('application/x-ndjson')) {
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || data.error || 'Reply failed');
      return data;
    }
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let buffer = '', result;
    const accept = line => {
      if (!line.trim()) return;
      const event = JSON.parse(line);
      if (event.type === 'error') throw new Error(event.error);
      if (event.type === 'draft') onDraft(event.answer, event);
      if (event.type === 'reminder' || event.type === 'tool') window.dispatchEvent(new CustomEvent('lia-' + event.type, {detail:event}));
      if (event.type === 'done') result = event;
    };
    try {
      while (true) {
        const {value, done} = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, {stream:true});
        let newline;
        while ((newline = buffer.indexOf('\n')) >= 0) { accept(buffer.slice(0, newline)); buffer = buffer.slice(newline + 1); }
      }
      buffer += decoder.decode();
      if (buffer.trim()) accept(buffer);
      if (!result) throw new Error('Reply interrupted before completion');
      return result;
    } finally { reader.releaseLock(); }
  }
};
