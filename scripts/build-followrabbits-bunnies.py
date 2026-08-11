# ─────────────────────────────────────────────────────────────────────────────
# FOLLOW RABBITS "BUNNIES" SKIN — from the hand-made ~/Desktop/bunny/*.png
#
#   <venv>/bin/python scripts/build-followrabbits-bunnies.py [--cells-only]
#
# One mood sheet per colour (blue darkblue gray green orange pink purple red
# white yellow). The sheets are NOT uniform:
#   • 1254×1254 → 4×4 grid,  1024×1536 → 4×5 grid   (auto-detected, not assumed)
#   • 7 sheets carry real alpha but with a semi-transparent coloured HALO around
#     the art; 3 (purple/red/white) are fully opaque on near-white.
# So the cutter adapts per sheet, then slices on the thinnest seams because the
# bunnies' ears overlap their neighbours (a fixed grid clips them).
#
# Pass 1 (--cells-only) writes numbered cells + a contact sheet per colour for
# mood LABELLING. Pass 2 reads bunny-moods.json {colour:{index:mood}} and emits
# the 'bunnies' skin into followrabbits-data/skins.json + a Unity test-mode pack.
# ─────────────────────────────────────────────────────────────────────────────
import base64, io, json, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage

HOME = os.path.expanduser('~')
SRC = os.path.join(HOME, 'Desktop/bunny')
DATA = os.path.join(HOME, 'arrowadmin/admin/followrabbits-data')
CELLS = os.path.join(HOME, 'arrowadmin/admin/followrabbits-data/bunny-cells')
LABELS = os.path.join(os.path.dirname(__file__), 'bunny-moods.json')
OUT = os.path.join(DATA, 'skins.json')
UNITY = os.path.join(DATA, 'bunny-unity')

# bunny file → the PieceColor the game matches on. DarkRed has no sheet of its
# own; it reuses the red bunny darkened (it appears 7× in the whole campaign).
COLOR_FILE = {
    'Pink': 'pink', 'Yellow': 'yellow', 'Green': 'green', 'Red': 'red',
    'Purple': 'purple', 'LightBlue': 'blue', 'Orange': 'orange',
    'Gray': 'gray', 'Cream': 'white', 'Blue': 'darkblue', 'DarkRed': 'red',
}
DARKEN = {'DarkRed': ('#B32E3D', 0.62)}      # colour, strength

# Grid counted BY EYE from the source sheets (the seam-cost detector prefers the
# cheaper 4×4 read of red, whose rows touch, and would merge its last two rows —
# each of those cells would then hold two stacked bunnies).
# red.png holds FOUR complete rows plus a 5th that runs off the bottom of the
# canvas (the source is truncated mid-bunny). Its four full rows are also taller
# than an even 5-way split, so slicing it as 5 rows lands the cuts through the
# faces. Crop the clipped strip away first, then read it as a clean 4×4 — the
# moods lost with row 5 (neutral/blanket/steam-angry/carrot) all have fallbacks.
GRID_OVERRIDE = {'red': (4, 4)}
CROP_BOTTOM = {'red': 0.906}
DROP_ROWS = {}

def load(name):
    for cand in (name + '.png', name):
        p = os.path.join(SRC, cand)
        if os.path.exists(p):
            im = Image.open(p).convert('RGBA')
            frac = CROP_BOTTOM.get(name)
            if frac:
                im = im.crop((0, 0, im.size[0], int(im.size[1] * frac)))
            return im
    raise SystemExit('✗ missing bunny sheet: ' + name)

def foreground(im):
    """Clean alpha for a sheet, whichever way its background was authored."""
    a = np.asarray(im).astype(np.int16)
    alpha = a[..., 3]
    if alpha.min() < 8:                       # authored with transparency
        # the halo is a low-alpha coloured fringe: cut it, keep true fur edges
        cleaned = np.clip((alpha.astype(np.float32) - 95) / (205 - 95), 0, 1) * 255
        return cleaned.astype(np.uint8)
    # opaque sheet on near-white: neutral + bright, reached from the border
    rgb = a[..., :3]
    bg_like = ((rgb.max(2) - rgb.min(2)) <= 12) & (rgb.mean(2) >= 232)
    lbl, _ = ndimage.label(bg_like)
    border = set(np.unique(np.concatenate([lbl[0], lbl[-1], lbl[:, 0], lbl[:, -1]]))) - {0}
    bg = np.isin(lbl, list(border))
    m = Image.fromarray(np.where(bg, 0, 255).astype(np.uint8))
    m = m.filter(ImageFilter.MedianFilter(3)).filter(ImageFilter.GaussianBlur(0.8))
    return np.asarray(m)

