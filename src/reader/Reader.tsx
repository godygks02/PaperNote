import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { db } from '../db';
import { buildTextModel, caretAt, contextFor, isOnText, openPdf, rectsForRange, snapWords, textForRange, type TextModel } from '../pdf';
import { emptyPage, uid, type Shape, type ShapeKind, type AnnoDoc, type Extents, type HlStyle, type PageAnno, type Paper, type Rect, type Settings, type TextNote } from '../types';
import { needsDetail, PageSheet, strokePath, type Region, type SheetApi } from './PageSheet';
import { spenButtonHeld } from './ink';
import { HL_COLORS, LookupPanel } from './LookupPanel';
import { eraseArea, strokeHits } from './erase';
import { ColorPicker } from './ColorPicker';
import { PEN_SIZES, SizePicker } from './SizePicker';
import { STICKY_COLORS } from './Sticky';
import { SHAPE_KINDS, ShapeView, constrain, controlFromMid, defaultControl, hitShape, shapeBBox, shapeHandles } from './shapes';

/** Same result as CSS `invert(1) hue-rotate(180deg)` used on ink layers in PDF dark mode,
 *  so the live stroke already shows its final color while drawing. */
function darkInk(color: string): string {
  let h = color.trim().replace('#', '');
  if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(h)) return color;
  const r = 1 - parseInt(h.slice(0, 2), 16) / 255;
  const g = 1 - parseInt(h.slice(2, 4), 16) / 255;
  const b = 1 - parseInt(h.slice(4, 6), 16) / 255;
  const ch = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');
  return '#' + ch(-0.574 * r + 1.43 * g + 0.144 * b) + ch(0.426 * r + 0.43 * g + 0.144 * b) + ch(0.426 * r + 1.43 * g - 0.856 * b) + h.slice(6);
}

type Tool = 'hand' | 'select' | 'pen' | 'eraser' | 'text' | 'sticky' | 'shape';
type EraseMode = 'stroke' | 'area';
const ERASER_SIZES = [8, 16, 32]; // on-screen radius px
interface View { s: number; tx: number; ty: number }
interface Sel { page: number; s: number; e: number; rects: Rect[] }
interface PopupInfo { page: number; text: string; context: string; s: number; e: number; rects: Rect[]; hlId: string | null }

const GAP = 36;
const EMPTY: PageAnno = emptyPage();
const PEN_COLORS = ['#111827', '#dc2626', '#2563eb', '#16a34a', '#9333ea', '#ea580c'];

const pageOf = (d: AnnoDoc, n: number) => d.pages[n] ?? EMPTY;
function updatePage(d: AnnoDoc, n: number, fn: (p: PageAnno) => PageAnno): AnnoDoc {
  return { ...d, pages: { ...d.pages, [n]: fn(pageOf(d, n)) }, updatedAt: Date.now() };
}
/** Smallest extents (at least `ext`) that still contain every stroke, text box and sticky on the page. */
function contentExt(q: PageAnno, ext: Extents, w: number, h: number): Extents {
  let e = ext;
  for (const s of q.strokes) {
    for (const [x, y] of s.points) e = fitExt(e, w, h, { x0: x - s.size, y0: y - s.size, x1: x + s.size, y1: y + s.size }, 4);
  }
  for (const t of q.texts) e = fitExt(e, w, h, { x0: t.x, y0: t.y - 16, x1: t.x + t.w, y1: t.y + 30 }, 4);
  for (const t of q.stickies ?? []) e = fitExt(e, w, h, { x0: t.x, y0: t.y, x1: t.x + 20, y1: t.y + 20 }, 4);
  for (const s of q.shapes ?? []) e = fitExt(e, w, h, shapeBBox(s), 4);
  return e;
}

/** Grow page extents so a bbox (page-local) fits inside the sheet. */
function fitExt(ext: Extents, w: number, h: number, b: { x0: number; y0: number; x1: number; y1: number }, pad = 16): Extents {
  return {
    l: Math.max(ext.l, b.x0 < -ext.l ? -b.x0 + pad : 0),
    r: Math.max(ext.r, b.x1 > w + ext.r ? b.x1 - w + pad : 0),
    t: Math.max(ext.t, b.y0 < -ext.t ? -b.y0 + pad : 0),
    b: Math.max(ext.b, b.y1 > h + ext.b ? b.y1 - h + pad : 0),
  };
}

function Chevron({ dir }: { dir: 'up' | 'down' | 'left' | 'right' }) {
  const d = { up: 'M3 10l5-5 5 5', down: 'M3 6l5 5 5-5', left: 'M10 3L5 8l5 5', right: 'M6 3l5 5-5 5' }[dir];
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
}

