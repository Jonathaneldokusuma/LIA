"""Lia plays Geometry Dash (PC). She learns a level like a person practising it:

1. Eyes: she watches the strip of the screen just ahead of her icon and jumps when something
   dark/spiky or a bright outlined block comes up (rough, gets her through easy parts).
2. Practice: every attempt is timed from the restart. When she dies she remembers where.
   Next attempt she replays her best run exactly up to just before that spot, tries a slightly
   different jump right there, and goes back to her eyes after it. A run that gets further
   becomes the new best. Her best runs are saved per level, so she keeps improving next time.

Geometry Dash is deterministic (same presses at the same times = same result), which is why
this works. She only presses keys while GeometryDash.exe is the window in front.
Please don't use her runs for leaderboards, level verification or anything you'd submit as
your own play.

Run:  python lia_gd.py --level "Stereo Madness"       Stop: F10      (open the level yourself)
Tips: windowed or borderless mode, don't pause during attempts, normal mode (not practice).
"""
import argparse
import ctypes
import json
import os
import random
import sys
import time
from ctypes import wintypes

user32 = ctypes.WinDLL('user32', use_last_error=True)
gdi32 = ctypes.WinDLL('gdi32')
kernel32 = ctypes.WinDLL('kernel32')
try:
    ctypes.WinDLL('shcore').SetProcessDpiAwareness(2)
except Exception:
    user32.SetProcessDPIAware()
ctypes.WinDLL('winmm').timeBeginPeriod(1)

ALLOWED = 'geometrydash.exe'
VK_F10 = 0x79
SPACE = 0x39
HERE = os.path.dirname(os.path.abspath(__file__))
MEMORY = os.path.join(HERE, 'learned')
STOP_FILE = os.path.join(HERE, 'stop.flag')   # Lia's app asks her to stop by creating this
EVENTS = False


def emit(kind, text='', **data):
    """Console text for the .bat; one JSON line per event for Lia's app (--events)."""
    if EVENTS:
        print(json.dumps({'type': kind, **data}), flush=True)
    elif text:
        print(text, flush=True)


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [('wVk', wintypes.WORD), ('wScan', wintypes.WORD), ('dwFlags', wintypes.DWORD),
                ('time', wintypes.DWORD), ('dwExtraInfo', ctypes.POINTER(wintypes.ULONG))]


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [('dx', wintypes.LONG), ('dy', wintypes.LONG), ('mouseData', wintypes.DWORD),
                ('dwFlags', wintypes.DWORD), ('time', wintypes.DWORD), ('dwExtraInfo', ctypes.POINTER(wintypes.ULONG))]


class INPUT(ctypes.Structure):
    class _U(ctypes.Union):
        _fields_ = [('ki', KEYBDINPUT), ('mi', MOUSEINPUT), ('padding', ctypes.c_byte * 32)]
    _anonymous_ = ('u',)
    _fields_ = [('type', wintypes.DWORD), ('u', _U)]


JUMP = 'space'      # or 'click' (left mouse button), set by --jump


def space(down):
    """Jump key down/up. A normal virtual-key Space (some games ignore scancode-only input),
    or a left click, which Geometry Dash also takes as jump."""
    if JUMP == 'click':
        event = INPUT(type=0)
        event.mi = MOUSEINPUT(0, 0, 0, 0x0002 if down else 0x0004, 0, None)
    else:
        event = INPUT(type=1)
        event.ki = KEYBDINPUT(0x20, SPACE, 0 if down else 0x0002, 0, None)
    user32.SendInput(1, ctypes.byref(event), ctypes.sizeof(INPUT))


def stop_pressed():
    return bool(user32.GetAsyncKeyState(VK_F10) & 0x8000)


