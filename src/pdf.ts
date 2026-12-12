import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { Rect } from './types';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/';

export function openPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  // pdf.js transfers the buffer to the worker, so give it a copy.
  return pdfjs.getDocument({
    data: new Uint8Array(data.slice(0)),
    cMapUrl: CDN + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: CDN + 'standard_fonts/',
  }).promise;
}

export async function readTitle(doc: PDFDocumentProxy): Promise<{ title?: string; author?: string }> {
  try {
    const meta = await doc.getMetadata();
    const info = meta.info as Record<string, unknown>;
    const title = typeof info?.Title === 'string' ? info.Title.trim() : undefined;
    const author = typeof info?.Author === 'string' ? info.Author.trim() : undefined;
    return { title: title || undefined, author: author || undefined };
  } catch {
    return {};
  }
}

/* ------------------------------------------------------------------ */
/* Text model: per-character boxes so drags snap to text lines.         */
/* ------------------------------------------------------------------ */

export interface CharBox {
  ch: string;
  x: number; y: number; w: number; h: number; // top-left origin, PDF points
  line: number;
  virtual?: boolean; // inserted space / line break (not on page)
}

export interface TextModel { chars: CharBox[] }

let measureCtx: CanvasRenderingContext2D | null = null;

export async function buildTextModel(page: PDFPageProxy): Promise<TextModel> {
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  measureCtx ??= document.createElement('canvas').getContext('2d')!;
  const ctx = measureCtx;
  const chars: CharBox[] = [];
  let line = 0;
  let prevBase: number | null = null;
  let prevRight = 0;
  let prevH = 10;

  for (const it of tc.items) {
    if (!('str' in it)) continue;
    const tx = pdfjs.Util.transform(vp.transform, it.transform) as number[];
    const fh = Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]);
    const style = tc.styles[it.fontName];
    if (!it.str) {
      if (it.hasEOL && chars.length) pushVirtual('\n');
      continue;
    }
    const ascent = style?.ascent ? style.ascent : style?.descent ? 1 + style.descent : 0.8;
    const left = tx[4];
    const base = tx[5];
    const top = base - fh * ascent;
    const width = it.width * vp.scale;

    const newLine = prevBase === null || Math.abs(base - prevBase) > Math.max(fh, prevH) * 0.5 || left < prevRight - fh;
    if (newLine && prevBase !== null) {
      line++;
      const last = chars[chars.length - 1];
      if (last && last.ch !== '\n' && last.ch !== ' ') pushVirtual('\n');
    } else if (prevBase !== null && left - prevRight > fh * 0.15) {
      const last = chars[chars.length - 1];
      if (last && last.ch !== ' ' && it.str[0] !== ' ') pushVirtual(' ');
    }

    const glyphs = [...it.str];
    ctx.font = `100px ${style?.fontFamily || 'sans-serif'}`;
    const ws = glyphs.map((c) => ctx.measureText(c).width || 50);
    const sum = ws.reduce((a, b) => a + b, 0) || 1;
    const k = width / sum;
    let x = left;
    for (let i = 0; i < glyphs.length; i++) {
      const w = ws[i] * k;
      chars.push({ ch: glyphs[i], x, y: top, w, h: fh, line });
      x += w;
    }
    prevBase = base;
    prevRight = left + width;
    prevH = fh;
    if (it.hasEOL) pushVirtual('\n');
  }
  return { chars };

  function pushVirtual(ch: string) {
    const last = chars[chars.length - 1];
    if (!last) return;
    chars.push({ ch, x: last.x + last.w, y: last.y, w: 0, h: last.h, line: last.line, virtual: true });
  }
}

const WORD = /[\p{L}\p{N}'’\-]/u;
export const isWordChar = (c: string) => WORD.test(c);

function distTo(c: CharBox, x: number, y: number) {
  const dx = Math.max(c.x - x, 0, x - (c.x + c.w));
  const dy = Math.max(c.y - y, 0, y - (c.y + c.h));
  return dx + dy * 3;
}

/** Index of the char nearest to (x, y), or -1. */
export function nearestChar(m: TextModel, x: number, y: number): { i: number; d: number } {
  let best = -1, bd = Infinity;
  const cs = m.chars;
  for (let i = 0; i < cs.length; i++) {
    const c = cs[i];
    if (c.virtual) continue;
    const d = distTo(c, x, y);
    if (d < bd) { bd = d; best = i; if (d === 0) break; }
  }
  return { i: best, d: bd };
}

export function isOnText(m: TextModel, x: number, y: number, pad = 3) {
  const { i, d } = nearestChar(m, x, y);
  return i >= 0 && d <= pad;
}

export function caretAt(m: TextModel, x: number, y: number): number {
  const { i } = nearestChar(m, x, y);
  if (i < 0) return 0;
  const c = m.chars[i];
  return x > c.x + c.w / 2 ? i + 1 : i;
}

/** Expand [s, e) outwards to whole words. */
export function snapWords(m: TextModel, s: number, e: number): [number, number] {
  const cs = m.chars;
  if (s === e) {
    // tap: make sure we land on a word char
    if (s < cs.length && !isWordChar(cs[s].ch) && s > 0 && isWordChar(cs[s - 1].ch)) s--;
    e = s + 1;
  }
  while (s > 0 && isWordChar(cs[s - 1].ch) && isWordChar(cs[s]?.ch ?? '')) s--;
  while (s < e && cs[s] && !isWordChar(cs[s].ch) && cs[s].ch.trim() === '') s++;
  while (e < cs.length && e > 0 && isWordChar(cs[e - 1].ch) && isWordChar(cs[e].ch)) e++;
  while (e > s && cs[e - 1] && cs[e - 1].ch.trim() === '') e--;
  return [s, Math.min(e, cs.length)];
}

export function rectsForRange(m: TextModel, s: number, e: number): Rect[] {
  const out: Rect[] = [];
  let cur: (Rect & { line: number }) | null = null;
  for (let i = s; i < e; i++) {
    const c = m.chars[i];
    if (c.virtual || !c.ch.trim() || c.w <= 0) continue;
    if (cur && c.line === cur.line && c.x >= cur.x + cur.w - c.h * 0.6 && c.x - (cur.x + cur.w) < c.h * 2) {
      const right = Math.max(cur.x + cur.w, c.x + c.w);
      const top = Math.min(cur.y, c.y);
      const bottom = Math.max(cur.y + cur.h, c.y + c.h);
      cur.w = right - cur.x; cur.y = top; cur.h = bottom - top;
    } else {
      if (cur) out.push(cur);
      cur = { x: c.x, y: c.y, w: c.w, h: c.h, line: c.line };
    }
  }
  if (cur) out.push(cur);
  return out.map(({ x, y, w, h }) => ({ x, y, w, h }));
}

export function normalizeText(raw: string) {
  return raw
    .replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2') // de-hyphenate line breaks
    .replace(/\s*\n\s*/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function textForRange(m: TextModel, s: number, e: number) {
  return normalizeText(m.chars.slice(s, e).map((c) => c.ch).join(''));
}

/** The sentence around [s, e) for vocabulary context. */
export function contextFor(m: TextModel, s: number, e: number) {
  const cs = m.chars;
  const isEnd = (i: number) => /[.?!]/.test(cs[i]?.ch ?? '') && (cs[i + 1]?.ch ?? ' ').trim() === '';
  let a = s;
  while (a > 0 && s - a < 300 && !isEnd(a - 1)) a--;
  let b = e;
  while (b < cs.length && b - e < 300 && !isEnd(b - 1)) b++;
  return textForRange(m, a, b);
}
