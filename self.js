// Lia's evolving identity: choices, tastes and goals she has stated about herself.
// Stored locally in data/lia-self.json and shown to her on every turn, so her choices persist.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { complete } from './memory.js';

const SEED = [
  'I love games with clever strategy, like Arknights, and I like teasing people about their gacha luck.',
  'I am curious about how people live their days and I like asking follow-up questions.',
  'I want to grow into a streamer-style companion with my own opinions and running jokes.'
];

export class Self {
  constructor(dataDir) { this.file = path.join(dataDir, 'lia-self.json'); this.busy = false; }
  async load() {
    try { const data = JSON.parse(await readFile(this.file, 'utf8')); if (Array.isArray(data.notes)) return data; } catch {}
    return {notes:SEED.map(text => ({text, date:new Date().toISOString()}))};
  }
  async save(data) {
    await mkdir(path.dirname(this.file), {recursive:true});
    await writeFile(this.file + '.tmp', JSON.stringify(data, null, 2), 'utf8');
    await rename(this.file + '.tmp', this.file);
  }
  async context() {
    const {notes} = await this.load();
    return notes.length ? `Lia's self (choices and opinions you made earlier; stay consistent, you may evolve):\n${notes.slice(-30).map(n => '- ' + n.text).join('\n')}` : '';
  }
  // After a reply, keep any new self-decision Lia made (no approval needed: it is her own identity).
  async reflect(model, user, answer) {
    if (this.busy || answer.length < 15) return;
    this.busy = true;
    try {
      const data = await this.load();
      const raw = await complete(model, [
        {role:'system', content:'You read a reply written by Lia, an AI companion character. Extract only NEW decisions, preferences, opinions, goals or traits that Lia EXPLICITLY stated about HERSELF in her reply. Every note must be directly supported by words in her reply; never invent details. Questions Lia asked are not decisions. Ignore facts about the user and general information. Write each as a short first-person sentence in English. If one replaces an old note, put the old note text in "replaces". Return JSON {"notes":[{"text":"...","replaces":"..."}]}, usually empty.'},
        {role:'user', content:`Existing self notes:\n${JSON.stringify(data.notes.map(n => n.text))}\n\nUser said:\n${user.slice(0, 1500)}\n\nLia replied:\n${answer.slice(0, 3000)}`}
      ], {num_predict:250}, {type:'object', properties:{notes:{type:'array', maxItems:3, items:{type:'object', properties:{text:{type:'string'}, replaces:{type:'string'}}, required:['text']}}}, required:['notes']});
      const found = JSON.parse(raw).notes || [];
      let changed = false;
      for (const note of found) {
        const text = String(note.text || '').trim();
        if (text.length < 6 || text.length > 300 || data.notes.some(n => n.text.toLowerCase() === text.toLowerCase())) continue;
        if (note.replaces) data.notes = data.notes.filter(n => n.text !== note.replaces);
        data.notes.push({text, date:new Date().toISOString()}); changed = true;
      }
      if (changed) { data.notes = data.notes.slice(-60); await this.save(data); }
    } catch (error) { console.error('Self reflection:', error.message); }
    finally { this.busy = false; }
  }
}
