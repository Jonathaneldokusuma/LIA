// Lia's random thoughts: things she says on her own when it's quiet. Every thought is steered by a
// random kind + random topic + random mood, checked against everything she said before (word overlap,
// and meaning when the embedding model is installed), and saved so she never repeats herself.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { complete } from './memory.js';

const KINDS = [
  'a sudden idea for something the two of you could build, make or try together',
  'a curious question you genuinely want the user to answer',
  'a strange or fun fact you just "remembered", told in your own words',
  'a strong opinion you hold, stated playfully, that invites disagreement',
  'a tiny daydream or "what if" scenario',
  'a small plan for later today or this week, involving the user',
  'something you noticed about yourself, your likes, or how you have been changing',
  'a playful challenge or mini-game you want to start right now',
  'a recommendation (song, game, food, show, place) you picked yourself, with one reason',
  'a random shower thought that sounds deep but is a little silly',
  'a callback to something the user told you before, with a new angle',
  'a short complaint or rant about something harmless, in a funny way',
];
const TOPICS = ['space', 'cats', 'rhythm games', 'cooking instant noodles', 'rain', 'old video games', 'sleep schedules',
  'the ocean', 'robots', 'music you could dance to', 'Indonesian street food', 'dreams', 'time travel', 'dinosaurs',
  'learning a new language', 'the moon', 'tiny houses', 'superpowers', 'trains', 'handwriting', 'coffee vs tea',
  'board games', 'mountains', 'anime openings', 'birds', 'the internet in 2005', 'museums', 'mechanical keyboards',
  'thunderstorms', 'speedrunning', 'origami', 'fireworks', 'ghost stories', 'gardening', 'retro computers',
  'perfect weekends', 'aliens', 'pixel art', 'fonts', 'airports', 'night markets', 'chess', 'snow', 'secret talents',
  'Roblox', 'osu!', 'drawing', 'karaoke', 'productivity', 'being an AI', 'your own voice', 'colors', 'smells'];
const MOODS = ['excited', 'sleepy', 'mischievous', 'thoughtful', 'bored', 'proud', 'curious', 'cheeky', 'cozy', 'dramatic'];

const words = text => new Set((text.toLowerCase().match(/[\p{L}\p{N}']{4,}/gu) || []));
function overlap(a, b) {
  const x = words(a), y = words(b);
  if (!x.size || !y.size) return 0;
  let same = 0; for (const w of x) if (y.has(w)) same++;
  return same / Math.min(x.size, y.size);
}
const cosine = (a, b) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] ** 2; y += b[i] ** 2; } return d / Math.sqrt(x * y || 1); };

export class Thoughts {
  constructor(dataDir, memory) { this.file = path.join(dataDir, 'thoughts.json'); this.memory = memory; }
  async load() { try { return JSON.parse(await readFile(this.file, 'utf8')); } catch { return []; } }

  async tooSimilar(text, past) {
    if (past.some(p => overlap(text, p.text) > 0.55)) return true;
    try {
      const [v, ...old] = await this.memory.embed([text, ...past.slice(-60).map(p => p.text)]);
      return old.some(o => cosine(v, o) > 0.86);
    } catch { return false; }       // no embedding model: word check only
  }

  async next({model, persona, selfNotes = '', screen = '', language = 'the language the user usually speaks', memories = []}) {
    const past = await this.load();
    const usedKinds = past.slice(-4).map(p => p.kind), usedTopics = past.slice(-12).map(p => p.topic);
    const pick = (list, avoid) => { const fresh = list.filter(x => !avoid.includes(x)); return fresh[Math.floor(Math.random() * fresh.length)] || list[0]; };
    for (let attempt = 0; attempt < 3; attempt++) {
      const kind = pick(KINDS, usedKinds), mood = pick(MOODS, []);
      const useScreen = screen && Math.random() < 0.35, useMemory = memories.length && /callback/.test(kind);
      const topic = useScreen ? "what's on the user's screen" : useMemory ? 'something the user told you' : pick(TOPICS, usedTopics);
      const text = (await complete(model, [
        {role:'system', content:`${persona}\n${selfNotes}\n\nNobody has said anything for a while. You speak up on your own, unprompted, like a friend in the same room.
Say ${kind}. Topic: ${topic}. Your mood right now: ${mood}.
${useScreen ? `What you can see on their screen: ${screen.slice(0, 500)}\n` : ''}${useMemory ? `Things you know about the user: ${memories.slice(0, 8).join('; ')}\n` : ''}One or two short spoken sentences, max 30 words, in ${language}. First person, natural, specific, a bit surprising.
Only name real songs, games, shows, places or facts you are sure exist; if unsure, keep it general instead of inventing names.
Never start with "Hey", "So", "You know what", "Fun fact" or "Did you know". No emojis, no stage directions, no quotation marks.
Things you already said before (say something completely different):\n- ${past.slice(-15).map(p => p.text).join('\n- ') || 'nothing yet'}`},
        {role:'user', content:'(quiet moment) Your thought:'}
      ], {temperature:1.05, top_p:0.95, num_predict:80})).trim().replace(/^["']|["']$/g, '').replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '').trim();
      if (text.length < 8 || await this.tooSimilar(text, past)) continue;
      const thought = {text, kind, topic, mood, at:new Date().toISOString()};
      await writeFile(this.file, JSON.stringify([...past, thought].slice(-300), null, 1));
      return thought;
    }
    return null;
  }
}