def foreground():
    """(exe name, client rect on screen) of the window in front."""
    hwnd = user32.GetForegroundWindow()
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    name = ''
    handle = kernel32.OpenProcess(0x1000, False, pid.value)
    if handle:
        buffer = ctypes.create_unicode_buffer(260)
        size = wintypes.DWORD(260)
        if kernel32.QueryFullProcessImageNameW(handle, 0, buffer, ctypes.byref(size)):
            name = buffer.value.rsplit('\\', 1)[-1].lower()
        kernel32.CloseHandle(handle)
    rect = wintypes.RECT()
    user32.GetClientRect(hwnd, ctypes.byref(rect))
    origin = wintypes.POINT(0, 0)
    user32.ClientToScreen(hwnd, ctypes.byref(origin))
    return name, (origin.x, origin.y, rect.right, rect.bottom)


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [('biSize', wintypes.DWORD), ('biWidth', wintypes.LONG), ('biHeight', wintypes.LONG),
                ('biPlanes', wintypes.WORD), ('biBitCount', wintypes.WORD), ('biCompression', wintypes.DWORD),
                ('biSizeImage', wintypes.DWORD), ('biXPelsPerMeter', wintypes.LONG), ('biYPelsPerMeter', wintypes.LONG),
                ('biClrUsed', wintypes.DWORD), ('biClrImportant', wintypes.DWORD)]


class Eyes:
    """The game window shrunk to a small grayscale grid, fast enough for ~150 looks a second."""
    W, H = 96, 54

    def __init__(self):
        self.screen = user32.GetDC(None)
        self.memory = gdi32.CreateCompatibleDC(self.screen)
        self.bitmap = gdi32.CreateCompatibleBitmap(self.screen, self.W, self.H)
        gdi32.SelectObject(self.memory, self.bitmap)
        gdi32.SetStretchBltMode(self.memory, 3)
        self.info = BITMAPINFOHEADER(ctypes.sizeof(BITMAPINFOHEADER), self.W, -self.H, 1, 32, 0, 0, 0, 0, 0, 0)
        self.pixels = (ctypes.c_ubyte * (self.W * self.H * 4))()

    def look(self, region):
        x, y, w, h = region
        gdi32.StretchBlt(self.memory, 0, 0, self.W, self.H, self.screen, x, y, w, h, 0x00CC0020)
        gdi32.GetDIBits(self.memory, self.bitmap, 0, self.H, self.pixels, ctypes.byref(self.info), 0)
        p = self.pixels
        return [(p[i] + 2 * p[i + 1] + p[i + 2]) >> 2 for i in range(0, self.W * self.H * 4, 4)]


def difference(a, b):
    return sum(abs(x - y) for x, y in zip(a[::3], b[::3])) / (len(a) / 3)


