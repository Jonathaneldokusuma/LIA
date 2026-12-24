"""Parse osu! (stable) .osu beatmaps into timed objects with positions and slider paths."""
import math
from dataclasses import dataclass, field


@dataclass
class HitObject:
    kind: str                 # 'circle' | 'slider' | 'spinner'
    time: float               # ms
    x: float
    y: float
    end_time: float = 0.0
    path: list = field(default_factory=list)   # sampled (x, y) along one slide
    lengths: list = field(default_factory=list)  # cumulative length for path points
    slides: int = 1
    new_combo: bool = False

    def position(self, t):
        """Ideal cursor position (osu! pixels) at song time t."""
        if self.kind != 'slider' or t <= self.time or not self.path:
            return (self.x, self.y)
        if t >= self.end_time:
            progress = float(self.slides)
        else:
            progress = (t - self.time) / (self.end_time - self.time) * self.slides
        slide = min(int(progress), self.slides - 1)
        local = progress - slide
        if slide % 2:
            local = 1 - local
        return point_at(self.path, self.lengths, local * self.lengths[-1])

    def end_position(self):
        return self.position(self.end_time) if self.kind == 'slider' else (self.x, self.y)


@dataclass
class Beatmap:
    title: str
    version: str
    cs: float
    ar: float
    od: float
    objects: list
    leniency: float = 0.7
    raw: list = None          # objects before stacking (for re-stacking under mods)
    beats: list = None        # (time, ms per beat) for each red timing line: the song's pulse

    def beat_at(self, time):
        """(start of the current timing section, ms per beat) at this song time."""
        start, beat = 0.0, 500.0
        for t, length in self.beats or []:
            if t > time:
                break
            start, beat = t, length
        return start, beat

    @property
    def radius(self):
        return 54.4 - 4.48 * self.cs

    @property
    def preempt(self):
        ar = self.ar
        return 1200 + 600 * (5 - ar) / 5 if ar < 5 else 1200 - 750 * (ar - 5) / 5

    def with_mods(self, mods: str, mirror=False):
        """HR flips the field vertically and raises CS/AR; EZ lowers them. Times stay in song time."""
        mods = (mods or '').upper()
        cs, ar, od = self.cs, self.ar, self.od
        flip = 'HR' in mods
        if flip:
            cs, ar, od = min(10, cs * 1.3), min(10, ar * 1.4), min(10, od * 1.4)
        if 'EZ' in mods:
            cs, ar, od = cs / 2, ar / 2, od / 2
        objects = self.raw or self.objects
        if flip:
            objects = [flip_object(o) for o in objects]
        if mirror:   # lazer Mirror (default: horizontal)
            objects = [HitObject(o.kind, o.time, 512 - o.x, o.y, o.end_time, [(512 - x, y) for x, y in o.path],
                                 list(o.lengths), o.slides, o.new_combo) for o in objects]
        return Beatmap(self.title, self.version, cs, ar, od, objects, self.leniency, beats=self.beats).stacked()

    def stacked(self):
        """Apply osu!'s note stacking (format v6+): notes at the same spot in quick succession are
        shifted up-left by radius/10 per stack level, so aiming must follow the shifted position."""
        raw = self.raw or self.objects
        objs, n = raw, len(raw)
        heights = [0] * n
        threshold = self.preempt * self.leniency
        near = lambda a, b: math.dist(a, b) < 3
        for i in range(n - 1, 0, -1):
            current = i
            if heights[current] != 0 or objs[current].kind == 'spinner':
                continue
            if objs[current].kind == 'circle':
                j = current
                while j > 0:
                    j -= 1
                    other = objs[j]
                    if other.kind == 'spinner':
                        continue
                    if objs[current].time - other.end_time > threshold:
                        break
                    here = (objs[current].x, objs[current].y)
                    if other.kind == 'slider' and near(other.end_position(), here):
                        offset = heights[current] - heights[j] + 1
                        for k in range(j + 1, i + 1):
                            if near(other.end_position(), (objs[k].x, objs[k].y)):
                                heights[k] -= offset
                        break
                    if near((other.x, other.y), here):
                        heights[j] = heights[current] + 1
                        current = j
            else:
                j = current
                while j > 0:
                    j -= 1
                    other = objs[j]
                    if other.kind == 'spinner':
                        continue
                    if objs[current].time - other.time > threshold:
                        break
                    if near(other.end_position(), (objs[current].x, objs[current].y)):
                        heights[j] = heights[current] + 1
                        current = j
        step = self.radius / 10
        result = []
        for obj, h in zip(objs, heights):
            if not h:
                result.append(obj); continue
            d = -h * step
            result.append(HitObject(obj.kind, obj.time, obj.x + d, obj.y + d, obj.end_time,
                                    [(x + d, y + d) for x, y in obj.path], list(obj.lengths), obj.slides, obj.new_combo))
        return Beatmap(self.title, self.version, self.cs, self.ar, self.od, result, self.leniency, raw, self.beats)


