# ─────────────────────────────────────────────────────────────────────────────
# FOLLOW RABBITS "POM" CHARACTERS — procedural fluffy fur-balls
#
#   <venv>/bin/python scripts/build-followrabbits-poms.py
#
# Generates plush pom-pom creatures (thousands of shaded fur strands radiating
# from a core, big glossy eyes, felt mouth — the fluffy-toy look) in all 11
# palette colors × idle + fall poses, and MERGES them into
#   arrowadmin/admin/followrabbits-data/skins.json
# as skins: fluffy (round + smile) · spiky (wild fur + open mouth) ·
#           kitty (fur ball with pointy ear tufts).
# Deterministic (seeded per skin/color) so rebuilds are stable.
# ─────────────────────────────────────────────────────────────────────────────
import base64, colorsys, io, json, math, os, random
from PIL import Image, ImageDraw, ImageFilter

HOME = os.path.expanduser('~')
OUT = os.path.join(HOME, 'arrowadmin/admin/followrabbits-data/skins.json')

PALETTE = {
    'Pink': '#FF73B3', 'Yellow': '#FFD94D', 'Green': '#54D98C', 'Red': '#FF5C6B',
    'Purple': '#B06BFF', 'LightBlue': '#8CD1FF', 'Orange': '#FF914D',
    'Gray': '#8C8A8C', 'Cream': '#F8E2C5', 'Blue': '#4FA8FF', 'DarkRed': '#B32E3D',
}

S = 512                      # render size (downscaled to 128 for the game)
CX, CY, R = S // 2, S // 2 + 14, 198

def hex_rgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))

def shade(rgb, f, sat=1.0):
    """f<1 darker, f>1 lighter (clamped); optional desaturation toward white."""
    h, l, s = colorsys.rgb_to_hls(*[c / 255 for c in rgb])
    l = max(0, min(1, l * f))
    s = max(0, min(1, s * sat))
    r, g, b = colorsys.hls_to_rgb(h, l, s)
    return (int(r * 255), int(g * 255), int(b * 255))

def draw_strand(d, x0, y0, ang, ln, width, col, curl):
    """One fur strand: short quadratic curve from (x0,y0) outward at angle."""
    steps = 6
    px, py = x0, y0
    for i in range(1, steps + 1):
        t = i / steps
        # curve: base direction + perpendicular curl growing along the strand
        a = ang + curl * t
        nx = x0 + math.cos(a) * ln * t
        ny = y0 + math.sin(a) * ln * t
        w = max(1, width * (1 - t * 0.75))
        d.line([(px, py), (nx, ny)], fill=col, width=int(w))
        px, py = nx, ny

