'use client';

/**
 * SoundManager — Lightweight sound effects using Web Audio API
 * Zero file size: all sounds are synthesized in real-time
 * Reuses a small set of versatile effects across all games
 */

let audioCtx = null;

function getCtx() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  // Resume if suspended (mobile autoplay policy)
  if (audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
  return audioCtx;
}

// Safe settings read — never throws, even if localStorage is unavailable
// (private mode / WebView with storage disabled) or the value is corrupt.
// Called on the hot path (every tap/spark), so a throw here would break gameplay.
function readSettings() {
  if (typeof window === 'undefined') return {};
  try {
    return JSON.parse(localStorage.getItem('2pg_settings') || '{}') || {};
  } catch {
    return {};
  }
}

function isEnabled() {
  return readSettings().sound !== false;
}

// --- Sound Primitives ---

function playTone(freq, duration, type = 'sine', volume = 0.15, decay = true) {
  if (!isEnabled()) return;
  try {
    const ctx = getCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    if (decay) {
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
    }
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + duration);
  } catch (e) { /* ignore audio errors */ }
}

function playNoise(duration, volume = 0.08) {
  if (!isEnabled()) return;
  try {
    const ctx = getCtx();
    const bufferSize = ctx.sampleRate * duration;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
    // Bandpass for nicer noise
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1000;
    filter.Q.value = 0.5;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    source.start();
  } catch (e) { /* ignore */ }
}

// --- Extended primitives (additive; the originals above are untouched) ---
//
// Games that author their own cues (Foil Cut's peel/seal ladder, for one) need three things
// the originals don't give: a pitch sweep, a noise burst that doesn't allocate a fresh buffer
// on every call, and scheduling accurate enough to layer sounds. setTimeout jitters by tens of
// milliseconds, which is audible when two layers are meant to land together — these take a
// `delay` in seconds and schedule on the audio clock instead.

let noiseBuf = null;

/** One second of white noise, generated once and re-read at different rates/offsets. */
function getNoiseBuffer(ctx) {
  if (noiseBuf && noiseBuf.sampleRate === ctx.sampleRate) return noiseBuf;
  const n = Math.floor(ctx.sampleRate);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  noiseBuf = buf;
  return buf;
}

/**
 * A pitched voice with a real attack, so it starts without the click a stepped gain makes.
 * `to` sweeps the pitch; `delay` schedules it ahead on the audio clock.
 */
export function playSweep({
  freq, to = null, dur = 0.15, type = 'sine',
  volume = 0.12, attack = 0.006, delay = 0, detune = 0,
} = {}) {
  if (!isEnabled()) return;
  try {
    const ctx = getCtx();
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.detune.value = detune;
    osc.frequency.setValueAtTime(freq, t);
    if (to && to > 0) osc.frequency.exponentialRampToValueAtTime(to, t + dur);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + Math.min(attack, dur * 0.5));
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  } catch (e) { /* ignore audio errors */ }
}

/**
 * Filtered noise from the cached buffer — no per-call allocation, so this is safe to fire
 * several times in one frame (foil shards, blot impacts).
 */
export function playNoiseBurst({
  dur = 0.12, volume = 0.06, filter = 'bandpass',
  freq = 1200, to = null, q = 0.8, delay = 0,
} = {}) {
  if (!isEnabled()) return;
  try {
    const ctx = getCtx();
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    src.loop = true;
    const bq = ctx.createBiquadFilter();
    bq.type = filter;
    bq.frequency.setValueAtTime(freq, t);
    if (to && to > 0) bq.frequency.exponentialRampToValueAtTime(to, t + dur);
    bq.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + Math.min(0.008, dur * 0.4));
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(bq);
    bq.connect(gain);
    gain.connect(ctx.destination);
    src.start(t);
    src.stop(t + dur + 0.02);
  } catch (e) { /* ignore */ }
}

/** Several voices at once, scheduled together rather than chained through setTimeout. */
export function playChord(freqs, opts = {}) {
  freqs.forEach((f, i) => playSweep({ ...opts, freq: f, delay: (opts.delay || 0) + i * (opts.spread || 0) }));
}

/**
 * Equal-tempered semitone offset from a root. `MAJOR_PENTATONIC` avoids the intervals that
 * sour when a player seals many regions in a row, so a rising ladder never lands on a bad note.
 */
export const MAJOR_PENTATONIC = [0, 2, 4, 7, 9];

export function scaleNote(step, root = 261.63, scale = MAJOR_PENTATONIC) {
  const n = scale.length;
  const octave = Math.floor(step / n);
  const semis = scale[((step % n) + n) % n] + octave * 12;
  return root * Math.pow(2, semis / 12);
}

// --- Exported Sound Effects ---

