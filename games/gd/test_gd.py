"""Practice loop check on a fake deterministic level: each obstacle needs a jump inside a window."""
import os
import random
import tempfile

import lia_gd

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


if __name__ == '__main__':
    test_practice_beats_level()
    print('passed test_practice_beats_level')