def cuts(profile, n, span, search):
    out = [0]
    for i in range(1, n):
        c = int(span * i / n)
        lo, hi = max(1, c - search), min(span - 1, c + search)
        out.append(lo + int(np.argmin(profile[lo:hi])))
    out.append(span)
    return out

def detect_grid(solid, size):
    """Pick the (cols, rows) whose seams cut through the least art.

    Costs TIE when an extra cut lands in an empty gutter (a 4-wide sheet scores
    the same read as 3-wide, just with one column merged), so ties are broken by
    the finer grid — otherwise whole bunnies get swallowed into a neighbour.
    """
    W, H = size
    cands = []
    for cols in (3, 4, 5):
        for rows in (3, 4, 5, 6):
            if not (0.55 < (W / cols) / (H / rows) < 1.35):   # cells stay ~square-ish
                continue
            xc = cuts(solid.sum(0), cols, W, int(W / cols * 0.22))
            yc = cuts(solid.sum(1), rows, H, int(H / rows * 0.22))
            cost = (sum(solid.sum(0)[x] for x in xc[1:-1]) / max(1, cols - 1) / H
                    + sum(solid.sum(1)[y] for y in yc[1:-1]) / max(1, rows - 1) / W)
            cands.append((cost, cols, rows, xc, yc))
    lo = min(c[0] for c in cands)
    tied = [c for c in cands if c[0] <= lo + 0.02]
    return max(tied, key=lambda c: c[1] * c[2])

