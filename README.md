# Lia

A local AI companion for Windows. She talks back out loud, remembers you, has her own opinions, lives on your desktop, and can even play osu!.

Everything runs on your own PC through [Ollama](https://ollama.com). No account and no API key, and your chats never leave your computer.

![Lia's chat window](docs/chat.png)

## What she can do

- **Talk in real time.** Replies stream in, and she starts speaking while she's still writing. The first sentence is usually out loud in under a second.
- **Use any model you have.** Every chat model installed in Ollama shows up in Settings: Qwen, Llama, Gemma, Mistral, DeepSeek and others. Pull a new one with `ollama pull <name>` and it shows up the next time you switch back to Lia. Whichever model you pick becomes her default.
- **Voice in and out.** Offline voices (Piper), Microsoft online voices, or an RVC voice model run on your graphics card. The microphone uses local Whisper, and you can interrupt her mid-sentence.
- **Memory.** She remembers facts about you, finds old conversations by meaning rather than exact words, and keeps a running summary of long chats. She also keeps notes about herself, so her personality builds up over time.
- **Her own will.** Ask her to choose and she picks something. She won't say "as an AI, I have no preferences".
- **Tools.** Reminders, the time and date, and web search (off unless you turn it on).
- **Live2D avatar.** She blinks, has expressions, and her lips move with her voice.
- **Desktop mode.** Lia floats on top of your other windows on a transparent background. Click her to chat, drag her to move her, and clicks on the empty space around her go through to whatever is behind.
- **osu!.** She plays osu! standard maps while you watch, and talks about her own run as it happens.

| Pick any Ollama model | Lia plays osu! |
|---|---|
| ![Settings](docs/settings.png) | ![osu! page](docs/osu.png) |

## Run it

1. Install [Node.js](https://nodejs.org) 20 or newer, [Ollama](https://ollama.com) and [Python 3.10](https://www.python.org/downloads/release/python-31011/).
2. Download a chat model and the memory model:
   ```
   ollama pull qwen2.5:3b
   ollama pull nomic-embed-text
   ```
   Any other chat model works too, for example `llama3.2`, `gemma3` or `mistral`.
3. In this folder, run:
   ```
   npm install
   ```
4. Start her:
   - **`Lia.exe`** opens Lia as an app window, no browser needed. Closing the window quits her.
   - **`Lia Desktop.bat`** puts Lia straight on your desktop as the floating overlay.
   - **`start.bat`** runs her in your browser at http://127.0.0.1:4173.

The voice set-up (Piper, Whisper and RVC Python environments) is described in [voice/README.md](voice/README.md). Text chat works without it.

### Optional models

| Model | What it adds |
|---|---|
| `nomic-embed-text` | Finds old memories and conversations by meaning |
| `moondream` | Understands photos and screenshots you send her |
| a bigger chat model (7B+) | Smarter replies, if you have the RAM |

## Desktop app

`Lia.exe` puts a Lia icon in the system tray. From it you can:
- **Open Lia**: the full app window.
- **Lia on desktop**: turn the floating overlay on or off. She remembers the setting.
- **Desktop size**: Small, Medium or Large.
- **Ctrl+Alt+L**: talk to her from anywhere.

If her window crashes she reloads it, and if the whole app crashes she relaunches, up to 5 times.

## osu!

Lia reads the song position from [tosu](https://github.com/tosuapp/tosu), loads the beatmap, and moves the mouse and presses the keys herself. Skill levels go from Beginner to Pro. She adjusts her timing to each map's difficulty and to the mods in use. Mods that move or hide notes in ways she can't follow are blocked.

> **Only use this offline or on a map that won't submit a score.** Bot scores on a logged-in account break osu!'s rules and get accounts restricted. Lia refuses to start until you tick the offline box.

More details: [games/osu/README.md](games/osu/README.md).

## Not included

To keep the repo small (about 2 MB instead of 13 GB) and free of things that aren't ours to share, these are left out:
- AI models, Python environments, `node_modules` and voice files. Ollama, npm and the voice set-up download them.
- The Live2D character model and the Cubism SDK. Put your own model in `public/assets/`.
- Your data: memories, chat history and settings live only in `data/`.

## Tests

```
npm test                                   # chat, delivery, streaming, voice and companion checks
games\osu\venv\Scripts\python games\osu\test_osu.py
```
