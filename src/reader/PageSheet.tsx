import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import { inkAttrs, strokePath } from './ink';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import type { Extents, Highlight, PageAnno, Rect, Stroke, TextNote } from '../types';
import { Sticky, type StickyApi } from './Sticky';
import { ShapeView, shapeHandles } from './shapes';

export interface SheetApi extends StickyApi {
  resizeStart(page: number): void;
  resizeLive(page: number, ext: Extents): void;
  resizeEnd(page: number): void;
  noteCommit(page: number, note: TextNote, remove?: boolean): void;
  noteLive(page: number, note: TextNote): void;
  noteGestureEnd(page: number): void;
}

/** Visible part of the document, in world units (PDF points). */
export interface Region { x0: number; y0: number; x1: number; y1: number }

/** Pixel budget of one canvas; a whole page at high zoom would need 100M+ pixels. */
const MAX_PX = 14e6;
const maxPageScale = (w: number, h: number) => Math.sqrt(MAX_PX / (w * h));
/** True when the whole-page canvas can't reach screen resolution, so the visible part needs its own canvas. */
export const needsDetail = (w: number, h: number, scale: number) => scale * (window.devicePixelRatio || 1) > maxPageScale(w, h);

interface Props {
  pdf: PDFDocumentProxy;
  page: number;
  w: number;
  h: number;
  originY: number;
  anno: PageAnno;
  visible: boolean;
  renderScale: number;
  scale: number;
  /** set only when needsDetail() */
  region: Region | null;
  selRects: Rect[] | null;
  activeHl: string | null;
  focusNote: string | null;
  openSticky: string | null;
  selShape: string | null;
  api: SheetApi;
}

export { strokePath };

const StrokeView = memo(function StrokeView({ s }: { s: Stroke }) {
  return <path d={strokePath(s)} {...inkAttrs(s.color, s.size, s.opacity)} />;
});

function HlView({ h, active }: { h: Highlight; active: boolean }) {
  return (
    <g className={active ? 'hl active' : 'hl'}>
      {h.rects.map((r, i) => {
        if (h.style === 'underline') return <rect key={i} x={r.x} y={r.y + r.h - Math.max(1, r.h * 0.1)} width={r.w} height={Math.max(1.2, r.h * 0.12)} fill={h.color} />;
        if (h.style === 'strike') return <rect key={i} x={r.x} y={r.y + r.h * 0.52} width={r.w} height={Math.max(1, r.h * 0.09)} fill={h.color} />;
        return <rect key={i} x={r.x - 0.5} y={r.y} width={r.w + 1} height={r.h} rx={1} fill={h.color} fillOpacity={0.45} />;
      })}
      {active && h.rects.map((r, i) => <rect key={'o' + i} x={r.x - 1} y={r.y - 1} width={r.w + 2} height={r.h + 2} fill="none" stroke="#2563eb" strokeWidth={0.8} strokeDasharray="2 1.5" />)}
    </g>
  );
}

