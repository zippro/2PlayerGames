# ─────────────────────────────────────────────────────────────────────────────
# FOLLOW RABBITS SPRITE ATLAS — real game art for the playable engine + editor
#
#   <scratchpad-venv>/bin/python scripts/build-followrabbits-atlas.py
#   (needs psd-tools + pillow + numpy; any venv works:
#    python3 -m venv v && v/bin/pip install psd-tools pillow numpy)
#
# Sources (sparse checkout ~/TempNar-FollowRabbits, branch FollowRabbits_Release_1.1.0):
#   Art/PitTiles/Rabbits/T_Rabbit_Idle.psb  → 11 pre-baked colored rabbits
#       (body layers luminance-colorized to PieceColorPalette; face/nose/ear-pink kept)
#   Art/PitTiles/Gameplay_Hole_*.png        → WHITE-rim hole sprites (runtime multiply-tint)
#   Art/Items/Gameplay_Ice_* / Stone_*      → per-shape overlay sheets
#   Art/Items/*                              → lock/key/bomb/hammer/star/crate/tube/lifts/axislocks/barrier
#   Art/Board/*                              → floor, obstacle floor, skirt
#   Art/TutorialSprites/Tutorial_Scissors    → scissors (no gameplay sprite exists)
#
# Output: arrowadmin/admin/followrabbits-data/atlas.webp + atlas.json
#   atlas.json = { cell:100, frames:{name:[x,y,w,h]}, cellMaps:{holeName:[[r,c],..]} }
#   cellMaps are AUTO-DETECTED from pixel alpha on a 100px grid, so the renderer
#   matches any pit footprint to art (incl. mirrors/rotations) without hand data.
# Re-run after art changes, then scripts/build-followrabbits-engine.mjs (inlines it).
# ─────────────────────────────────────────────────────────────────────────────
import json, os, sys
import numpy as np
from PIL import Image
from psd_tools import PSDImage

HOME = os.path.expanduser('~')
ART = os.path.join(HOME, 'TempNar-FollowRabbits/Assets/GamePlay/DropAwayGameplay/Art')
OUT = os.path.join(HOME, 'arrowadmin/admin/followrabbits-data')
CELL = 100  # atlas pixels per board cell

PALETTE = {
    'Pink': '#FF73B3', 'Yellow': '#FFD94D', 'Green': '#54D98C', 'Red': '#FF5C6B',
    'Purple': '#B06BFF', 'LightBlue': '#8CD1FF', 'Orange': '#FF914D',
    'Gray': '#8C8A8C', 'Cream': '#F8E2C5', 'Blue': '#4FA8FF', 'DarkRed': '#B32E3D',
}

# ── rabbits (idle + the game's falling pose, recolored to all 11) ────────────
def recolor_pose(psb_rel, body_names, face_names, nose_src, prefix):
    p = PSDImage.open(os.path.join(ART, psb_rel))
    layers = {l.name: l for l in p}
    W, H = p.size

    def stack(names):
        canvas = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        for n in names:
            l = layers.get(n)
            if l is None: continue
            canvas.alpha_composite(l.composite(), (l.bbox[0], l.bbox[1]))
        return canvas

    # nose: the pink pixels of the muzzle/head layer stay pink on every color
    m1 = np.asarray(stack([nose_src])).astype(np.int16)
    pink = (m1[..., 3] > 40) & (m1[..., 0] > m1[..., 1] + 40) & (m1[..., 0] > m1[..., 2] + 20)
    nose = np.zeros_like(m1); nose[pink] = m1[pink]
    nose_img = Image.fromarray(nose.astype(np.uint8), 'RGBA')

    body = stack(body_names)
    face = stack(face_names)
    face.alpha_composite(nose_img)

    a = np.asarray(body).astype(np.float32)
    lum = 0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2]
    ref = np.percentile(lum[a[..., 3] > 40], 75)
    scaled = np.clip(lum[..., None] / max(ref, 1.0), 0, 1.6)

    out = {}
    for name, hexc in PALETTE.items():
        t = np.array([int(hexc[i:i + 2], 16) for i in (1, 3, 5)], dtype=np.float32)
        rgb = np.clip(scaled * t, 0, 255)
        r = Image.fromarray(np.concatenate([rgb, a[..., 3:4]], axis=-1).astype(np.uint8), 'RGBA')
        r.alpha_composite(face)
        # target height ~= 1.15 cells so the rabbit slightly overflows its tile like in-game
        th = int(CELL * 1.15)
        tw = int(W * th / H)
        out[prefix + name] = r.resize((tw, th), Image.LANCZOS)
    return out

