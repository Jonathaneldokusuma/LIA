"""Practice loop check on a fake deterministic level: each obstacle needs a jump inside a window."""
import os
import random
import tempfile
import time

import lia_gd
LIMIT = 400

lia_gd.MEMORY = tempfile.mkdtemp()


def play(plan, windows):
    """Survival time: die at the first obstacle with no jump inside its window (or a jump too early)."""
    for start, end in windows:
        jumps = [t for t, _ in plan if start - 0.25 < t <= end]
        if not any(start <= t <= end for t in jumps) or any(t < start for t in jumps):
            return end + 0.02
    return 999.0


def test_practice_beats_level():
    rng = random.Random(3)
    windows, t = [], 1.0
    for _ in range(25):                          # 25 obstacles, 40 ms windows, ~0.6 s apart
        t += rng.uniform(0.45, 0.8)
        windows.append((t, t + 0.04))
    lia = lia_gd.Lia('fake', random.Random(1))
    for attempt in range(1, 3001):
        lia.new_attempt()
        survived = play(lia.plan, windows)
        lia.finish(min(survived, 999.0), [p for p in lia.plan if p[0] < survived])
        if survived == 999.0:
            break
    print(f'beat the fake level in {attempt} attempts')
    assert survived == 999.0, lia.memory.reach
    # She remembers between sessions.
    again = lia_gd.Lia('fake')
    assert again.memory.reach == lia.memory.reach and again.memory.best