class Sight:
    """Finds the ground line and hazards just ahead of the icon (which GD keeps near x = 30%)."""
    def __init__(self, player_x=0.30):
        self.px = int(Eyes.W * player_x)

    def ground(self, g):
        W, H = Eyes.W, Eyes.H
        best, row = -1, int(H * 0.75)
        for y in range(H // 2, H - 2):
            line = g[y * W:(y + 1) * W]
            below = g[(y + 1) * W:(y + 2) * W]
            edge = sum(abs(a - b) for a, b in zip(line, below))      # ground top is a long, sharp edge
            if edge > best:
                best, row = edge, y
        return row

    def danger(self, g, ground):
        """0..1: how much spike/block-like stuff sits on her lane 3-11 % of the screen ahead."""
        W = Eyes.W
        top = max(0, ground - int(Eyes.H * 0.13))
        background = sorted(g[(top - 1) * W + self.px: (top - 1) * W + self.px + 20])[10] if top > 0 else 100
        hits = total = 0
        for y in range(top, ground):
            row = y * W
            for x in range(self.px + 3, min(W, self.px + 11)):
                v = g[row + x]
                total += 1
                if v < 45 or v > 215 or abs(v - background) > 90:
                    hits += 1
        return hits / max(1, total)


def fingerprint(g):
    """How the level's opening looks: 16x9 block averages of the grayscale frame."""
    W, bw, bh = Eyes.W, Eyes.W // 16, Eyes.H // 9
    return [sum(g[(by * bh + y) * W + bx * bw + x] for y in range(bh) for x in range(bw)) // (bw * bh)
            for by in range(9) for bx in range(16)]


def recognise(print_):
    """Name of the saved level whose opening looks like this one, or None."""
    best, name = 20.0, None                   # mean block difference; the 'Attempt N' text barely moves it
    for file in os.listdir(MEMORY) if os.path.isdir(MEMORY) else []:
        try:
            with open(os.path.join(MEMORY, file), encoding='utf-8') as f:
                known = json.load(f).get('fingerprint')
        except (OSError, ValueError):
            continue
        if known and len(known) == len(print_):
            d = sum(abs(a - b) for a, b in zip(known, print_)) / len(known)
            if d < best:
                best, name = d, file[:-5]
    return name


class Memory:
    def __init__(self, level):
        os.makedirs(MEMORY, exist_ok=True)
        self.name = level
        safe = ''.join(c if c.isalnum() or c in ' -_.()' else '_' for c in level).strip() or 'level'
        self.file = os.path.join(MEMORY, safe + '.json')
        try:
            with open(self.file, encoding='utf-8') as f:
                data = json.load(f)
        except (OSError, ValueError):
            data = {}
        self.best = [tuple(p) for p in data.get('best', [])]   # (time s, hold s)
        self.reach = float(data.get('reach', 0.0))            # furthest seconds survived
        self.attempts = int(data.get('attempts', 0))
        self.deaths = data.get('deaths', [])                  # recent death times, for her comments
        self.fingerprint = data.get('fingerprint')
        self.highest = float(data.get('highest', 0.0))     # highest point reached (mod)
        self.search = data.get('search', {})               # spot -> how far back she has searched

    def save(self):
        with open(self.file, 'w', encoding='utf-8') as f:
            json.dump({'best': self.best, 'reach': self.reach, 'attempts': self.attempts,
                       'deaths': self.deaths[-400:], 'fingerprint': self.fingerprint, 'highest': self.highest, 'search': self.search}, f)


class Lia:
    def __init__(self, level, rng=None):
        self.memory = Memory(level)
        self.rng = rng or random.Random()
        self.sight = Sight()
        self.plan, self.cut = [], 0.0
        self.mode = 'cube'                                # where she died last (from the mod)

    def identify(self, frame):
        """No level name typed: recognise the level by how its start looks, or start a new memory."""
        print_ = fingerprint(frame)
        known = recognise(print_)
        if known == self.memory.name or (not known and self.memory.fingerprint):
            # Same level as before (or a slightly different-looking restart): keep going,
            # don't reload (that lost the attempt count) and don't split it into a 'new' level.
            return self.memory.name, True
        name = known
        if not name:                              # never reuse a name: that would overwrite a level
            name, n = time.strftime('Level %Y-%m-%d %H.%M'), 2
            while os.path.exists(os.path.join(MEMORY, name + '.json')):
                name, n = time.strftime('Level %Y-%m-%d %H.%M') + f' ({n})', n + 1
        self.memory = Memory(name)
        self.memory.fingerprint = self.memory.fingerprint or print_
        self.memory.save()
        return name, bool(known)

    def candidates(self, widen=1):
        """Every sensible fix for the spot where she keeps dying: a press at each timing just
        before it, with each hold length that fits her mode. GD plays the same every time, so
        trying these in order finds the fix in a few dozen attempts instead of hundreds.
        If none works, the real mistake was earlier (often the route: going low instead of up),
        so each round looks further back and also tries changing or removing earlier presses."""
        reach = self.memory.reach
        start = max(0.0, getattr(self, 'checkpoint', 0.0))
        if self.mode in HOLD_MODES:
            holds, back = (0.15, 0.3, 0.6, 0.9), 1.0
        elif self.mode == 'robot':
            holds, back = (0.06, 0.15, 0.3, 0.45), 0.5
        else:
            holds, back = (0.06,), 0.45
        near_back = back * (widen - 1)                     # already searched in earlier rounds
        back *= widen
        if widen >= 3 and start > 0:                       # practice: everything since the checkpoint
            back = max(back, reach - start)
        step = 0.04 if widen == 1 else 0.06
        times = [reach - 0.02 - near_back - i * step for i in range(int((back - near_back) / step))]
        out = [('add', t, h) for t in times for h in holds if t > start]
        if self.mode in HOLD_MODES:                        # flying: long early holds keep you up
            out.sort(key=lambda c: (-c[2], c[1]))
        # Earlier presses in the window: drop them, or hold them differently (a different route).
        route = []
        for p in [p for p in self.memory.best if reach - back <= p[0] < reach and p[0] > start]:
            route.append(('drop', p))
            route.extend(('hold', p, h) for h in holds + (0.6,) if abs(h - p[1]) > 0.02)
        # Two changes at once (another route earlier AND a new jump later), e.g. jump up to hit
        # a button: one-change-at-a-time search can never find these.
        combos = []
        if widen > 1:
            late = [reach - 0.02 - i * 0.08 for i in range(6)]
            for r in route:
                for t in late:
                    if t > r[1][0] + 0.05:
                        combos.extend(('combo', r, t, h) for h in holds)
        # Stuck after the near search: the route is the likely mistake, so try those first.
        out = route + out + combos if widen > 1 else out + route
        out.append(('none',))                              # also: no press at all near the spot
        return out

    def new_attempt(self):
        """Replay the best run up to shortly before where it ended, then try something different."""
        m = self.memory
        spot = (round(m.reach, 1), self.mode)
        if getattr(self, 'queue_for', None) != spot:
            # Already died here a lot (in earlier sessions too)? The near fixes were tried: start
            # further back right away instead of repeating them after every restart.
            here = sum(1 for d in m.deaths if abs(d - m.reach) < 0.15)
            saved = int(m.search.get(f'{spot[0]} {spot[1]}', 1))   # survives restarts
            self.queue_for, self.widen = spot, min(4, max(saved, 1 + here // 40))
            self.queue = self.candidates(self.widen)
        if not self.queue and self.widen < 4:             # nothing near worked: look further back
            self.widen += 1
            m.search[f'{spot[0]} {spot[1]}'] = self.widen
            m.save()
            self.queue = self.candidates(self.widen)
        if self.queue:
            pick = self.queue.pop(0)
            best = list(m.best)
            if pick[0] == 'none':                          # drop the presses just before the death
                self.cut = max(0.0, m.reach - 0.45)
                self.plan = [p for p in best if p[0] < self.cut]
            elif pick[0] == 'add':
                self.cut = pick[1]
                self.plan = sorted([p for p in best if p[0] < pick[1] - 0.03] + [(pick[1], pick[2])])
            elif pick[0] == 'drop':
                self.cut = pick[1][0]
                self.plan = [p for p in best if p[0] < self.cut]          # and see what happens after
            elif pick[0] == 'combo':                       # change an earlier press AND add a later one
                change, t, h = pick[1], pick[2], pick[3]
                old_p = change[1]
                self.cut = old_p[0]
                base = [p for p in best if p[0] < old_p[0]]
                if change[0] == 'hold':
                    base.append((old_p[0], change[2]))
                self.plan = sorted(base + [(t, h)])
            else:                                          # same press, different hold (route)
                old_p = pick[1]
                self.cut = old_p[0]
                self.plan = [p for p in best if p[0] < self.cut] + [(old_p[0], pick[2])]
            m.attempts += 1
            return
        self.cut = max(0.0, m.reach - self.rng.uniform(0.25, 0.7))
        keep = [p for p in m.best if p[0] < self.cut]
        near = [p for p in m.best if self.cut <= p[0] < m.reach + 0.05]
        choice = self.rng.random()
        if near and self.mode in ('robot',) + HOLD_MODES and choice < 0.45:
            choice = 0.9                                   # long jumps / flying: try other hold lengths more
        if near and choice < 0.45:                        # nudge one jump earlier/later
            i = self.rng.randrange(len(near))
            t, hold, *route = near[i]
            near[i] = (max(self.cut, t + self.rng.choice((-1, 1)) * self.rng.uniform(0.015, 0.09)), hold, *route)
        elif near and choice < 0.6:                       # drop one jump
            near.pop(self.rng.randrange(len(near)))
        elif choice < 0.8:                                # add a jump in the danger zone
            # the jump that saves her is nearly always just before where she died. Ship, wave
            # and swing are flown by holding, so there a press is a hold, not a tap.
            if self.mode in HOLD_MODES:               # flying: start holding a bit before, for longer
                self.cut = min(self.cut, max(0.0, m.reach - 1.2))
                keep = [p for p in m.best if p[0] < self.cut]
                near = [p for p in m.best if self.cut <= p[0] < m.reach + 0.05]
                near.append((self.rng.uniform(max(self.cut, m.reach - 1.0), m.reach - 0.05), self.rng.uniform(0.15, 0.9)))
            else:
                hold = self.rng.choice((0.06, 0.06, 0.12, 0.25, 0.4)) if self.mode == 'robot' else 0.06
                near.append((self.rng.uniform(max(self.cut, m.reach - 0.35), m.reach), hold))
        elif near:                                        # hold one longer/shorter (ship, ball, orbs)
            i = self.rng.randrange(len(near))
            t, hold, *route = near[i]
            near[i] = (t, max(0.03, min(1.5, hold * self.rng.choice((0.5, 0.7, 1.4, 2.0, 3.0)))), *route)
        self.plan = sorted(keep + near)
        self.memory.attempts += 1

    def finish(self, survived, pressed):
        m = self.memory
        m.deaths.append(round(survived, 2))
        # Only a real step forward counts: tiny differences (a few hundredths of a second) at the
        # same obstacle used to restart her search for that spot over and over.
        improved = survived > m.reach + 0.1
        if improved:
            m.best, m.reach = pressed, survived
        # Replaying her best should get her to where she changes things. If she keeps dying well
        # before that, the "best" can't be repeated (a fluke, a mis-seen restart, a different
        # setting): trust what really happens and practise from there instead.
        self.early = getattr(self, 'early', 0) + 1 if survived < self.cut - 0.5 else 0
        if self.early >= 6 and not getattr(self, 'exact', False):
            recent = sorted(m.deaths[-6:])
            m.reach = recent[len(recent) // 2]
            m.best = [p for p in m.best if p[0] < m.reach]
            self.early = 0
        m.save()
        return improved


HOLD_MODES = ('ship', 'wave', 'swing')
LONG_MODES = ('robot', 'ufo', 'ball', 'spider', 'cube')   # taps, but the robot jumps higher the longer it holds
BRIDGE = os.path.join(os.environ.get('LOCALAPPDATA', HERE), 'LiaBridge')


def run_bridge(level):
    """With the Lia Bridge mod installed: the game itself tells her the exact time of each death
    and her mode, and plays her plan on exact frames. No screen guessing, fully repeatable."""
    events_file, plan_file = os.path.join(BRIDGE, 'events.txt'), os.path.join(BRIDGE, 'plan.txt')
    lia = Lia(level or 'unnamed')
    lia.exact = True        # the mod's timing is exact: a best run is always repeatable, never a fluke
    emit('ready', "Lia (mod connected): open any level, I'll learn it. F10 stops me.",
         level=level, best=round(lia.memory.reach, 2), attempts=lia.memory.attempts, bridge=True)
    if os.path.exists(STOP_FILE):
        os.remove(STOP_FILE)
    with open(events_file, 'a', encoding='utf-8'):
        pass
    position = os.path.getsize(events_file)       # only new events
    started, last_progress, last_mode = None, 0.0, 'cube'
    done = []                                     # presses the game really made this attempt (with height)
    human = []                                    # presses YOU made this attempt: a demonstration

    def write_plan():
        lia.new_attempt()
        with open(plan_file + '.tmp', 'w', encoding='utf-8') as f:
            # third number: her height when this press was learned (-1 = not known yet)
            f.writelines(f'{p[0]:.4f} {p[1]:.4f} {p[2] if len(p) > 2 else -1:.1f}\n' for p in lia.plan)
        for _ in range(50):                       # the game may be reading it right now
            try:
                os.replace(plan_file + '.tmp', plan_file)
                break
            except PermissionError:
                time.sleep(0.01)

    write_plan()                                  # ready for the first attempt
    while not stop_pressed() and not os.path.exists(STOP_FILE):
        with open(events_file, encoding='utf-8', errors='replace') as f:
            f.seek(position)
            lines = f.readlines()
            position = f.tell()
        for line in lines:
            kind, _, rest = line.strip().partition(' ')
            if kind == 'start':
                level_id, _, more = rest.partition(' ')
                bits = more.split(' ', 2)
                if len(bits) == 3 and bits[0] in ('0', '1'):     # v1.0.2+: practice flag, checkpoint
                    practice, from_t, title = bits[0] == '1', float(bits[1]), bits[2]
                else:
                    practice, from_t, title = False, 0.0, more
                lia.checkpoint = from_t if practice else 0.0
                name = level or f'{title} ({level_id})'
                if name != lia.memory.name:       # a different level: load what she knows about it
                    lia.memory = Memory(name)
                    lia.exact = True
                    emit('level', f'Level: {name}', level=name, known=lia.memory.attempts > 0,
                         best=round(lia.memory.reach, 2), attempts=lia.memory.attempts)
                    write_plan(); lia.memory.attempts -= 1
                started = time.perf_counter()
                done, human = [], []
            elif kind == 'hdown':                         # the user is showing her how
                at, y = map(float, rest.split()[:2])
                human.append([at, None, y])
            elif kind == 'hup':
                at = float(rest.split()[0])
                if human and human[-1][1] is None:
                    human[-1][1] = max(0.02, at - human[-1][0])
            elif kind == 'press':
                at, hold, y = map(float, rest.split()[:3])
                done.append((at, hold, y))
            elif kind == 'mode':
                last_mode = rest.split()[1] if len(rest.split()) > 1 else last_mode
                emit('mode', '', mode=last_mode)
            elif kind == 'death':
                parts = rest.split()
                survived, lia.mode = float(parts[0]), parts[1]
                percent = float(parts[2]) if len(parts) > 2 else 0.0
                highest = float(parts[3]) if len(parts) > 3 else 0.0
                # Remember what really happened on the route she took: presses skipped because
                # they belong to another route stay in memory for that route.
                other_routes = [p for p in lia.memory.best if len(p) > 2 and not any(abs(p[0] - d[0]) < 1e-3 for d in done)]
                ran = sorted([p for p in done if p[0] < survived] + [p for p in other_routes if p[0] < survived])
                if human:
                    # You took over: her presses up to your first one, then exactly yours.
                    first = human[0][0]
                    shown = [(t, h if h is not None else 0.06, y) for t, h, y in human if t < survived]
                    ran = sorted([p for p in ran if p[0] < first - 0.01] + shown)
                    lia.queue_for = None                  # search fresh from what you showed her
                    emit('shown', f'you showed me {len(shown)} presses (to {survived:.2f} s)',
                         presses=len(shown), died=round(survived, 2), best=round(max(survived, lia.memory.reach), 2))
                better = lia.finish(survived, ran)
                # Exploring: a run that got somewhere clearly higher than ever before near this
                # spot (an upper route, a button to hit) becomes the run she works from, even if
                # it didn't survive longer yet. That's how she finds paths that need two changes.
                top = lia.memory.highest
                if not better and highest > top + 40 and survived > lia.memory.reach - 0.6:
                    lia.memory.highest = highest
                    lia.memory.best = ran
                    lia.queue_for = None                  # search fresh from the new route
                    emit('explore', f'new route: reached height {highest:.0f}', height=round(highest))
                elif better:
                    lia.memory.highest = max(top, highest)
                close = not better and lia.memory.reach - survived < 1.0 and survived > 3
                emit('attempt', f"attempt {lia.memory.attempts}: died at {survived:.2f} s ({percent:.0f}%, {lia.mode})" + ('  new best!' if better else ''),
                     attempt=lia.memory.attempts, died=round(survived, 2), best=round(lia.memory.reach, 2),
                     improved=better, close=close, percent=round(percent), mode=lia.mode)
                write_plan()                      # GD restarts ~1 s later and reads the new plan
                started = None
            elif kind == 'win' and human:                 # you finished it: remember the whole run
                end = float(rest or 0)
                first = human[0][0]
                lia.memory.best = sorted([p for p in done if p[0] < first - 0.01] + [(t, h if h is not None else 0.06, y) for t, h, y in human])
                lia.memory.reach = max(lia.memory.reach, end); lia.memory.save()
                emit('shown', 'you showed me the rest of the level!', presses=len(human), died=round(end, 2), best=round(lia.memory.reach, 2))
                write_plan()
            elif kind == 'win':
                lia.memory.reach = max(lia.memory.reach, float(rest or 0)); lia.memory.save()
                emit('win', 'I beat it!!', attempts=lia.memory.attempts, best=round(lia.memory.reach, 2))
            elif kind == 'quit':
                started = None
        if started and time.perf_counter() - last_progress > 8:
            last_progress = time.perf_counter()
            emit('progress', '', t=round(time.perf_counter() - started, 1), best=round(lia.memory.reach, 2),
                 attempt=lia.memory.attempts, mode=last_mode)
        time.sleep(0.02)
    if os.path.exists(STOP_FILE):
        os.remove(STOP_FILE)
    lia.memory.save()
    emit('stopped', f'Stopped. Best: {lia.memory.reach:.1f} s, {lia.memory.attempts} attempts.',
         best=round(lia.memory.reach, 2), attempts=lia.memory.attempts)


def run(level, player_x):
    auto = not level.strip()                 # no name typed: she recognises the level herself
    lia = Lia(level or 'unnamed')
    lia.sight = Sight(player_x)
    eyes = Eyes()
    if auto:
        emit('ready', "Lia: open any level, I'll recognise it by how it starts. F10 stops me.",
             level='', best=0, attempts=0)
    else:
        emit('ready', f"Lia: let's practise {level}! Best so far: {lia.memory.reach:.1f} s after {lia.memory.attempts} attempts.\n"
         'Open the level in Geometry Dash (keep its window in front). F10 stops me.',
         level=level, best=round(lia.memory.reach, 2), attempts=lia.memory.attempts)
    if os.path.exists(STOP_FILE):
        os.remove(STOP_FILE)
    checked = 0.0
    previous = None
    start, pressed, held_until, holding = None, [], 0.0, False
    vision_cooldown = 0.0
    plan_i = 0
    looked = True
    moves, dark_at, lit_at, last_still, last_moving, fp_checked = [0.0], -9.0, time.perf_counter(), -9.0, 0.0, 0.0
    opening, looked_at, said = None, 0.0, 0
    dangers = []
    start_frame = None
    while not stop_pressed():
        if time.perf_counter() - checked > 0.25:
            checked = time.perf_counter()
            if os.path.exists(STOP_FILE):
                os.remove(STOP_FILE)
                break
        name, rect = foreground()
        if name != ALLOWED or rect[2] < 200:
            if holding:
                space(False); holding = False
            time.sleep(0.1)
            continue
        now = time.perf_counter()
        frame = eyes.look(rect)
        bright = sum(frame[::7]) / len(frame[::7])
        change = difference(frame, previous) if previous is not None else 0.0
        previous = frame
        moves.append(change); del moves[:-90]
        typical = sorted(moves)[len(moves) // 2]
        if bright < 18:
            dark_at = now
        if bright >= 12:
            lit_at = now
        # Frozen = nothing moved for a while (single repeated frames are normal: capture is faster
        # than the game draws).
        frozen_for = now - last_moving
        if change >= max(0.8, typical * 0.25):
            last_moving = now
        t = now - start if start is not None else 0.0
        reason = None
        if start is None:
            # Level opening: GD fades in from black, or the screen cuts straight to the level.
            if bright > 30 and ((now - dark_at < 1.5 and change > 1.5) or change > 14):
                reason = 'open'
        elif t > 0.8:
            # Death: the camera stops, then the level snaps back to its start (a cut),
            # or the frame simply looks like the level's opening again.
            # (A frozen camera already says "dead"; the snap back only has to be a clear change.)
            if frozen_for > 0.3 and change > 10 and bright > 30:
                reason = 'cut'
            # The restart frame is identical every attempt (only the small "Attempt N" text
            # changes), so seeing it again marks the restart to the exact frame.
            elif start_frame and t > 1.3 and difference(frame, start_frame) < max(3.0, typical * 0.3):
                reason = 'restart'
            if now - lit_at > 0.4:
                reason = 'left'                   # dark screen: back to the menu
        if now - looked_at > 3:                   # what she sees, for the page (helps tuning)
            looked_at = now
            emit('look', '', bright=round(bright), change=round(typical, 1), playing=start is not None, t=round(t, 1))
        if reason and start is not None:
            # Died when the camera froze; without a clear freeze, GD restarts ~1 s after a death.
            survived = (now - frozen_for - start) if frozen_for > 0.3 else t - 1.0
            if reason == 'left':                 # went dark ~1 s after the death
                survived = lit_at - start - 1.0
            survived = max(0.0, min(survived, t))
            better = lia.finish(survived, [p for p in pressed if p[0] < survived])
            close = not better and lia.memory.reach - survived < 1.0 and survived > 3
            emit('attempt', f"attempt {lia.memory.attempts}: died at {survived:.2f} s" + ('  new best!' if better else ''),
                 attempt=lia.memory.attempts, died=round(survived, 2), best=round(lia.memory.reach, 2), improved=better, close=close)
            if holding:
                space(False); holding = False
            start = None
            if reason == 'left':
                continue
        if reason:
            lia.new_attempt()
            # Exact timing matters more than anything: her remembered jumps are replayed against
            # this moment, so it must be the same point in the level every attempt.
            start, pressed, plan_i, vision_cooldown, said = now, [], 0, 0.0, 0
            if reason in ('cut', 'restart'):
                start_frame = frame
            looked = not auto
        if start is None:
            time.sleep(0.004)
            continue
        t = now - start
        if t > 0.35 and not opening:
            opening = fingerprint(frame)          # how this level starts, to spot restarts
        if t - said > 8:                          # still alive: tell the app how far she is
            said = t
            emit('progress', '', t=round(t, 1), best=round(lia.memory.reach, 2), attempt=lia.memory.attempts)
        if not looked and t > 0.35:                # the opening is on screen: which level is this?
            looked = True
            before = lia.memory.name
            name_, known = lia.identify(frame)
            opening = lia.memory.fingerprint or opening
            if name_ != before:
                lia.new_attempt(); lia.memory.attempts -= 1   # rebuild the plan from this level's memory
                plan_i = sum(1 for p in lia.plan if p[0] < t)
                emit('level', ('I remember this one: ' if known else 'New level, saving it as: ') + name_,
                     level=name_, known=known, best=round(lia.memory.reach, 2), attempts=lia.memory.attempts)
        # Release a held jump on time.
        if holding and t >= held_until:
            space(False); holding = False
        # 1) The practised run: exact timing from memory.
        if plan_i < len(lia.plan) and t >= lia.plan[plan_i][0]:
            at, hold = lia.plan[plan_i]
            plan_i += 1
            if holding:                          # still down from the last jump: tap again
                space(False)
            space(True); holding = True
            held_until = at + hold
            pressed.append((round(at, 3), hold))
        # 2) New ground, past anywhere she has died before: react to what she sees.
        #    Where she already died, only memory plays, so the one jump she changed after
        #    that death really decides the outcome (her eyes used to override it).
        elif t > lia.memory.reach + 0.3 and t > vision_cooldown and not holding:
            g = lia.sight.ground(frame)
            seen = lia.sight.danger(frame, g)
            dangers.append(seen); del dangers[:-120]
            usual = sorted(dangers)[len(dangers) // 2]
            # Jump only when the lane ahead looks clearly unusual for this level, not on
            # the background she sees all the time.
            if len(dangers) > 20 and seen > usual * 1.8 + 0.08:
                space(True); holding = True
                held_until = t + 0.06
                pressed.append((round(t, 3), 0.06))
                vision_cooldown = t + 0.25
        time.sleep(0.002)
    if holding:
        space(False)
    lia.memory.save()
    emit('stopped', f'Stopped. Best: {lia.memory.reach:.1f} s, {lia.memory.attempts} attempts. See you next practice!',
         best=round(lia.memory.reach, 2), attempts=lia.memory.attempts)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Lia practises a Geometry Dash level.')
    parser.add_argument('--level', default='level', help='name to remember this level by')
    parser.add_argument('--player-x', type=float, default=0.30, help="her icon's x position, fraction of the window width")
    parser.add_argument('--jump', choices=('space', 'click'), default='space', help='how she jumps')
    parser.add_argument('--events', action='store_true', help='print JSON events (used by the Lia app)')
    args = parser.parse_args()
    EVENTS = args.events
    JUMP = args.jump
    if sys.platform != 'win32':
        sys.exit('Windows only.')
    # The mod is installed (it creates its folder the first time a level is played): use it.
    if os.path.isdir(BRIDGE):
        run_bridge(args.level)
    else:
        run(args.level, args.player_x)
