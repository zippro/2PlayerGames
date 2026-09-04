#!/usr/bin/env python3
"""
Arrow-Escape level tracer (canonical Python implementation).

Traces a level screenshot into the game's level format:
  { id, gridW, gridH, arrows: [ { id, points: [[col,row], ...] }, ... ] }
where each arrow's points run from TAIL -> ARROWHEAD (last point = tip).

Pipeline (see scripts/TRACING_SKILL.md for the full write-up):
  1. Threshold dark pixels (the arrow strokes).
  2. Find the content bounding box.
  3. Detect the grid pitch via autocorrelation of the dark-pixel projection,
     then least-squares fit pitch + origin to detected stroke centre-lines.
  4. Build a graph whose nodes are integer grid coordinates and whose edges
     are orthogonal stroke segments (sampled between adjacent grid points).
     Arrows never share cells, so each connected component == one arrow.
  5. Order each component end-to-end; pick the ARROWHEAD end by measuring
     perpendicular stroke width near each tip (the head is wider: it has barbs).
  6. Simplify each path to corner waypoints and normalise coordinates to 0.

Usage:
  python3 scripts/trace_level.py <image.png> [--id N] [--json out.json] [--quiet]
"""
import sys, json, math, argparse
import numpy as np
from PIL import Image

DARK = 120  # brightness threshold; pixels darker than this are "stroke"


# ───────────────────────── geometry detection ─────────────────────────
def load_brightness(path):
    a = np.array(Image.open(path).convert("L")).astype(int)
    return a


def content_bounds(dark):
    ys, xs = np.where(dark)
    if len(xs) == 0:
        raise ValueError("image has no dark pixels")
    return int(xs.min()), int(xs.max()), int(ys.min()), int(ys.max())


def _line_centers(sig, frac=0.25):
    """Centres of contiguous high-signal runs (stroke centre-lines)."""
    thr = sig.max() * frac
    peaks, i, n = [], 0, len(sig)
    while i < n:
        if sig[i] > thr:
            j = i
            while j < n and sig[j] > thr:
                j += 1
            seg = np.arange(i, j)
            w = sig[i:j]
            peaks.append(float((seg * w).sum() / w.sum()))
            i = j
        else:
            i += 1
    return np.array(peaks)


def _lattice_res(centers, p):
    """Mean squared distance of centers to nearest lattice line of pitch p
    (origin chosen by LSQ). Returns (residual, offset)."""
    k = np.round((centers - centers[0]) / p)
    b = np.mean(centers - p * k)
    fitted = p * k + b
    return float(np.mean((fitted - centers) ** 2)), b


def detect_grid(dark):
    """Cells are square, so a single pitch governs both axes. Estimate it by the
    lattice pitch that best explains the stroke centre-lines on BOTH axes at once
    (pooling axes makes sparse levels robust)."""
    x0, x1, y0, y1 = content_bounds(dark)
    cw, ch = x1 - x0, y1 - y0
    colsum = dark[y0:y1 + 1, :].sum(0).astype(float)
    rowsum = dark[:, x0:x1 + 1].sum(1).astype(float)
    vx = _line_centers(colsum)
    hy = _line_centers(rowsum)

    gaps = np.concatenate([np.diff(np.sort(vx)), np.diff(np.sort(hy))])
    gaps = gaps[gaps > 2.5]
    if len(gaps) == 0:
        raise ValueError("could not detect grid spacing")
    # The single-cell spacing is the MOST COMMON centre-line gap (the mode),
    # which is robust against a few spurious sub-cell gaps (anti-aliasing,
    # arrowhead barbs) that would corrupt a plain minimum.
    counts = np.bincount(np.round(gaps).astype(int))
    counts[:3] = 0                      # ignore <3px (noise)
    base = float(np.argmax(counts))
    # Fine-refine the pitch in a tight band around the mode via lattice fit.
    best = None
    p = base * 0.85
    while p <= base * 1.15:
        rx, _ = _lattice_res(vx, p)
        ry, _ = _lattice_res(hy, p)
        score = rx + ry
        if best is None or score < best[0]:
            best = (score, p)
        p += 0.02
    px = py = best[1]
    _, bx = _lattice_res(vx, px)
    _, by = _lattice_res(hy, py)
    cmin = int(round((x0 - bx) / px)); cmax = int(round((x1 - bx) / px))
    rmin = int(round((y0 - by) / py)); rmax = int(round((y1 - by) / py))
    return dict(px=px, bx=bx, py=py, by=by,
                cmin=cmin, cmax=cmax, rmin=rmin, rmax=rmax,
                GW=cmax - cmin + 1, GH=rmax - rmin + 1)


