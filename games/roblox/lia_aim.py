"""Lia plays Lia Strike (games/roblox/LiaStrike.rbxlx) inside Roblox Studio.

She looks at the screen, finds red enemies (the game paints every bot bright red), turns the
camera toward them with human-like mouse motion and shoots. When nobody is in sight she walks
and looks around.

STUDIO ONLY. She refuses to send any input unless the window in front is Roblox Studio
(RobloxStudioBeta.exe). She never plays in the Roblox app (RobloxPlayerBeta.exe): automated
input in live Roblox games breaks Roblox's rules and gets accounts banned.

Run:  python lia_aim.py [--skill casual|good|pro]      Stop: F10
"""
import argparse
import ctypes
import json
import math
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

ALLOWED = 'robloxstudiobeta.exe'
VK_F10 = 0x79
SCAN = {'w': 0x11, 'a': 0x1E, 's': 0x1F, 'd': 0x20, 'r': 0x13}
SKILLS = {   # reaction (s), aim speed (fraction of error per frame), hand shake (px), fire-when-within (fraction of target width)
    'casual': (0.42, 0.22, 2.5, 0.55),
    'good':   (0.30, 0.32, 1.6, 0.45),
    'pro':    (0.20, 0.45, 0.9, 0.35),
}


# ---------------------------------------------------------------- input
class MOUSEINPUT(ctypes.Structure):
    _fields_ = [('dx', wintypes.LONG), ('dy', wintypes.LONG), ('mouseData', wintypes.DWORD),
                ('dwFlags', wintypes.DWORD), ('time', wintypes.DWORD), ('dwExtraInfo', ctypes.POINTER(wintypes.ULONG))]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [('wVk', wintypes.WORD), ('wScan', wintypes.WORD), ('dwFlags', wintypes.DWORD),
                ('time', wintypes.DWORD), ('dwExtraInfo', ctypes.POINTER(wintypes.ULONG))]


class INPUT(ctypes.Structure):
    class _U(ctypes.Union):
        _fields_ = [('mi', MOUSEINPUT), ('ki', KEYBDINPUT), ('padding', ctypes.c_byte * 32)]
    _anonymous_ = ('u',)
    _fields_ = [('type', wintypes.DWORD), ('u', _U)]


def send_mouse(dx=0, dy=0, flags=0x0001):
    event = INPUT(type=0)
    event.mi = MOUSEINPUT(int(dx), int(dy), 0, flags, 0, None)
    user32.SendInput(1, ctypes.byref(event), ctypes.sizeof(INPUT))


def mouse_button(down):
    send_mouse(0, 0, 0x0002 if down else 0x0004)


def key(name, down):
    event = INPUT(type=1)
    event.ki = KEYBDINPUT(0, SCAN[name], 0x0008 | (0 if down else 0x0002), 0, None)
    user32.SendInput(1, ctypes.byref(event), ctypes.sizeof(INPUT))


def stop_pressed():
    return bool(user32.GetAsyncKeyState(VK_F10) & 0x8000)


# ---------------------------------------------------------------- window guard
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


# ---------------------------------------------------------------- eyes
class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [('biSize', wintypes.DWORD), ('biWidth', wintypes.LONG), ('biHeight', wintypes.LONG),
                ('biPlanes', wintypes.WORD), ('biBitCount', wintypes.WORD), ('biCompression', wintypes.DWORD),
                ('biSizeImage', wintypes.DWORD), ('biXPelsPerMeter', wintypes.LONG), ('biYPelsPerMeter', wintypes.LONG),
                ('biClrUsed', wintypes.DWORD), ('biClrImportant', wintypes.DWORD)]


