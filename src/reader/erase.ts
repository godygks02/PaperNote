import { uid, type Stroke } from '../types';

type P = [number, number, number];

/** Distance from (x, y) to the segment a-b. */
function segDist(x: number, y: number, a: P, b: P) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len2)) : 0;
  return Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy));
}

export function strokeHits(s: Stroke, x: number, y: number, r: number) {
  const rr = r + s.size / 2;
  const pts = s.points;
  if (pts.length === 1) return Math.hypot(pts[0][0] - x, pts[0][1] - y) < rr;
  for (let i = 1; i < pts.length; i++) if (segDist(x, y, pts[i - 1], pts[i]) < rr) return true;
  return false;
}

/** Insert points so consecutive points are at most `step` apart (so a cut can land between them). */
function densify(pts: P[], step: number): P[] {
  const out: P[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step);
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
  }
  return out;
}

/**
 * Area eraser: cut away only the part of each stroke under the eraser circle.
 * Returns the same array object when nothing changed.
 */
export function eraseArea(strokes: Stroke[], x: number, y: number, r: number): Stroke[] {
  let changed = false;
  const out: Stroke[] = [];
  for (const s of strokes) {
    if (!strokeHits(s, x, y, r)) { out.push(s); continue; }
    changed = true;
    const rr = r + s.size / 2;
    const dense = densify(s.points, Math.max(0.5, rr / 3));
    let run: P[] = [];
    const flush = () => {
      if (run.length >= 2) out.push({ ...s, id: uid(), points: run });
      run = [];
    };
    for (const p of dense) {
      if (Math.hypot(p[0] - x, p[1] - y) < rr) flush();
      else run.push(p);
    }
    flush();
  }
  return changed ? out : strokes;
}
