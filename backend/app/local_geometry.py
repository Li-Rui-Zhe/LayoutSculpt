"""Pixel anchors for DeepSeek. Keep the independent audit blind to these hints."""

from collections import Counter
from dataclasses import dataclass
from math import dist
from statistics import median

import numpy as np
from PIL import Image
from shapely.geometry import Polygon

from .local_structure_repair import validate_access
from .opening_review import mask_aperture_context


@dataclass(frozen=True)
class Axis:
    # normal is the fixed coordinate (0 for a vertical wall, 1 for horizontal).
    normal: int
    center: float
    start: float
    end: float
    thickness: float

    def segment(self):
        points = [[self.center, v] for v in (self.start, self.end)]
        return [p[::-1] for p in points] if self.normal else points


def _runs(binary):
    edges = np.diff(np.pad(binary.astype(np.int8), (1, 1)))
    return zip(np.flatnonzero(edges == 1), np.flatnonzero(edges == -1))


def _visible_stroke(row, a, b):
    """A pale partition must be darker than its surroundings on both sides."""
    tone = row[a:b].mean()
    if tone < 185:
        return True
    width = b - a
    # Skip anti-aliased border pixels. Reject shadows, single edges and
    # clipped cross sections rather than amplifying the whole drawing.
    gap = max(1, width // 4)
    left = row[max(0, a - gap - width) : max(0, a - gap)]
    right = row[b + gap : b + gap + width]
    return (
        len(left) >= 2
        and len(right) >= 2
        and min(left.mean(), right.mean()) - tone >= 18
    )


def _scan(mask, gray, normal, size):
    # Scan across the normal, then group thin cross sections by centerline.
    if normal:
        mask, gray = mask.T, gray.T
    rows, cols = mask.shape
    across, along = size[normal] / cols, size[1 - normal] / rows
    hits = np.zeros_like(mask, dtype=bool)
    widths = np.zeros_like(mask, dtype=np.uint16)
    for y, row in enumerate(mask):
        for a, b in _runs(row == 1):
            if 2 <= b - a <= max(5, cols / 24) and _visible_stroke(gray[y], a, b):
                x = (a + b) // 2
                hits[y, x] = True
                widths[y, x] = b - a
    # A junction produces a gap because its cross section is too wide.
    counts = hits.sum(axis=0)
    votes = np.convolve(counts, [1, 1, 1], mode="same")
    used = set()
    for x in np.argsort(-votes):
        if votes[x] < max(10, rows * 0.025):
            break
        if x in used:
            continue
        used.update(range(x - 2, x + 3))
        left = max(0, x - 1)
        ys, xs = np.nonzero(hits[:, left : x + 2])
        for indices in np.split(
            np.arange(len(ys)), np.where(np.diff(ys) > max(5, rows * 0.032))[0] + 1
        ):
            if len(indices) < max(10, rows * 0.025):
                continue
            start, end = ys[indices[0]], ys[indices[-1]] + 1
            xx = left + xs[indices]
            t = widths[ys[indices], xx]
            if len(indices) < max(0.7 * (end - start), 3 * np.median(t)):
                continue
            center = np.median(xx + (t % 2) * 0.5)
            yield Axis(
                normal,
                round(float(center * across), 1),
                round(float(start * along), 1),
                round(float(end * along), 1),
                round(float(np.median(t) * across), 1),
            )


def extract_axes(source, mask):
    with Image.open(source) as image:
        size = image.size
        gray = np.asarray(
            image.convert("L").resize(mask.shape[::-1], Image.Resampling.BILINEAR)
        )
    axes = [axis for n in (0, 1) for axis in _scan(mask, gray, n, size)]
    return sorted(axes, key=lambda a: a.start - a.end)[:120]


def geometry_context(axes, mask, size):
    return {
        "wall_segments_px": [a.segment() for a in axes],
        "openings_px": mask_aperture_context(mask, size),
        "instruction": (
            "Use local wall centerline endpoints and opening boxes for full-image pixels. "
            "Check the source to join intersections, complete supporting walls and identify rooms "
            "and their uses. Boxes use [left,top,right,bottom], with the long side along the wall. "
            "Check both jambs for the wall and opening direction. Keep each opening on its wall. "
            "Lines may break at intersections or openings, so verify actual wall ends. Correct "
            "conflicts with clear source evidence and preserve diagonal walls, recesses and projections."
        ),
    }


def _target(wall, axes, scale):
    if wall.boundary_type != "wall" or wall.h < 1.8:
        return None
    for n in (0, 1):
        if wall.a[n] != wall.b[n]:
            continue
        center = wall.a[n]
        lo, hi = sorted((wall.a[1 - n], wall.b[1 - n]))
        if hi - lo < 4 * wall.t:
            continue
        candidates = []
        for axis in axes:
            delta = abs(axis.center - center)
            if axis.normal != n or delta > min(3 * wall.t, 0.65 / scale):
                continue
            if not 0.45 <= axis.thickness / wall.t <= 2:
                continue
            overlap = min(hi, axis.end) - max(lo, axis.start)
            if overlap >= (0.65 if delta > wall.t else 0.5) * (hi - lo):
                candidates.append(axis.center)
        if candidates and max(candidates) - min(candidates) < 0.5 * wall.t:
            return n, median(candidates)
    return None


def _move(output, walls, n, target):
    """Translate collinear walls, their junctions, room faces and outline together."""
    center = walls[0].a[n]
    delta = target - center
    radius = max(w.t for w in walls) * 0.6
    spans = [sorted((w.a[1 - n], w.b[1 - n])) for w in walls]

    def shift(p, tolerance):
        if abs(p[n] - center) <= tolerance and any(
            lo - radius <= p[1 - n] <= hi + radius for lo, hi in spans
        ):
            p[n] += delta

    result = output.model_copy(deep=True)
    for ring in [result.outline, *(room.polygon for room in result.rooms)]:
        # A room face may extend beyond the matching wall. Moving only one
        # corner of that face would turn a straight boundary into a diagonal.
        original = [p[n] for p in ring]
        for p in ring:
            shift(p, radius)
        for i, p in enumerate(ring):
            if original[i] == original[i - 1] and p[n] != ring[i - 1][n]:
                raise ValueError("Local boundary misalignment")
    for old, wall in zip(output.walls, result.walls, strict=True):
        shift(wall.a, 0)
        shift(wall.b, 0)
        if old.a == wall.a and old.b == wall.b:
            continue
        if old.a[1 - n] != old.b[1 - n]:
            if old.a[n] != old.b[n] or wall.a[n] != wall.b[n]:
                raise ValueError("Angled wall or disconnected collinear walls")
            continue
        if (old.b[n] - old.a[n]) * (wall.b[n] - wall.a[n]) <= 0:
            raise ValueError("Reversed wall segment")
        # Keep opening widths and image positions on perpendicular walls.
        sign = 1 if old.b[n] > old.a[n] else -1
        for opening in result.openings:
            if opening.wall_id == wall.id:
                opening.offset += sign * (old.a[n] - wall.a[n])
                if opening.offset < 0 or opening.offset + opening.width > dist(
                    wall.a, wall.b
                ):
                    raise ValueError("Opening outside wall bounds")
    return type(result).model_validate(result.model_dump())


def _connected(walls, n):
    group = []
    end = -1
    for wall in sorted(walls, key=lambda w: min(w.a[1 - n], w.b[1 - n])):
        lo, hi = sorted((wall.a[1 - n], wall.b[1 - n]))
        if group and lo > end:
            yield group
            group = []
        group.append(wall)
        end = max(end, hi)
    if group:
        yield group


def _opening_matches(wall, opening, boxes, scale):
    """Require a unique, same-kind local span near both predicted jambs."""
    if wall.a[0] != wall.b[0] and wall.a[1] != wall.b[1]:
        return
    n = 0 if wall.a[0] == wall.b[0] else 1
    sign = 1 if wall.b[1 - n] > wall.a[1 - n] else -1
    for index, box in enumerate(boxes):
        if box["kind"] != opening.kind:
            continue
        a, b = box["box"][:2], box["box"][2:]
        center = (a[n] + b[n]) / 2
        width = b[1 - n] - a[1 - n]
        if width < 2 * (b[n] - a[n]) or abs(center - wall.a[n]) > min(
            wall.t, 0.2 / scale
        ):
            continue
        offset = sign * ((a[1 - n] + b[1 - n]) / 2 - wall.a[1 - n]) - opening.width / 2
        if abs(offset - opening.offset) + abs(width - opening.width) / 2 <= min(
            opening.width * 0.2, 0.16 / scale
        ):
            yield index, n, center, offset


def _unique_matches(output, boxes, scale):
    # One candidate between two parallel walls must not move both openings.
    walls = {w.id: w for w in output.walls}
    matches = [
        list(_opening_matches(walls[o.wall_id], o, boxes, scale))
        for o in output.openings
    ]
    counts = Counter(item[0] for group in matches for item in group)
    return {
        i: group[0][1:]
        for i, group in enumerate(matches)
        if len(group) == 1 and counts[group[0][0]] == 1
    }


def sparse_evidence(output, axes):
    """Short fragments alone are not enough evidence for automatic snapping."""
    perimeter = sum(
        dist(p, output.outline[i - 1]) for i, p in enumerate(output.outline)
    )
    return sum(axis.end - axis.start for axis in axes) < perimeter * 0.4


def _check_rooms(old, new):
    for a, b in zip(old.rooms, new.rooms, strict=True):
        prev, curr = Polygon(a.polygon), Polygon(b.polygon)
        if not curr.is_valid or not 0.7 * prev.area <= curr.area <= 1.3 * prev.area:
            raise ValueError("Excessive change in room area")


def align_pixels(output, axes, scale, meters, boxes=()):
    """Only commit individually buildable moves that preserve existing access."""
    if not axes:
        return output, []
    before = meters(output).model_dump()
    moves = []
    matches = _unique_matches(output, boxes, scale)
    for n in (0, 1):
        centers = sorted({w.a[n] for w in output.walls if w.a[n] == w.b[n]})
        for center in centers:
            aligned = [w for w in output.walls if w.a[n] == w.b[n] == center]
            for group in _connected(aligned, n):
                ids = {g.id for g in group}
                walls = [w for w in output.walls if w.id in ids]
                targets = set()
                supported = set()
                for w in walls:
                    match = _target(w, axes, scale)
                    if match:
                        targets.add(match[1])
                        supported.add(w.id)
                    # A long aperture may leave little solid wall to scan.
                    if w.boundary_type != "wall" or w.h < 1.8:
                        continue
                    for i, opening in enumerate(output.openings):
                        if (
                            opening.wall_id == w.id
                            and i in matches
                            and opening.width >= 0.6 * dist(w.a, w.b)
                        ):
                            targets.add(matches[i][1])
                            supported.add(w.id)
                # Do not drag a long unsupported run with a short return.
                lengths = {w.id: dist(w.a, w.b) for w in walls}
                if sum(lengths[k] for k in supported) < sum(lengths.values()) / 3:
                    continue
                if len(targets) != 1:
                    continue
                target = targets.pop()
                if abs(target - center) < 1 or any(
                    min(center, target) <= c <= max(center, target)
                    for c in centers
                    if c != center
                ):
                    continue
                try:
                    candidate = _move(output, walls, n, target)
                    _check_rooms(output, candidate)
                    after = meters(candidate).model_dump()
                    validate_access(before, after)
                except ValueError:
                    continue
                moves.append(
                    {
                        "walls": [w.id for w in walls],
                        "axis": "xy"[n],
                        "from": center,
                        "to": target,
                    }
                )
                output, before = candidate, after
    if not boxes:
        return output, moves
    by_id = {w.id: w for w in output.walls}
    matches = _unique_matches(output, boxes, scale)
    for i, opening in enumerate(output.openings):
        wall = by_id[opening.wall_id]
        if i not in matches or opening.leaf_px:
            continue
        n, center, offset = matches[i]
        if abs(center - wall.a[n]) > wall.t / 2 or abs(offset - opening.offset) < 2:
            continue
        if offset < 0 or offset + opening.width > dist(wall.a, wall.b):
            continue
        candidate = output.model_copy(deep=True)
        candidate.openings[i].offset = offset
        try:
            after = meters(candidate).model_dump()
            validate_access(before, after)
        except ValueError:
            continue
        moves.append(
            {"opening": i, "wall": wall.id, "from": opening.offset, "to": offset}
        )
        output, before = candidate, after
    return output, moves
