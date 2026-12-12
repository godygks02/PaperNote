import { useEffect, useRef, useState } from 'react';
import { uid, type Extents, type Stroke, type StickyNote } from '../types';
import { inkAttrs, strokePath, spenButtonHeld } from './ink';
import { strokeHits } from './erase';

const INK_COLORS = ['#111827', '#dc2626', '#2563eb'];
const HEAD = 30;

export const STICKY_COLORS = ['#fef08a', '#fbcfe8', '#bbf7d0', '#bfdbfe', '#e9d5ff', '#fed7aa'];
const ICON = 30; // on-screen px

export interface StickyApi {
  stickyLive(page: number, s: StickyNote): void;
  stickyEnd(): void;
  stickyCommit(page: number, s: StickyNote, remove?: boolean): void;
  stickyOpen(id: string | null): void;
}

/** Drag the pointer on `el`; reports screen-px deltas. Returns whether it moved past the tap slop. */
function track(e: React.PointerEvent, onMove: (dx: number, dy: number) => void, onEnd: (moved: boolean) => void) {
  e.stopPropagation();
  e.preventDefault();
  const el = e.currentTarget as HTMLElement;
  el.setPointerCapture(e.pointerId);
  const sx = e.clientX, sy = e.clientY;
  let moved = false;
  const move = (ev: PointerEvent) => {
    const dx = ev.clientX - sx, dy = ev.clientY - sy;
    if (!moved && Math.hypot(dx, dy) > 5) moved = true;
    if (moved) onMove(dx, dy);
  };
  const up = () => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    onEnd(moved);
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
}

/**
 * Post-it: a small icon anchored to the page. Tap opens a paper you can write on,
 * resize from the corner, and recolor; tapping outside folds it back into the icon.
 * Icon and paper keep a constant on-screen size regardless of zoom.
 */
