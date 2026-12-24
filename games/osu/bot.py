"""Lia's osu! player: follows a parsed beatmap in time with the song and drives mouse + Z/X keys.

OFFLINE / UNRANKED PLAY ONLY. Automated input on submitted scores breaks osu! rules
and gets accounts restricted. The service refuses to start unless the user confirms this.
"""
import ctypes
import math
import random
import time
from ctypes import wintypes

user32 = ctypes.WinDLL('user32', use_last_error=True)
try:
    ctypes.WinDLL('shcore').SetProcessDpiAwareness(2)   # physical pixels, matches osu! window
except Exception:
    user32.SetProcessDPIAware()
ctypes.WinDLL('winmm').timeBeginPeriod(1)            # 1 ms sleep resolution

KEYEVENTF_SCANCODE, KEYEVENTF_KEYUP = 0x0008, 0x0002
SCAN = {'z': 0x2C, 'x': 0x2D}
VK_F10 = 0x79


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [('wVk', wintypes.WORD), ('wScan', wintypes.WORD), ('dwFlags', wintypes.DWORD),
                ('time', wintypes.DWORD), ('dwExtraInfo', ctypes.POINTER(wintypes.ULONG))]


class INPUT(ctypes.Structure):
    class _U(ctypes.Union):
        _fields_ = [('ki', KEYBDINPUT), ('padding', ctypes.c_byte * 32)]
    _anonymous_ = ('u',)
    _fields_ = [('type', wintypes.DWORD), ('u', _U)]


def key(name, down):
    event = INPUT(type=1)
    event.ki = KEYBDINPUT(0, SCAN[name], KEYEVENTF_SCANCODE | (0 if down else KEYEVENTF_KEYUP), 0, None)
    user32.SendInput(1, ctypes.byref(event), ctypes.sizeof(INPUT))


def move(x, y):
    user32.SetCursorPos(int(round(x)), int(round(y)))


def stop_pressed():
    return bool(user32.GetAsyncKeyState(VK_F10) & 0x8000)


def find_osu_window():
    """Client area of the osu! stable window, in screen pixels: (left, top, width, height)."""
    found = []
    get_pid = ctypes.WinDLL('user32').GetWindowThreadProcessId
    kernel32 = ctypes.WinDLL('kernel32')

    def callback(hwnd, _):
        if not user32.IsWindowVisible(hwnd):
            return True
        pid = wintypes.DWORD()
        get_pid(hwnd, ctypes.byref(pid))
        handle = kernel32.OpenProcess(0x1000, False, pid.value)
        if handle:
            buffer = ctypes.create_unicode_buffer(260)
            size = wintypes.DWORD(260)
            if kernel32.QueryFullProcessImageNameW(handle, 0, buffer, ctypes.byref(size)) and buffer.value.lower().endswith('osu!.exe'):
                found.append(hwnd)
            kernel32.CloseHandle(handle)
        return True
    user32.EnumWindows(ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)(callback), 0)
    find_osu_window.minimized = bool(found) and all(user32.IsIconic(h) for h in found)
    for hwnd in found:
        rect = wintypes.RECT()
        user32.GetClientRect(hwnd, ctypes.byref(rect))
        if rect.right > 200 and rect.bottom > 200:
            origin = wintypes.POINT(0, 0)
            user32.ClientToScreen(hwnd, ctypes.byref(origin))
            return origin.x, origin.y, rect.right, rect.bottom
    return None


class Playfield:
    """osu! stable maps the 512x384 field into the window with 4:3 scaling based on height."""
    def __init__(self, window, offset=(0, 0)):
        left, top, width, height = window
        self.scale = height / 480
        self.ox = left + (width - 512 * self.scale) / 2 + offset[0]
        self.oy = top + (height - 384 * self.scale) / 2 + 8 * self.scale + offset[1]

    def screen(self, x, y):
        return self.ox + x * self.scale, self.oy + y * self.scale


SKILLS = {
    # aim error (fraction of circle radius), timing error sigma (ms), chance to whiff a note, reaction lag (ms)
    'beginner': (0.75, 45, 0.08, 60),
    'casual':   (0.45, 25, 0.03, 35),
    'good':     (0.25, 14, 0.01, 20),
    'pro':      (0.10, 7, 0.002, 10),
    # Perfect challenge: going for a full combo / SS. No deliberate slips, dead-centre aim, tightest timing.
    'perfect':  (0.03, 2, 0.0, 0),
}


