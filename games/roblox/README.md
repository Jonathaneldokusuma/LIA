# Lia Strike (Roblox Studio)

A small tactical shooter you open in Roblox Studio: you (or Lia) against a squad of red bots on a desert compound with two bomb sites, a mid lane, crates and containers. First person, hold-to-fire rifle with recoil, 30-round magazine (R to reload), rounds with a win/loss score.

## Play it yourself
1. Open `LiaStrike.rbxlx` in Roblox Studio.
2. Press **Play** (F5). The map and bots are built when the game starts.

## Let Lia play
1. Open the place in Studio and press **Play**.
2. Run `Lia Strike.bat` (or `python lia_aim.py --skill good`; skills: casual, good, pro).
3. Click into the Studio game window. Lia takes over the mouse and W/A/S/D.
4. Press **F10** to stop her.

She finds enemies by their red highlight (only visible when they're really in sight, no wallhack), flicks to them after a human reaction delay, fires short bursts, and sweeps the view and walks when nobody is around. She learns your mouse sensitivity on her own over the first few seconds.

**Studio only.** The controller does nothing unless Roblox Studio is the window in front, and refuses the Roblox app outright. Automated input in live Roblox games breaks Roblox's rules and gets accounts banned.

## Edit
The scripts live in `src/`. After changing them, run `python build.py` to rebuild `LiaStrike.rbxlx`.
