/**
 * JigSort image helpers — the heart of the "keep the binary small" requirement.
 *
 * Every puzzle picture is run through optimizeImage() before it ships:
 *   - downscaled to a sane max edge (a ≤480px board at 2x never needs >1080px),
 *   - re-encoded as WebP (universally supported in Android WebView / WKWebView),
 *   - paired with a sub-1KB blurred LQIP placeholder for instant paint while the
 *     full image streams in.
 *
 * One image per level — tiles are sliced client-side via CSS background-position,
 * so we never store NxM separate files.
 */
import sharp from 'sharp';

export const DEFAULTS = {
  maxEdge: 1080,   // long-edge cap in px
  quality: 72,     // WebP quality
  lqipEdge: 32,    // placeholder long edge
};

/**
 * Downscale + WebP-encode an image buffer.
 * @returns {{ data: Buffer, width: number, height: number, bytes: number }}
 */
export async function optimizeImage(input, opts = {}) {
  const { maxEdge = DEFAULTS.maxEdge, quality = DEFAULTS.quality } = opts;
  const { data, info } = await sharp(input)
    .rotate() // honour EXIF orientation before we strip metadata
    .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
    .webp({ quality, effort: 5 })
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, bytes: info.size };
}

/**
 * Tiny blurred placeholder as a base64 data URL (~0.4–0.9 KB). Embedded in the
 * level metadata so the board paints instantly, then crossfades to the real image.
 */
export async function makeLqip(input, opts = {}) {
  const { lqipEdge = DEFAULTS.lqipEdge } = opts;
  const buf = await sharp(input)
    .resize({ width: lqipEdge, height: lqipEdge, fit: 'inside' })
    .blur(1.2)
    .webp({ quality: 40 })
    .toBuffer();
  return `data:image/webp;base64,${buf.toString('base64')}`;
}

/** Optimize + LQIP in one pass over the same source. */
export async function processImage(input, opts = {}) {
  const [opt, lqip] = await Promise.all([optimizeImage(input, opts), makeLqip(input, opts)]);
  return { ...opt, lqip };
}

export function fmtKB(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}
