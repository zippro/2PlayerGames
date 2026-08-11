# ─────────────────────────────────────────────────────────────────────────────
# FOLLOW RABBITS "CATS" CHARACTER SET — from the hand-made ~/Desktop/cats.png
#
#   <venv>/bin/python scripts/build-followrabbits-cats.py
#
# The source sheet is 4×3 fluffy cat heads on a BAKED-IN checkerboard (no alpha).
# This script:
#   1. rebuilds real transparency by modelling the 21 px checker (phase + colour
#      + neutrality) and flood-filling from the borders, so the near-white cat
#      survives,
#   2. slices the 12 cats and trims each to its own bounding box,
#   3. maps them onto the 11 PieceColor slots the game matches on — every slot
#      gets a DIFFERENT source cat, tinted toward its palette colour so the
#      cat↔hole match stays readable, while pupils / eye-whites / highlights /
#      whiskers keep their original colour,
#   4. writes them into arrowadmin/admin/followrabbits-data/skins.json as the
#      'cats' skin (idle + surprised fall pose, drawn 1.35× — "big cats"), and
#   5. exports arrowadmin/admin/followrabbits-data/cats-unity/Cat_<Color>.png
#      (512 px, transparent) — the drop-in set for the LIVE Unity game, one file
#      per PieceColor, plus a README with the swap steps.
# ─────────────────────────────────────────────────────────────────────────────
import base64, colorsys, io, json, os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from collections import deque

HOME = os.path.expanduser('~')
SRC = os.path.join(HOME, 'Desktop/cats.png')
DATA = os.path.join(HOME, 'arrowadmin/admin/followrabbits-data')
OUT = os.path.join(DATA, 'skins.json')
UNITY = os.path.join(DATA, 'cats-unity')

PALETTE = {
    'Pink': '#FF73B3', 'Yellow': '#FFD94D', 'Green': '#54D98C', 'Red': '#FF5C6B',
    'Purple': '#B06BFF', 'LightBlue': '#8CD1FF', 'Orange': '#FF914D',
    'Gray': '#8C8A8C', 'Cream': '#F8E2C5', 'Blue': '#4FA8FF', 'DarkRed': '#B32E3D',
}
CHECKER = 21          # square size, measured by autocorrelation
GRID = (4, 3)         # cols, rows

# ── 1. rebuild transparency ──────────────────────────────────────────────────
# The checker squares do not sit on an integer grid, so a phase model drifts and
# leaves crumbs — instead: background = NEUTRAL and BRIGHT, reached from the
# border by a flood fill (so the near-white cat's interior can never be eaten).
def cut_checkerboard(path):
    from scipy import ndimage
    rgb = np.asarray(Image.open(path).convert('RGB')).astype(np.int16)
    neutral = (rgb.max(2) - rgb.min(2)) <= 7
    bright = rgb.mean(2) >= 234
    bg_like = neutral & bright

    lbl, n = ndimage.label(bg_like)
    border = set(np.unique(np.concatenate([lbl[0], lbl[-1], lbl[:, 0], lbl[:, -1]]))) - {0}
    bg = np.isin(lbl, list(border))

    alpha = np.where(bg, 0, 255).astype(np.uint8)
    im = Image.fromarray(np.dstack([rgb.astype(np.uint8), alpha]), 'RGBA')
    a = im.split()[3].filter(ImageFilter.MedianFilter(3)).filter(ImageFilter.GaussianBlur(0.7))
    im.putalpha(a)
    return im

# ── 2. slice on the THINNEST SEAMS ───────────────────────────────────────────
# Neighbouring cats' fur touches, so every cat in a row is one blob — component
# labelling merges them and a fixed grid clips ears. Instead cut where the least
# fur crosses: search around each nominal grid line for the emptiest row/column.
def _cuts(profile, n, span, search=70):
    out = [0]
    for i in range(1, n):
        c = int(span * i / n)
        lo, hi = max(1, c - search), min(span - 1, c + search)
        out.append(lo + int(np.argmin(profile[lo:hi])))
    out.append(span)
    return out

