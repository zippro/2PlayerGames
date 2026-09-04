/**
 * jigsort-difficulty.mjs — intrinsic difficulty for a picture-sort puzzle.
 *
 * Piece count is only half of real hardness; the other half is how DISTINGUISHABLE the tiles are.
 * A photo of plain sky/water is brutal at 4×4 (every tile looks identical), while a photo with a
 * clear subject is easy even at 5×5. We score that from the image itself:
 *
 *   - distinctiveness: average colour distance between tiles (low → tiles look alike → hard)
 *   - nearDup:         fraction of tile pairs that are confusingly similar (ambiguous swaps → hard)
 *   - texture:         average per-tile internal variance (flat, featureless tiles are anchorless)
 *
 * imageHardness ∈ [0,1] combines them; difficultyScore() folds in piece count → 0..100 + a label.
 */
import sharp from 'sharp';

const clamp01 = (v) => Math.max(0, Math.min(1, v));

export async function scoreImage(input, gridW, gridH) {
  const n = gridW * gridH;

  // 1) tile mean colours — resize to gridW×gridH so each pixel ≈ one tile's average colour.
  const { data: mean } = await sharp(input).resize(gridW, gridH, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const tiles = [];
  for (let i = 0; i < n; i++) tiles.push([mean[i * 3], mean[i * 3 + 1], mean[i * 3 + 2]]);

  let sum = 0, pairs = 0, nearDup = 0;
  const NEAR = 26; // RGB distance below which two tiles read as "the same" to a player
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = Math.hypot(tiles[i][0] - tiles[j][0], tiles[i][1] - tiles[j][1], tiles[i][2] - tiles[j][2]);
      sum += d; pairs++;
      if (d < NEAR) nearDup++;
    }
  }
  const distinctNorm = clamp01((pairs ? sum / pairs : 0) / 120); // 120 ≈ "very distinct"
  const nearDupRatio = pairs ? nearDup / pairs : 0;

  // 2) texture — per-tile internal variance. Resize to gridW*S × gridH*S greyscale, stdev per block.
  const S = 4, W = gridW * S;
  const { data: fine } = await sharp(input).resize(gridW * S, gridH * S, { fit: 'fill' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  let texSum = 0;
  for (let ty = 0; ty < gridH; ty++) {
    for (let tx = 0; tx < gridW; tx++) {
      let s = 0, s2 = 0;
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const v = fine[(ty * S + y) * W + (tx * S + x)]; s += v; s2 += v * v; }
      const c = S * S, m = s / c;
      texSum += Math.sqrt(Math.max(0, s2 / c - m * m));
    }
  }
  const textureNorm = clamp01((texSum / n) / 45);

  // low distinctiveness + many near-dups + low texture → HARD
  const imageHardness = clamp01(0.5 * (1 - distinctNorm) + 0.3 * nearDupRatio + 0.2 * (1 - textureNorm));
  return { imageHardness, distinctiveness: distinctNorm, nearDup: nearDupRatio, texture: textureNorm };
}

/** Fold piece count + image hardness into a 0..100 score and a label. */
export function difficultyScore(gridW, gridH, imageHardness) {
  const cells = gridW * gridH;
  // Calibrated to the reference game's piece range 9 (3×3) .. 49 (7×7). With these cutoffs a typical
  // 5×5 lands "Normal" and a 7×7 lands "Hard" — matching the reference's labelling.
  const pieceFactor = clamp01((cells - 9) / (49 - 9));
  const score = Math.round(100 * (0.55 * pieceFactor + 0.45 * imageHardness));
  const label = score < 22 ? 'Easy' : score < 50 ? 'Normal' : score < 72 ? 'Hard' : 'Super Hard';
  return { score, label, pieceFactor };
}
