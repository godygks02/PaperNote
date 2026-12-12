import { memo } from 'react';
import type { Shape, ShapeKind } from '../types';

export const SHAPE_KINDS: [ShapeKind, string, string][] = [
  ['rect', '▭', '사각형'],
  ['round', '▢', '둥근 사각형'],
  ['ellipse', '◯', '원 / 타원'],
  ['triangle', '△', '삼각형'],
  ['diamond', '◇', '마름모'],
  ['line', '╱', '선'],
  ['arrow', '➝', '화살표'],
  ['curve', '⌒', '곡선 (가운데 손잡이로 휘기)'],
];

export const isOpenShape = (k: ShapeKind) => k === 'line' || k === 'arrow' || k === 'curve';

/** Default bend for a new curve: control point pushed sideways from the midpoint. */
export function defaultControl(x1: number, y1: number, x2: number, y2: number) {
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  const dx = x2 - x1, dy = y2 - y1;
  return { cx: mx - dy * 0.35, cy: my + dx * 0.35 };
}

/** Shift-drag constraints: square/circle boxes, 45° lines. */
export function constrain(kind: ShapeKind, x1: number, y1: number, x2: number, y2: number) {
  const dx = x2 - x1, dy = y2 - y1;
  if (isOpenShape(kind)) {
    const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const len = Math.hypot(dx, dy);
    return { x2: x1 + Math.cos(ang) * len, y2: y1 + Math.sin(ang) * len };
  }
  const m = Math.max(Math.abs(dx), Math.abs(dy));
  return { x2: x1 + Math.sign(dx || 1) * m, y2: y1 + Math.sign(dy || 1) * m };
}

function box(s: Shape) {
  return { x: Math.min(s.x1, s.x2), y: Math.min(s.y1, s.y2), w: Math.abs(s.x2 - s.x1), h: Math.abs(s.y2 - s.y1) };
}

export function shapeBBox(s: Shape) {
  const xs = [s.x1, s.x2], ys = [s.y1, s.y2];
  if (s.kind === 'curve' && s.cx != null && s.cy != null) { xs.push(s.cx); ys.push(s.cy); }
  const pad = s.width + (s.kind === 'arrow' ? s.width * 4 : 0);
  return { x0: Math.min(...xs) - pad, y0: Math.min(...ys) - pad, x1: Math.max(...xs) + pad, y1: Math.max(...ys) + pad };
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function curvePoints(s: Shape, n = 24) {
  const cx = s.cx ?? (s.x1 + s.x2) / 2, cy = s.cy ?? (s.y1 + s.y2) / 2;
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([u * u * s.x1 + 2 * u * t * cx + t * t * s.x2, u * u * s.y1 + 2 * u * t * cy + t * t * s.y2]);
  }
  return out;
}

function polygon(s: Shape): [number, number][] {
  const { x, y, w, h } = box(s);
  if (s.kind === 'triangle') return [[x + w / 2, y], [x + w, y + h], [x, y + h]];
  if (s.kind === 'diamond') return [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]];
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
}

function pointInPoly(px: number, py: number, pts: [number, number][]) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Does a tap at (px, py) with tolerance `tol` (page units) hit this shape? Unfilled closed shapes hit on their outline only. */
export function hitShape(s: Shape, px: number, py: number, tol: number) {
  const t = tol + s.width / 2;
  if (s.kind === 'line' || s.kind === 'arrow') return segDist(px, py, s.x1, s.y1, s.x2, s.y2) < t;
  if (s.kind === 'curve') {
    const pts = curvePoints(s);
    for (let i = 1; i < pts.length; i++) if (segDist(px, py, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) < t) return true;
    return false;
  }
  if (s.kind === 'ellipse') {
    const { x, y, w, h } = box(s);
    const rx = w / 2, ry = h / 2;
    if (rx < 1 || ry < 1) return false;
    const d = Math.hypot((px - (x + rx)) / rx, (py - (y + ry)) / ry);
    if (s.fill !== 'none' && d <= 1) return true;
    return Math.abs(d - 1) * Math.min(rx, ry) < t;
  }
  const pts = polygon(s);
  if (s.fill !== 'none' && pointInPoly(px, py, pts)) return true;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    if (segDist(px, py, a[0], a[1], b[0], b[1]) < t) return true;
  }
  return false;
}