export const PageSheet = memo(function PageSheet(p: Props) {
  const { ext, w, h } = { ext: p.anno.ext, w: p.w, h: p.h };
  const W = w + ext.l + ext.r;
  const H = h + ext.t + ext.b;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const taskRef = useRef<RenderTask | null>(null);
  const renderedAt = useRef(0);

  // Render the PDF page into an offscreen canvas, then swap (no blank flash while zooming).
  useEffect(() => {
    const canvas = canvasRef.current!;
    if (!p.visible) {
      if (renderedAt.current) { canvas.width = 0; canvas.height = 0; renderedAt.current = 0; }
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    const k = Math.min(p.renderScale * dpr, maxPageScale(w, h));
    if (Math.abs(renderedAt.current - k) < 0.01) return;
    let cancelled = false;
    (async () => {
      const page = await p.pdf.getPage(p.page);
      if (cancelled) return;
      const vp = page.getViewport({ scale: k });
      const off = document.createElement('canvas');
      off.width = Math.floor(vp.width);
      off.height = Math.floor(vp.height);
      taskRef.current?.cancel();
      const task = page.render({ canvasContext: off.getContext('2d')!, viewport: vp });
      taskRef.current = task;
      try { await task.promise; } catch { return; }
      if (cancelled) return;
      canvas.width = off.width;
      canvas.height = off.height;
      canvas.getContext('2d')!.drawImage(off, 0, 0);
      renderedAt.current = k;
    })();
    return () => { cancelled = true; };
  }, [p.visible, p.renderScale, p.pdf, p.page, w, h]);

  // Past the whole-page limit, draw just the visible part (plus a margin for panning) at full screen resolution on top.
  const detailRef = useRef<HTMLCanvasElement>(null);
  const detailAt = useRef<(Region & { k: number }) | null>(null);
  useEffect(() => {
    const canvas = detailRef.current!;
    const clear = () => {
      if (detailAt.current) { canvas.width = 0; canvas.height = 0; canvas.style.display = 'none'; detailAt.current = null; }
    };
    const rg = p.region;
    if (!p.visible || !rg) return clear();
    const clip = (m: number): Region => {
      const mx = (rg.x1 - rg.x0) * m, my = (rg.y1 - rg.y0) * m;
      return {
        x0: Math.max(0, rg.x0 - mx), y0: Math.max(0, rg.y0 - p.originY - my),
        x1: Math.min(w, rg.x1 + mx), y1: Math.min(h, rg.y1 - p.originY + my),
      };
    };
    const need = clip(0);
    if (need.x1 <= need.x0 || need.y1 <= need.y0) return clear();
    const area = (r: Region) => (r.x1 - r.x0) * (r.y1 - r.y0);
    const want = p.scale * (window.devicePixelRatio || 1);
    const r = [0.25, 0.1].map(clip).find((c) => area(c) * want * want <= MAX_PX) ?? need;
    const k = Math.min(want, Math.sqrt(MAX_PX / area(r)));
    const d = detailAt.current;
    if (d && Math.abs(d.k - k) < 0.01 && d.x0 <= need.x0 && d.y0 <= need.y0 && d.x1 >= need.x1 && d.y1 >= need.y1) return;

    let cancelled = false;
    let task: RenderTask | null = null;
    (async () => {
      const page = await p.pdf.getPage(p.page);
      if (cancelled) return;
      const px = Math.floor(r.x0 * k), py = Math.floor(r.y0 * k);
      const off = document.createElement('canvas');
      off.width = Math.ceil(r.x1 * k) - px;
      off.height = Math.ceil(r.y1 * k) - py;
      task = page.render({ canvasContext: off.getContext('2d')!, viewport: page.getViewport({ scale: k, offsetX: -px, offsetY: -py }) });
      try { await task.promise; } catch { return; }
      if (cancelled) return;
      canvas.width = off.width;
      canvas.height = off.height;
      // sized by transform, not CSS width: layout would snap the box to whole CSS pixels and shift it once zoomed
      canvas.style.transform = `scale(${1 / k}) translate(${px}px, ${py}px)`;
      canvas.style.display = 'block';
      canvas.getContext('2d')!.drawImage(off, 0, 0);
      detailAt.current = { ...r, k };
    })();
    return () => { cancelled = true; task?.cancel(); };
  }, [p.visible, p.region, p.scale, p.originY, p.pdf, p.page, w, h]);

  const hs = 26 / p.scale; // handle size stays ~26px on screen

  return (
    <div className="sheet" data-page={p.page} style={{ left: -ext.l, top: p.originY - ext.t, width: W, height: H }}>
      {/* isolated so the highlight blend mode only mixes with the page, never with notes/stickies above */}
      <div className="page-group">
        <div className="paper" style={{ left: ext.l, top: ext.t, width: w, height: h }}>
          <canvas ref={canvasRef} style={{ width: w, height: h }} />
          <canvas ref={detailRef} className="detail" width={0} height={0} />
        </div>
        <svg className="layer hl-layer" viewBox={`${-ext.l} ${-ext.t} ${W} ${H}`} width={W} height={H}>
          {p.anno.highlights.map((hl) => <HlView key={hl.id} h={hl} active={hl.id === p.activeHl} />)}
          {p.selRects?.map((r, i) => <rect key={i} x={r.x - 0.5} y={r.y} width={r.w + 1} height={r.h} fill="#3b82f6" fillOpacity={0.3} />)}
        </svg>
      </div>
      <svg className="layer" viewBox={`${-ext.l} ${-ext.t} ${W} ${H}`} width={W} height={H}>
        {(p.anno.shapes ?? []).map((s) => <ShapeView key={s.id} s={s} />)}
        {p.anno.strokes.map((s) => <StrokeView key={s.id} s={s} />)}
      </svg>
      {p.anno.texts.map((t) => (
        <Note key={t.id} note={t} ext={ext} page={p.page} scale={p.scale} api={p.api} autoFocus={p.focusNote === t.id} />
      ))}
      {p.selShape && (() => {
        const sh = (p.anno.shapes ?? []).find((x) => x.id === p.selShape);
        if (!sh) return null;
        const r = 6 / p.scale;
        return (
          <svg className="layer shape-ui" viewBox={`${-ext.l} ${-ext.t} ${W} ${H}`} width={W} height={H}>
            {sh.kind === 'curve' && (
              <line x1={sh.x1} y1={sh.y1} x2={sh.x2} y2={sh.y2} stroke="#2563eb" strokeWidth={1 / p.scale} strokeDasharray={`${4 / p.scale} ${3 / p.scale}`} />
            )}
            {sh.kind !== 'line' && sh.kind !== 'arrow' && sh.kind !== 'curve' && (
              <rect x={Math.min(sh.x1, sh.x2)} y={Math.min(sh.y1, sh.y2)} width={Math.abs(sh.x2 - sh.x1)} height={Math.abs(sh.y2 - sh.y1)}
                fill="none" stroke="#2563eb" strokeWidth={1 / p.scale} strokeDasharray={`${4 / p.scale} ${3 / p.scale}`} />
            )}
            {shapeHandles(sh).map((h) => (
              <circle key={h.part} cx={h.x} cy={h.y} r={r} fill={h.part === 'c' ? '#f59e0b' : '#fff'} stroke="#2563eb" strokeWidth={1.5 / p.scale} />
            ))}
          </svg>
        );
      })()}
      {(p.anno.stickies ?? []).map((s) => (
        <Sticky key={s.id} s={s} ext={ext} page={p.page} scale={p.scale} open={p.openSticky === s.id} api={p.api} />
      ))}
      {(['t', 'b', 'l', 'r'] as const).map((side) => (
        <Handle key={side} side={side} size={hs} page={p.page} ext={ext} scale={p.scale} api={p.api} />
      ))}
      <div className="page-no" style={{ left: ext.l, top: ext.t + h + 4 / p.scale, fontSize: 11 / p.scale }}>{p.page}</div>
    </div>
  );
});

function Handle({ side, size, page, ext, scale, api }: { side: 't' | 'b' | 'l' | 'r'; size: number; page: number; ext: Extents; scale: number; api: SheetApi }) {
  const horiz = side === 't' || side === 'b';
  const style: React.CSSProperties = horiz
    ? { left: '50%', width: size * 3, height: size, marginLeft: -size * 1.5, [side === 't' ? 'top' : 'bottom']: -size / 2 }
    : { top: '50%', height: size * 3, width: size, marginTop: -size * 1.5, [side === 'l' ? 'left' : 'right']: -size / 2 };
  const onDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const sx = e.clientX, sy = e.clientY, start = { ...ext };
    api.resizeStart(page);
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / scale, dy = (ev.clientY - sy) / scale;
      const n = { ...start };
      if (side === 't') n.t = Math.max(0, start.t - dy);
      if (side === 'b') n.b = Math.max(0, start.b + dy);
      if (side === 'l') n.l = Math.max(0, start.l - dx);
      if (side === 'r') n.r = Math.max(0, start.r + dx);
      api.resizeLive(page, n);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      api.resizeEnd(page);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  return (
    <div className={`handle handle-${side}`} style={style} onPointerDown={onDown} title="드래그해서 캔버스 확장">
      <span style={{ borderRadius: size }} />
    </div>
  );
}

function Note({ note, ext, page, scale, api, autoFocus }: { note: TextNote; ext: Extents; page: number; scale: number; api: SheetApi; autoFocus: boolean }) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const autosize = () => {
    const el = ta.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = el.scrollHeight + 'px';
  };
  useLayoutEffect(autosize, [note.text, note.w, note.size]);
  useEffect(() => { if (autoFocus) ta.current?.focus({ preventScroll: true }); }, [autoFocus]);
  useEffect(() => {
    // keep the uncontrolled textarea in sync after undo/redo
    if (ta.current && document.activeElement !== ta.current && ta.current.value !== note.text) ta.current.value = note.text;
  }, [note.text]);

  const drag = (mode: 'move' | 'width') => (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const sx = e.clientX, sy = e.clientY, n0 = { ...note, text: ta.current?.value ?? note.text };
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / scale, dy = (ev.clientY - sy) / scale;
      api.noteLive(page, mode === 'move' ? { ...n0, x: n0.x + dx, y: n0.y + dy } : { ...n0, w: Math.max(40, n0.w + dx) });
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      api.noteGestureEnd(page);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  return (
    <div className="tnote" style={{ left: ext.l + note.x, top: ext.t + note.y, width: note.w }} onPointerDown={(e) => e.stopPropagation()}>
      <div className="tnote-bar" onPointerDown={drag('move')} style={{ height: 14 / scale, top: -14 / scale }}>
        <button
          className="tnote-x"
          style={{ fontSize: 11 / scale, width: 16 / scale, height: 14 / scale }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => api.noteCommit(page, note, true)}
        >×</button>
      </div>
      <textarea
        ref={ta}
        defaultValue={note.text}
        placeholder="메모..."
        style={{ fontSize: note.size, color: note.color }}
        onInput={autosize}
        onBlur={(e) => {
          const text = e.currentTarget.value;
          if (!text.trim()) api.noteCommit(page, note, true);
          else if (text !== note.text) api.noteCommit(page, { ...note, text });
        }}
      />
      <div className="tnote-w" onPointerDown={drag('width')} style={{ width: 10 / scale, right: -5 / scale }} />
    </div>
  );
}