def slice_cats(sheet):
    a = np.asarray(sheet)
    solid = (a[..., 3] > 90).astype(np.int32)
    xcuts = _cuts(solid.sum(0), GRID[0], sheet.size[0])
    ycuts = _cuts(solid.sum(1), GRID[1], sheet.size[1])
    cats = []
    for r in range(GRID[1]):
        for c in range(GRID[0]):
            cell = sheet.crop((xcuts[c], ycuts[r], xcuts[c + 1], ycuts[r + 1]))
            bbox = cell.split()[3].point(lambda v: 255 if v > 30 else 0).getbbox()
            if bbox: cats.append(cell.crop(bbox))
    return cats

# ── 3. tint one cat toward a palette colour, keeping the face ────────────────
def tint(cat, hexc, strength=0.88):
    """Recolour the FUR to a palette colour, keeping the face.

    A brightness rule can't separate face from fur (a white cat's coat is bright
    and unsaturated too — that made the first pass leave the white cats untinted),
    so the face is protected GEOMETRICALLY: the art has a fixed layout, eyes at
    ~x .34/.66, y .55. Dark outlines stay dark everywhere so shapes keep punch.
    """
    a = np.asarray(cat).astype(np.float32)
    rgb, alpha = a[..., :3], a[..., 3:]
    h_, w_ = rgb.shape[:2]
    lum = (0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2])

    face = Image.new('L', (w_, h_), 0)
    fd = ImageDraw.Draw(face)
    er = 0.155 * w_
    for fx in (0.335, 0.665):
        cx, cy = fx * w_, 0.55 * h_
        fd.ellipse([cx - er, cy - er, cx + er, cy + er], fill=255)
    nr = 0.075 * w_                                   # nose + muzzle dots
    fd.ellipse([0.5 * w_ - nr, 0.66 * h_ - nr, 0.5 * w_ + nr, 0.66 * h_ + nr * 1.2], fill=255)
    face = face.filter(ImageFilter.GaussianBlur(w_ * 0.02))
    keep = np.asarray(face).astype(np.float32) / 255.0
    keep = np.maximum(keep, (lum < 38).astype(np.float32))   # outlines/pupils

    t = np.array([int(hexc[i:i + 2], 16) for i in (1, 3, 5)], dtype=np.float32)
    ref = np.percentile(lum[alpha[..., 0] > 40], 72) or 190.0
    scaled = np.clip(lum / max(ref, 1.0), 0, 1.5)[..., None]
    tinted = np.clip(scaled * t, 0, 255)

    m = (strength * (1 - keep))[..., None]
    outrgb = rgb * (1 - m) + tinted * m
    return Image.fromarray(np.dstack([outrgb, alpha]).astype(np.uint8), 'RGBA')