def build_rabbits():
    out = recolor_pose('PitTiles/Rabbits/T_Rabbit_Idle.psb',
        ['P1_Body', 'P1_Ear_R', 'P1_Ear_L', 'P1_Mouth1', 'P1_Hand_R', 'P1_Hand_L'],
        ['P1_Ear_Rp', 'P1_Ear_Lp', 'P1_EyeWhite', 'P1_EyeBall_L', 'P1_EyeBall_R',
         'P1_EyeBrow_L', 'P1_EyeBrow_R', 'blush', 'P1_Mouth1p'],
        'P1_Mouth1', 'rabbit_')
    # the game's fall-into-the-hole pose (used by the collect animation)
    out.update(recolor_pose('PitTiles/Rabbits/T_Rabbit_Fall_P1.psb',
        ['P3_Leg3_L', 'P3_Leg3_R', 'P3_Body', 'P3_Arm_L', 'P3_Arm_R', 'P3_Head', 'P3_Ear2_L', 'P3_Ear2_R'],
        ['P3_Ear2_Lp', 'P3_Ear2_Rp', 'P3_EyeWhite', 'P3_EyeBall_L', 'P3_EyeBall_R',
         'P3_EyeBrow_L', 'P3_EyeBrow_R', 'Blush', 'P3_Mouthp'],
        'P3_Head', 'rabbit_fall_'))
    return out

# ── shaped sheets (holes / ice / stone) with auto cell-maps ──────────────────
def detect_cellmap(img, src_cell=200):
    w, h = img.size
    cols, rows = round(w / src_cell), round(h / src_cell)
    a = np.asarray(img)
    cells = []
    for r in range(rows):
        for c in range(cols):
            cx, cy = int((c + 0.5) * w / cols), int((r + 0.5) * h / rows)
            patch = a[max(0, cy - 12):cy + 12, max(0, cx - 12):cx + 12, 3]
            if patch.size and patch.mean() > 60:
                cells.append([r, c])
    return cells, rows, cols

def load_sheet(path):
    img = Image.open(path).convert('RGBA')
    cells, rows, cols = detect_cellmap(img)
    img = img.resize((cols * CELL, rows * CELL), Image.LANCZOS)
    return img, cells

SHEETS = {
    # holes (white rim → runtime multiply tint)
    'hole_sq1':        'PitTiles/Gameplay_Hole_Square.png',
    'hole_rect_h':     'PitTiles/Gameplay_Hole_Rectangle.png',
    'hole_three_v':    'PitTiles/Gameplay_Hole_Rectangle_2.png',
    'hole_three_h':    'PitTiles/Gameplay_Hole_Long_Rectangle_1.png',
    'hole_three_v2':   'PitTiles/Gameplay_Hole_Long_Rectangle_2.png',
    'hole_sq2':        'PitTiles/Gameplay_Hole_Square_2x2.png',
    'hole_shortL_1':   'PitTiles/Gameplay_Hole_Short_1.png',
    'hole_shortL_2':   'PitTiles/Gameplay_Hole_Short_L_2.png',
    'hole_L':          'PitTiles/Gameplay_Hole_L.png',
    'hole_L2':         'PitTiles/Gameplay_Hole_L2.png',
    'hole_L3':         'PitTiles/Gameplay_Hole_L_3.png',
    'hole_L4':         'PitTiles/Gameplay_Hole_L_4.png',
    'hole_plus':       'PitTiles/Gameplay_Hole_Plus.png',
    'hole_halfplus_1': 'PitTiles/Gameplay_Hole_Half_Plus_1.png',
    'hole_halfplus_2': 'PitTiles/Gameplay_Hole_Half_Plus_2.png',
    'hole_halfplus_3': 'PitTiles/Gameplay_Hole_Half_Plus_3.png',
    # ice / stone overlay sheets (drawn as-is over the hole)
    'ice_sq1':         'Items/Gameplay_Ice_Square.png',
    'ice_rect':        'Items/Gameplay_Ice_Short_Rectangle.png',
    'ice_three':       'Items/Gameplay_Ice_Rectangle.png',
    'ice_sq2':         'Items/Gameplay_Ice_Square2x2.png',
    'ice_shortL':      'Items/Gameplay_Ice_Short_L.png',
    'ice_longL':       'Items/Gameplay_Ice_Long_L.png',
    'ice_plus':        'Items/Gameplay_Ice_Plus.png',
    'ice_halfplus':    'Items/Gameplay_Ice_HalfPlus.png',
    'stone_sq1':       'Items/Gameplay_Stone_Square.png',
    'stone_rect':      'Items/Gameplay_Stone_Short_Rectangle.png',
    'stone_three':     'Items/Gameplay_Stone_Rectangle.png',
    'stone_sq2':       'Items/Gameplay_Stone_Square2x2.png',
    'stone_shortL':    'Items/Gameplay_Stone_Short_L.png',
    'stone_longL':     'Items/Gameplay_Stone_Long_L.png',
    'stone_plus':      'Items/Gameplay_Stone_Plus.png',
    'stone_halfplus':  'Items/Gameplay_Stone_Halfplus.png',
}