export function Sticky({ s, ext, page, scale, open, api }: { s: StickyNote; ext: Extents; page: number; scale: number; open: boolean; api: StickyApi }) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const live = useRef<SVGPathElement>(null);
  const [mode, setMode] = useState<'text' | 'pen' | 'erase'>('text');
  const [inkColor, setInkColor] = useState(INK_COLORS[0]);
  const k = 1 / scale;
  const bodyH = Math.max(40, s.h - HEAD);
  const ink = s.ink ?? [];
  const cur = () => ({ ...s, text: ta.current?.value ?? s.text });

  /** Handwriting on the paper. Pen/eraser modes, plus the S Pen side button always erases. */
  const onInkDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (mode === 'text' && e.pointerType !== 'pen') return;
    e.stopPropagation();
    e.preventDefault();
    const el = svg.current!;
    el.setPointerCapture(e.pointerId);
    const toLocal = (ev: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      return [((ev.clientX - r.left) / r.width) * s.w, ((ev.clientY - r.top) / r.height) * bodyH] as const;
    };
    const erasing = mode === 'erase' || (e.pointerType === 'pen' && (spenButtonHeld() || (e.buttons & 2) !== 0 || (e.buttons & 32) !== 0));
    let strokes = ink;
    const pts: [number, number, number][] = [];
    const addPoint = (ev: PointerEvent | React.PointerEvent) => {
      const [x, y] = toLocal(ev);
      if (erasing) {
        const next = strokes.filter((st) => !strokeHits(st, x, y, 8));
        if (next.length !== strokes.length) { strokes = next; api.stickyLive(page, { ...cur(), ink: strokes }); }
      } else {
        pts.push([x, y, 0.5]);
        live.current?.setAttribute('d', strokePath({ points: pts }));
      }
    };
    addPoint(e);
    const move = (ev: PointerEvent) => {
      const evs = ev.getCoalescedEvents?.().length ? ev.getCoalescedEvents() : [ev];
      evs.forEach(addPoint);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      live.current?.setAttribute('d', '');
      if (erasing) { api.stickyEnd(); return; }
      if (pts.length) {
        const st: Stroke = { id: uid(), points: pts, color: inkColor, size: 2.4, opacity: 1 };
        api.stickyCommit(page, { ...cur(), ink: [...ink, st] });
      }
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const left = ext.l + s.x, top = ext.t + s.y;

  useEffect(() => {
    if (open && ta.current && !s.text) ta.current.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (ta.current && document.activeElement !== ta.current && ta.current.value !== s.text) ta.current.value = s.text;
  }, [s.text]);

  const saveText = () => {
    const text = ta.current?.value ?? s.text;
    if (text !== s.text) api.stickyCommit(page, { ...s, text });
  };

  const onIconDown = (e: React.PointerEvent) =>
    track(e,
      (dx, dy) => api.stickyLive(page, { ...cur(), x: s.x + dx * k, y: s.y + dy * k }),
      (moved) => { if (moved) api.stickyEnd(); else api.stickyOpen(open ? null : s.id); });

  const onResizeDown = (e: React.PointerEvent) =>
    track(e,
      (dx, dy) => api.stickyLive(page, { ...s, text: ta.current?.value ?? s.text, w: Math.max(160, s.w + dx), h: Math.max(120, s.h + dy) }),
      (moved) => { if (moved) api.stickyEnd(); });

  const onHeadDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    track(e,
      (dx, dy) => api.stickyLive(page, { ...s, text: ta.current?.value ?? s.text, x: s.x + dx * k, y: s.y + dy * k }),
      (moved) => { if (moved) api.stickyEnd(); });
  };

  return (
    <div className="sticky" style={{ left, top }}>
      <div
        className={'sticky-icon' + (open ? ' open' : '')}
        style={{ width: ICON * k, height: ICON * k, background: s.color, borderRadius: 4 * k }}
        onPointerDown={onIconDown}
        title={s.text ? s.text.slice(0, 80) : '쪽지'}
      >
        <i style={{ borderWidth: `0 ${9 * k}px ${9 * k}px 0` }} />
        <span style={{ fontSize: 13 * k }}>{s.text || ink.length ? '≡' : '+'}</span>
      </div>
      {open && (
        <div
          className="sticky-paper"
          style={{ left: (ICON + 6) * k, top: 0, width: s.w * k, height: s.h * k, background: s.color, fontSize: 14 * k, borderRadius: 6 * k }}
        >
          <div className="sticky-head" style={{ height: 30 * k, padding: `0 ${6 * k}px`, gap: 5 * k }} onPointerDown={onHeadDown}>
            {STICKY_COLORS.map((c) => (
              <button
                key={c}
                className={'sticky-dot' + (c === s.color ? ' on' : '')}
                style={{ background: c, width: 16 * k, height: 16 * k }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => api.stickyCommit(page, { ...s, text: ta.current?.value ?? s.text, color: c })}
                aria-label="종이 색"
              />
            ))}
            <div className="spacer" />
            {([['text', 'T', '글쓰기'], ['pen', '✎', '그리기'], ['erase', '🧽', '그림 지우기']] as const).map(([m, icon, label]) => (
              <button
                key={m}
                className={'sticky-btn' + (mode === m ? ' on' : '')}
                style={{ fontSize: 13 * k, width: 24 * k, height: 24 * k }}
                title={label}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => { setMode(m); if (m === 'text') setTimeout(() => ta.current?.focus({ preventScroll: true })); }}
              >{icon}</button>
            ))}
            {mode === 'pen' && INK_COLORS.map((c) => (
              <button
                key={c}
                className={'sticky-dot' + (inkColor === c ? ' on' : '')}
                style={{ background: c, width: 12 * k, height: 12 * k }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setInkColor(c)}
                aria-label="펜 색"
              />
            ))}
            <button
              className="sticky-btn"
              style={{ fontSize: 13 * k, width: 24 * k, height: 24 * k }}
              title="쪽지 삭제"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => { api.stickyOpen(null); api.stickyCommit(page, s, true); }}
            >🗑</button>
            <button
              className="sticky-btn"
              style={{ fontSize: 14 * k, width: 24 * k, height: 24 * k }}
              title="접기"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => { saveText(); api.stickyOpen(null); }}
            >✕</button>
          </div>
          <div className="sticky-body">
            <textarea
              ref={ta}
              defaultValue={s.text}
              placeholder={mode === 'text' ? '메모를 적으세요… (✎로 바꾸면 그릴 수 있어요)' : ''}
              style={{ padding: `${4 * k}px ${10 * k}px` }}
              onBlur={saveText}
              onPointerDown={(e) => e.stopPropagation()}
            />
            <svg
              ref={svg}
              className={'sticky-ink' + (mode !== 'text' ? ' active' : '') + (mode === 'erase' ? ' erase' : '')}
              viewBox={`0 0 ${s.w} ${bodyH}`}
              preserveAspectRatio="none"
              onPointerDown={onInkDown}
            >
              {ink.map((st) => <path key={st.id} d={strokePath(st)} {...inkAttrs(st.color, st.size)} />)}
              <path ref={live} {...inkAttrs(inkColor, 2.4)} />
            </svg>
          </div>
          <div className="sticky-grip" style={{ width: 18 * k, height: 18 * k }} onPointerDown={onResizeDown} title="크기 조절" />
        </div>
      )}
    </div>
  );
}
