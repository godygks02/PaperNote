import { db } from './db';
import type { Occurrence, VocabEntry } from './types';

export interface LookupResult {
  query: string;
  isWord: boolean;
  headword: string;
  phonetic?: string;
  /** Korean meanings grouped by part of speech (words) */
  ko: { pos: string; terms: string[] }[];
  /** Korean translation of the whole query (always filled when available) */
  koText?: string;
  /** English dictionary definitions */
  en: { pos: string; defs: string[] }[];
  error?: string;
}

const POS_KO: Record<string, string> = {
  noun: '명사', verb: '동사', adjective: '형용사', adverb: '부사', pronoun: '대명사',
  preposition: '전치사', conjunction: '접속사', interjection: '감탄사', abbreviation: '약어',
  article: '관사', prefix: '접두사', suffix: '접미사', phrase: '구', determiner: '한정사',
};
export const posKo = (p: string) => POS_KO[p?.toLowerCase()] ?? p;

export const isSingleWord = (s: string) => /^[A-Za-z][A-Za-z'’\-]*$/.test(s.trim()) && s.trim().length <= 40;

export function cleanWord(s: string) {
  return s.trim().replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '').replace(/’/g, "'");
}

const cache = new Map<string, Promise<LookupResult>>();

export function lookup(raw: string): Promise<LookupResult> {
  const q = raw.trim();
  const key = q.toLowerCase();
  if (!cache.has(key)) {
    const p = doLookup(q).catch((e) => ({ query: q, isWord: false, headword: q, ko: [], en: [], error: String(e) }));
    cache.set(key, p);
    p.then((r) => { if (r.error) cache.delete(key); });
  }
  return cache.get(key)!;
}

async function doLookup(q: string): Promise<LookupResult> {
  const word = cleanWord(q);
  const isWord = isSingleWord(word);
  const text = isWord ? word : q;
  const res: LookupResult = { query: q, isWord, headword: isWord ? word.toLowerCase() : q, ko: [], en: [] };

  const [g, en] = await Promise.all([
    googleKo(text).catch(() => null),
    isWord ? englishDict(word).catch(() => null) : Promise.resolve(null),
  ]);

  if (g) {
    res.koText = g.text;
    res.ko = g.dict;
    if (isWord && g.base) res.headword = g.base.toLowerCase();
  } else {
    const mm = await myMemoryKo(text).catch(() => null);
    if (mm) res.koText = mm;
  }

  let enRes = en;
  if (isWord && !enRes && res.headword !== word.toLowerCase()) enRes = await englishDict(res.headword).catch(() => null);
  if (isWord && !enRes) {
    for (const stem of stems(word.toLowerCase())) {
      enRes = await englishDict(stem).catch(() => null);
      if (enRes) break;
    }
  }
  if (enRes) {
    res.en = enRes.meanings;
    res.phonetic = enRes.phonetic;
    if (isWord && !g?.base) res.headword = enRes.word.toLowerCase();
  }
  if (!res.koText && !res.en.length) res.error = '뜻을 찾지 못했어요 (네트워크를 확인하세요)';
  return res;
}

function stems(w: string) {
  const out: string[] = [];
  if (w.endsWith('ies')) out.push(w.slice(0, -3) + 'y');
  if (w.endsWith('es')) out.push(w.slice(0, -2));
  if (w.endsWith('s')) out.push(w.slice(0, -1));
  if (w.endsWith('ed')) out.push(w.slice(0, -2), w.slice(0, -1));
  if (w.endsWith('ing')) out.push(w.slice(0, -3), w.slice(0, -3) + 'e');
  if (w.endsWith('ly')) out.push(w.slice(0, -2));
  return out.filter((s) => s.length > 2);
}

/** Google Translate public endpoint: sentence translation + Korean dictionary terms. */
async function googleKo(text: string) {
  // dictionary entries (dt=bd) only make sense for single words; phrases just get translated
  const bd = isSingleWord(text) ? '&dt=bd' : '';
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ko&dt=t${bd}&dj=1&q=${encodeURIComponent(text)}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error('google ' + r.status);
  const j = await r.json();
  const t = (j.sentences ?? []).map((s: { trans?: string }) => s.trans ?? '').join('');
  const dict = (j.dict ?? []).map((d: { pos: string; terms: string[] }) => ({ pos: posKo(d.pos), terms: (d.terms ?? []).slice(0, 6) }));
  const base: string | undefined = j.dict?.[0]?.base_form;
  return { text: t, dict: dict as { pos: string; terms: string[] }[], base };
}

async function myMemoryKo(text: string) {
  const r = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en|ko`);
  const j = await r.json();
  return (j?.responseData?.translatedText as string) || null;
}

async function englishDict(word: string) {
  const r = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
  if (!r.ok) return null;
  const j = await r.json();
  if (!Array.isArray(j) || !j.length) return null;
  const e = j[0];
  const phonetic: string | undefined = e.phonetic || e.phonetics?.find((p: { text?: string }) => p.text)?.text;
  const byPos = new Map<string, string[]>();
  for (const entry of j) {
    for (const m of entry.meanings ?? []) {
      const list = byPos.get(m.partOfSpeech) ?? [];
      for (const d of m.definitions ?? []) if (list.length < 3) list.push(d.definition);
      byPos.set(m.partOfSpeech, list);
    }
  }
  return {
    word: e.word as string,
    phonetic,
    meanings: [...byPos].map(([pos, defs]) => ({ pos: posKo(pos), defs })),
  };
}

export function meaningSummary(r: LookupResult) {
  if (r.ko.length) return r.ko.map((k) => `${k.pos ? `[${k.pos}] ` : ''}${k.terms.join(', ')}`).join('  ');
  return r.koText ?? '';
}

/** Add to vocabulary. If the word already exists we don't duplicate: count++ and remember where. */
export async function addToVocab(r: LookupResult, occ: Occurrence): Promise<{ entry: VocabEntry; existed: boolean }> {
  const key = r.headword.toLowerCase();
  const existing = (await db.getVocab(key)) ?? (await db.getVocab(cleanWord(r.query).toLowerCase()));
  const now = Date.now();
  if (existing) {
    existing.count += 1;
    existing.lastAt = now;
    existing.occurrences.push(occ);
    if (!existing.meanings) existing.meanings = meaningSummary(r);
    await db.putVocab(existing);
    return { entry: existing, existed: true };
  }
  const entry: VocabEntry = {
    word: key,
    meanings: meaningSummary(r),
    phonetic: r.phonetic,
    definitions: r.en,
    count: 1,
    occurrences: [occ],
    createdAt: now,
    lastAt: now,
  };
  await db.putVocab(entry);
  return { entry, existed: false };
}

export async function findVocab(r: LookupResult) {
  return (await db.getVocab(r.headword)) ?? (await db.getVocab(cleanWord(r.query).toLowerCase()));
}