def group_by_bunny(im, cols, rows, xc, yc, drop_rows=None):
    """One image per bunny, with its own accessories and nothing else.

    Two problems pull in opposite directions, so both mechanisms are needed:
      • Some sheets have bunnies whose fur TOUCHES, so a plain connected-blob
        split merges two characters (red lost 6 that way) — hence bodies are
        additionally cut along the grid seams, which are the emptiest lines.
      • Accessories (hearts, ZZZ, "?", sparkles, steam) are separate blobs that
        frequently float ACROSS a seam into the neighbour's cell — hence they
        are assigned to the NEAREST body, not to whichever cell they land in.
    """
    a = np.asarray(im)
    lbl, n = ndimage.label(a[..., 3] > 110)
    if n == 0:
        return []
    sizes = ndimage.sum(np.ones_like(lbl), lbl, range(1, n + 1))
    boxes = ndimage.find_objects(lbl)
    H, W = lbl.shape

    # which grid cell each pixel belongs to
    row_of = np.searchsorted(np.array(yc[1:-1]), np.arange(H), side='right')
    col_of = np.searchsorted(np.array(xc[1:-1]), np.arange(W), side='right')
    cellmap = row_of[:, None] * cols + col_of[None, :]

    big = sizes >= max(sizes.max() * 0.12, (H * W) / (cols * rows * 40))
    big_mask = np.isin(lbl, [i + 1 for i, b in enumerate(big) if b])

    bodies = []                                     # (cell, mask, bbox)
    for cell in range(cols * rows):
        m = big_mask & (cellmap == cell)
        if m.sum() < (H * W) / (cols * rows * 12):
            continue
        # a neighbour clipped by this cell's boundary leaves a sliver here —
        # keep only the dominant blob so no stray fur rides along
        sl, sn = ndimage.label(m)
        if sn > 1:
            ss = ndimage.sum(np.ones_like(sl), sl, range(1, sn + 1))
            m = sl == (int(np.argmax(ss)) + 1)
        ys, xs = np.where(m)
        bodies.append({'cell': cell, 'mask': m,
                       'box': (slice(ys.min(), ys.max() + 1), slice(xs.min(), xs.max() + 1))})
    if not bodies:
        return []

    def box_dist(box, pt):
        sy, sx = box
        cy, cx = pt
        dy = max(sy.start - cy, 0, cy - sy.stop)
        dx = max(sx.start - cx, 0, cx - sx.stop)
        return (dy * dy + dx * dx) ** 0.5

    cents = ndimage.center_of_mass(np.ones_like(lbl), lbl, range(1, n + 1))
    for i in range(1, n + 1):
        if big[i - 1] or sizes[i - 1] < 40:          # bodies already placed; dust ignored
            continue
        near = min(bodies, key=lambda b: box_dist(b['box'], cents[i - 1]))
        near['mask'] = near['mask'] | (lbl == i)     # this bunny's own accessory

    out = []
    for b in bodies:
        ys, xs = np.where(b['mask'])
        y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
        sub = a[y0:y1, x0:x1].copy()
        sub[..., 3] = np.where(b['mask'][y0:y1, x0:x1], sub[..., 3], 0)
        out.append((b['cell'], Image.fromarray(sub, 'RGBA')))
    out.sort(key=lambda t: t[0])
    if drop_rows:
        out = [t for t in out if (t[0] // cols) not in drop_rows]
    return [t[1] for t in out]

def slice_sheet(im, name=None):
    alpha = foreground(im)
    rgba = Image.fromarray(np.dstack([np.asarray(im)[..., :3], alpha]).astype(np.uint8), 'RGBA')
    solid = (alpha > 110).astype(np.int32)
    cost, cols, rows, xc, yc = detect_grid(solid, im.size)
    if name in GRID_OVERRIDE:
        cols, rows = GRID_OVERRIDE[name]
        W, H = im.size
        xc = cuts(solid.sum(0), cols, W, int(W / cols * 0.22))
        yc = cuts(solid.sum(1), rows, H, int(H / rows * 0.22))
    return group_by_bunny(rgba, cols, rows, xc, yc, DROP_ROWS.get(name)), cols, rows, cost

def square(im, size, pad=0.05, rot=0):
    if rot:
        im = im.rotate(rot, resample=Image.BICUBIC, expand=True)
    w, h = im.size
    s = (size * (1 - 2 * pad)) / max(w, h)
    im = im.resize((max(1, int(w * s)), max(1, int(h * s))), Image.LANCZOS)
    cv = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    cv.alpha_composite(im, ((size - im.size[0]) // 2, (size - im.size[1]) // 2))
    return cv

def tint(im, hexc, strength):
    """Only used for DarkRed (a darker take on the red bunny)."""
    a = np.asarray(im).astype(np.float32)
    rgb, al = a[..., :3], a[..., 3:]
    lum = 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]
    t = np.array([int(hexc[i:i + 2], 16) for i in (1, 3, 5)], dtype=np.float32)
    ref = np.percentile(lum[al[..., 0] > 40], 72) or 190.0
    tinted = np.clip((lum / max(ref, 1.0))[..., None] * t, 0, 255)
    keep = (lum < 40).astype(np.float32)[..., None]           # keep outlines
    m = strength * (1 - keep)
    return Image.fromarray(np.dstack([rgb * (1 - m) + tinted * m, al]).astype(np.uint8), 'RGBA')

def contact(cells, name):
    cols = 4
    rows = (len(cells) + cols - 1) // cols
    T = 190
    sheet = Image.new('RGB', (cols * T, rows * (T + 22)), (28, 22, 52))
    d = ImageDraw.Draw(sheet)
    for i, c in enumerate(cells):
        x, y = (i % cols) * T, (i // cols) * (T + 22)
        sheet.paste(square(c, T - 8).convert('RGB'), (x + 4, y + 20), square(c, T - 8))
        d.text((x + 8, y + 4), f'#{i}', fill=(255, 217, 77))
    return sheet

# ── run ──────────────────────────────────────────────────────────────────────
cells_only = '--cells-only' in sys.argv
os.makedirs(CELLS, exist_ok=True)
per_colour = {}
for fname in sorted(set(COLOR_FILE.values())):
    im = load(fname)
    cells, cols, rows, cost = slice_sheet(im, fname)
    per_colour[fname] = cells
    contact(cells, fname).save(os.path.join(CELLS, f'{fname}-contact.jpg'), quality=88)
    print(f'✓ {fname:<9} {im.size} → grid {cols}×{rows}, {len(cells)} cells (seam cost {cost:.0f})')

if cells_only:
    print('\ncontact sheets → ' + CELLS)
    raise SystemExit(0)

if not os.path.exists(LABELS):
    raise SystemExit('✗ no bunny-moods.json yet — run with --cells-only and label the contact sheets first')
labels = {k: v for k, v in json.load(open(LABELS)).items() if not k.startswith('_')}

# canonical moods the engine asks for; every colour must resolve them (fallback
# chain keeps a missing mood from ever drawing nothing)
FALLBACK = {
    'idle': [], 'happy': ['idle'], 'wink': ['happy', 'idle'], 'laugh': ['happy', 'idle'],
    'surprised': ['idle'], 'fall': ['surprised', 'idle'],
    'sad': ['cry', 'idle'], 'cry': ['sad', 'idle'],
    'angry': ['idle'], 'love': ['happy', 'idle'], 'cool': ['idle'],
    'sleep': ['idle'], 'confused': ['idle'], 'star': ['happy', 'idle'],
    'tongue': ['wink', 'happy', 'idle'], 'carrot': ['happy', 'idle'],
}

frames, total = {m: {} for m in FALLBACK}, 0
os.makedirs(UNITY, exist_ok=True)
for color, fname in COLOR_FILE.items():
    cells = per_colour[fname]
    lab = labels.get(fname, {})
    by_mood = {}
    for idx, mood in lab.items():
        i = int(idx)
        if mood and i < len(cells) and mood not in by_mood:
            by_mood[mood] = cells[i]
    for mood, chain in FALLBACK.items():
        src = by_mood.get(mood)
        for alt in chain:
            if src is None:
                src = by_mood.get(alt)
        if src is None:
            src = cells[0]
        img = square(src, 120)
        if color in DARKEN:
            img = tint(img, *DARKEN[color])
        buf = io.BytesIO(); img.save(buf, 'WEBP', quality=78, method=6)
        frames[mood][color] = 'data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode()
        total += buf.tell()
    # Unity test-mode pack: the idle pose at 512 px, one per PieceColor
    big = square(by_mood.get('idle') or cells[0], 512)
    if color in DARKEN:
        big = tint(big, *DARKEN[color])
    big.save(os.path.join(UNITY, f'Bunny_{color}.png'))

skins = json.load(open(OUT)) if os.path.exists(OUT) else {}
skins['bunnies'] = frames
skins['bunnies']['scale'] = 1.05
json.dump(skins, open(OUT, 'w'))
print(f"\n✓ bunnies skin — {len(FALLBACK)} moods × {len(COLOR_FILE)} colours "
      f"= {len(FALLBACK)*len(COLOR_FILE)} frames · {total//1024} KB")
print(f'✓ skins.json {os.path.getsize(OUT)//1024} KB · Unity pack {UNITY}')

open(os.path.join(UNITY, 'README.md'), 'w').write(
    "# Bunny character set — live-game TEST MODE skin\n\n"
    "`Bunny_<PieceColor>.png` — 512 px, transparent, one per PieceColor the game\n"
    "matches on. Generated by `scripts/build-followrabbits-bunnies.py` from the\n"
    "hand-made sheets in ~/Desktop/bunny (one mood sheet per colour).\n\n"
    "## Wiring it as a tester-selectable skin\n"
    "1. Import into `Assets/GamePlay/DropAwayGameplay/Art/PitTiles/Bunnies/`\n"
    "   (Sprite (2D and UI), Alpha Is Transparency on).\n"
    "2. `DropAwayRabbitSet` is the ScriptableObject that resolves PieceColor →\n"
    "   character prefab. Duplicate it as `DropAwayRabbitSet_Bunny`, point each\n"
    "   colour at a prefab using `Bunny_<Color>.png`, and have the visual\n"
    "   provider pick the set from the QA/test-mode flag — no gameplay code\n"
    "   changes, because matching still runs on PieceColor.\n"
    "3. The playable ad ships the SAME art with 15 moods per colour; if you want\n"
    "   the moods in-game too, export the other poses from this script (they are\n"
    "   already sliced) and drive them from the existing Rabbit animator states.\n")