def square(im, size, rot=0, pad=0.06):
    """Fit onto a transparent square canvas, optional tilt for the fall pose."""
    if rot:
        im = im.rotate(rot, resample=Image.BICUBIC, expand=True)
    w, h = im.size
    s = (size * (1 - 2 * pad)) / max(w, h)
    im = im.resize((max(1, int(w * s)), max(1, int(h * s))), Image.LANCZOS)
    canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    canvas.alpha_composite(im, ((size - im.size[0]) // 2, (size - im.size[1]) // 2))
    return canvas

def surprised(cat):
    """Fall pose: tilt + a small open mouth under the nose."""
    im = cat.copy()
    w, h = im.size
    d = ImageDraw.Draw(im)
    mx, my = w * 0.5, h * 0.70
    rw, rh = w * 0.055, h * 0.052
    d.ellipse([mx - rw, my - rh, mx + rw, my + rh * 1.5], fill=(58, 30, 44, 255))
    d.ellipse([mx - rw * 0.55, my + rh * 0.15, mx + rw * 0.55, my + rh * 1.35], fill=(238, 122, 148, 255))
    return im

def to_uri(im):
    buf = io.BytesIO()
    im.save(buf, 'WEBP', quality=84, method=6)
    return 'data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode()

# ── run ──────────────────────────────────────────────────────────────────────
sheet = cut_checkerboard(SRC)
cats = slice_cats(sheet)
print(f'✓ sliced {len(cats)} cats from the sheet ' + ', '.join(f'{c.size[0]}x{c.size[1]}' for c in cats[:4]) + ' …')
if len(cats) < 11:
    raise SystemExit(f'✗ expected 12 cats, got {len(cats)} — check the grid/threshold')

# Every palette colour gets a DIFFERENT source cat, so patterns stay varied —
# paired by coat affinity (sheet reading order: 0 gray-tabby, 1 ginger, 2 white,
# 3 siamese, 4 blue, 5 brown-tabby, 6 silver, 7 black, 8 cream, 9 taupe-tabby,
# 10 blue-gray, 11 calico). The tint keeps relative luminance, so a dark coat
# stays dark — hence black → DarkRed, not → Gray.
PAIRING = {
    'Pink': 11, 'Yellow': 2, 'Green': 6, 'Red': 3, 'Purple': 4, 'LightBlue': 5,
    'Orange': 1, 'Gray': 0, 'Cream': 8, 'Blue': 10, 'DarkRed': 7,
}
order = list(PALETTE.items())
frames = {'idle': {}, 'fall': {}}
for i, (cname, hexc) in enumerate(order):
    base = cats[PAIRING.get(cname, i) % len(cats)]
    tinted = tint(base, hexc)
    frames['idle'][cname] = to_uri(square(tinted, 128))
    frames['fall'][cname] = to_uri(square(surprised(tinted), 128, rot=16))
    # Unity drop-in: 512 px, untilted, transparent
    os.makedirs(UNITY, exist_ok=True)
    square(tinted, 512).save(os.path.join(UNITY, f'Cat_{cname}.png'))

skins = json.load(open(OUT)) if os.path.exists(OUT) else {}
skins['cats'] = frames
skins['cats']['scale'] = 1.0                      # snug fit; the studio can override per ad
json.dump(skins, open(OUT, 'w'))
sz = sum(len(u) for k, v in frames.items() if k != 'scale' for u in v.values())
print(f'✓ cats skin — 22 frames · {sz // 1024} KB · skins.json {os.path.getsize(OUT) // 1024} KB')

open(os.path.join(UNITY, 'README.md'), 'w').write(
    "# Cat character set — drop-in for the live Unity game\n\n"
    "`Cat_<PieceColor>.png` — 512 px, transparent, one per PieceColor the game\n"
    "matches on (Pink Yellow Green Red Purple LightBlue Orange Gray Cream Blue\n"
    "DarkRed). Generated by `scripts/build-followrabbits-cats.py` from the\n"
    "hand-made cats sheet; each colour uses a different source cat, tinted to\n"
    "its palette colour so cat↔hole matching stays readable.\n\n"
    "## Swapping them in (Unity, DropAwayGameplay)\n"
    "1. Copy the PNGs into `Assets/GamePlay/DropAwayGameplay/Art/PitTiles/Cats/`\n"
    "   (Texture Type: Sprite (2D and UI), Alpha Is Transparency: on).\n"
    "2. The board character is `Prefabs/DropAwayPerson.prefab`, whose visual is\n"
    "   one of `Prefabs/Rabbits/Default/P_Rabbit_<Color>.prefab`. For a straight\n"
    "   swap, point each prefab's SpriteRenderer at `Cat_<Color>.png` (the\n"
    "   authored colour names Navy/DarkGreen map to Gray/Cream).\n"
    "3. `DropAwayRabbitSet` (ScriptableObject) is what resolves colour → prefab,\n"
    "   so a themed set can also be made by duplicating it with cat prefabs and\n"
    "   swapping the reference — no gameplay code changes either way.\n"
    "4. These are single-pose stills: the Back/Side variants and the Idle/Fall\n"
    "   animators (`AC_Rabbit*`) expect sprite-swap frames, so a fully animated\n"
    "   cat needs the poses drawn (or the animator left on the rabbit rig).\n")
print(f'✓ Unity pack — {UNITY}/Cat_<Color>.png ×{len(order)} + README.md')