# ───────────────────────── stroke graph ─────────────────────────
class Tracer:
    def __init__(self, bright, g):
        self.a = bright
        self.H, self.W = bright.shape
        self.g = g

    def cx(self, col):
        return self.g["bx"] + self.g["px"] * (col + self.g["cmin"])

    def cy(self, row):
        return self.g["by"] + self.g["py"] * (row + self.g["rmin"])

    def _dark_pt(self, x, y):
        xi, yi = int(round(x)), int(round(y))
        return 0 <= xi < self.W and 0 <= yi < self.H and self.a[yi, xi] < DARK

    def _dark_min(self, x, y):
        xi, yi = int(round(x)), int(round(y))
        best = 255
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                X, Y = xi + dx, yi + dy
                if 0 <= X < self.W and 0 <= Y < self.H:
                    best = min(best, self.a[Y, X])
        return best

    def _edge(self, c, r, c2, r2):
        x1, y1, x2, y2 = self.cx(c), self.cy(r), self.cx(c2), self.cy(r2)
        n, cnt = 6, 0
        for t in range(1, n):
            f = t / n
            if self._dark_min(x1 + (x2 - x1) * f, y1 + (y2 - y1) * f) < DARK:
                cnt += 1
        return cnt >= n - 1

    def build_graph(self):
        GW, GH = self.g["GW"], self.g["GH"]
        adj = {}
        def add(u, v):
            adj.setdefault(u, set()).add(v)
            adj.setdefault(v, set()).add(u)
        for r in range(GH):
            for c in range(GW):
                if c + 1 < GW and self._edge(c, r, c + 1, r):
                    add((c, r), (c + 1, r))
                if r + 1 < GH and self._edge(c, r, c, r + 1):
                    add((c, r), (c, r + 1))
        self.adj = adj
        return adj

    def components(self):
        seen, comps = set(), []
        for nd in self.adj:
            if nd in seen:
                continue
            stack, comp = [nd], []
            while stack:
                u = stack.pop()
                if u in seen:
                    continue
                seen.add(u); comp.append(u)
                for v in self.adj[u]:
                    if v not in seen:
                        stack.append(v)
            comps.append(comp)
        return comps

    def _order_path(self, comp):
        deg = lambda n: len(self.adj[n])
        ends = [n for n in comp if deg(n) == 1]
        # Fallback for a pure loop or junction: start anywhere with min degree.
        start = ends[0] if ends else min(comp, key=deg)
        path, prev, cur = [start], None, start
        visited = {start}
        while True:
            nxts = [v for v in self.adj[cur] if v != prev and v not in visited]
            if not nxts:
                break
            prev, cur = cur, nxts[0]
            path.append(cur); visited.add(cur)
            if deg(cur) == 1 and len(path) > 1:
                break
        return path

    def _wing_score(self, end, neigh):
        """Perpendicular stroke width near a tip; the arrowhead end is wider."""
        ex, ey = self.cx(end[0]), self.cy(end[1])
        nx, ny = self.cx(neigh[0]), self.cy(neigh[1])
        dx, dy = ex - nx, ey - ny
        L = math.hypot(dx, dy) or 1
        dx, dy = dx / L, dy / L
        perpx, perpy = -dy, dx
        reach = max(4, int(round(self.g["px"] * 0.7)))
        best = 0
        for back in (0, 2, 3, 4, 5):
            bxp, byp = ex - dx * back, ey - dy * back
            w = 0
            for s in range(-reach, reach + 1):
                if self._dark_pt(bxp + perpx * s, byp + perpy * s):
                    w += 1
            best = max(best, w)
        return best

    def trace(self):
        self.build_graph()
        arrows = []
        for comp in self.components():
            if len(comp) < 2:
                continue
            path = self._order_path(comp)
            if len(path) < 2:
                continue
            s_first = self._wing_score(path[0], path[1])
            s_last = self._wing_score(path[-1], path[-2])
            if s_first > s_last:           # tail has wider end -> reverse
                path = path[::-1]
            arrows.append(simplify(path))
        return arrows


def simplify(path):
    if len(path) <= 2:
        return [[int(c), int(r)] for c, r in path]
    out = [path[0]]
    for i in range(1, len(path) - 1):
        ax, ay = path[i - 1]; bx, by = path[i]; cx, cy = path[i + 1]
        if (bx - ax, by - ay) != (cx - bx, cy - by):
            out.append(path[i])
    out.append(path[-1])
    return [[int(c), int(r)] for c, r in out]


# ───────────────────────── public API ─────────────────────────
def trace_level(path, level_id=None):
    bright = load_brightness(path)
    dark = bright < DARK
    g = detect_grid(dark)
    arrows = Tracer(bright, g).trace()
    # normalise so min coordinate is 0
    minx = min(p[0] for a in arrows for p in a)
    miny = min(p[1] for a in arrows for p in a)
    for a in arrows:
        for p in a:
            p[0] -= minx; p[1] -= miny
    maxx = max(p[0] for a in arrows for p in a)
    maxy = max(p[1] for a in arrows for p in a)
    arrows.sort(key=lambda a: (a[0][1], a[0][0]))
    out = {
        "id": level_id,
        "gridW": maxx + 1,
        "gridH": maxy + 1,
        "arrows": [
            {"id": "a%02d" % (i + 1), "points": pts}
            for i, pts in enumerate(arrows)
        ],
    }
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("image")
    ap.add_argument("--id", type=int, default=None)
    ap.add_argument("--json", default=None)
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args()
    lvl = trace_level(args.image, args.id)
    if args.json:
        json.dump(lvl, open(args.json, "w"))
    if not args.quiet:
        print("grid %dx%d, %d arrows" % (lvl["gridW"], lvl["gridH"], len(lvl["arrows"])))
    return lvl


if __name__ == "__main__":
    main()
