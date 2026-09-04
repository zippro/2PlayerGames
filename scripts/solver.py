#!/usr/bin/env python3
"""
Arrow-Escape solver / solvability verifier (canonical Python implementation).

Escape direction = the final drawn segment (arrowhead direction).

Two escape rules:
  - game rule  (dist=1):  the single cell ahead of the tip must be free.
  - strict rule (full):   the whole straight path tip->edge must be free.

Both rules are MONOTONE: removing an arrow only frees cells, so it can never
make another arrow un-escapable. Therefore greedily "peeling" every currently
escapable arrow is COMPLETE — it empties the board iff the level is solvable.
This runs in O(n^2) and is exact (no timeout/backtracking needed).
"""


def escape_dir(points):
    a, b = points[-2], points[-1]
    sx = (b[0] > a[0]) - (b[0] < a[0])
    sy = (b[1] > a[1]) - (b[1] < a[1])
    return sx, sy


def arrow_cells(points):
    cells = set()
    for i in range(len(points) - 1):
        x1, y1 = points[i]; x2, y2 = points[i + 1]
        dx = (x2 > x1) - (x2 < x1); dy = (y2 > y1) - (y2 < y1)
        cx, cy = x1, y1
        while (cx, cy) != (x2, y2):
            cells.add((cx, cy)); cx += dx; cy += dy
        cells.add((x2, y2))
    return cells


def can_escape(idx, arrows, occ_by, GW, GH, strict):
    pts = arrows[idx]["points"]
    dx, dy = escape_dir(pts)
    tip = pts[-1]
    x, y = tip[0] + dx, tip[1] + dy
    while 0 <= x < GW and 0 <= y < GH:
        if occ_by.get((x, y), idx) != idx:   # occupied by a different arrow
            return False
        if not strict:
            return True
        x += dx; y += dy
    return True


def peel(level, strict=False):
    arrows = level["arrows"]
    GW, GH = level["gridW"], level["gridH"]
    alive = set(range(len(arrows)))
    cells = [arrow_cells(a["points"]) for a in arrows]
    occ_by = {}
    for i in alive:
        for c in cells[i]:
            occ_by[c] = i
    order = []
    while alive:
        ready = [i for i in alive if can_escape(i, arrows, occ_by, GW, GH, strict)]
        if not ready:
            return False, order, sorted(alive)
        for i in ready:
            order.append(arrows[i]["id"])
            for c in cells[i]:
                if occ_by.get(c) == i:
                    del occ_by[c]
            alive.discard(i)
    return True, order, []


def verify(level):
    g_ok, _, g_stuck = peel(level, strict=False)
    s_ok, _, s_stuck = peel(level, strict=True)
    return {"game": g_ok, "strict": s_ok, "game_stuck": g_stuck, "strict_stuck": s_stuck}