def flip_object(o):
    copy = HitObject(o.kind, o.time, o.x, 384 - o.y, o.end_time, [(x, 384 - y) for x, y in o.path],
                     list(o.lengths), o.slides, o.new_combo)
    return copy


def point_at(path, lengths, distance):
    if distance <= 0:
        return path[0]
    lo, hi = 0, len(lengths) - 1
    if distance >= lengths[hi]:
        return path[hi]
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if lengths[mid] < distance:
            lo = mid
        else:
            hi = mid
    span = lengths[hi] - lengths[lo] or 1
    k = (distance - lengths[lo]) / span
    (x1, y1), (x2, y2) = path[lo], path[hi]
    return (x1 + (x2 - x1) * k, y1 + (y2 - y1) * k)


def bezier(points, steps=None):
    steps = steps or max(8, int(sum(math.dist(points[i], points[i + 1]) for i in range(len(points) - 1)) / 4))
    result = []
    for s in range(steps + 1):
        t = s / steps
        work = list(points)
        while len(work) > 1:
            work = [((1 - t) * a[0] + t * b[0], (1 - t) * a[1] + t * b[1]) for a, b in zip(work, work[1:])]
        result.append(work[0])
    return result


def circle_arc(a, b, c):
    ax, ay = a; bx, by = b; cx, cy = c
    d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
    if abs(d) < 1e-6:
        return None
    ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d
    uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d
    r = math.dist((ux, uy), a)
    start = math.atan2(ay - uy, ax - ux)
    end = math.atan2(cy - uy, cx - ux)
    sweep = (end - start) % (2 * math.pi)
    # The cross product tells which way round the circle the slider bends.
    if (bx - ax) * (cy - ay) - (by - ay) * (cx - ax) < 0:
        sweep -= 2 * math.pi
    end = start + sweep
    steps = max(8, int(abs(end - start) * r / 4))
    return [(ux + r * math.cos(start + (end - start) * i / steps), uy + r * math.sin(start + (end - start) * i / steps))
            for i in range(steps + 1)]


def catmull(points):
    result = []
    for i in range(len(points) - 1):
        p0 = points[i - 1] if i else points[i]
        p1, p2 = points[i], points[i + 1]
        p3 = points[i + 2] if i + 2 < len(points) else p2
        for s in range(10):
            t = s / 10
            result.append(tuple(0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t
                                       + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t ** 3) for k in (0, 1)))
    result.append(points[-1])
    return result


