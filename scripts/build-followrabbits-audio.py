# ─────────────────────────────────────────────────────────────────────────────
# FOLLOW RABBITS REAL GAME SOUNDS — extract + minimize from the FMOD bank
#
#   <venv>/bin/python scripts/build-followrabbits-audio.py
#   (venv needs: pip install git+https://github.com/HearthSim/python-fsb5 ;
#    system needs: ffmpeg + brew libvorbis/libogg for the FSB→ogg rebuild)
#
# Source: ~/TempNar-FollowRabbits/Assets/Audio/Bank/Desktop/Master.bank —
# the game's FMOD soundbank (FSB5, vorbis). Picks the gameplay-relevant
# samples, re-encodes them TINY (mono AAC .m4a — decodable by WebAudio on
# iOS WKWebView + Android WebView), and writes
#   arrowadmin/admin/followrabbits-data/audio.json  { key: dataURI }
# which scripts/build-followrabbits-engine.mjs inlines into the playable.
# Re-run after a new release branch. Engine falls back to synth per-key.
# ─────────────────────────────────────────────────────────────────────────────
import base64, json, os, subprocess, sys, tempfile, ctypes.util

# help ctypes find brew's libvorbis for python-fsb5's ogg rebuild
os.environ.setdefault('DYLD_FALLBACK_LIBRARY_PATH', '/opt/homebrew/lib:/usr/local/lib')
_orig = ctypes.util.find_library
def _find(name):
    hit = _orig(name)
    if hit: return hit
    for p in ('/opt/homebrew/lib/lib%s.dylib' % name, '/usr/local/lib/lib%s.dylib' % name):
        if os.path.exists(p): return p
    return None
ctypes.util.find_library = _find

import fsb5

HOME = os.path.expanduser('~')
BANK = os.path.join(HOME, 'TempNar-FollowRabbits/Assets/Audio/Bank/Desktop/Master.bank')
OUT = os.path.join(HOME, 'arrowadmin/admin/followrabbits-data/audio.json')

# key → (exact sample name, bitrate kbps, max seconds or None)
PICKS = {
    'grab':  ('Block Tutma ve bırakma_[cut_0sec]', 48, None),          # pit grab/release tap
    'pop':   ('RabbitDrop', 48, None),                                  # rabbit falls into the hole
    'clear': ('clear_03', 48, None),                                    # pit completed / drops away
    'crate': ('CrateBreak', 48, None),
    'ice':   ('icebreak', 48, None),
    'lock':  ('Mechanical, Lock, Padlock, Open, Close SND20222 1', 48, None),
    'bomb':  ('BombExplode', 48, None),
    'land':  ('Landing', 48, None),                                     # gravity-mode thud
    'win':   ('Win Sound', 48, None),
    'lose':  ('UI_gamefailed', 40, 3.0),
    'music': ('Gameplay', 32, None),                                    # the in-game music loop (40 s)
}

data = open(BANK, 'rb').read()
off = data.find(b'FSB5')
if off < 0: sys.exit('✗ no FSB5 blob in Master.bank')
f = fsb5.FSB5(data[off:])
by_name = {}
for s in f.samples:
    by_name.setdefault(s.name, s)

out, total = {}, 0
with tempfile.TemporaryDirectory() as td:
    for key, (name, kbps, maxs) in PICKS.items():
        s = by_name.get(name)
        if not s:
            print(f'⚠ {key}: sample "{name}" not found — engine keeps synth for it')
            continue
        ogg = os.path.join(td, key + '.ogg')
        with open(ogg, 'wb') as fh:
            fh.write(f.rebuild_sample(s))
        m4a = os.path.join(td, key + '.m4a')
        cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-i', ogg, '-ac', '1', '-ar', '32000',
               '-c:a', 'aac', '-b:a', f'{kbps}k']
        if maxs: cmd += ['-t', str(maxs), '-af', f'afade=t=out:st={maxs-0.35}:d=0.35']
        cmd += [m4a]
        subprocess.run(cmd, check=True)
        b = open(m4a, 'rb').read()
        out[key] = 'data:audio/mp4;base64,' + base64.b64encode(b).decode()
        total += len(b)
        print(f'✓ {key:<6} {name[:38]:<40} {len(b)//1024} KB')

os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump(out, open(OUT, 'w'))
print(f'\n✓ audio.json — {len(out)} sounds, {total//1024} KB raw ({os.path.getsize(OUT)//1024} KB base64)')