export function Reader({ paper, settings, initialPage, onBack, onSettings }: {
  paper: Paper; settings: Settings; initialPage?: number; onBack(): void; onSettings(s: Settings): void;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<{ w: number; h: number }[]>([]);
  const [doc, _setDoc] = useState<AnnoDoc>({ paperId: paper.id, pages: {}, updatedAt: 0 });
  const docRef = useRef(doc);
  const setDoc = (d: AnnoDoc) => { docRef.current = d; _setDoc(d); };
  const undoS = useRef<AnnoDoc[]>([]);
  const redoS = useRef<AnnoDoc[]>([]);
  const [, bump] = useState(0);
  const loaded = useRef(false);

  const [tool, setTool] = useState<Tool>('select');
  const [hlColor, setHlColor] = useState(HL_COLORS[0]);
  const [hlStyle, setHlStyle] = useState<HlStyle>('highlight');
  const [penColor, setPenColor] = useState(PEN_COLORS[0]);
  const [penSize, setPenSize] = useState(settings.penSize ?? PEN_SIZES[0]);
  const [sizePicker, setSizePicker] = useState(false);
  const [marker, setMarker] = useState(false);
  const [eraseMode, setEraseMode] = useState<EraseMode>('stroke');
  const [shapeKind, setShapeKind] = useState<ShapeKind>('rect');
  const [shapeWidth, setShapeWidth] = useState(2);
  const [shapeFill, setShapeFill] = useState<Shape['fill']>('none');
  const [selShape, setSelShape] = useState<{ page: number; id: string } | null>(null);
  const [draft, setDraft] = useState<(Shape & { page: number }) | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  useEffect(() => { if (tool !== 'shape') setSelShape(null); }, [tool]);
  const [eraserSize, setEraserSize] = useState(ERASER_SIZES[1]);
  const [picker, setPicker] = useState(false);
  const [openSticky, setOpenSticky] = useState<string | null>(null);
  const openStickyRef = useRef<string | null>(null);
  openStickyRef.current = openSticky;
  const cursorRef = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [popup, setPopup] = useState<PopupInfo | null>(null);
  const [focusNote, setFocusNote] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const [region, setRegion] = useState<Region | null>(null);
  const [visible, setVisible] = useState<Set<number>>(new Set());
  const [curPage, setCurPage] = useState(1);
  const [error, setError] = useState('');

  const vpRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const livePath = useRef<SVGPathElement>(null);
  const liveG = useRef<SVGGElement>(null);
  const view = useRef<View>({ s: 1, tx: 0, ty: 0 });
  const models = useRef(new Map<number, TextModel>());
  const pendingModels = useRef(new Set<number>());

  /* ---------------- load ---------------- */
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [buf, anno] = await Promise.all([db.getPdf(paper.id), db.getAnno(paper.id)]);
        if (!buf) throw new Error('PDF 파일을 찾을 수 없어요');
        const d = await openPdf(buf);
        const ss: { w: number; h: number }[] = [];
        for (let i = 1; i <= d.numPages; i++) {
          const vp = (await d.getPage(i)).getViewport({ scale: 1 });
          ss.push({ w: vp.width, h: vp.height });
        }
        if (!alive) return;
        if (anno) setDoc(anno);
        loaded.current = true;
        setSizes(ss);
        setPdf(d);
        db.putPaper({ ...paper, numPages: d.numPages, openedAt: Date.now(), status: paper.status === 'done' ? 'done' : 'reading' });
      } catch (e) {
        setError(String((e as Error).message ?? e));
      }
    })();
    return () => { alive = false; };
  }, [paper.id]);

  // autosave
  useEffect(() => {
    if (!loaded.current || !doc.updatedAt) return;
    const t = setTimeout(() => db.putAnno(doc), 400);
    return () => clearTimeout(t);
  }, [doc]);

  useEffect(() => {
    if (!pdf) return;
    const t = setTimeout(() => db.getPaper(paper.id).then((p) => p && db.putPaper({ ...p, lastPage: curPage })), 800);
    return () => clearTimeout(t);
  }, [curPage, pdf]);

  /* ---------------- layout ---------------- */
  const layout = useMemo(() => {
    let acc = 0;
    return sizes.map((sz, i) => {
      const ext = pageOf(doc, i + 1).ext;
      const originY = acc + ext.t;
      const top = acc;
      acc = originY + sz.h + ext.b + GAP;
      return { page: i + 1, w: sz.w, h: sz.h, ext, originY, top, bottom: originY + sz.h + ext.b };
    });
  }, [sizes, doc]);
  const maxW = useMemo(() => Math.max(1, ...sizes.map((s) => s.w)), [sizes]);

  /* --------------- latest state for native handlers --------------- */
  const st = useRef({ tool, hlColor, hlStyle, penColor, penSize, marker, layout, settings, popup, eraseMode, eraserSize, shapeKind, shapeWidth, shapeFill, selShape });
  st.current = { tool, hlColor, hlStyle, penColor, penSize, marker, layout, settings, popup, eraseMode, eraserSize, shapeKind, shapeWidth, shapeFill, selShape };

  /* ---------------- history ---------------- */
  const commit = (next: AnnoDoc, snapshot = docRef.current) => {
    undoS.current.push(snapshot);
    if (undoS.current.length > 200) undoS.current.shift();
    redoS.current = [];
    setDoc(next);
    bump((x) => x + 1);
  };
  const undo = () => {
    const prev = undoS.current.pop();
    if (!prev) return;
    redoS.current.push(docRef.current);
    setDoc({ ...prev, updatedAt: Date.now() });
    setPopup(null); setSel(null);
    bump((x) => x + 1);
  };
  const redo = () => {
    const nxt = redoS.current.pop();
    if (!nxt) return;
    undoS.current.push(docRef.current);
    setDoc({ ...nxt, updatedAt: Date.now() });
    bump((x) => x + 1);
  };

  /* ---------------- view ---------------- */
  const scaleTimer = useRef(0);
  const rafPending = useRef(false);
  const updateVisible = useCallback(() => {
    rafPending.current = false;
    const el = vpRef.current;
    const L = st.current.layout;
    if (!el || !L.length) return;
    const { s, ty } = view.current;
    const vh = el.clientHeight / s;
    const y0 = -ty / s, y1 = y0 + vh;
    const next = new Set<number>();
    let cp = 1, best = Infinity;
    const cy = y0 + vh * 0.35;
    for (const p of L) {
      if (p.bottom > y0 - vh * 0.6 && p.top < y1 + vh * 0.6) next.add(p.page);
      const d = cy < p.top ? p.top - cy : cy > p.bottom ? cy - p.bottom : 0;
      if (d < best) { best = d; cp = p.page; }
    }
    setVisible((old) => (old.size === next.size && [...next].every((x) => old.has(x)) ? old : next));
    setCurPage(cp);
  }, []);

  // once the view comes to rest: lets pages re-render at the new zoom / position
  const settleView = useCallback(() => {
    const el = vpRef.current;
    if (!el) return;
    const { s, tx, ty } = view.current;
    setScale(s);
    setRegion({ x0: -tx / s, y0: -ty / s, x1: (el.clientWidth - tx) / s, y1: (el.clientHeight - ty) / s });
  }, []);

  const applyView = useCallback((v: View) => {
    view.current = v;
    if (contentRef.current) contentRef.current.style.transform = `translate(${v.tx}px, ${v.ty}px) scale(${v.s})`;
    if (!rafPending.current) { rafPending.current = true; requestAnimationFrame(updateVisible); }
    clearTimeout(scaleTimer.current);
    scaleTimer.current = window.setTimeout(settleView, 180);
  }, [updateVisible, settleView]);

  const zoomAt = (factor: number, cx: number, cy: number) => {
    const v = view.current;
    const s = Math.min(8, Math.max(0.15, v.s * factor));
    const wx = (cx - v.tx) / v.s, wy = (cy - v.ty) / v.s;
    applyView({ s, tx: cx - wx * s, ty: cy - wy * s });
  };
  const zoomCenter = (f: number) => {
    const el = vpRef.current!;
    zoomAt(f, el.clientWidth / 2, el.clientHeight / 2);
  };
  const fitWidth = () => {
    const el = vpRef.current!;
    const s = Math.min(4, (el.clientWidth - 24) / maxW);
    const v = view.current;
    const cyWorld = (el.clientHeight / 2 - v.ty) / v.s;
    applyView({ s, tx: (el.clientWidth - maxW * s) / 2, ty: el.clientHeight / 2 - cyWorld * s });
  };
  // Fold / unfold a bar. The page keeps its place on screen; if it was fitted to the width, it is fitted to the new width.
  const foldFrom = useRef<DOMRect | null>(null);
  const toggleBar = (key: 'hideTopbar' | 'hideRail') => {
    foldFrom.current = vpRef.current!.getBoundingClientRect();
    setPicker(false);
    setSizePicker(false);
    onSettings({ ...settings, [key]: !settings[key] });
  };
  useLayoutEffect(() => {
    const from = foldFrom.current, el = vpRef.current;
    foldFrom.current = null;
    if (!from || !el) return;
    const to = el.getBoundingClientRect();
    const v = view.current;
    const fitted = Math.abs(v.s * maxW - (from.width - 24)) < 2 && Math.abs(v.tx - 12) < 2;
    if (fitted && to.width !== from.width) {
      const s = (to.width - 24) / maxW;
      applyView({ s, tx: 12, ty: (v.ty / v.s) * s });
    } else applyView({ ...v, tx: v.tx + from.left - to.left, ty: v.ty + from.top - to.top });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.hideTopbar, settings.hideRail]);
  const goToPage = (n: number) => {
    const el = vpRef.current!;
    const p = st.current.layout[n - 1];
    if (!p) return;
    const v = view.current;
    applyView({ ...v, ty: 12 - p.top * v.s, tx: v.tx || (el.clientWidth - maxW * v.s) / 2 });
  };

  // initial view
  useEffect(() => {
    if (!layout.length || !vpRef.current) return;
    const el = vpRef.current;
    const s = Math.min(3, (el.clientWidth - 24) / maxW);
    const start = layout[(initialPage ?? paper.lastPage ?? 1) - 1] ?? layout[0];
    applyView({ s, tx: (el.clientWidth - maxW * s) / 2, ty: 12 - start.top * s });
    setScale(s);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sizes]);

  useEffect(() => {
    requestAnimationFrame(updateVisible);
  }, [layout, updateVisible]);

  useEffect(() => {
    const el = vpRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      updateVisible();
      clearTimeout(scaleTimer.current);
      scaleTimer.current = window.setTimeout(settleView, 180);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateVisible, settleView]);

  /* ---------------- text models ---------------- */
  useEffect(() => {
    if (!pdf) return;
    for (const n of visible) {
      if (models.current.has(n) || pendingModels.current.has(n)) continue;
      pendingModels.current.add(n);
      pdf.getPage(n).then(buildTextModel).then((m) => { models.current.set(n, m); pendingModels.current.delete(n); });
    }
  }, [visible, pdf]);

  /* ---------------- gestures ---------------- */
  useEffect(() => {
    const el = vpRef.current;
    if (!el || !pdf) return;

    type G =
      | { k: 'pan'; sx: number; sy: number; v0: View }
      | { k: 'pinch'; ids: [number, number]; d0: number; m0: { x: number; y: number }; v0: View }
      | { k: 'pen'; id: number; type: string; page: number; pts: [number, number, number][] }
      | { k: 'erase'; id: number; type: string; snap: AnnoDoc; changed: boolean; mode: EraseMode; last: { wx: number; wy: number } | null }
      | { k: 'select'; id: number; type: string; page: number; anchor: number; moved: boolean; sx: number; sy: number }
      | { k: 'shapeNew'; id: number; type: string; page: number; x1: number; y1: number; moved: boolean }
      | { k: 'shapeEdit'; id: number; type: string; page: number; sid: string; part: 'move' | 'p1' | 'p2' | 'c'; sx: number; sy: number; orig: Shape; snap: AnnoDoc }
      | { k: 'tap'; id: number; sx: number; sy: number; v0: View; page: number | null; lx: number; ly: number };

    const pts = new Map<number, { x: number; y: number; type: string }>();
    let g: G | null = null;

    const local = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const toWorld = (x: number, y: number) => {
      const v = view.current;
      return { wx: (x - v.tx) / v.s, wy: (y - v.ty) / v.s };
    };
    const hitSheet = (wx: number, wy: number) => {
      for (const p of st.current.layout) {
        if (wy >= p.top && wy <= p.bottom && wx >= -p.ext.l && wx <= p.w + p.ext.r) return p;
      }
      return null;
    };
    const toPage = (page: number, wx: number, wy: number) => ({ x: wx, y: wy - st.current.layout[page - 1].originY });

    const clearLive = () => {
      livePath.current?.setAttribute('d', '');
    };
    const cancelTool = () => {
      if (!g) return;
      if (g.k === 'pen') clearLive();
      if (g.k === 'select') setSel(null);
      if (g.k === 'shapeNew') setDraft(null);
      if (g.k === 'erase' && g.changed) commit(docRef.current, g.snap);
      g = null;
    };

    const hlAt = (page: number, x: number, y: number) =>
      pageOf(docRef.current, page).highlights.slice().reverse().find((h) => h.rects.some((r) => x >= r.x - 2 && x <= r.x + r.w + 2 && y >= r.y - 2 && y <= r.y + r.h + 2));

    /** One eraser dab at a world point. stroke mode: delete whole strokes/highlights; area mode: cut ink under the circle. */
    const eraseDab = (gg: Extract<G, { k: 'erase' }>, wx: number, wy: number) => {
      const p = hitSheet(wx, wy);
      if (!p) return;
      const { x, y } = toPage(p.page, wx, wy);
      const r = st.current.eraserSize / view.current.s;
      const pa = pageOf(docRef.current, p.page);
      let strokes = pa.strokes;
      let highlights = pa.highlights;
      const shapesIn = pa.shapes ?? [];
      let shapes = shapesIn.filter((s) => !hitShape(s, x, y, r));
      if (shapes.length === shapesIn.length) shapes = shapesIn;
      if (gg.mode === 'area') {
        strokes = eraseArea(pa.strokes, x, y, r);
      } else {
        strokes = pa.strokes.filter((s) => !strokeHits(s, x, y, r));
        if (strokes.length === pa.strokes.length) strokes = pa.strokes;
        const hl = hlAt(p.page, x, y);
        if (hl) highlights = pa.highlights.filter((h) => h !== hl);
      }
      if (strokes !== pa.strokes || highlights !== pa.highlights || shapes !== shapesIn) {
        gg.changed = true;
        setDoc(updatePage(docRef.current, p.page, (q) => ({ ...q, strokes, highlights, shapes })));
      }
    };
    /** Erase along the path since the last event so fast swipes don't skip. */
    const eraseAt = (gg: Extract<G, { k: 'erase' }>, wx: number, wy: number) => {
      const step = Math.max(1, st.current.eraserSize / view.current.s / 2);
      const from = gg.last ?? { wx, wy };
      const n = Math.min(40, Math.ceil(Math.hypot(wx - from.wx, wy - from.wy) / step));
      for (let i = 1; i <= Math.max(1, n); i++) {
        const t = n ? i / n : 1;
        eraseDab(gg, from.wx + (wx - from.wx) * t, from.wy + (wy - from.wy) * t);
      }
      gg.last = { wx, wy };
    };
    const moveCursor = (e: PointerEvent, show: boolean) => {
      const c = cursorRef.current;
      if (!c) return;
      if (!show || e.pointerType === 'touch') { c.style.display = 'none'; return; }
      const { x, y } = local(e);
      const d = st.current.eraserSize * 2;
      c.style.display = 'block';
      c.style.width = c.style.height = d + 'px';
      c.style.transform = `translate(${x - d / 2}px, ${y - d / 2}px)`;
    };
    /** S Pen side button (barrel = "right button") or the eraser end of a stylus. */
    const isPenEraser = (e: PointerEvent) => e.pointerType === 'pen' && (spenButtonHeld() || e.button === 2 || e.button === 5 || (e.buttons & 2) !== 0 || (e.buttons & 32) !== 0);

    const openPopupFor = (page: number, s: number, e: number, hlId: string | null, text?: string) => {
      const m = models.current.get(page);
      const t = text ?? (m ? textForRange(m, s, e) : '');
      const context = m ? contextFor(m, s, e) : t;
      const rects = m ? rectsForRange(m, s, e) : [];
      setPopup({ page, s, e, text: t, context, rects, hlId });
    };

    const down = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('.tnote, .handle, .panel, .no-gesture, .sticky')) return;
      if (openStickyRef.current) {
        // tapping outside folds the open sticky back into its icon (save its text first)
        if (document.activeElement instanceof HTMLElement && document.activeElement.tagName === 'TEXTAREA') document.activeElement.blur();
        setOpenSticky(null);
      }
      // palm rejection: while the stylus is drawing, ignore touches
      if (e.pointerType === 'touch' && g && 'type' in g && g.type === 'pen') return;
      const { x, y } = local(e);
      pts.set(e.pointerId, { x, y, type: e.pointerType });
      try { el.setPointerCapture(e.pointerId); } catch { /* noop */ }

      const touches = [...pts.entries()].filter(([, p]) => p.type === 'touch');
      if (e.pointerType === 'touch' && touches.length >= 2) {
        cancelTool();
        const [a, b] = touches;
        g = {
          k: 'pinch', ids: [a[0], b[0]],
          d0: Math.hypot(a[1].x - b[1].x, a[1].y - b[1].y) || 1,
          m0: { x: (a[1].x + b[1].x) / 2, y: (a[1].y + b[1].y) / 2 },
          v0: { ...view.current },
        };
        return;
      }
      if (g) return;
      if (document.activeElement instanceof HTMLElement && document.activeElement.tagName === 'TEXTAREA') document.activeElement.blur();

      const { tool, settings } = st.current;
      const { wx, wy } = toWorld(x, y);
      const sheet = hitSheet(wx, wy);
      if (isPenEraser(e)) {
        g = { k: 'erase', id: e.pointerId, type: e.pointerType, snap: docRef.current, changed: false, mode: st.current.eraseMode, last: null };
        clearLive();
        eraseAt(g, wx, wy);
        return;
      }
      const fingerPans = e.pointerType === 'touch' && settings.penOnly && tool !== 'select';
      if (e.button === 1 || tool === 'hand' || fingerPans) {
        g = { k: 'pan', sx: x, sy: y, v0: { ...view.current } };
        return;
      }
      const tap = (): G => ({ k: 'tap', id: e.pointerId, sx: x, sy: y, v0: { ...view.current }, page: sheet?.page ?? null, lx: sheet ? wx : 0, ly: sheet ? wy - sheet.originY : 0 });

      if (tool === 'pen') {
        if (!sheet) { g = { k: 'pan', sx: x, sy: y, v0: { ...view.current } }; return; }
        const lp = toPage(sheet.page, wx, wy);
        const pr = 0.5;
        g = { k: 'pen', id: e.pointerId, type: e.pointerType, page: sheet.page, pts: [[lp.x, lp.y, pr]] };
        liveG.current?.setAttribute('transform', `translate(0 ${sheet.originY})`);
        const { penColor, penSize, marker, settings: cfg } = st.current;
        const lpEl = livePath.current;
        if (lpEl) {
          lpEl.setAttribute('fill', 'none');
          lpEl.setAttribute('stroke', cfg.pdfDark ? darkInk(penColor) : penColor);
          lpEl.setAttribute('stroke-opacity', marker ? '0.35' : '1');
          lpEl.setAttribute('stroke-width', String(marker ? penSize * 5 : penSize));
          lpEl.setAttribute('stroke-linecap', 'round');
          lpEl.setAttribute('stroke-linejoin', 'round');
          lpEl.setAttribute('d', strokePath({ points: g.pts })); // ink appears right where the pen lands
        }
        return;
      }
      if (tool === 'shape') {
        if (!sheet) { g = { k: 'pan', sx: x, sy: y, v0: { ...view.current } }; return; }
        const lp = toPage(sheet.page, wx, wy);
        const tol = 8 / view.current.s;
        const shapes = pageOf(docRef.current, sheet.page).shapes ?? [];
        const sel = st.current.selShape;
        // 1) a handle of the selected shape  2) any shape body (topmost first)  3) empty space: draw a new one
        if (sel && sel.page === sheet.page) {
          const cur = shapes.find((s) => s.id === sel.id);
          const h = cur && shapeHandles(cur).find((hh) => Math.hypot(hh.x - lp.x, hh.y - lp.y) < tol * 1.4);
          if (cur && h) {
            g = { k: 'shapeEdit', id: e.pointerId, type: e.pointerType, page: sheet.page, sid: cur.id, part: h.part, sx: lp.x, sy: lp.y, orig: cur, snap: docRef.current };
            return;
          }
        }
        const hit = [...shapes].reverse().find((s) => hitShape(s, lp.x, lp.y, tol));
        if (hit) {
          setSelShape({ page: sheet.page, id: hit.id });
          g = { k: 'shapeEdit', id: e.pointerId, type: e.pointerType, page: sheet.page, sid: hit.id, part: 'move', sx: lp.x, sy: lp.y, orig: hit, snap: docRef.current };
          return;
        }
        setSelShape(null);
        g = { k: 'shapeNew', id: e.pointerId, type: e.pointerType, page: sheet.page, x1: lp.x, y1: lp.y, moved: false };
        return;
      }
      if (tool === 'eraser') {
        g = { k: 'erase', id: e.pointerId, type: e.pointerType, snap: docRef.current, changed: false, mode: st.current.eraseMode, last: null };
        eraseAt(g, wx, wy);
        return;
      }
      if (tool === 'select' && sheet) {
        const m = models.current.get(sheet.page);
        const lp = toPage(sheet.page, wx, wy);
        const onHl = hlAt(sheet.page, lp.x, lp.y);
        if (m && isOnText(m, lp.x, lp.y, 3 / view.current.s + 1) && !onHl) {
          g = { k: 'select', id: e.pointerId, type: e.pointerType, page: sheet.page, anchor: caretAt(m, lp.x, lp.y), moved: false, sx: x, sy: y };
          setPopup(null);
          return;
        }
      }
      g = tap();
    };

    const move = (e: PointerEvent) => {
      moveCursor(e, st.current.tool === 'eraser' || isPenEraser(e) || g?.k === 'erase');
      const p = pts.get(e.pointerId);
      if (!p || !g) return;
      const { x, y } = local(e);
      p.x = x; p.y = y;

      switch (g.k) {
        case 'pinch': {
          const a = pts.get(g.ids[0]), b = pts.get(g.ids[1]);
          if (!a || !b) return;
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          const s = Math.min(8, Math.max(0.15, g.v0.s * (d / g.d0)));
          const wx = (g.m0.x - g.v0.tx) / g.v0.s, wy = (g.m0.y - g.v0.ty) / g.v0.s;
          applyView({ s, tx: m.x - wx * s, ty: m.y - wy * s });
          return;
        }
        case 'tap': {
          if (Math.hypot(x - g.sx, y - g.sy) > 8) g = { k: 'pan', sx: g.sx, sy: g.sy, v0: g.v0 };
          else return;
        }
        // falls through
        case 'pan': {
          const gp = g as Extract<G, { k: 'pan' }>;
          applyView({ s: gp.v0.s, tx: gp.v0.tx + x - gp.sx, ty: gp.v0.ty + y - gp.sy });
          return;
        }
        case 'pen': {
          if (e.pointerId !== g.id) return;
          if (isPenEraser(e)) {
            clearLive();
            g = { k: 'erase', id: g.id, type: g.type, snap: docRef.current, changed: false, mode: st.current.eraseMode, last: null };
            const { wx, wy } = toWorld(x, y);
            eraseAt(g, wx, wy);
            return;
          }
          const evs = (e.getCoalescedEvents?.() ?? []).length ? e.getCoalescedEvents() : [e];
          const r = el.getBoundingClientRect();
          const page = g.page;
          const pagePt = (ev: { clientX: number; clientY: number }) => {
            const { wx, wy } = toWorld(ev.clientX - r.left, ev.clientY - r.top);
            return toPage(page, wx, wy);
          };
          // drop sub-pixel jitter (keeps small handwriting crisp) but never skip real movement
          const minD = 0.35 / view.current.s;
          for (const ev of evs) {
            const lp = pagePt(ev);
            const last = g.pts[g.pts.length - 1];
            if (Math.hypot(lp.x - last[0], lp.y - last[1]) < minD) continue;
            g.pts.push([lp.x, lp.y, 0.5]);
          }
          // predicted points shorten the visible gap between pen tip and ink (live only, never saved)
          const pred = (e.getPredictedEvents?.() ?? []).slice(0, 2).map((ev) => { const p = pagePt(ev); return [p.x, p.y, 0.5] as [number, number, number]; });
          livePath.current?.setAttribute('d', strokePath({ points: pred.length ? [...g.pts, ...pred] : g.pts }));
          return;
        }
        case 'shapeNew': {
          if (e.pointerId !== g.id) return;
          const { wx, wy } = toWorld(x, y);
          const lp = toPage(g.page, wx, wy);
          if (Math.hypot(lp.x - g.x1, lp.y - g.y1) * view.current.s > 3) g.moved = true;
          if (!g.moved) return;
          const { shapeKind: kind, penColor, shapeWidth, shapeFill } = st.current;
          const end = e.shiftKey ? constrain(kind, g.x1, g.y1, lp.x, lp.y) : { x2: lp.x, y2: lp.y };
          const base = { x1: g.x1, y1: g.y1, ...end };
          setDraft({ id: 'draft', page: g.page, kind, ...base, ...(kind === 'curve' ? defaultControl(base.x1, base.y1, base.x2, base.y2) : {}), color: penColor, width: shapeWidth, fill: shapeFill });
          return;
        }
        case 'shapeEdit': {
          if (e.pointerId !== g.id) return;
          const { wx, wy } = toWorld(x, y);
          const lp = toPage(g.page, wx, wy);
          const dx = lp.x - g.sx, dy = lp.y - g.sy;
          const o = g.orig;
          let n: Shape;
          if (g.part === 'move') n = { ...o, x1: o.x1 + dx, y1: o.y1 + dy, x2: o.x2 + dx, y2: o.y2 + dy, ...(o.cx != null ? { cx: o.cx + dx, cy: (o.cy ?? 0) + dy } : {}) };
          else if (g.part === 'c') n = { ...o, ...controlFromMid(o, lp.x, lp.y) };
          else {
            n = g.part === 'p1' ? { ...o, x1: lp.x, y1: lp.y } : { ...o, x2: lp.x, y2: lp.y };
            if (o.kind === 'curve' && o.cx != null) {
              // keep the bend relative to the ends
              const m0 = { x: (o.x1 + o.x2) / 2, y: (o.y1 + o.y2) / 2 }, m1 = { x: (n.x1 + n.x2) / 2, y: (n.y1 + n.y2) / 2 };
              n = { ...n, cx: o.cx + m1.x - m0.x, cy: (o.cy ?? 0) + m1.y - m0.y };
            }
          }
          const sid = g.sid;
          setDoc(updatePage(docRef.current, g.page, (q) => ({ ...q, shapes: (q.shapes ?? []).map((s) => (s.id === sid ? n : s)) })));
          return;
        }
        case 'erase': {
          const { wx, wy } = toWorld(x, y);
          eraseAt(g, wx, wy);
          return;
        }
        case 'select': {
          if (e.pointerId !== g.id) return;
          if (Math.hypot(x - g.sx, y - g.sy) > 4) g.moved = true;
          if (!g.moved) return;
          const m = models.current.get(g.page);
          if (!m) return;
          const { wx, wy } = toWorld(x, y);
          const lp = toPage(g.page, wx, wy);
          const c = caretAt(m, lp.x, lp.y);
          const [s, en] = snapWords(m, Math.min(c, g.anchor), Math.max(c, g.anchor));
          setSel(s < en ? { page: g.page, s, e: en, rects: rectsForRange(m, s, en) } : null);
          return;
        }
      }
    };

    const up = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      const cancelled = e.type === 'pointercancel';
      if (!g) return;
      const cur = g;

      if (cur.k === 'pinch') {
        if (cur.ids.includes(e.pointerId)) {
          g = null;
          // continue panning with the remaining finger
          const rest = [...pts.values()].find((p) => p.type === 'touch');
          if (rest) g = { k: 'pan', sx: rest.x, sy: rest.y, v0: { ...view.current } };
        }
        return;
      }
      if (cur.k === 'pan') { if (pts.size === 0) g = null; return; }
      if ('id' in cur && cur.id !== e.pointerId) return;
      g = null;

      if (cur.k === 'pen') {
        clearLive();
        if (cancelled && cur.pts.length < 3) return;
        const { penColor, penSize, marker } = st.current;
        const L = st.current.layout[cur.page - 1];
        const xs = cur.pts.map((p) => p[0]), ys = cur.pts.map((p) => p[1]);
        const size = marker ? penSize * 5 : penSize;
        const bb = { x0: Math.min(...xs) - size, y0: Math.min(...ys) - size, x1: Math.max(...xs) + size, y1: Math.max(...ys) + size };
        commit(updatePage(docRef.current, cur.page, (q) => ({
          ...q,
          ext: fitExt(q.ext, L.w, L.h, bb),
          strokes: [...q.strokes, { id: uid(), points: cur.pts, color: penColor, size, opacity: marker ? 0.35 : 1 }],
        })));
        return;
      }
      if (cur.k === 'shapeNew') {
        const d = draftRef.current;
        setDraft(null);
        if (!cur.moved || !d || cancelled) return;
        const { page, ...rest } = d;
        const shape: Shape = { ...rest, id: uid() };
        const L = st.current.layout[page - 1];
        commit(updatePage(docRef.current, page, (q) => ({ ...q, ext: fitExt(q.ext, L.w, L.h, shapeBBox(shape)), shapes: [...(q.shapes ?? []), shape] })));
        setSelShape({ page, id: shape.id });
        return;
      }
      if (cur.k === 'shapeEdit') {
        if (docRef.current !== cur.snap) {
          const L = st.current.layout[cur.page - 1];
          const fitted = updatePage(docRef.current, cur.page, (q) => ({ ...q, ext: contentExt(q, q.ext, L.w, L.h) }));
          commit(fitted, cur.snap);
        }
        return;
      }
      if (cur.k === 'erase') {
        if (cur.changed) commit(docRef.current, cur.snap);
        return;
      }
      if (cur.k === 'select') {
        const m = models.current.get(cur.page);
        if (!m) return;
        let s: number, en: number;
        if (!cur.moved) [s, en] = snapWords(m, cur.anchor, cur.anchor);
        else if (sel_ref.current && sel_ref.current.page === cur.page) ({ s, e: en } = sel_ref.current);
        else return;
        if (s >= en) { setSel(null); return; }
        setSel({ page: cur.page, s, e: en, rects: rectsForRange(m, s, en) });
        openPopupFor(cur.page, s, en, null);
        return;
      }
      if (cur.k === 'tap' && !cancelled) {
        const { tool } = st.current;
        if (tool === 'sticky' && cur.page) {
          const n = { id: uid(), x: cur.lx - 15 / view.current.s, y: cur.ly - 15 / view.current.s, w: 260, h: 220, text: '', color: STICKY_COLORS[0] };
          const L = st.current.layout[cur.page - 1];
          commit(updatePage(docRef.current, cur.page, (q) => ({ ...q, ext: fitExt(q.ext, L.w, L.h, { x0: n.x, y0: n.y, x1: n.x + 30, y1: n.y + 30 }), stickies: [...(q.stickies ?? []), n] })));
          setOpenSticky(n.id);
          return;
        }
        if (tool === 'text' && cur.page) {
          const n: TextNote = { id: uid(), x: cur.lx, y: cur.ly - 8, w: 180, text: '', size: 12, color: st.current.penColor };
          const L = st.current.layout[cur.page - 1];
          commit(updatePage(docRef.current, cur.page, (q) => ({ ...q, ext: fitExt(q.ext, L.w, L.h, { x0: n.x, y0: n.y - 16, x1: n.x + n.w, y1: n.y + 30 }), texts: [...q.texts, n] })));
          setFocusNote(n.id);
          return;
        }
        if (tool === 'select' && cur.page) {
          const hl = hlAt(cur.page, cur.lx, cur.ly);
          if (hl) {
            setSel(null);
            openPopupFor(cur.page, hl.start, hl.end, hl.id, hl.text);
            return;
          }
        }
        setSel(null);
        setPopup(null);
      }
    };

    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const { x, y } = { x: e.clientX - el.getBoundingClientRect().left, y: e.clientY - el.getBoundingClientRect().top };
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), x, y);
      else {
        const v = view.current;
        applyView({ ...v, tx: v.tx - (e.shiftKey ? e.deltaY : e.deltaX), ty: v.ty - (e.shiftKey ? 0 : e.deltaY) });
      }
    };

    const noMenu = (e: Event) => e.preventDefault(); // S Pen side button arrives as a right click on Windows
    const leave = () => { if (cursorRef.current) cursorRef.current.style.display = 'none'; };
    // the viewport is moved only by our transform; undo any browser scroll (e.g. focusing a note textarea)
    const unscroll = () => { if (el.scrollTop || el.scrollLeft) { el.scrollTop = 0; el.scrollLeft = 0; } };
    el.addEventListener('scroll', unscroll);
    el.addEventListener('contextmenu', noMenu);
    el.addEventListener('pointerleave', leave);
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('scroll', unscroll);
      el.removeEventListener('contextmenu', noMenu);
      el.removeEventListener('pointerleave', leave);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('wheel', wheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdf, applyView]);

  const sel_ref = useRef<Sel | null>(null);
  sel_ref.current = sel;

  // keyboard
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'TEXTAREA' || (e.target as HTMLElement).tagName === 'INPUT') return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if (e.key === 'Escape') { setPopup(null); setSel(null); }
      else if (!mod && e.key === 'h') setTool('hand');
      else if (!mod && e.key === 'v') setTool('select');
      else if (!mod && e.key === 'p') setTool('pen');
      else if (!mod && e.key === 'e') setTool('eraser');
      else if (!mod && e.key === 't') setTool('text');
      else if (!mod && e.key === 'n') setTool('sticky');
      else if (!mod && e.key === 's') setTool('shape');
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selShape) { e.preventDefault(); deleteSelShape(); }
      else if (!mod && e.key === 'd') onSettings({ ...settings, pdfDark: !settings.pdfDark });
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  /* ---------------- sheet api (stable) ---------------- */
  const snap = useRef<AnnoDoc | null>(null);
  const api = useMemo<SheetApi>(() => ({
    resizeStart() { snap.current = docRef.current; },
    resizeLive(page, ext) {
      // never shrink the canvas past what is written on it
      const L = st.current.layout[page - 1];
      setDoc(updatePage(docRef.current, page, (q) => ({ ...q, ext: contentExt(q, ext, L.w, L.h) })));
    },
    resizeEnd() { if (snap.current && snap.current !== docRef.current) commit(docRef.current, snap.current); snap.current = null; },
    noteLive(page, note) {
      snap.current ??= docRef.current;
      setDoc(updatePage(docRef.current, page, (q) => ({ ...q, texts: q.texts.map((t) => (t.id === note.id ? note : t)) })));
    },
    noteGestureEnd(page) {
      const L = st.current.layout[page - 1];
      if (snap.current) {
        const s0 = snap.current;
        snap.current = null;
        const fitted = updatePage(docRef.current, page, (q) => {
          let ext = q.ext;
          for (const t of q.texts) ext = fitExt(ext, L.w, L.h, { x0: t.x, y0: t.y - 16, x1: t.x + t.w, y1: t.y + 30 });
          return { ...q, ext };
        });
        commit(fitted, s0);
      }
    },
    stickyLive(page, s) {
      snap.current ??= docRef.current;
      setDoc(updatePage(docRef.current, page, (q) => ({ ...q, stickies: (q.stickies ?? []).map((t) => (t.id === s.id ? s : t)) })));
    },
    stickyEnd() {
      if (snap.current) { const s0 = snap.current; snap.current = null; commit(docRef.current, s0); }
    },
    stickyCommit(page, s, remove) {
      commit(updatePage(docRef.current, page, (q) => ({
        ...q,
        stickies: remove ? (q.stickies ?? []).filter((t) => t.id !== s.id) : (q.stickies ?? []).map((t) => (t.id === s.id ? s : t)),
      })));
    },
    stickyOpen(id) { setOpenSticky(id); },
    noteCommit(page, note, remove) {
      setFocusNote(null);
      commit(updatePage(docRef.current, page, (q) => ({
        ...q,
        texts: remove ? q.texts.filter((t) => t.id !== note.id) : q.texts.map((t) => (t.id === note.id ? note : t)),
      })));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), []);

  /* ---------------- popup actions ---------------- */
  const activeHl = popup?.hlId ? pageOf(doc, popup.page).highlights.find((h) => h.id === popup.hlId) ?? null : null;

  const onColor = (c: string) => {
    if (!popup) return;
    setHlColor(c);
    if (activeHl) {
      commit(updatePage(docRef.current, popup.page, (q) => ({ ...q, highlights: q.highlights.map((h) => (h.id === activeHl.id ? { ...h, color: c } : h)) })));
      return;
    }
    if (!popup.rects.length) return;
    const id = uid();
    commit(updatePage(docRef.current, popup.page, (q) => ({
      ...q,
      highlights: [...q.highlights, { id, rects: popup.rects, text: popup.text, color: c, style: hlStyle, start: popup.s, end: popup.e, createdAt: Date.now() }],
    })));
    setSel(null);
    setPopup({ ...popup, hlId: id });
  };
  const onStyle = (s: HlStyle) => {
    setHlStyle(s);
    if (activeHl && popup) commit(updatePage(docRef.current, popup.page, (q) => ({ ...q, highlights: q.highlights.map((h) => (h.id === activeHl.id ? { ...h, style: s } : h)) })));
  };
  const onDeleteHl = () => {
    if (!activeHl || !popup) return;
    commit(updatePage(docRef.current, popup.page, (q) => ({ ...q, highlights: q.highlights.filter((h) => h.id !== activeHl.id) })));
    setPopup(null);
  };

  /* ---------------- render ---------------- */
  const tools: [Tool, string, string, string][] = [
    ['select', '⌶', '선택', '텍스트 선택 · 색칠 · 사전 (V)'],
    ['hand', '✋', '이동', '이동 (H)'],
    ['pen', '✎', '펜', '펜 (P)'],
    ['eraser', '🧽', '지우개', '지우개 (E) · S펜 측면 버튼을 누른 채 그어도 지워져요'],
    ['text', 'T', '글상자', '텍스트 메모 (T)'],
    ['sticky', '🗒', '쪽지', '쪽지 붙이기 (N)'],
    ['shape', '⬠', '도형', '도형 (S) · Shift: 정사각형/정원/45°'],
  ];
  const custom = settings.customColors ?? [];
  const customSizes = settings.customPenSizes ?? [];
  const pickSize = (s: number) => { setPenSize(s); onSettings({ ...settings, penSize: s }); };
  const pickTarget = tool === 'select' ? hlColor : penColor;
  /** Apply a style change to the selected shape (if any). */
  const applySel = (patch: Partial<Shape>) => {
    if (!selShape) return;
    commit(updatePage(docRef.current, selShape.page, (q) => ({ ...q, shapes: (q.shapes ?? []).map((s) => (s.id === selShape.id ? { ...s, ...patch } : s)) })));
  };
  const deleteSelShape = () => {
    if (!selShape) return;
    commit(updatePage(docRef.current, selShape.page, (q) => ({ ...q, shapes: (q.shapes ?? []).filter((s) => s.id !== selShape.id) })));
    setSelShape(null);
  };
  const pickPen = (c: string) => { setPenColor(c); if (tool === 'shape') applySel({ color: c }); };
  const setPickTarget = (c: string) => (tool === 'select' ? setHlColor(c) : pickPen(c));

  return (
    <div className={'reader' + (settings.pdfDark ? ' dark' : '')}>
      {settings.hideTopbar ? (
        <button className="fold bar-tab top no-gesture" title="상단바 펼치기" aria-label="상단바 펼치기" onClick={() => toggleBar('hideTopbar')}><Chevron dir="down" /></button>
      ) : (
      <header className="topbar no-gesture">
        <button className="ghost" onClick={onBack}>‹ 목록</button>
        <div className="title" title={paper.title}>{paper.title}</div>
        <div className="spacer" />
        <button className="ghost" disabled={!undoS.current.length} onClick={undo} title="실행 취소">↶</button>
        <button className="ghost" disabled={!redoS.current.length} onClick={redo} title="다시 실행">↷</button>
        <span className="pageinfo">
          <input
            type="number" min={1} max={sizes.length} value={curPage}
            onChange={(e) => { const n = Number(e.target.value); if (n >= 1 && n <= sizes.length) goToPage(n); }}
          /> / {sizes.length}
        </span>
        <button className="ghost" onClick={() => zoomCenter(1 / 1.2)}>−</button>
        <button className="ghost zoomlabel" onClick={fitWidth} title="폭 맞춤">{Math.round(scale * 100)}%</button>
        <button className="ghost" onClick={() => zoomCenter(1.2)}>+</button>
        <button
          className={'ghost darkbtn' + (settings.pdfDark ? ' on' : '')}
          title={settings.pdfDark ? 'PDF 다크 모드 끄기 (D)' : 'PDF 다크 모드 켜기 (D)'}
          onClick={() => onSettings({ ...settings, pdfDark: !settings.pdfDark })}
        >{settings.pdfDark ? '☀' : '🌙'}</button>
        <button className="ghost fold" title="상단바 접기" aria-label="상단바 접기" onClick={() => toggleBar('hideTopbar')}><Chevron dir="up" /></button>
      </header>
      )}

      {settings.hideRail ? (
        <button className="fold bar-tab rail no-gesture" title="도구함 펼치기" aria-label="도구함 펼치기" onClick={() => toggleBar('hideRail')}><Chevron dir="right" /></button>
      ) : (
      <div className="toolrail no-gesture">
        <button className="fold" title="도구함 접기" aria-label="도구함 접기" onClick={() => toggleBar('hideRail')}><Chevron dir="left" /></button>
        {tools.map(([k, icon, name, label]) => (
          <button key={k} className={'tool labeled' + (tool === k ? ' on' : '')} title={label} onClick={() => { setTool(k); setSel(null); setPicker(false); if (k !== 'select') setPopup(null); }}>
            <span>{icon}</span>
            <small>{name}</small>
          </button>
        ))}
        <div className="rail-sep" />
        {tool === 'shape' && (
          <>
            <div className="shape-grid">
              {SHAPE_KINDS.map(([k, icon, label]) => (
                <button key={k} className={'shape-btn' + (shapeKind === k ? ' on' : '')} title={label} onClick={() => setShapeKind(k)}>{icon}</button>
              ))}
            </div>
            <div className="rail-sep" />
          </>
        )}
        {(tool === 'pen' || tool === 'text' || tool === 'shape') && (
          <>
            {[...PEN_COLORS, ...custom.filter((c) => !PEN_COLORS.includes(c))].map((c) => (
              <button key={c} className={'dot' + (penColor === c ? ' on' : '')} style={{ background: c }} onClick={() => pickPen(c)} />
            ))}
            {![...PEN_COLORS, ...custom].includes(penColor) && <button className="dot on" style={{ background: penColor }} />}
            <button className={'dot more' + (picker ? ' on' : '')} title="색상 팔레트" onClick={() => setPicker(!picker)}>＋</button>
            {tool === 'pen' && (
              <>
                <div className="rail-sep" />
                {[...PEN_SIZES, ...customSizes.filter((s) => !PEN_SIZES.includes(s))].map((s) => (
                  <button key={s} className={'size' + (penSize === s ? ' on' : '')} title={`굵기 ${s}`} onClick={() => pickSize(s)}>
                    <i style={{ width: Math.min(26, s * 2.5), height: Math.min(26, s * 2.5) }} />
                  </button>
                ))}
                {![...PEN_SIZES, ...customSizes].includes(penSize) && (
                  <button className="size on" title={`굵기 ${penSize}`}>
                    <i style={{ width: Math.min(26, penSize * 2.5), height: Math.min(26, penSize * 2.5) }} />
                  </button>
                )}
                <button className={'size more' + (sizePicker ? ' on' : '')} title="펜 굵기 직접 조정" onClick={() => setSizePicker(!sizePicker)}>⇕</button>
                <button className={'tool small' + (marker ? ' on' : '')} title="반투명 마커" onClick={() => setMarker(!marker)}>▮</button>
              </>
            )}
            {tool === 'shape' && (
              <>
                <div className="rail-sep" />
                {[1, 2, 4].map((w) => (
                  <button key={w} className={'size' + (shapeWidth === w ? ' on' : '')} title={`선 두께 ${w}`} onClick={() => { setShapeWidth(w); applySel({ width: w }); }}>
                    <i style={{ width: 22, height: w * 1.5, borderRadius: 2 }} />
                  </button>
                ))}
                {([['none', '◻', '채우기 없음'], ['soft', '◪', '반투명 채우기'], ['solid', '◼', '꽉 채우기']] as const).map(([f, icon, label]) => (
                  <button key={f} className={'tool small' + (shapeFill === f ? ' on' : '')} title={label} onClick={() => { setShapeFill(f); applySel({ fill: f }); }}>{icon}</button>
                ))}
                {selShape && <button className="tool small" title="선택한 도형 삭제 (Delete)" onClick={deleteSelShape}>🗑</button>}
              </>
            )}
          </>
        )}
        {tool === 'eraser' && (
          <>
            <button className={'tool small labeled' + (eraseMode === 'stroke' ? ' on' : '')} title="선 지우기: 닿은 선을 통째로 지움" onClick={() => setEraseMode('stroke')}>
              <span>〰</span><small>선</small>
            </button>
            <button className={'tool small labeled' + (eraseMode === 'area' ? ' on' : '')} title="영역 지우기: 지우개가 지나간 부분만 지움" onClick={() => setEraseMode('area')}>
              <span>◌</span><small>영역</small>
            </button>
            <div className="rail-sep" />
            {ERASER_SIZES.map((sz) => (
              <button key={sz} className={'size' + (eraserSize === sz ? ' on' : '')} title={`지우개 크기 ${sz}`} onClick={() => setEraserSize(sz)}>
                <i style={{ width: sz * 0.9, height: sz * 0.9, background: 'transparent', border: '2px solid #e5e7eb' }} />
              </button>
            ))}
          </>
        )}
        {tool === 'select' && (
          <>
            {[...HL_COLORS.slice(0, 4), ...custom].map((c) => (
              <button key={c} className={'dot' + (hlColor === c ? ' on' : '')} style={{ background: c }} onClick={() => setHlColor(c)} title="형광펜 색" />
            ))}
            {![...HL_COLORS.slice(0, 4), ...custom].includes(hlColor) && <button className="dot on" style={{ background: hlColor }} />}
            <button className={'dot more' + (picker ? ' on' : '')} title="색상 팔레트" onClick={() => setPicker(!picker)}>＋</button>
            <div className="rail-sep" />
            {([['highlight', '▆'], ['underline', 'U̲'], ['strike', 'S̶']] as const).map(([k, icon]) => (
              <button key={k} className={'tool small' + (hlStyle === k ? ' on' : '')} title={{ highlight: '형광펜', underline: '밑줄', strike: '취소선' }[k]} onClick={() => setHlStyle(k)}>{icon}</button>
            ))}
          </>
        )}
        <div className="spacer" />
        <button
          className={'tool small' + (settings.penOnly ? ' on' : '')}
          title="펜 전용 모드: 손가락은 이동만, 필기는 S펜으로"
          onClick={() => onSettings({ ...settings, penOnly: !settings.penOnly })}
        >🖊</button>
      </div>
      )}

      <div ref={vpRef} className={`viewport tool-${tool}${settings.pdfDark ? ' pdf-dark' : ''}`}>
        {error && <div className="center-msg">{error}</div>}
        {!pdf && !error && <div className="center-msg">불러오는 중…</div>}
        <div ref={cursorRef} className="eraser-cursor" />
        <div ref={contentRef} className="content">
          {pdf && layout.map((L) => (
            <PageSheet
              key={L.page}
              pdf={pdf}
              page={L.page}
              w={L.w}
              h={L.h}
              originY={L.originY}
              anno={pageOf(doc, L.page)}
              visible={visible.has(L.page)}
              renderScale={Math.pow(2, Math.ceil(Math.log2(scale) * 2) / 2)}
              scale={scale}
              region={visible.has(L.page) && needsDetail(L.w, L.h, scale) ? region : null}
              selRects={sel?.page === L.page ? sel.rects : popup && !popup.hlId && popup.page === L.page ? popup.rects : null}
              activeHl={popup?.page === L.page ? popup.hlId : null}
              focusNote={focusNote}
              openSticky={openSticky}
              selShape={selShape?.page === L.page ? selShape.id : null}
              api={api}
            />
          ))}
          <svg className="live" width="1" height="1">
            <g ref={liveG}><path ref={livePath} /></g>
            {draft && layout[draft.page - 1] && (
              <g transform={`translate(0 ${layout[draft.page - 1].originY})`}><ShapeView s={settings.pdfDark ? { ...draft, color: darkInk(draft.color) } : draft} /></g>
            )}
          </svg>
        </div>
      </div>

      {sizePicker && tool === 'pen' && (
        <SizePicker
          value={penSize}
          custom={customSizes}
          onPick={setPenSize}
          onDone={(s, list) => { setPenSize(s); onSettings({ ...settings, penSize: s, customPenSizes: list }); setSizePicker(false); }}
        />
      )}
      {picker && (tool === 'pen' || tool === 'text' || tool === 'select' || tool === 'shape') && (
        <ColorPicker
          value={pickTarget}
          custom={custom}
          onPick={setPickTarget}
          onCustom={(list) => onSettings({ ...settings, customColors: list })}
          onClose={() => setPicker(false)}
        />
      )}
      {popup && (
        <LookupPanel
          colors={[...HL_COLORS, ...custom.filter((c) => !HL_COLORS.includes(c))]}
          key={popup.page + ':' + popup.s + ':' + popup.e}
          text={popup.text}
          context={popup.context}
          page={popup.page}
          paper={paper}
          highlight={activeHl}
          hlStyle={hlStyle}
          onColor={onColor}
          onStyle={onStyle}
          onDelete={onDeleteHl}
          onClose={() => { setPopup(null); setSel(null); }}
        />
      )}
    </div>
  );
}