def slider_path(curve, points, pixel_length):
    if curve == 'P' and len(points) == 3:
        sampled = circle_arc(*points) or bezier(points)
    elif curve == 'L':
        sampled = points
    elif curve == 'C':
        sampled = catmull(points)
    else:  # Bezier; a repeated point starts a new segment (red anchor)
        sampled, segment = [], [points[0]]
        for p in points[1:]:
            if p == segment[-1]:
                sampled += bezier(segment)
                segment = [p]
            else:
                segment.append(p)
        sampled += bezier(segment)
    # Cumulative length, then cut (or extend) to the map's declared pixel length.
    path, lengths = [sampled[0]], [0.0]
    for p in sampled[1:]:
        step = math.dist(path[-1], p)
        if step < 1e-6:
            continue
        if lengths[-1] + step >= pixel_length:
            k = (pixel_length - lengths[-1]) / step
            path.append((path[-1][0] + (p[0] - path[-1][0]) * k, path[-1][1] + (p[1] - path[-1][1]) * k))
            lengths.append(pixel_length)
            return path, lengths
        path.append(p)
        lengths.append(lengths[-1] + step)
    if len(path) > 1 and lengths[-1] < pixel_length:
        (x1, y1), (x2, y2) = path[-2], path[-1]
        step = math.dist(path[-2], path[-1]) or 1
        k = (pixel_length - lengths[-1]) / step
        path.append((x2 + (x2 - x1) * k, y2 + (y2 - y1) * k))
        lengths.append(pixel_length)
    if len(path) == 1:
        path.append(path[0]); lengths.append(0.001)
    return path, lengths


def parse(text):
    section, meta, diff, timing, objects = None, {}, {}, [], []
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith('//'):
            continue
        if line.startswith('[') and line.endswith(']'):
            section = line[1:-1]
            continue
        if section in ('Metadata', 'Difficulty', 'General') and ':' in line:
            key, value = line.split(':', 1)
            (diff if section in ('Difficulty', 'General') else meta)[key.strip()] = value.strip()
        elif section == 'TimingPoints':
            parts = line.split(',')
            if len(parts) >= 2:
                uninherited = parts[6].strip() == '1' if len(parts) > 6 else float(parts[1]) > 0
                timing.append((float(parts[0]), float(parts[1]), uninherited))
        elif section == 'HitObjects':
            objects.append(line)
    cs = float(diff.get('CircleSize', 5))
    od = float(diff.get('OverallDifficulty', 5))
    ar = float(diff.get('ApproachRate', od))
    multiplier = float(diff.get('SliderMultiplier', 1.4))
    timing.sort(key=lambda t: t[0])

    def beat_and_sv(time):
        beat, sv = 500.0, 1.0
        for t, value, uninherited in timing:
            if t > time + 1:
                break
            if uninherited:
                beat, sv = value, 1.0
            elif value < 0:
                sv = max(0.1, min(10.0, -100.0 / value))
        return beat, sv

    parsed = []
    for line in objects:
        parts = line.split(',')
        x, y, time, kind = float(parts[0]), float(parts[1]), float(parts[2]), int(parts[3])
        combo = bool(kind & 4)
        if kind & 2:
            curve_data = parts[5].split('|')
            points = [(x, y)] + [tuple(map(float, p.split(':'))) for p in curve_data[1:]]
            slides = int(parts[6])
            length = float(parts[7])
            path, lengths = slider_path(curve_data[0], points, length)
            beat, sv = beat_and_sv(time)
            duration = length / (multiplier * 100 * sv) * beat * slides
            parsed.append(HitObject('slider', time, x, y, time + duration, path, lengths, slides, combo))
        elif kind & 8:
            parsed.append(HitObject('spinner', time, 256, 192, float(parts[5]), new_combo=combo))
        else:
            parsed.append(HitObject('circle', time, x, y, time, new_combo=combo))
    return Beatmap(meta.get('Title', '?'), meta.get('Version', '?'), cs, ar, od, parsed,
                   float(diff.get('StackLeniency', 0.7)),
                   beats=[(t, v) for t, v, red in timing if red and v > 0]).stacked()


def load(path):
    with open(path, encoding='utf-8', errors='replace') as file:
        return parse(file.read())
