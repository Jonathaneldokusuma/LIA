"""Local osu! helper for Lia (http://127.0.0.1:47823).

Reads game state from tosu (https://github.com/tosuapp/tosu, ws://127.0.0.1:24050/ws),
loads the beatmap being played, and lets Lia play it with human-like skill.
OFFLINE / UNRANKED ONLY: /play refuses unless offline_confirmed is true.
"""
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import urllib.request

import websocket

import beatmap
import bot

TOSU = os.environ.get('LIA_TOSU_URL', 'ws://127.0.0.1:24050/ws')
PLAYING = 2


class GameState:
    def __init__(self):
        self.lock = threading.Lock()
        self.data, self.connected, self.error = {}, False, ''
        self.previous_ms, self.paused_since = None, None
        self.samples = []            # (perf_counter, base) where base = song_ms - perf*1000*rate
        self.precise_at = 0.0
        self.hit_errors = []
        self.auto_offset = 0.0

    def add_time(self, current, precise):
        """Feed one song-time reading. Delivery delay only ever makes a reading look *older*,
        so the largest base over the last 0.6 s is the freshest estimate (min-latency filter)."""
        now = time.perf_counter()
        if precise:
            self.precise_at = now
        elif now - self.precise_at < 0.5:
            return                    # the 10 ms precise feed is active; ignore the 150 ms one
        if current == self.previous_ms:
            self.paused_since = self.paused_since or now
            return
        self.paused_since = None
        self.previous_ms = current
        base = current - now * 1000 * self.rate
        if self.samples and abs(base - self.samples[-1][1]) > 150:
            self.samples = []         # seek / retry / rate change: start over
            self.steady = 0
        self.steady = getattr(self, 'steady', 0) + 1
        self.samples.append((now, base))
        self.samples = [(t, b) for t, b in self.samples if now - t < 0.6]

    def update(self, data):
        with self.lock:
            was_playing = self.playing
            self.data = data
            if self.playing and not was_playing:
                self.samples, self.previous_ms, self.paused_since, self.steady = [], None, None, 0
            current = data.get('menu', {}).get('bm', {}).get('time', {}).get('current')
            if current is not None:
                self.add_time(current, False)
            if not self.playing:
                self.hit_errors, self.auto_offset, self.pending_errors = [], 0.0, []

    def update_precise(self, data):
        with self.lock:
            if isinstance(data.get('currentTime'), (int, float)):
                self.add_time(data['currentTime'], True)
            errors = data.get('hitErrors')
            if isinstance(errors, list) and len(errors) > len(self.hit_errors):
                fresh = errors[len(self.hit_errors):]
                self.hit_errors = list(errors)
                self.calibrate(fresh)

    def calibrate(self, fresh):
        """Positive hit error = Lia tapped late, so her clock is behind: move it forward."""
        # Only judge hits made *after* the last correction, otherwise the same error gets
        # corrected again and again and the offset runs away (seen: -80 ms on NC+HR).
        self.pending_errors = getattr(self, 'pending_errors', []) + [e for e in fresh if isinstance(e, (int, float)) and abs(e) < 200]
        if len(self.pending_errors) >= 8:
            recent = sorted(self.pending_errors)
            median = recent[len(recent) // 2]
            self.pending_errors = []
            if abs(median) > 4:
                self.auto_offset = max(-60.0, min(60.0, self.auto_offset + median * 0.5))

    def get(self, *keys, default=None):
        value = self.data
        for k in keys:
            value = value.get(k) if isinstance(value, dict) else None
        return default if value is None else value

    @property
    def playing(self):
        return self.get('menu', 'state') == PLAYING

    exact_rate = None     # from tosu v2 (handles lazer custom speeds like DT 1.3x)

    @property
    def rate(self):
        if self.exact_rate:
            return self.exact_rate
        mods = str(self.get('menu', 'mods', 'str', default=''))
        return 1.5 if ('DT' in mods or 'NC' in mods) else 0.75 if ('HT' in mods or 'DC' in mods) else 1.0

    def clock(self, offset_ms=0.0):
        """Interpolated song time in ms, or None when not actively playing."""
        with self.lock:
            # After a start/retry the first reading is often left over from before: wait for
            # three readings that agree before trusting the clock (~0.3 s, notes appear earlier).
            if not self.playing or not self.samples or getattr(self, 'steady', 0) < 3:
                return None
            if self.paused_since and time.perf_counter() - self.paused_since > 0.25:
                return None
            base = max(b for _, b in self.samples)
            return base + time.perf_counter() * 1000 * self.rate + offset_ms + self.auto_offset

    def beatmap_path(self):
        songs = self.get('settings', 'folders', 'songs', default='')
        folder = self.get('menu', 'bm', 'path', 'folder', default='')
        file = self.get('menu', 'bm', 'path', 'file', default='')
        return os.path.join(songs, folder, file) if songs and file else None

    def summary(self):
        return {
            'connected': self.connected, 'error': self.error, 'playing': self.playing,
            'map': f"{self.get('menu', 'bm', 'metadata', 'artist', default='')} - {self.get('menu', 'bm', 'metadata', 'title', default='')} [{self.get('menu', 'bm', 'metadata', 'difficulty', default='')}]",
            'mods': self.get('menu', 'mods', 'str', default=''),
            'combo': self.get('gameplay', 'combo', 'current', default=0),
            'maxCombo': self.get('gameplay', 'combo', 'max', default=0),
            'misses': self.get('gameplay', 'hits', '0', default=0),
            'accuracy': self.get('gameplay', 'accuracy', default=0),
            'clock': 'precise 10 ms' if time.perf_counter() - self.precise_at < 1 else 'standard',
            'syncOffset': round(self.auto_offset, 1),
        }


state = GameState()
events, event_lock = [], threading.Lock()
session = {'thread': None, 'player': None, 'active': False, 'skill': 'casual', 'offset': 0.0, 'keep': True}


def emit(kind, data=None):
    with event_lock:
        events.append({'id': len(events) + 1, 'type': kind, 'time': time.time(), **(data or {}), **state.summary()})
        del events[:-200]


def tosu_loop():
    while True:
        try:
            ws = websocket.create_connection(TOSU, timeout=5)
            state.connected, state.error = True, ''
            while True:
                state.update(json.loads(ws.recv()))
        except Exception as error:
            state.connected, state.error = False, f'tosu not reachable ({error}). Start tosu, then osu!.'
            time.sleep(2)


def precise_loop():
    url = TOSU.split('/ws')[0] + '/websocket/v2/precise'
    while True:
        try:
            ws = websocket.create_connection(url, timeout=5)
            ws.settimeout(None)
            while True:
                state.update_precise(json.loads(ws.recv()))
        except Exception:
            time.sleep(1)


def watch_misses():
    """Report combo breaks so Lia can react."""
    last = 0
    while True:
        misses = state.summary()['misses'] if state.playing else 0
        if session['active'] and state.playing and misses > last:
            emit('miss', {'combo_lost': state.get('gameplay', 'combo', 'max', default=0)})
        last = misses
        time.sleep(0.2)


BLOCKED_MODS = {
    'AT': 'Auto plays for her', 'CN': 'Cinema plays for her', 'RX': 'Relax', 'AP': 'Autopilot',
    'TP': 'Target Practice moves every note', 'RD': 'Random moves every note', 'WG': 'Wiggle moves notes',
    'TR': 'Transform moves notes', 'MG': 'Magnetised moves notes', 'RP': 'Repel moves notes',
    'BU': 'Bubbles', 'SY': 'Synesthesia', 'AS': 'Adaptive Speed changes the tempo',
}


def read_mods():
    """Exact mod list and speed from tosu v2 (lazer has custom rates and many extra mods)."""
    base = TOSU.replace('ws://', 'http://').split('/ws')[0]
    try:
        with urllib.request.urlopen(base + '/json/v2', timeout=3) as response:
            mods = json.loads(response.read()).get('play', {}).get('mods', {})
        rate = float(mods.get('rate') or 0) or None
        return [m.get('acronym', '') for m in mods.get('array', [])], rate
    except Exception:
        return [], None


def load_current_map():
    """tosu serves the .osu file being played (works for osu!lazer's hashed storage and for stable)."""
    base = TOSU.replace('ws://', 'http://').split('/ws')[0]
    try:
        with urllib.request.urlopen(base + '/files/beatmap/file', timeout=5) as response:
            text = response.read().decode('utf-8', errors='replace')
        if '[HitObjects]' in text:
            return beatmap.parse(text)
    except Exception:
        pass
    path = state.beatmap_path()
    return beatmap.load(path) if path and os.path.isfile(path) else None


def play_loop():
    try:
        while session['active']:
            if not state.playing:          # wait for the user to start a map (song select -> play)
                time.sleep(0.1)
                continue
            the_map = load_current_map()
            if not the_map:
                emit('error', {'message': 'Could not read the current beatmap from tosu.'}); time.sleep(2); continue
            mods = state.get('menu', 'mods', 'str', default='')
            acronyms, state.exact_rate = read_mods()
            acronyms = acronyms or [mods[i:i + 2] for i in range(0, len(mods), 2)]
            blocked = sorted(set(acronyms) & set(BLOCKED_MODS))
            if blocked:
                emit('error', {'message': f"Lia can't play with {', '.join(blocked)}: " + ', '.join(BLOCKED_MODS[m] for m in blocked) + '. Turn it off and restart the map.'})
                while session['active'] and state.playing:
                    time.sleep(0.2)
                continue
            window = bot.find_osu_window()
            if not window:
                emit('error', {'message': 'osu! window not found.'}); time.sleep(2); continue
            the_map = the_map.with_mods(mods, mirror='MR' in acronyms)
            field = bot.Playfield(window)
            player = bot.Player(the_map, lambda: state.clock(session['offset']), field, session['skill'], on_event=emit,
                              alive=lambda: state.playing and session['active'])
            session['player'] = player
            player.run()
            # Wait until this play ends (results screen / quit) before arming for the next map.
            while session['active'] and state.playing:
                time.sleep(0.2)
            emit('result', {})
            if not session['keep'] or bot.stop_pressed():
                break
    finally:
        session['active'] = False
        session['player'] = None


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header('content-type', 'application/json')
        self.send_header('content-length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path == '/status':
            return self.reply(200, {**state.summary(), 'active': session['active'], 'skill': session['skill'],
                                    'window': bool(bot.find_osu_window()),
                                    'minimized': getattr(bot.find_osu_window, 'minimized', False)})
        if self.path.startswith('/events'):
            since = int(self.path.split('since=')[-1]) if 'since=' in self.path else 0
            with event_lock:
                return self.reply(200, [e for e in events if e['id'] > since])
        self.reply(404, {'error': 'not found'})

    def do_POST(self):
        length = int(self.headers.get('content-length') or 0)
        body = json.loads(self.rfile.read(length) or b'{}') if length else {}
        if self.path == '/play':
            if body.get('offline_confirmed') is not True:
                return self.reply(400, {'error': 'Lia only plays offline or with score submission off. Confirm offline_confirmed.'})
            if not state.connected:
                return self.reply(503, {'error': state.error or 'tosu not connected'})
            session.update(skill=body.get('skill') if body.get('skill') in bot.SKILLS else 'casual',
                           offset=float(body.get('offset', 0)), keep=bool(body.get('keep', True)))
            if not session['active']:
                session['active'] = True
                session['thread'] = threading.Thread(target=play_loop, daemon=True)
                session['thread'].start()
            emit('armed', {'skill': session['skill']})
            return self.reply(200, {'ok': True, 'message': 'Lia is ready. Pick a map in osu! and press play.'})
        if self.path == '/stop':
            session['active'] = False
            if session['player']:
                session['player'].stop()
            emit('stopped', {'reason': 'requested'})
            return self.reply(200, {'ok': True})
        if self.path == '/calibrate':
            window = bot.find_osu_window()
            if not window:
                return self.reply(404, {'error': 'osu! window not found'})
            field = bot.Playfield(window, (float(body.get('dx', 0)), float(body.get('dy', 0))))
            for x, y in ((0, 0), (512, 0), (512, 384), (0, 384), (256, 192)):
                bot.move(*field.screen(x, y)); time.sleep(0.6)
            return self.reply(200, {'ok': True, 'window': window})
        self.reply(404, {'error': 'not found'})


if __name__ == '__main__':
    threading.Thread(target=tosu_loop, daemon=True).start()
    threading.Thread(target=watch_misses, daemon=True).start()
    threading.Thread(target=precise_loop, daemon=True).start()
    print('Lia osu! helper on http://127.0.0.1:47823', flush=True)
    ThreadingHTTPServer(('127.0.0.1', 47823), Handler).serve_forever()