class Player:
    def __init__(self, beatmap, clock, field, skill='casual', on_event=None, alive=lambda: True):
        self.map, self.clock, self.field, self.alive = beatmap, clock, field, alive
        self.aim, self.timing, self.whiff, self.lag = SKILLS.get(skill, SKILLS['casual'])
        self.stream_bias = lambda: 0.0        # learned stream correction (ms), set by the service
        self.current = None
        self.perfect = skill == 'perfect'   # still smooth and human-shaped, but tighter: small arcs, no overshoot
        self.on_event = on_event or (lambda *_: None)
        self.running = False
        self.rng = random.Random()
        self.style_seed = self.rng.uniform(0, 2 * math.pi)   # each run swings a little differently
        self.handedness = self.rng.choice((-1, 1))            # which way her arcs usually bend

    def plan(self):
        """Decide per-object offsets once, so the cursor path is smooth and consistent."""
        radius = self.map.radius
        # Hard maps have tight windows (OD9: 300 = ±26ms, 50 = ±75ms). Keep timing noise a fraction
        # of the 50 window so a 5* map costs some 100s, not a pile of misses; clamp outliers.
        window50 = 200 - 10 * getattr(self.map, 'od', 5)
        sigma = min(self.timing, window50 * 0.22)
        plan = []
        previous = None
        objects = self.map.objects
        for i, obj in enumerate(objects):
            # Part of a stream: notes packed closer than ~1/4 beat at 180 BPM, on either side.
            gaps = [obj.time - objects[i - 1].end_time if i else 1e9, objects[i + 1].time - obj.end_time if i + 1 < len(objects) else 1e9]
            stream = obj.kind == 'circle' and min(gaps) < 110
            # People slip on hard moves (big, fast jumps), almost never on easy ones. Scale the
            # whiff chance by how fast the cursor has to travel to reach this note.
            if previous is None or obj.kind == 'spinner':
                hardness = 0.2
            else:
                px, py = previous.end_position() if previous.kind == 'slider' else (previous.x, previous.y)
                hardness = math.hypot(obj.x - px, obj.y - py) / max(30.0, obj.time - previous.end_time)
            previous = obj
            miss = self.rng.random() < self.whiff * min(2.0, (hardness / 0.9) ** 2)
            angle = self.rng.uniform(0, 2 * math.pi)
            spread = min(abs(self.rng.gauss(0, self.aim)), 0.8) * radius
            if miss:
                spread = radius * self.rng.uniform(1.3, 2.2)   # a human-looking miss: near, but outside
            error = max(-window50 * 0.6, min(window50 * 0.6, self.rng.gauss(0, sigma)))
            press = obj.time + error
            plan.append({'obj': obj, 'dx': math.cos(angle) * spread, 'dy': math.sin(angle) * spread,
                         'press': press, 'miss': miss, 'stream': stream,
                         # A wrist moves in arcs, not rulers: bend each move a little, mostly the same
                         # way (habit), and overshoot big jumps slightly before settling.
                         'curve': self.rng.gauss(0.09 * self.handedness, 0.06) * (0.35 if self.perfect else 1),
                         'overshoot': 0.0 if self.perfect else self.rng.uniform(0.02, 0.08)})
        return plan

    def hand_path(self, start, end, k, curve, overshoot):
        """Point along a human-like move from start to end; k goes 0 -> 1 over the move time."""
        k = max(0.0, min(1.0, k))
        s = k * k * k * (10 - 15 * k + 6 * k * k)            # minimum-jerk: soft start, fast middle, soft stop
        dx, dy = end[0] - start[0], end[1] - start[1]
        dist = math.hypot(dx, dy)
        if dist < 1:
            return end
        nx, ny = -dy / dist, dx / dist                       # sideways direction
        bend = curve * dist * math.sin(math.pi * s)          # arc that vanishes at both ends
        big = min(1.0, max(0.0, (dist - 90) / 160))          # only long jumps overshoot
        late = max(0.0, (s - 0.55) / 0.45)
        over = overshoot * big * dist * math.sin(math.pi * late)   # pass the target a bit, come back
        return (start[0] + dx * s + nx * bend + dx / dist * over,
                start[1] + dy * s + ny * bend + dy / dist * over)

    def tremor(self, now):
        """A resting hand is never perfectly still: ~1 osu!px of slow wobble."""
        t = now / 1000 + self.style_seed
        return (0.9 * math.sin(t * 7.1) + 0.5 * math.sin(t * 13.7 + 1.3),
                0.9 * math.sin(t * 5.3 + 2.1) + 0.5 * math.sin(t * 11.9))

    def groove(self, bar, beats):
        """Cursor offset for one bar's dance move, phase-locked to the beat."""
        k = beats % 1.0
        side = 1 if int(beats) % 2 else -1
        swing = -side * math.cos(math.pi * k)                 # side to side, slowing into each side on the beat
        dip = 1 - abs(math.sin(math.pi * k)) ** 0.5           # small bounce down on each beat
        move = random.Random(bar * 7919 + int(self.style_seed * 1000)).choice(('sway', 'sway', 'loop', 'bounce', 'eight'))
        turn = self.handedness                                # her habit: which way loops go
        if move == 'loop':                                    # a circle every two beats, sides on the beat
            a = math.pi * beats
            return 120 * math.cos(a), 80 * turn * math.sin(a)
        if move == 'eight':                                   # figure eight over a bar, sides on beats 2 and 4
            a = math.pi * beats / 2
            return 140 * math.sin(a), 70 * turn * math.sin(2 * a)
        if move == 'bounce':                                  # mostly up and down with the beat
            return 40 * swing, 70 * dip - 35
        return 150 * swing, 30 * dip - 15                     # sway

    def freestyle(self, anchor, now, break_start, break_end):
        """Vibing to the music in a break: swings land on the beat, the move changes every bar,
        fades in after the last note and out before the next."""
        ease = max(0.0, min(1.0, (now - break_start - 250) / 500, (break_end - now - 150) / 600))
        ease = ease * ease * (3 - 2 * ease)
        start, beat = self.map.beat_at(now)
        while beat < 300:                       # very fast songs: swing on every 2nd beat
            beat *= 2
        while beat > 900:
            beat /= 2
        beats = (now - start) / beat
        bar = int(beats // 4)
        dx, dy = self.groove(bar, beats)
        into = beats - bar * 4
        if bar > 0 and into < 0.75:                           # blend from last bar's move, no jumps
            w = into / 0.75
            w = w * w * (3 - 2 * w)
            px, py = self.groove(bar - 1, beats)
            dx, dy = px + (dx - px) * w, py + (dy - py) * w
        seed = self.style_seed
        dx += 12 * math.sin(now / 1000 * 1.3 + seed)          # not robotically identical each beat
        dy += 10 * math.sin(now / 1000 * 1.7 + seed * 2)
        cx = anchor[0] + (256 - anchor[0]) * 0.5 * ease        # drift toward the middle while playing around
        cy = anchor[1] + (192 - anchor[1]) * 0.5 * ease
        x = max(-40, min(552, cx + dx * ease))
        y = max(-30, min(414, cy + dy * ease))
        return x, y

    def in_stream(self):
        return bool(self.current and self.current.get('stream'))

    def run(self):
        self.running = True
        plan = self.plan()
        objects = self.map.objects
        preempt = self.map.preempt
        index, held, alternate, held_done = 0, None, 'z', True
        release_at = 0.0
        last_press = -1e9
        sang = None
        main = 'z' if self.handedness > 0 else 'x'   # her favourite finger for slow notes
        last_pos = (256, 192)
        last_now = -1e9
        self.on_event('start', {'title': self.map.title, 'version': self.map.version, 'objects': len(objects)})
        last_end = max(o.end_time for o in objects) if objects else 0
        past_since = None
        while self.running:
            if stop_pressed():
                self.on_event('stopped', {'reason': 'F10'})
                break
            if not self.alive():                  # quit to song select
                self.on_event('quit', {})
                break
            now = self.clock()
            if now is not None and now < last_now - 1000:   # retry: song jumped back to the start
                plan, index, last_pos = self.plan(), 0, (256, 192)
                if held:
                    key(held, False); held = None
                self.on_event('retry', {})
            if now is not None:
                last_now = now
            if now is None:                       # paused / left gameplay
                if held:
                    key(held, False); held = None
                time.sleep(0.01)
                continue
            if index >= len(plan):
                # Over only if the song stays past the last note; a stale reading corrects itself quickly.
                past_since = past_since or time.perf_counter()
                if now > last_end + 300 and time.perf_counter() - past_since > 1.5:
                    break
                time.sleep(0.005)
                continue
            past_since = None
            step = plan[index]
            obj = step['obj']
            self.current = step
            press_at = step['press'] - (self.stream_bias() if step.get('stream') else 0.0)
            if obj.end_time < now - 300 and not held:
                index += 1                        # far behind (stale clock or late start): skip, don't spam keys
                continue
            # --- aim ---
            if obj.kind == 'spinner' and now >= obj.time:
                spun = (now - obj.time) / 1000
                angle = spun * 2 * math.pi * 5.5                          # ~330 rpm, plausibly human
                ramp = min(1.0, spun / 0.35)                              # spiral out, not snap to a circle
                wobble = 60 + 12 * math.sin(spun * 3.1 + self.style_seed)  # hands don't draw perfect circles
                target = (256 + ramp * wobble * math.cos(angle), 192 + ramp * wobble * 0.92 * math.sin(angle))
            elif obj.kind == 'slider' and now >= obj.time:
                # Follow the ball a few ms behind (eyes lead, hand follows), loosely, never exactly on it.
                ox, oy = obj.position(max(obj.time, now - (0 if self.perfect else 12)))
                target = (ox + step['dx'] * 0.5, oy + step['dy'] * 0.5)
            else:
                # Glide from the previous object toward this one, easing in like a hand would.
                # Arrive a little before the press (which may be early), and let reaction lag
                # take at most a fifth of the gap, so fast jumps and streams still land.
                start = plan[index - 1]['obj'].end_time if index else obj.time - preempt
                start = max(start, obj.time - preempt)
                # Perfect: be on the note well before the tap, so clock wobble never taps mid-move.
                settle = min(22.0, max(6.0, (min(obj.time, press_at) - start) * 0.25)) if self.perfect else 6
                arrive = min(obj.time, press_at) - settle
                begin = start + min(self.lag, max(0.0, arrive - start) * 0.2)
                k = 1.0 if now >= arrive else max(0.0, min(1.0, (now - begin) / max(1.0, arrive - begin)))
                tx, ty = obj.x + step['dx'], obj.y + step['dy']
                target = self.hand_path(last_pos, (tx, ty), k, step['curve'], step['overshoot'])
                # Music break: swing the cursor around freely like a player relaxing, then settle
                # back to where she stopped just before the next note starts approaching.
                previous_end = plan[index - 1]['obj'].end_time if index else None
                if previous_end is not None and obj.time - previous_end > 2000 and now < begin:
                    target = self.freestyle(last_pos, now, previous_end, begin)
                    if sang != index and begin - now > 1800:      # tell the app once per break: she hums along
                        sang = index
                        _, beat = self.map.beat_at(now)
                        self.on_event('break', {'bpm': round(60000 / beat), 'ms': round(begin - now)})
            shake = self.tremor(now)
            move(*self.field.screen(target[0] + shake[0], target[1] + shake[1]))
            # --- keys ---
            # Release on schedule, or early when the next note arrives (alternating like a real player).
            if held and (now >= release_at or (held_done and now >= press_at)):
                key(held, False); held = None
            if not held and now >= press_at:
                # Like a person: alternate Z/X when notes come fast, but on slow notes mostly
                # keep tapping with the main finger and only sometimes switch.
                gap = obj.time - last_press
                if gap < 170 or step.get('stream') or self.rng.random() < 0.12:
                    alternate = 'x' if alternate == 'z' else 'z'
                else:
                    alternate = main if self.rng.random() < 0.85 else alternate
                last_press = obj.time
                if not (step['miss'] and obj.kind == 'circle'):
                    key(alternate, True); held = alternate
                held_done = obj.kind == 'circle'
                end = obj.end_time if obj.kind != 'circle' else now
                # A tap lasts ~40-100 ms (lognormal, like real presses), shorter in fast parts,
                # and always lifts before the next note so the same finger can press again.
                nxt = plan[index + 1]['press'] if index + 1 < len(plan) else 1e12
                hold = min(130.0, self.rng.lognormvariate(math.log(62), 0.3))
                hold = min(hold, max(12.0, (nxt - max(end, now)) * 0.55))
                release_at = max(end, now) + hold
                last_pos = obj.end_position() if obj.kind == 'slider' else (256, 192) if obj.kind == 'spinner' else (obj.x + step['dx'], obj.y + step['dy'])
                if obj.kind == 'circle' or now >= obj.end_time:
                    index += 1
            elif held and obj.kind != 'circle' and now >= obj.end_time:
                index += 1; held_done = True
            time.sleep(0.001)
        if held:
            key(held, False)
        self.running = False
        self.on_event('finished', {})

    def stop(self):
        self.running = False