class Eyes:
    """Grabs the middle of the game view, shrunk to a small grid (fast enough in pure Python)."""
    W, H = 160, 100

    def __init__(self):
        self.screen = user32.GetDC(None)
        self.memory = gdi32.CreateCompatibleDC(self.screen)
        self.bitmap = gdi32.CreateCompatibleBitmap(self.screen, self.W, self.H)
        gdi32.SelectObject(self.memory, self.bitmap)
        gdi32.SetStretchBltMode(self.memory, 3)   # COLORONCOLOR: fast, keeps pure colors
        self.info = BITMAPINFOHEADER(ctypes.sizeof(BITMAPINFOHEADER), self.W, -self.H, 1, 32, 0, 0, 0, 0, 0, 0)
        self.pixels = (ctypes.c_ubyte * (self.W * self.H * 4))()

    def look(self, region):
        """Return list of (x, y) grid cells that are enemy-red, and the region used."""
        x, y, w, h = region
        gdi32.StretchBlt(self.memory, 0, 0, self.W, self.H, self.screen, x, y, w, h, 0x00CC0020)
        gdi32.GetDIBits(self.memory, self.bitmap, 0, self.H, self.pixels, ctypes.byref(self.info), 0)
        p = self.pixels
        red = []
        for i in range(0, self.W * self.H * 4, 4):
            b, g, r = p[i], p[i + 1], p[i + 2]
            if r > 150 and g < 90 and b < 90 and r - max(g, b) > 90:
                cell = i // 4
                red.append((cell % self.W, cell // self.W))
        return red


def blobs(cells):
    """Group red cells into separate enemies (4-connected, small gaps allowed)."""
    remaining = set(cells)
    groups = []
    while remaining:
        seed = remaining.pop()
        group, stack = [seed], [seed]
        while stack:
            cx, cy = stack.pop()
            for nx in range(cx - 2, cx + 3):
                for ny in range(cy - 2, cy + 3):
                    if (nx, ny) in remaining:
                        remaining.discard((nx, ny))
                        group.append((nx, ny)); stack.append((nx, ny))
        if len(group) >= 4:
            groups.append(group)
    return groups


# ---------------------------------------------------------------- brain + hands
class Lia:
    def __init__(self, skill):
        self.reaction, self.gain, self.shake, self.fire_zone = SKILLS[skill]
        self.eyes = Eyes()
        self.rng = random.Random()
        self.pixels_per_count = 1.0      # learned: how far the view moves per mouse count
        self.last_error = None
        self.last_move = (0, 0)
        self.seen_since = None
        self.firing = False
        self.walking = None
        self.walk_until = 0.0
        self.scan_dir = self.rng.choice((-1, 1))
        self.kills_hint = 0
        self.lost_since = time.perf_counter()

    def say(self, kind, **data):
        print(json.dumps({'type': kind, **data}), flush=True)   # Lia's server can read these lines

    def release(self):
        if self.firing:
            mouse_button(False); self.firing = False
        if self.walking:
            key(self.walking, False); self.walking = None

    def walk(self, direction, seconds):
        if self.walking and self.walking != direction:
            key(self.walking, False)
        if self.walking != direction:
            key(direction, True)
        self.walking, self.walk_until = direction, time.perf_counter() + seconds

    def step(self, window):
        left, top, width, height = window
        # Look at the middle 60% of the view: enemies near the crosshair matter most.
        region = (left + int(width * 0.2), top + int(height * 0.2), int(width * 0.6), int(height * 0.6))
        sx, sy = region[2] / Eyes.W, region[3] / Eyes.H          # grid cell -> screen px
        groups = blobs(self.eyes.look(region))
        now = time.perf_counter()
        cx, cy = Eyes.W / 2, Eyes.H / 2

        if self.walking and now > self.walk_until:
            key(self.walking, False); self.walking = None

        if not groups:
            if self.firing:
                mouse_button(False); self.firing = False
            if self.seen_since:
                self.say('lost'); self.seen_since = None; self.lost_since = now
            # Nobody in sight: sweep the view like a player checking angles, and push forward.
            idle = now - self.lost_since
            turn = self.scan_dir * (6 + 3 * math.sin(now * 1.7))
            send_mouse(turn, 1.2 * math.sin(now * 0.9))
            if idle > 1.2 and not self.walking and self.rng.random() < 0.04:
                self.walk(self.rng.choice(('w', 'w', 'w', 'a', 'd')), self.rng.uniform(0.6, 1.6))
            if self.rng.random() < 0.004:
                self.scan_dir *= -1
            self.last_error = None
            return

        # Pick the enemy closest to the crosshair; aim at the upper chest / head.
        def center(group):
            xs = [p[0] for p in group]; ys = [p[1] for p in group]
            return (sum(xs) / len(xs), min(ys) + (max(ys) - min(ys)) * 0.18, max(xs) - min(xs) + 1)
        tx, ty, width_cells = min((center(g) for g in groups), key=lambda c: math.hypot(c[0] - cx, c[1] - cy))
        ex, ey = (tx - cx) * sx, (ty - cy) * sy                   # error in screen px

        if self.seen_since is None:
            self.seen_since = now
            self.say('spotted', enemies=len(groups))
            if self.walking:
                key(self.walking, False); self.walking = None   # stop to shoot, like a real player

        # Learn the mouse sensitivity from how much the error changed after the last move.
        if self.last_error and abs(self.last_move[0]) > 4:
            moved = self.last_error[0] - ex
            ratio = moved / self.last_move[0]
            if 0.05 < ratio < 20:
                self.pixels_per_count = self.pixels_per_count * 0.85 + ratio * 0.15

        # Before reacting she only drifts a little toward it; then a quick, eased flick.
        reacted = now - self.seen_since > self.reaction * self.rng.uniform(0.85, 1.2)
        gain = self.gain if reacted else self.gain * 0.15
        mx = ex * gain / self.pixels_per_count + self.rng.gauss(0, self.shake)
        my = ey * gain / self.pixels_per_count + self.rng.gauss(0, self.shake)
        mx, my = max(-120, min(120, mx)), max(-80, min(80, my))
        send_mouse(mx, my)
        self.last_move, self.last_error = (mx, my), (ex, ey)

        on_target = abs(tx - cx) < width_cells * self.fire_zone and abs(ty - cy) < max(2, width_cells * 0.8)
        if reacted and on_target and not self.firing:
            mouse_button(True); self.firing = True
        elif self.firing and (not on_target or self.rng.random() < 0.06):
            mouse_button(False); self.firing = False                # short bursts, not a laser beam


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--skill', default='good', choices=SKILLS)
    args = parser.parse_args()
    lia = Lia(args.skill)
    lia.say('ready', skill=args.skill, note='Switch to Roblox Studio and press Play. F10 stops.')
    warned = None
    try:
        while not stop_pressed():
            name, window = foreground()
            if name != ALLOWED or window[2] < 300:
                lia.release()
                if name == 'robloxplayerbeta.exe' and warned != name:
                    lia.say('refused', reason='Roblox app detected. Lia only plays inside Roblox Studio, never in live Roblox games.')
                warned = name
                time.sleep(0.25)
                continue
            warned = None
            lia.step(window)
            time.sleep(0.012)
    finally:
        lia.release()
        lia.say('stopped')


if __name__ == '__main__':
    sys.exit(main())
