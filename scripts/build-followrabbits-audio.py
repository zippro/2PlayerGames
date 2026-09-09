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
    # NB: the bank's own block-grab sample ('Block Tutma ve bırakma_[cut_0sec]')
    # is deliberately NOT shipped — 85ms of silence then a bare spike (crest
    # 25dB, 4ms of body), a click rather than an effect. 'tap' replaces it.
    # the soft block-tap: 3ms to first sound, crest 17dB, real body. Trimmed off
    # its 0.5s tail and dropped 8dB so it sits UNDER the rabbit-drop sound.
    'tap':   ('Ui Click Bubble 02', 48, 0.24, -8.0),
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

# key → (file relative to followrabbits-data/, pre-gain dB) — a sound supplied by
# the team, used INSTEAD of the bank sample. Keep the source file in the repo so a
# rebuild on any machine produces the same audio.json.
#   pre-gain: AAC overshoots on sharp transients, so a hot source clips at 0 dB.
#   Dial it so the encoded TRUE PEAK lands near -3.5 dB, where the bank samples sit.
#   Check with: ffmpeg -i out.m4a -af volumedetect -f null -
OVERRIDES = {
    'pop': ('audio-src/RabbitDrop.mp3', -6.0),   # 2026-08-25 team replacement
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
    for key, spec in PICKS.items():
        name, kbps, maxs = spec[0], spec[1], spec[2]
        pick_gain = spec[3] if len(spec) > 3 else None
        over = OVERRIDES.get(key)
        if over:
            src = os.path.join(os.path.dirname(OUT), over[0])
            if not os.path.exists(src):
                sys.exit(f'✗ {key}: override {over[0]} is missing')
            gain, name = over[1], over[0] + ' (override)'
        else:
            s = by_name.get(name)
            if not s:
                print(f'⚠ {key}: sample "{name}" not found — engine keeps synth for it')
                continue
            src = os.path.join(td, key + '.ogg')
            with open(src, 'wb') as fh:
                fh.write(f.rebuild_sample(s))
            gain = pick_gain
        m4a = os.path.join(td, key + '.m4a')
        cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-i', src, '-ac', '1', '-ar', '32000',
               '-c:a', 'aac', '-b:a', f'{kbps}k']
        filters = []
        if gain is not None: filters.append(f'volume={gain}dB')
        if maxs:
            fade = min(0.35, maxs * 0.5)            # a 0.35s fade on a 0.24s clip is nonsense
            cmd += ['-t', str(maxs)]
            filters.append(f'afade=t=out:st={round(maxs - fade, 3)}:d={round(fade, 3)}')
        if filters: cmd += ['-af', ','.join(filters)]   # ONE -af — ffmpeg honours only the last
        cmd += [m4a]
        subprocess.run(cmd, check=True)
        b = open(m4a, 'rb').read()
        out[key] = 'data:audio/mp4;base64,' + base64.b64encode(b).decode()
        total += len(b)
        print(f'✓ {key:<6} {name[:38]:<40} {len(b)//1024} KB')

os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump(out, open(OUT, 'w'))
print(f'\n✓ audio.json — {len(out)} sounds, {total//1024} KB raw ({os.path.getsize(OUT)//1024} KB base64)')