# ── flat sprites (drawn at their natural aspect, scaled by the renderer) ─────
FLATS = {
    'floor':        ('Board/Board_FloorPlayable.png', CELL + 28),
    'floor_obst':   ('Board/Board_FloorObstacle.png', CELL + 28),
    'skirt':        ('Board/Board_Skirt.png',         CELL + 28),
    'lock':         ('Items/Gameplay_Lock.png',        70),
    'chain':        ('Items/Gameplay_Lock_Chain.png',  CELL),
    'chain2':       ('Items/Gameplay_Lock_Chain2x2.png', CELL * 2),
    'key':          ('Items/Gameplay_Key.png',         64),
    'bomb':         ('Items/Gameplay_Bomb.png',        72),
    'hammer':       ('Items/Gameplay_Hammer.png',      72),
    'star':         ('Items/Gameplay_Star.png',        72),
    'star_pit':     ('Items/Gameplay_StarsForPits.png', CELL),
    'crate':        ('Items/Gameplay_Crate.png',       CELL + 10),
    'tube':         ('Items/Gameplay_Tube.png',        CELL + 20),
    'lift_top':     ('Items/Lift_Top.png',             CELL + 20),
    'lift_bottom':  ('Items/Lift_Bottom.png',          CELL + 20),
    'lift_left':    ('Items/Lift_Left.png',            CELL + 20),
    'lift_right':   ('Items/Lift_Right.png',           CELL + 20),
    'axis1':        ('Items/Gameplay_AxisLock1x1.png', CELL),
    'axis2':        ('Items/Gameplay_AxisLock2x1.png', CELL * 2),
    'axis3':        ('Items/Gameplay_AxisLock3x1.png', CELL * 3),
    'barrier':      ('Items/Gameplay_Barrier.png',     CELL),
    'barrier_side': ('Items/Gameplay_Barrier_side.png', CELL),
    'scissors':     ('TutorialSprites/Tutorial_Scissors.png', 72),
}

def main():
    frames = {}   # name -> PIL image
    cellmaps = {}

    frames.update(build_rabbits())
    print(f'✓ rabbits ×{len(PALETTE)}')

    for name, rel in SHEETS.items():
        img, cells = load_sheet(os.path.join(ART, rel))
        frames[name] = img
        cellmaps[name] = cells
    print(f'✓ shaped sheets ×{len(SHEETS)} (cell-maps auto-detected)')

    for name, (rel, target) in FLATS.items():
        img = Image.open(os.path.join(ART, rel)).convert('RGBA')
        w, h = img.size
        s = target / max(w, h)
        frames[name] = img.resize((max(1, int(w * s)), max(1, int(h * s))), Image.LANCZOS)
    print(f'✓ flat sprites ×{len(FLATS)}')

    # shelf pack, tallest first
    PAD = 2
    order = sorted(frames.items(), key=lambda kv: -kv[1].size[1])
    AW = 1400
    x = y = shelf = 0
    pos = {}
    for name, img in order:
        w, h = img.size
        if x + w + PAD > AW:
            x = 0; y += shelf + PAD; shelf = 0
        pos[name] = (x, y)
        x += w + PAD
        shelf = max(shelf, h)
    AH = y + shelf + PAD
    atlas = Image.new('RGBA', (AW, AH), (0, 0, 0, 0))
    for name, img in frames.items():
        atlas.paste(img, pos[name])

    meta = {
        'cell': CELL,
        'frames': {n: [pos[n][0], pos[n][1], frames[n].size[0], frames[n].size[1]] for n in frames},
        'cellMaps': cellmaps,
    }
    os.makedirs(OUT, exist_ok=True)
    atlas.save(os.path.join(OUT, 'atlas.png'))
    atlas.save(os.path.join(OUT, 'atlas.webp'), 'WEBP', quality=82, method=6)
    with open(os.path.join(OUT, 'atlas.json'), 'w') as f:
        json.dump(meta, f)
    print(f'✓ atlas {AW}×{AH} — webp {os.path.getsize(os.path.join(OUT,"atlas.webp"))//1024} KB, '
          f'png {os.path.getsize(os.path.join(OUT,"atlas.png"))//1024} KB, {len(frames)} frames')

if __name__ == '__main__':
    main()