def test_recognises_levels():
    rng = random.Random(5)
    W, H = lia_gd.Eyes.W, lia_gd.Eyes.H
    def level():                                               # big shapes, like a real opening screen
        tiles = [[rng.randrange(256) for _ in range(8)] for _ in range(5)]
        return [tiles[y * 5 // H][x * 8 // W] for y in range(H) for x in range(W)]
    level_a, level_b = level(), level()
    first = lia_gd.Lia('unnamed')
    name, known = first.identify(level_a)
    assert not known
    again = [min(255, v + 6) for v in level_a]                  # same opening, a bit brighter
    for y in range(20, 26):                                     # + the "Attempt 37" text
        for x in range(30, 60):
            again[y * W + x] = 255
    name2, known2 = lia_gd.Lia('unnamed').identify(again)
    assert known2 and name2 == name, (name, name2)
    name3, known3 = lia_gd.Lia('unnamed').identify(level_b)
    assert not known3


def test_sees_attempts_in_a_fake_game():
    """Menu -> fade from black -> level scrolls -> dies at 3 s (freeze 1 s) -> snaps back -> ... ."""
    W, H = lia_gd.Eyes.W, lia_gd.Eyes.H
    rng = random.Random(9)
    strip = [rng.randrange(40, 220) for _ in range(4000)]          # the level, scrolling left
    clock = [0.0]
    deaths = [3.0, 5.0, 4.0]

    def scene(t):
        if t < 1.0:                                                  # menu: still-ish
            return [90] * (W * H)
        if t < 1.5:                                                  # fade through black
            return [5] * (W * H)
        lt = t - 1.5
        for d in deaths:                                             # which attempt are we in?
            if lt < d + 1.0:
                x = int(min(lt, d) * 60)                             # frozen after dying
                return [strip[(x + c) % 4000] for _ in range(H) for c in range(W)]
            lt -= d + 1.0
        return [5] * (W * H)                                         # back to the menu

    class FakeEyes:
        W, H = lia_gd.Eyes.W, lia_gd.Eyes.H

        def look(self, region):
            return scene(clock[0])

    seen = []
    real = (lia_gd.foreground, lia_gd.Eyes, lia_gd.time.perf_counter, lia_gd.time.sleep, lia_gd.space, lia_gd.stop_pressed, lia_gd.emit)
    lia_gd.foreground = lambda: ('geometrydash.exe', (0, 0, 1280, 720))
    lia_gd.Eyes = FakeEyes
    lia_gd.time.perf_counter = lambda: clock[0]
    lia_gd.time.sleep = lambda s: clock.__setitem__(0, clock[0] + max(s, 0.008))
    lia_gd.space = lambda down: None
    lia_gd.stop_pressed = lambda: clock[0] > 18
    lia_gd.emit = lambda kind, text='', **data: seen.append((kind, data))
    try:
        lia_gd.run('fake game', 0.3)
    finally:
        (lia_gd.foreground, lia_gd.Eyes, lia_gd.time.perf_counter, lia_gd.time.sleep, lia_gd.space, lia_gd.stop_pressed, lia_gd.emit) = real
    died = [d['died'] for k, d in seen if k == 'attempt']
    print('deaths seen:', died)
    assert len(died) == 3, died
    for got, want in zip(died, deaths):
        assert abs(got - want) < 0.3, (got, want)


def test_drops_a_best_it_cannot_repeat():
    lia = lia_gd.Lia('fluke', random.Random(2))
    lia.memory.best, lia.memory.reach = [(1.0, 0.06), (9.0, 0.06)], 13.3     # bogus best
    for _ in range(6):
        lia.new_attempt()
        lia.finish(2.7, [])                                  # really dies at 2.7 s every time
    assert lia.memory.reach < 3, lia.memory.reach


def test_learns_in_a_fake_game_that_reacts():
    """Full loop: noisy screen (her eyes fire at junk), obstacles that need a jump in a 60 ms
    window, death = freeze 1 s then snap back. She must get further and further."""
    W, H = lia_gd.Eyes.W, lia_gd.Eyes.H
    rng = random.Random(4)
    strip = [rng.randrange(40, 220) for _ in range(20000)]
    windows = [(1.2 + i * 0.9, 1.26 + i * 0.9) for i in range(8)]      # level is ~8.5 s long
    clock, state = [0.0], {'start': 2.0, 'presses': [], 'dead_at': None, 'deaths': []}

    def alive_until(presses):
        for a, b in windows:
            if not any(a <= p <= b for p in presses):
                return b + 0.02
        return 1e9

    class FakeEyes:
        W, H = lia_gd.Eyes.W, lia_gd.Eyes.H

        def look(self, region):
            now = clock[0]
            if now < 2.0:
                return [5] * (W * H)                                    # black, then the level fades in
            lt = now - state['start']
            if state['dead_at'] is None and lt >= alive_until(state['presses']):
                state['dead_at'] = lt; state['deaths'].append(round(lt, 2))
            if state['dead_at'] is not None:
                if lt > state['dead_at'] + 1.0:                         # GD restarts the level
                    state.update(start=now, presses=[], dead_at=None); lt = 0.0
                else:
                    lt = state['dead_at']                              # frozen on the death
            x = int(lt * 60)
            return [strip[(x + c) % 20000] for _ in range(H) for c in range(W)]

    def space(down):
        if down and state['dead_at'] is None:
            state['presses'].append(clock[0] - state['start'])

    real = (lia_gd.foreground, lia_gd.Eyes, lia_gd.time.perf_counter, lia_gd.time.sleep, lia_gd.space, lia_gd.stop_pressed, lia_gd.emit)
    lia_gd.foreground = lambda: ('geometrydash.exe', (0, 0, 1280, 720))
    lia_gd.Eyes = FakeEyes
    lia_gd.time.perf_counter = lambda: clock[0]
    lia_gd.time.sleep = lambda s: clock.__setitem__(0, clock[0] + 0.004)
    lia_gd.space = space
    lia_gd.stop_pressed = lambda: clock[0] > 2400 or len(state["deaths"]) > LIMIT
    lia_gd.emit = lambda kind, text='', **data: None
    try:
        lia_gd.run('reacting fake', 0.3)
    finally:
        (lia_gd.foreground, lia_gd.Eyes, lia_gd.time.perf_counter, lia_gd.time.sleep, lia_gd.space, lia_gd.stop_pressed, lia_gd.emit) = real
    d = state['deaths']
    first, last = sum(d[:20]) / 20, max(d[-20:])
    print(f'{len(d)} deaths; first 20 average {first:.2f} s, furthest lately {last:.2f} s, beat it: {d and len(d) < 400}')
    assert last > first + 3, (first, last)


def test_bridge_learns_with_a_fake_mod():
    """The mod side simulated: reads plan.txt, 'plays' a level (cube part, then a ship part that
    needs holds), appends death/start lines to events.txt like the real mod."""
    import threading
    bridge = tempfile.mkdtemp()
    lia_gd.BRIDGE = bridge
    events, plan_file = os.path.join(bridge, 'events.txt'), os.path.join(bridge, 'plan.txt')
    cube = [(1.0 + i * 0.7, 1.06 + i * 0.7) for i in range(5)]           # tap inside each window
    ship = [(5.0, 5.5), (6.2, 6.6)]                                       # must be holding through these

    def survive(plan):
        for a, b in cube:
            if not any(a <= t <= b for t, h in plan):
                return b + 0.02, 'cube'
        for a, b in ship:
            if not any(t <= a and t + h >= b for t, h in plan):
                return b, 'ship'
        return None, 'ship'

    stop = [False]
    def game():
        time.sleep(0.3)
        for attempt in range(1500):
            if stop[0]:
                return
            with open(events, 'a') as f:
                f.write('start 123 Fake Level\n')
            time.sleep(0.02)
            plan = [tuple(map(float, l.split()))[:2] for l in open(plan_file) if l.strip()]
            died, mode = survive(plan)
            with open(events, 'a') as f:
                for p in plan:                                # the real mod reports each press it makes
                    if died is None or p[0] < died:
                        f.write(f'press {p[0]:.4f} {p[1]:.4f} 100.0\n')
                f.write(f'win 8.0\n' if died is None else f'death {died:.4f} {mode} {died * 10:.1f}\n')
            if died is None:
                result['won'] = attempt + 1
                return
            time.sleep(0.06)

    result = {}
    seen = []
    real = (lia_gd.emit, lia_gd.stop_pressed)
    lia_gd.emit = lambda kind, text='', **d: seen.append(kind)
    lia_gd.stop_pressed = lambda: 'won' in result or stop[0]
    t = threading.Thread(target=game); t.start()
    timer = threading.Timer(200, lambda: stop.__setitem__(0, True)); timer.start()
    try:
        lia_gd.run_bridge('')
    finally:
        lia_gd.emit, lia_gd.stop_pressed = real
        stop[0] = True; timer.cancel(); t.join()
    print('bridge: beat the fake level (cube + ship) in', result.get('won'), 'attempts')
    assert result.get('won'), 'did not finish'

def test_learns_robot_long_jumps():
    """Robot: each gap needs a press inside a window AND held at least 0.3 s (a long jump)."""
    gaps = [(1.0 + i * 0.9, 1.08 + i * 0.9) for i in range(6)]
    lia = lia_gd.Lia('robot fake', random.Random(7))
    lia.mode = 'robot'
    for attempt in range(1, 3001):
        lia.new_attempt()
        died = None
        for a, b in gaps:
            if not any(a <= t <= b and h >= 0.3 for t, h in lia.plan):
                died = b + 0.02
                break
        if died is None:
            break
        lia.finish(died, [p for p in lia.plan if p[0] < died])
    print('robot long jumps learned in', attempt, 'attempts')
    assert died is None, lia.memory.reach


def test_finds_an_earlier_route_change():
    """The only way past the obstacle at 3.0 s is a jump much earlier (2.1 s, taking the upper
    route): near-the-death fixes never work, so she must look further back."""
    lia = lia_gd.Lia('route fake', random.Random(3))
    lia.mode = 'robot'
    lia.memory.best, lia.memory.reach = [(1.0, 0.06)], 3.0
    for attempt in range(1, 400):
        lia.new_attempt()
        if any(2.05 <= t <= 2.15 for t, h, *_ in lia.plan):
            break
        lia.finish(3.0, [p for p in lia.plan if p[0] < 3.0])
    print('earlier route change found in', attempt, 'attempts')
    assert attempt < 399


def test_switches_route_by_changing_an_earlier_hold():
    """Like Paradox of Pangea at 5.5%: her long hold at 2.4 s takes the low route, which always
    dies at 3.0 s; a short hold there takes the top route. Wrong tries die earlier (2.6 s)."""
    lia = lia_gd.Lia('route hold fake', random.Random(5))
    lia.mode, lia.exact = 'robot', True
    lia.memory.best, lia.memory.reach = [(1.0, 0.06), (2.4, 0.4)], 3.0
    lia.memory.deaths = [3.0] * 120                       # stuck here for a long time already
    for attempt in range(1, 400):
        lia.new_attempt()
        at = [p for p in lia.plan if abs(p[0] - 2.4) < 0.01]
        if at and at[0][1] <= 0.16:
            break                                          # took the top route
        lia.finish(3.0 if at else 2.6, [p for p in lia.plan if p[0] < 2.6])
    print('switched to the top route in', attempt, 'attempts')
    assert attempt < 60, attempt


def test_finds_two_changes_to_hit_a_button():
    """The button case: to get past 3.0 s she must BOTH shorten the long hold at 2.4 s (stay up)
    AND do a long robot jump around 2.8-2.9 s (hit the button). Either one alone still dies."""
    lia = lia_gd.Lia('button fake', random.Random(6))
    lia.mode, lia.exact = 'robot', True
    lia.memory.best, lia.memory.reach = [(1.0, 0.06), (2.4, 0.4)], 3.0
    lia.memory.deaths = [3.0] * 120
    for attempt in range(1, 600):
        lia.new_attempt()
        short = any(abs(p[0] - 2.4) < 0.01 and p[1] <= 0.16 for p in lia.plan)
        button = any(2.78 <= p[0] <= 2.92 and p[1] >= 0.3 for p in lia.plan)
        if short and button:
            break
        lia.finish(3.0, [p for p in lia.plan if p[0] < 3.0])
    print('hit the button (two changes) in', attempt, 'attempts')
    assert attempt < 599, attempt


def test_learns_from_your_demonstration():
    """You take over at 2.0 s and play to 5.0 s: your presses become her best run."""
    import threading
    bridge = tempfile.mkdtemp()
    lia_gd.BRIDGE = bridge
    events = os.path.join(bridge, 'events.txt')
    open(events, 'w').close()
    seen, stop = [], [False]
    real = (lia_gd.emit, lia_gd.stop_pressed)
    lia_gd.emit = lambda kind, text='', **d: seen.append((kind, d))
    lia_gd.stop_pressed = lambda: stop[0]

    def game():
        time.sleep(0.3)
        with open(events, 'a') as f:
            f.write('start 77 0 0.0000 Demo Level\n')
            f.write('press 1.0000 0.0600 100.0\n')
            f.write('hdown 2.1000 100.0\nhup 2.2500\nhdown 3.4000 100.0\nhup 3.4600\n')
            f.write('death 5.0000 cube 40.0 100.0\n')
        time.sleep(0.5)
        stop[0] = True

    t = threading.Thread(target=game); t.start()
    try:
        lia_gd.run_bridge('')
    finally:
        lia_gd.emit, lia_gd.stop_pressed = real
        t.join()
    mem = lia_gd.Memory('Demo Level (77)')
    print('best after your demo:', [(round(p[0], 2), round(p[1], 2)) for p in mem.best], 'reach', mem.reach)
    assert mem.reach == 5.0
    assert [round(p[0], 2) for p in mem.best] == [1.0, 2.1, 3.4]
    assert round(mem.best[1][1], 2) == 0.15
    assert any(k == 'shown' for k, _ in seen)



if __name__ == "__main__":
    test_learns_from_your_demonstration()
    print("passed test_learns_from_your_demonstration")
    test_finds_two_changes_to_hit_a_button()
    print("passed test_finds_two_changes_to_hit_a_button")
    test_switches_route_by_changing_an_earlier_hold()
    print("passed test_switches_route_by_changing_an_earlier_hold")
    test_finds_an_earlier_route_change()
    print("passed test_finds_an_earlier_route_change")
    test_learns_robot_long_jumps()
    print("passed test_learns_robot_long_jumps")
    test_bridge_learns_with_a_fake_mod()
    print("passed test_bridge_learns_with_a_fake_mod")
    pass  # slow (minutes): run test_learns_in_a_fake_game_that_reacts() by hand

    test_drops_a_best_it_cannot_repeat()
    print('passed test_drops_a_best_it_cannot_repeat')
    test_sees_attempts_in_a_fake_game()
    print('passed test_sees_attempts_in_a_fake_game')
    test_practice_beats_level()
    print('passed test_practice_beats_level')
    test_recognises_levels()
    print('passed test_recognises_levels')