def render_pom(hexc, spiky=False, ears=False, mouth='smile', rot=0, seed=7):
    rng = random.Random(seed)
    rgb = hex_rgb(hexc)
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)

    # soft ground shadow
    sh = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(sh).ellipse([CX - R * 0.8, CY + R * 0.72, CX + R * 0.8, CY + R * 1.02], fill=(20, 10, 40, 90))
    im.alpha_composite(sh.filter(ImageFilter.GaussianBlur(14)))

    # dark core so strand gaps never show through
    d.ellipse([CX - R * 0.82, CY - R * 0.82, CX + R * 0.82, CY + R * 0.82], fill=shade(rgb, 0.45) + (255,))

    # ear tufts (kitty): two triangular strand fans on top, drawn under body fur
    def fan(cx, cy, base_ang, spread, count, ln):
        for _ in range(count):
            a = base_ang + rng.uniform(-spread, spread)
            l2 = ln * rng.uniform(0.55, 1.0)
            f = rng.uniform(0.55, 1.35)
            col = shade(rgb, f) + (rng.randint(150, 230),)
            draw_strand(d, cx, cy, a, l2, 3.4, col, rng.uniform(-0.25, 0.25))
    if ears:
        fan(CX - R * 0.62, CY - R * 0.62, -2.2, 0.5, 260, R * 0.55)
        fan(CX + R * 0.62, CY - R * 0.62, -0.95, 0.5, 260, R * 0.55)

    # body fur: layered back→front; light source upper-left
    n_str = 5600 if not spiky else 3400
    max_len = R * (0.54 if not spiky else 0.95)
    for i in range(n_str):
        ang = rng.uniform(0, math.tau)
        r0 = R * 0.72 * math.sqrt(rng.random())
        x0 = CX + math.cos(ang) * r0
        y0 = CY + math.sin(ang) * r0
        out_ang = ang + rng.uniform(-0.5, 0.5)
        ln = max_len * rng.uniform(0.35, 1.0) * (1.15 if spiky and rng.random() < 0.2 else 1.0)
        # lighting: strands pointing up-left are lighter; depth: inner starts darker
        light = 1.0 - 0.35 * (math.sin(out_ang) * 0.5 + 0.5) + 0.25 * (-math.cos(out_ang) * 0.3)
        depth = 0.7 + 0.5 * (i / n_str)                       # later strands = front = lighter
        f = max(0.35, min(1.55, light * depth * rng.uniform(0.85, 1.2)))
        col = shade(rgb, f, sat=rng.uniform(0.9, 1.05)) + (rng.randint(140, 220),)
        draw_strand(d, x0, y0, out_ang, ln, 3.2 if not spiky else 2.6, col, rng.uniform(-0.35, 0.35))

    # a few bright rim strands top-left
    for _ in range(240):
        ang = rng.uniform(-2.6, -0.9)
        x0 = CX + math.cos(ang) * R * 0.55
        y0 = CY + math.sin(ang) * R * 0.55
        col = shade(rgb, 1.55, 0.8) + (rng.randint(90, 150),)
        draw_strand(d, x0, y0, ang + rng.uniform(-0.3, 0.3), max_len * rng.uniform(0.5, 0.9), 2.4, col, rng.uniform(-0.3, 0.3))

    # face — big glossy toy eyes
    ex, ey, er = R * 0.34, CY - R * 0.10, R * 0.185
    for sx in (-1, 1):
        cx = CX + sx * ex
        # felt ring + white
        d.ellipse([cx - er * 1.16, ey - er * 1.16, cx + er * 1.16, ey + er * 1.16], fill=(245, 245, 250, 255))
        d.ellipse([cx - er * 1.16, ey - er * 1.16, cx + er * 1.16, ey + er * 1.16], outline=(60, 55, 80, 255), width=4)
        # pupil
        pr = er * 0.72
        d.ellipse([cx - pr, ey - pr * 0.9, cx + pr, ey + pr * 1.1], fill=(28, 24, 38, 255))
        # highlights
        d.ellipse([cx - pr * 0.55, ey - pr * 0.65, cx - pr * 0.05, ey - pr * 0.15], fill=(255, 255, 255, 235))
        d.ellipse([cx + pr * 0.15, ey + pr * 0.25, cx + pr * 0.45, ey + pr * 0.55], fill=(255, 255, 255, 140))

    my = ey + er * 1.75
    if mouth == 'open':
        d.ellipse([CX - R * 0.16, my - R * 0.02, CX + R * 0.16, my + R * 0.20], fill=(45, 25, 45, 255))
        d.ellipse([CX - R * 0.10, my + R * 0.08, CX + R * 0.10, my + R * 0.22], fill=(240, 120, 150, 255))
    else:
        # cheerful felt smile (slight mustache-curl like the plush references)
        d.arc([CX - R * 0.17, my - R * 0.14, CX + R * 0.17, my + R * 0.10], 15, 165, fill=(40, 32, 55, 255), width=11)
        d.ellipse([CX - R * 0.052, my + R * 0.028, CX + R * 0.052, my + R * 0.12], fill=(240, 120, 150, 255))

    # tiny feet
    for sx in (-1, 1):
        fx = CX + sx * R * 0.34
        d.ellipse([fx - R * 0.09, CY + R * 0.62, fx + R * 0.09, CY + R * 0.80], fill=shade(rgb, 0.8) + (255,))

    if rot:
        im = im.rotate(rot, resample=Image.BICUBIC, center=(CX, CY))
    return im.resize((128, 128), Image.LANCZOS)

def frames_for(skin_def):
    spiky, ears = skin_def['spiky'], skin_def['ears']
    out = {'idle': {}, 'fall': {}}
    for i, (name, hexc) in enumerate(PALETTE.items()):
        out['idle'][name] = to_uri(render_pom(hexc, spiky, ears, 'smile', 0, seed=100 + i))
        out['fall'][name] = to_uri(render_pom(hexc, spiky, ears, 'open', 18, seed=100 + i))
    return out

def to_uri(im):
    buf = io.BytesIO()
    im.save(buf, 'WEBP', quality=82, method=6)
    return 'data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode()

POMS = {
    'fluffy': {'spiky': False, 'ears': False},
    'spiky':  {'spiky': True,  'ears': False},
    'kitty':  {'spiky': False, 'ears': True},
}

skins = json.load(open(OUT)) if os.path.exists(OUT) else {}
total = 0
for key, sd in POMS.items():
    skins[key] = frames_for(sd)
    sz = sum(len(u) for v in skins[key].values() for u in v.values())
    total += sz
    print(f'✓ {key:<7} 22 frames · {sz // 1024} KB')
json.dump(skins, open(OUT, 'w'))
print(f'\n✓ skins.json now has: {", ".join(skins.keys())} ({os.path.getsize(OUT) // 1024} KB)')