/** Handles of a shape: the two defining corners/ends, plus the bend point of a curve. */
export function shapeHandles(s: Shape): { part: 'p1' | 'p2' | 'c'; x: number; y: number }[] {
  const hs: { part: 'p1' | 'p2' | 'c'; x: number; y: number }[] = [{ part: 'p1', x: s.x1, y: s.y1 }, { part: 'p2', x: s.x2, y: s.y2 }];
  if (s.kind === 'curve') {
    // handle sits ON the curve (t = 0.5), not on the off-curve control point
    const cx = s.cx ?? (s.x1 + s.x2) / 2, cy = s.cy ?? (s.y1 + s.y2) / 2;
    hs.push({ part: 'c', x: 0.25 * s.x1 + 0.5 * cx + 0.25 * s.x2, y: 0.25 * s.y1 + 0.5 * cy + 0.25 * s.y2 });
  }
  return hs;
}

/** Convert a dragged on-curve handle position back into the quadratic control point. */
export function controlFromMid(s: Shape, mx: number, my: number) {
  return { cx: 2 * mx - (s.x1 + s.x2) / 2, cy: 2 * my - (s.y1 + s.y2) / 2 };
}

export const ShapeView = memo(function ShapeView({ s }: { s: Shape }) {
  const fill = s.fill === 'none' ? 'none' : s.color;
  const fillOpacity = s.fill === 'soft' ? 0.2 : 1;
  const common = { stroke: s.color, strokeWidth: s.width, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  const { x, y, w, h } = box(s);
  switch (s.kind) {
    case 'rect':
      return <rect x={x} y={y} width={w} height={h} fill={fill} fillOpacity={fillOpacity} {...common} />;
    case 'round':
      return <rect x={x} y={y} width={w} height={h} rx={Math.min(w, h) * 0.18} fill={fill} fillOpacity={fillOpacity} {...common} />;
    case 'ellipse':
      return <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} fill={fill} fillOpacity={fillOpacity} {...common} />;
    case 'triangle':
    case 'diamond':
      return <polygon points={polygon(s).map((p) => p.join(',')).join(' ')} fill={fill} fillOpacity={fillOpacity} {...common} />;
    case 'line':
      return <line x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} {...common} />;
    case 'arrow': {
      const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
      const L = Math.max(6, s.width * 4);
      const a1 = ang + Math.PI * 0.83, a2 = ang - Math.PI * 0.83;
      const head = `${s.x2},${s.y2} ${s.x2 + Math.cos(a1) * L},${s.y2 + Math.sin(a1) * L} ${s.x2 + Math.cos(a2) * L},${s.y2 + Math.sin(a2) * L}`;
      // stop the shaft at the arrowhead base so the tip stays sharp
      const bx = s.x2 - Math.cos(ang) * L * 0.8, by = s.y2 - Math.sin(ang) * L * 0.8;
      return (
        <g>
          <line x1={s.x1} y1={s.y1} x2={bx} y2={by} {...common} />
          <polygon points={head} fill={s.color} stroke={s.color} strokeWidth={s.width * 0.5} strokeLinejoin="round" />
        </g>
      );
    }
    case 'curve': {
      const cx = s.cx ?? (s.x1 + s.x2) / 2, cy = s.cy ?? (s.y1 + s.y2) / 2;
      return <path d={`M ${s.x1} ${s.y1} Q ${cx} ${cy} ${s.x2} ${s.y2}`} fill="none" {...common} />;
    }
  }
});
