// "Watch me play": Lia looks at screenshots of the game YOU are playing and reacts like a co-host.
// Read-only: nothing here sends input to any game. Screenshots are never stored; only the last
// short description is kept in memory so she can talk about the match in normal chat.
import { describeImage, validateImage } from '../../vision.js';
import { complete } from '../../memory.js';

let latest = {text:'', at:0, game:''};

const LOOK = `This is a screenshot of a video game the user is playing right now (often a Roblox first-person shooter).
Describe briefly and factually: is the player alive, dead/spectating, in a menu, buy screen or scoreboard?
Any visible enemies, kill feed text, score, round number, timer, health, ammo, money, or messages like "bomb planted", "round won/lost", "defused", "ace"?
Only report what is visible.`;

export async function watchRoute(req, res, {model, persona}) {
  if (req.url !== '/api/watch/comment') return false;
  if (req.method !== 'POST' || (req.headers.origin && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(req.headers.origin))) {
    res.writeHead(403); res.end(); return true;
  }
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 2_000_000) break; }
  try {
    const input = JSON.parse(body || '{}');
    const image = validateImage(input.image);
    if (!image) throw new Error('No screenshot.');
    const game = typeof input.game === 'string' ? input.game.slice(0, 60) : 'a shooter';
    const recent = Array.isArray(input.recent) ? input.recent.filter(l => typeof l === 'string').slice(-4).map(l => l.slice(0, 200)) : [];
    const code = typeof input.language === 'string' && /^[a-z]{2,3}/i.test(input.language) ? input.language.slice(0, 2).toLowerCase() : '';
    let languageName = 'the language the user usually speaks';
    try { if (code) languageName = new Intl.DisplayNames(['en'], {type:'language'}).of(code); } catch {}

    const seen = await describeImage(image, LOOK, AbortSignal.timeout(90000));
    const changed = seen !== latest.text;
    latest = {text:seen, at:Date.now(), game};
    const line = await complete(model, [
      {role:'system', content:`${persona}

Right now the USER is playing ${game} and you, Lia, are watching their screen like a stream co-host sitting next to them. You do not control the game.
React to what is happening in ONE short spoken sentence (max 16 words), in ${languageName}. Talk TO the user ("you", "nice shot", "watch left").
Be lively and specific: hype kills and round wins, tease deaths and misses kindly, give quick callouts if you see an enemy, comment on money/buys.
Don't repeat or paraphrase your recent lines. If nothing new or interesting is visible, reply with exactly: SKIP
No emojis, no stage directions, no quotation marks.`},
      {role:'user', content:`What you see on their screen now:\n${seen}\n\nYour recent lines (don't repeat): ${recent.join(' | ') || 'none'}\n${changed ? '' : 'The screen looks the same as last time.\n'}Your one sentence in ${languageName}, or SKIP:`}
    ], {temperature:0.9, num_predict:60});
    const text = line.trim().replace(/^["']|["']$/g, '');
    res.writeHead(200, {'content-type':'application/json'});
    res.end(JSON.stringify({text:/^skip\b/i.test(text) || !text ? '' : text}));
  } catch (error) {
    res.writeHead(error.message?.includes('Vision') ? 503 : 400, {'content-type':'application/json'});
    res.end(JSON.stringify({error:error.message}));
  }
  return true;
}

// Lets normal chat know what she last saw ("did you see that clutch?").
export function watchContext() {
  if (!latest.text || Date.now() - latest.at > 120000) return '';
  return `\nYou are watching the user play ${latest.game}. Last thing you saw on their screen: ${latest.text.slice(0, 600)}`;
}
