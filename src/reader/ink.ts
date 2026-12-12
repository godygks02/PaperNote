import type { Stroke } from '../types';

type Pt = Stroke['points'][number] | [number, number];

/** Centerline path for a constant-width ink stroke; draw it with stroke + round caps/joins.
 *  Passes through the first and last points exactly (ink starts where the pen touches),
 *  quadratic curves through midpoints keep it smooth without the lag/blobs of an outline. */
export function strokePath(st: { points: readonly Pt[] }) {
  const p = st.points;
  if (!p.length) return '';
  const f = (n: number) => (Math.round(n * 100) / 100).toString();
  if (p.length === 1) return `M${f(p[0][0])} ${f(p[0][1])}l0 0.01`;
  if (p.length === 2) return `M${f(p[0][0])} ${f(p[0][1])}L${f(p[1][0])} ${f(p[1][1])}`;
  let d = `M${f(p[0][0])} ${f(p[0][1])}L${f((p[0][0] + p[1][0]) / 2)} ${f((p[0][1] + p[1][1]) / 2)}`;
  for (let i = 1; i < p.length - 1; i++) {
    const [x, y] = p[i], [nx, ny] = p[i + 1];
    d += `Q${f(x)} ${f(y)} ${f((x + nx) / 2)} ${f((y + ny) / 2)}`;
  }
  const l = p[p.length - 1];
  return d + `L${f(l[0])} ${f(l[1])}`;
}

/** SVG attributes to draw a strokePath() as ink. */
export const inkAttrs = (color: string, size: number, opacity = 1) => ({
  fill: 'none', stroke: color, strokeWidth: size, strokeOpacity: opacity,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
});

/** S Pen side button state set by the Android shell (MainActivity) — WebView doesn't report it in PointerEvent.buttons. */
export const spenButtonHeld = () => (window as unknown as { __spenBtn?: boolean }).__spenBtn === true;
