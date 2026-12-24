"""Offline tests: beatmap parsing and the player against a simulated clock (no osu! needed)."""
import math
import random
import threading
import time

import beatmap
import bot

MAP = """osu file format v14

[Metadata]
Title:Test Song
Version:Normal

[Difficulty]
CircleSize:4
OverallDifficulty:6
ApproachRate:8
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0
1500,-50,4,2,0,50,0,0

[HitObjects]
100,100,1000,5,0,0:0:0:0:
300,100,1250,1,0,0:0:0:0:
100,300,1500,2,0,L|300:300,1,140
256,192,2600,12,0,4000,0:0:0:0:
200,200,4400,1,0,0:0:0:0:
"""


def test_parse():
    m = beatmap.parse(MAP)
    assert [o.kind for o in m.objects] == ['circle', 'circle', 'slider', 'spinner', 'circle']
    slider = m.objects[2]
    # SV 2.0 at 1500 ms: 140 px / (1.4*100*2) * 500 ms = 250 ms
    assert abs((slider.end_time - slider.time) - 250) < 1, slider.end_time
    assert abs(slider.end_position()[0] - 240) < 1, slider.end_position()   # 140 px along L from x=100
    assert abs(m.radius - (54.4 - 4.48 * 4)) < 1e-6
    hr = m.with_mods('HR')
    assert hr.objects[0].y == 384 - 100 and hr.cs > m.cs


def test_curves():
    path, lengths = beatmap.slider_path('B', [(0, 0), (100, 0), (100, 0), (100, 100)], 200)
    assert abs(lengths[-1] - 200) < 1 and math.dist(path[-1], (100, 100)) < 2
    path, lengths = beatmap.slider_path('P', [(0, 0), (100, 100), (200, 0)], math.pi * 100)
    assert math.dist(path[-1], (200, 0)) < 3


def run_player(skill='pro', retry_at=None):
    moves, keys = [], []
    bot.move = lambda x, y: moves.append((clock.now, x, y))
    bot.key = lambda k, down: keys.append((clock.now, k, down))
    bot.stop_pressed = lambda: False

    class Clock:
        start = time.perf_counter(); now = 0.0; jumped = False
        def __call__(self):
            self.now = (time.perf_counter() - self.start) * 1000 * 2 + 600   # 2x speed to keep tests quick
            if retry_at and not self.jumped and self.now > retry_at:
                self.jumped = True; self.start = time.perf_counter(); self.now = 600
            return self.now
    clock = Clock()
    m = beatmap.parse(MAP)
    field = bot.Playfield((0, 0, 1280, 960))
    events = []
    player = bot.Player(m, clock, field, skill, on_event=lambda kind, data: events.append(kind))
    player.whiff = 0
    t = threading.Thread(target=player.run); t.start(); t.join(20)
    assert not t.is_alive(), 'player must finish the map'
    return m, field, moves, keys, events


def test_player():
    m, field, moves, keys, events = run_player('pro')
    presses = [(t, k) for t, k, down in keys if down]
    assert len(presses) == 5, presses
    for (t, k), obj in zip(presses, m.objects):
        assert abs(t - obj.time) < 40, (t, obj.time)          # 7 ms sigma + loop/clock granularity
    # Alternating keys like a human.
    assert [k for _, k in presses][:2] in (['x', 'z'], ['z', 'x'])
    # Cursor was on the first circle when it was hit.
    first = min(moves, key=lambda mv: abs(mv[0] - m.objects[0].time))
    cx, cy = field.screen(m.objects[0].x, m.objects[0].y)
    assert math.dist(first[1:], (cx, cy)) < m.radius * field.scale, (first, cx, cy)
    # Slider key held for (at least) the slider duration.
    slider = m.objects[2]
    down = [t for t, k, d in keys if d and abs(t - slider.time) < 40][0]
    up = [t for t, k, d in keys if not d and t > down][0]
    assert up - down >= (slider.end_time - slider.time) - 20, (down, up)
    # Spinner: cursor circles around the centre.
    spin = [mv for mv in moves if 2700 < mv[0] < 3900]
    angles = {round(math.atan2(y - field.screen(256, 192)[1], x - field.screen(256, 192)[0]), 1) for _, x, y in spin}
    assert len(angles) > 20, len(angles)
    assert events[0] == 'start' and events[-1] == 'finished'


def test_retry():
    _, _, _, keys, events = run_player('pro', retry_at=2300)
    assert 'retry' in events
    assert len([k for k in keys if k[2]]) >= 5 + 3     # first attempt partially, then the full map


def test_playfield():
    field = bot.Playfield((0, 0, 1920, 1080))
    x0, y0 = field.screen(0, 0); x1, y1 = field.screen(512, 384)
    assert abs((x0 + x1) / 2 - 960) < 1 and 0 < y0 < y1 < 1080
    assert abs((x1 - x0) / (y1 - y0) - 4 / 3) < 0.01



