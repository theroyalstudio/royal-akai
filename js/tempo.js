// Royal Akai — tempo from free playing (no click). The Ableton plugin uses the same steps
// and numbers, so both give the same BPM for the same playing.
//
// 1. window: Set looks at the last 12 s of hits, Live at the last 8 s; at least 6 hits
// 2. hits closer than 40 ms are one hit (flams, chords), at the earliest time
// 3. gaps between every pair of hits (not only neighbours) from 0.08 to 2.0 s, so a dotted note plus the
//    note after it still adds up to a beat, and timing wobble averages out
// 4. each gap votes for a tempo: 60 / (gap × m) for m in 1/4, 1/2, 1, 2, 4 (weights 0.6, 0.8, 1, 0.8, 0.6),
//    folded by doubling or halving into 75–150 BPM; values within 1 BPM keep the higher weight
//    (no triplet multiplier: it pulled straight grooves to the wrong tempo)
// 5. votes spread as a Gaussian (1.5 BPM) over a 75–150 histogram in 0.25 steps; the peak wins
// 6. refined to the weighted mean of the votes within 3 BPM of the peak
// 7. confidence: share of the vote weight within 3 BPM of the peak; used at 0.3 or more
// 8. half and double time: the 75–150 window decides; ×2 and ÷2 are by hand
// 9. Live smoothing: new = old + 0.35 × (detected − old), changed when it moves 1 BPM or more

export const TEMPO = { setWindow: 12, liveWindow: 8, minHits: 6, merge: 0.04, gapMin: 0.08, gapMax: 2.0, lo: 75, hi: 150, step: 0.25, sigma: 1.5, near: 3, minConf: 0.3, smooth: 0.35 };
const MULTS = [[0.25, 0.6], [0.5, 0.8], [1, 1], [2, 0.8], [4, 0.6]];

function fold(b) {
  if (!(b > 0) || !isFinite(b)) return null;
  while (b < TEMPO.lo) b *= 2;
  while (b >= TEMPO.hi) b /= 2;
  return b;
}

// times: hit times in seconds (any order). now: the current time on the same clock.
export function detectTempo(times, now, windowSec) {
  const T = TEMPO;
  const t = times.filter((x) => x >= now - windowSec && x <= now).sort((a, b) => a - b);
  const hits = [];
  for (const x of t) if (!hits.length || x - hits[hits.length - 1] >= T.merge) hits.push(x);
  if (hits.length < T.minHits) return null;
  const votes = [];
  for (let i = 1; i < hits.length; i++) for (let j = i - 1; j >= 0; j--) {
    const g = hits[i] - hits[j];
    if (g > T.gapMax) break;
    if (g < T.gapMin) continue;
    const mine = [];
    for (const [m, w] of MULTS) {
      const v = fold(60 / (g * m)); if (v == null) continue;
      const same = mine.find((o) => Math.abs(o.v - v) < 1);
      if (same) { if (w > same.w) { same.w = w; same.v = v; } } else mine.push({ v, w });
    }
    votes.push(...mine);
  }
  if (!votes.length) return null;
  let best = T.lo, bestScore = -1;
  for (let b = T.lo; b < T.hi; b += T.step) {
    let sc = 0;
    for (const { v, w } of votes) { const d = b - v; sc += w * Math.exp(-(d * d) / (2 * T.sigma * T.sigma)); }
    if (sc > bestScore) { bestScore = sc; best = b; }
  }
  let sw = 0, sv = 0, all = 0;
  for (const { v, w } of votes) { all += w; if (Math.abs(v - best) <= T.near) { sw += w; sv += w * v; } }
  const bpm = sw ? sv / sw : best;
  return { bpm, rounded: Math.round(bpm), confidence: all ? sw / all : 0, hits: hits.length };
}