export const sounds = {
  /** Light tap/click — for UI buttons, card flips */
  tap() {
    playTone(800, 0.06, 'sine', 0.12);
  },

  /** Tile touch — whoosh in this dev preview; the shipping app plays the recorded "swipe". */
  swipe() {
    this.whoosh();
  },

  /** New lock — beep in this dev preview; the shipping app plays the recorded "put". */
  put() {
    playTone(1047, 0.2, 'sine', 0.15);
  },

  /** Score point — ascending double beep */
  score() {
    playTone(523, 0.1, 'sine', 0.15);
    setTimeout(() => playTone(784, 0.15, 'sine', 0.15), 80);
  },

  /** Win fanfare — triumphant ascending arpeggio */
  win() {
    playTone(523, 0.15, 'sine', 0.12);
    setTimeout(() => playTone(659, 0.15, 'sine', 0.12), 120);
    setTimeout(() => playTone(784, 0.15, 'sine', 0.12), 240);
    setTimeout(() => playTone(1047, 0.3, 'sine', 0.15), 360);
  },

  /** Lose — descending tones */
  lose() {
    playTone(440, 0.2, 'sine', 0.12);
    setTimeout(() => playTone(349, 0.2, 'sine', 0.12), 150);
    setTimeout(() => playTone(262, 0.35, 'sine', 0.12), 300);
  },

  /** Hit/impact — short punchy thud */
  hit() {
    playTone(150, 0.12, 'square', 0.1);
    playNoise(0.06, 0.06);
  },

  /** Whoosh — for throws, swipes, movements */
  whoosh() {
    if (!isEnabled()) return;
    try {
      const ctx = getCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(400, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(100, ctx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.15);
    } catch (e) { /* ignore */ }
    playNoise(0.1, 0.04);
  },

  /** Countdown beep — single clean beep */
  countdown() {
    playTone(880, 0.1, 'sine', 0.1);
  },

  /** Go beep — higher pitched start signal */
  go() {
    playTone(1047, 0.2, 'sine', 0.15);
  },

  /** Bounce — for ball bounces, paddle hits */
  bounce() {
    playTone(300, 0.08, 'triangle', 0.1);
  },

  /** Pop — for card matches, selections */
  pop() {
    playTone(600, 0.05, 'sine', 0.12);
    setTimeout(() => playTone(900, 0.05, 'sine', 0.08), 40);
  },

  /** Error/miss — soft buzz */
  miss() {
    playTone(200, 0.15, 'sawtooth', 0.06);
  },

  /** Roll — for dice rolling */
  roll() {
    for (let i = 0; i < 5; i++) {
      setTimeout(() => playTone(200 + Math.random() * 300, 0.04, 'triangle', 0.06), i * 40);
    }
  },

  /** Slide — smooth glide for sliders */
  slide() {
    if (!isEnabled()) return;
    try {
      const ctx = getCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(300, ctx.currentTime);
      osc.frequency.linearRampToValueAtTime(600, ctx.currentTime + 0.1);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.1);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    } catch (e) { /* ignore */ }
  },

  /** Ignis — soft fire crackle for arrow extraction trail */
  ignis() {
    if (!isEnabled()) return;
    try {
      const ctx = getCtx();
      // Soft crackling noise
      const bufferSize = Math.floor(ctx.sampleRate * 0.8);
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        // Sparse crackle — mostly silence with soft pops
        data[i] = Math.random() > 0.97 ? (Math.random() - 0.5) * 0.4 : (Math.random() - 0.5) * 0.02;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      // Low-pass for warmth
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 600;
      lp.Q.value = 0.3;
      // Soft volume envelope
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.06, ctx.currentTime + 0.05);
      gain.gain.setValueAtTime(0.06, ctx.currentTime + 0.4);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.8);
      source.connect(lp);
      lp.connect(gain);
      gain.connect(ctx.destination);
      source.start();
      // Warm undertone
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(80, ctx.currentTime);
      osc.frequency.linearRampToValueAtTime(50, ctx.currentTime + 0.6);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.03, ctx.currentTime);
      g2.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
      osc.connect(g2);
      g2.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.6);
    } catch (e) { /* ignore */ }
  },
};

/**
 * Initialize audio context on first user interaction
 * Call this early to avoid mobile audio restrictions
 */
export function initAudio() {
  if (typeof window === 'undefined') return;
  const handler = () => {
    getCtx();
    window.removeEventListener('touchstart', handler);
    window.removeEventListener('click', handler);
  };
  window.addEventListener('touchstart', handler, { once: true });
  window.addEventListener('click', handler, { once: true });
}

/**
 * Vibrate the device (if supported and enabled)
 */
export function vibrate(pattern = 15) {
  if (typeof window === 'undefined') return;
  if (readSettings().vibration === false) return;
  if (navigator.vibrate) {
    navigator.vibrate(pattern);
  }
}
