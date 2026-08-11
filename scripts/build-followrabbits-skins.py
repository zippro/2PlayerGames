# ─────────────────────────────────────────────────────────────────────────────
# FOLLOW RABBITS CHARACTER SKINS — animal variants derived from the rabbit PSB
#
#   <venv>/bin/python scripts/build-followrabbits-skins.py
#
# The repo ships exactly ONE character (the rabbit), but its PSBs keep the ears
# on separate layers — so cat/bear/mouse/dog variants are built by reshaping the
# ear layers (scale/rotate around the ear base) before the same luminance-
# recolor pipeline that makes the 11 colors. Output:
#   arrowadmin/admin/followrabbits-data/skins.json
#     { skin: { idle:{Color:dataURI}, fall:{Color:dataURI} } }   (webp frames)
# The STUDIO embeds the chosen skin into the exported ad / public link — the
# base engine stays rabbit-only and lean; ads without a reskin don't grow.
# ─────────────────────────────────────────────────────────────────────────────
import base64, io, json, os
import numpy as np
from PIL import Image
from psd_tools import PSDImage

HOME = os.path.expanduser('~')
ART = os.path.join(HOME, 'TempNar-FollowRabbits/Assets/GamePlay/DropAwayGameplay/Art')
OUT = os.path.join(HOME, 'arrowadmin/admin/followrabbits-data/skins.json')

PALETTE = {
    'Pink': '#FF73B3', 'Yellow': '#FFD94D', 'Green': '#54D98C', 'Red': '#FF5C6B',
    'Purple': '#B06BFF', 'LightBlue': '#8CD1FF', 'Orange': '#FF914D',
    'Gray': '#8C8A8C', 'Cream': '#F8E2C5', 'Blue': '#4FA8FF', 'DarkRed': '#B32E3D',
}

# skin → ear transform (sx, sy, rotate_deg_outward, dy_extra_px). Applied to every
# ear layer around the ear BASE (bottom-center of its bbox); inner-pink ears get
# the same transform so they stay seated inside.
SKINS = {
    'cat':   (0.55, 0.42, 16,  8),    # short pointy ears — clearly not a rabbit
    'bear':  (0.78, 0.40, 0,   4),    # round nubs
    'mouse': (1.95, 0.52, 0,   0),    # huge round discs
    'dog':   (0.78, 0.85, -62, 30),   # floppy — folded down beside the head
}

POSES = {
    'idle': ('PitTiles/Rabbits/T_Rabbit_Idle.psb',
             ['P1_Body', 'P1_Ear_R', 'P1_Ear_L', 'P1_Mouth1', 'P1_Hand_R', 'P1_Hand_L'],
             ['P1_Ear_Rp', 'P1_Ear_Lp', 'P1_EyeWhite', 'P1_EyeBall_L', 'P1_EyeBall_R',
              'P1_EyeBrow_L', 'P1_EyeBrow_R', 'blush', 'P1_Mouth1p'],
             'P1_Mouth1',
             { 'P1_Ear_R': +1, 'P1_Ear_L': -1, 'P1_Ear_Rp': +1, 'P1_Ear_Lp': -1 }),
    'fall': ('PitTiles/Rabbits/T_Rabbit_Fall_P1.psb',
             ['P3_Leg3_L', 'P3_Leg3_R', 'P3_Body', 'P3_Arm_L', 'P3_Arm_R', 'P3_Head', 'P3_Ear2_L', 'P3_Ear2_R'],
             ['P3_Ear2_Lp', 'P3_Ear2_Rp', 'P3_EyeWhite', 'P3_EyeBall_L', 'P3_EyeBall_R',
              'P3_EyeBrow_L', 'P3_EyeBrow_R', 'Blush', 'P3_Mouthp'],
             'P3_Head',
             { 'P3_Ear2_R': +1, 'P3_Ear2_L': -1, 'P3_Ear2_Rp': +1, 'P3_Ear2_Lp': -1 }),
}

def transformed_layer(l, sx, sy, rot, dy, side):
    im = l.composite()
    w, h = im.size
    nw, nh = max(1, int(w * sx)), max(1, int(h * sy))
    im2 = im.resize((nw, nh), Image.LANCZOS)
    if rot:
        im2 = im2.rotate(-rot * side, expand=True, resample=Image.BICUBIC)
    # anchor: keep the ear BASE (bottom-center of the original bbox) fixed
    bx = l.bbox[0] + w / 2, l.bbox[1] + h
    ox = int(bx[0] - im2.size[0] / 2)
    oy = int(bx[1] - im2.size[1] + dy)
    return im2, (ox, oy)

def build_pose(pose_key, skin_key):
    rel, body_names, face_names, nose_src, ear_sides = POSES[pose_key]
    sx, sy, rot, dy = SKINS[skin_key]
    p = PSDImage.open(os.path.join(ART, rel))
    layers = {l.name: l for l in p}
    W, H = p.size

    def stack(names):
        canvas = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        for n in names:
            l = layers.get(n)
            if l is None: continue
            if n in ear_sides:
                im, off = transformed_layer(l, sx, sy, rot, dy, ear_sides[n])
                canvas.alpha_composite(im, (max(0, off[0]), max(0, off[1])))
            else:
                canvas.alpha_composite(l.composite(), (l.bbox[0], l.bbox[1]))
        return canvas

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

    frames = {}
    for cname, hexc in PALETTE.items():
        t = np.array([int(hexc[i:i + 2], 16) for i in (1, 3, 5)], dtype=np.float32)
        rgb = np.clip(scaled * t, 0, 255)
        r = Image.fromarray(np.concatenate([rgb, a[..., 3:4]], axis=-1).astype(np.uint8), 'RGBA')
        r.alpha_composite(face)
        th = 128
        tw = int(W * th / H)
        r = r.resize((tw, th), Image.LANCZOS)
        buf = io.BytesIO()
        r.save(buf, 'WEBP', quality=80, method=6)
        frames[cname] = 'data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode()
    return frames

out = {}
total = 0
for skin in SKINS:
    out[skin] = {}
    for pose in POSES:
        out[skin][pose] = build_pose(pose, skin)
    n = sum(len(v) for v in out[skin].values())
    sz = sum(len(u) for v in out[skin].values() for u in v.values())
    total += sz
    print(f'✓ {skin:<6} {n} frames · {sz//1024} KB')

json.dump(out, open(OUT, 'w'))
print(f'\n✓ skins.json — {len(out)} skins, {total//1024} KB ({os.path.getsize(OUT)//1024} KB file)')
