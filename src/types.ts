export type Rect = { x: number; y: number; w: number; h: number };
export type HlStyle = 'highlight' | 'underline' | 'strike';

export interface Highlight {
  id: string;
  rects: Rect[];
  text: string;
  color: string;
  style: HlStyle;
  start: number;
  end: number;
  createdAt: number;
}

/** points: [x, y, pressure] in page-local PDF points (may be negative = outside page). */
export interface Stroke {
  id: string;
  points: [number, number, number][];
  color: string;
  size: number;
  opacity: number;
}

export interface TextNote {
  id: string;
  x: number;
  y: number;
  w: number;
  text: string;
  size: number;
  color: string;
}

/** Extra canvas around the PDF page, in PDF points. */
export interface Extents { l: number; r: number; t: number; b: number }

/** Post-it note. x/y in page points; w/h of the opened paper in screen px (constant on screen). */
export interface StickyNote {
  id: string; x: number; y: number; w: number; h: number; text: string; color: string;
  /** handwriting on the note paper, in paper px (0..w, 0..h) */
  ink?: Stroke[];
}

export type ShapeKind = 'rect' | 'round' | 'ellipse' | 'triangle' | 'diamond' | 'line' | 'arrow' | 'curve';
/** PPT-style shape in page points. (x1,y1)-(x2,y2) = box corners or line ends; (cx,cy) = curve control point. */
export interface Shape {
  id: string; kind: ShapeKind;
  x1: number; y1: number; x2: number; y2: number;
  cx?: number; cy?: number;
  color: string; width: number; fill: 'none' | 'soft' | 'solid';
}

export interface PageAnno {
  ext: Extents;
  highlights: Highlight[];
  strokes: Stroke[];
  texts: TextNote[];
  stickies?: StickyNote[];
  shapes?: Shape[];
}

export interface AnnoDoc {
  paperId: string;
  pages: Record<number, PageAnno>;
  updatedAt: number;
}

export interface Paper {
  id: string;
  title: string;
  authors?: string;
  year?: string;
  addedAt: number;
  openedAt?: number;
  zoteroKey?: string;
  numPages?: number;
  lastPage?: number;
  folderId?: string | null;
  status?: ReadStatus;
}

export type ReadStatus = 'unread' | 'reading' | 'done';

export interface Folder { id: string; name: string; createdAt: number }

export interface Occurrence {
  paperId: string;
  paperTitle: string;
  page: number;
  context: string;
  at: number;
}

export interface VocabEntry {
  word: string;
  meanings: string;
  phonetic?: string;
  definitions?: { pos: string; defs: string[] }[];
  count: number;
  occurrences: Occurrence[];
  createdAt: number;
  lastAt: number;
  /** flashcard stats; box = Leitner box 0..5 (higher = better known) */
  quiz?: { box: number; right: number; wrong: number; lastAt: number };
}

export interface Settings {
  zoteroUserId: string;
  zoteroApiKey: string;
  penOnly: boolean;
  /** Reader shows PDF pages inverted (dark), like Zotero's dark mode */
  pdfDark?: boolean;
  /** Reader bars folded away with their arrow buttons */
  hideTopbar?: boolean;
  hideRail?: boolean;
  /** user-saved palette colors */
  customColors?: string[];
  /** user-saved pen widths */
  customPenSizes?: number[];
  /** last used pen width */
  penSize?: number;
}

export const emptyPage = (): PageAnno => ({ ext: { l: 0, r: 0, t: 0, b: 0 }, highlights: [], strokes: [], texts: [] });

export const uid = () =>
  (globalThis.crypto && 'randomUUID' in crypto)
    ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2);