def test_stacking():
    stream = MAP.split('[HitObjects]')[0] + '[HitObjects]\n' + '\n'.join(f'200,200,{1000 + i * 100},1,0,0:0:0:0:' for i in range(4)) + '\n'
    m = beatmap.parse(stream)
    step = m.radius / 10
    # Last note stays put; each earlier one is shifted one more level up-left.
    assert [round(200 - o.x, 2) for o in m.objects] == [round(3 * step, 2), round(2 * step, 2), round(step, 2), 0]
    hr = m.with_mods('HR')
    assert round(hr.objects[0].y, 2) == round(384 - 200 - 3 * (hr.radius / 10), 2)   # re-stacked after flip


def test_precise_clock():
    import service
    st = service.GameState()
    st.data = {'menu': {'state': 2, 'mods': {'str': ''}}}
    t0 = time.perf_counter()
    # Readings arrive with random 0-40 ms delivery delay; the clock must track the true time closely.
    for i in range(30):
        true_ms = 5000 + (time.perf_counter() - t0) * 1000
        st.update_precise({'currentTime': true_ms - random.uniform(0, 40)})
        time.sleep(0.01)
    error = st.clock() - (5000 + (time.perf_counter() - t0) * 1000)
    assert abs(error) < 12, error
    # Consistently late hits move the clock forward (auto-sync). New hits are counted from the
    # 300/100/50 counters, so learning keeps going even when tosu's error list is capped.
    st.update_precise({'currentTime': 9000, 'hitErrors': [30] * 10})
    st.count_hits({'300': 10, '100': 0, '50': 0})
    assert st.auto_offset > 5, st.auto_offset
    capped = [30] * 10                                   # list stays 10 long while hits keep coming
    st.update_precise({'hitErrors': capped})
    before = st.auto_offset
    st.count_hits({'300': 20, '100': 0, '50': 0})
    assert st.auto_offset > before, (before, st.auto_offset)
    # Streams learn their own correction, separate from the general one.
    st.dense = lambda: True
    st.update_precise({'hitErrors': [-20] * 12})
    st.count_hits({'300': 32, '100': 0, '50': 0})
    assert st.stream_offset < -5 and st.auto_offset > 5, (st.stream_offset, st.auto_offset)


def test_lazer_clock_jitter():
    """lazer: readings every ~100 ms with 0-60 ms delivery delay. Clock error must stay small."""
    import service
    fake = [100.0]
    real = service.time.perf_counter
    service.time.perf_counter = lambda: fake[0]
    try:
        st = service.GameState()
        st.data = {'menu': {'state': 2, 'mods': {'str': ''}}}
        rng, worst = random.Random(1), 0.0
        for i in range(120):                          # 12 s of play
            fake[0] = 100.0 + i * 0.1 + rng.uniform(0, 0.06)
            st.add_time(5000 + i * 100, False)        # reading taken at i*100 ms, arrives late
            if i > 30:
                fake[0] += 0.05
                worst = max(worst, abs(st.clock() - (5000 + (fake[0] - 100.0) * 1000)))
        assert worst < 8, worst
    finally:
        service.time.perf_counter = real


def test_learned_per_map():
    import service, tempfile, os as _os
    service.Learned.FILE = _os.path.join(tempfile.mkdtemp(), 'learned.json')
    memory, st = service.Learned(), service.GameState()
    memory.start('Song [Insane] x1', st)
    st.auto_offset, st.stream_offset = 12.0, -7.0
    memory.save(st)
    again, fresh = service.Learned(), service.GameState()          # next session
    saved = again.start('Song [Insane] x1', fresh)
    assert (fresh.auto_offset, fresh.stream_offset, saved['plays']) == (12.0, -7.0, 1)
    other = service.GameState(); again.start('Other [Hard] x1.5', other)
    assert (other.auto_offset, other.stream_offset) == (0.0, 0.0)


def test_stale_preview_time():
    """Song-select preview time leaking into the first reading must not end the map."""
    keys = []
    bot.move = lambda x, y: None
    bot.key = lambda k, down: keys.append((k, down))
    bot.stop_pressed = lambda: False
    start = time.perf_counter()
    def clock():
        elapsed = (time.perf_counter() - start) * 1000
        if elapsed < 60:
            return 67000.0                       # stale preview position
        return 600 + (elapsed - 60) * 2          # real map time (2x speed)
    events = []
    player = bot.Player(beatmap.parse(MAP), clock, bot.Playfield((0, 0, 1280, 960)), 'pro', on_event=lambda k, d: events.append(k))
    player.whiff = 0
    t = threading.Thread(target=player.run); t.start(); t.join(20)
    presses = [k for k in keys if k[1]]
    assert 'retry' in events, events
    assert len(presses) == 5, presses            # every note played once, nothing spammed

if __name__ == '__main__':
    for name, fn in list(globals().items()):
        if name.startswith('test_'):
            fn(); print('passed', name)
