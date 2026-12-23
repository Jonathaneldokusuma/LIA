# Lia plays osu!

Lia plays osu! (stable) herself: she reads the map, moves the cursor, taps Z/X,
makes human-like mistakes depending on her skill level, and reacts out loud.

## ⚠️ Offline only

osu! rules forbid bots on submitted scores; accounts get restricted. Let Lia play only
when scores are **not submitted**: play **offline** (sign out / no internet), or use
maps that don't submit. Lia refuses to start until you tick
**"offline / no score submission"**.

## Setup (once)

1. **osu!lazer** or **osu! (stable)**. Lia gets the current map from tosu, so both work.
2. Install **tosu** from https://github.com/tosuapp/tosu/releases (it's the overlay tool many
   streamers use). Run `tosu.exe` before osu!. Lia reads the song time and map from it.
3. In osu! settings, use **Windowed** or **Borderless** mode. In lazer, turn off *High precision mouse* (Settings → Input), or Lia's cursor moves are ignored. Don't minimize osu!.
4. Start Lia (`start.bat`), open osu!, then open the **osu!** page in Lia's sidebar and press **Let Lia play** (or say "play osu" in chat).
   Pick a map and press play: she starts by herself, and keeps playing the next maps you pick.

**Stop:** press **F10** at any time, press **Stop osu!**, or say "stop osu".

## Skill

| Level | Aim wobble | Timing spread | Misses |
|---|---|---|---|
| Beginner | big | ±45 ms | often |
| Casual | medium | ±25 ms | sometimes |
| Good | small | ±14 ms | rare |
| Pro | tiny | ±7 ms | very rare |

## If she aims off

Press **Calibrate**: the cursor should touch the 4 corners of the playfield, then its centre.
If it's consistently off, the offset can be set in `service.py` (`/calibrate` takes `dx`/`dy`).
If her taps are early/late on every note, adjust `offset` (ms) sent by `/play`.

## Limits

- Stacked notes are aimed at their un-stacked position (a few pixels off; usually still hits).
- Mods: HR, EZ, DT/NC, HT are handled. Turn off Auto/Relax/Autopilot.
- Tested against a simulated clock (`venv\Scripts\python test_osu.py`), not yet in the real game.
