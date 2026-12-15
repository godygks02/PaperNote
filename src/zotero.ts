import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { Settings } from './types';

declare global {
  interface Window { papernote?: { fetchBinary(url: string, apiKey: string): Promise<{ status: number; data: Uint8Array | null }> } }
}

/**
 * GET binary data without the browser's CORS rules. Zotero's /file endpoint redirects to
 * S3 storage that sends no CORS headers, so a plain fetch() from the page is blocked.
 *
 * The key must go in the Zotero-API-Key header: /file answers 400 when it is in the URL.
 * The native paths follow the redirect by hand so the key is not forwarded to S3.
 */
async function fetchBinary(url: string, apiKey: string): Promise<{ status: number; data: ArrayBuffer | null }> {
  if (window.papernote) { // Windows (Electron)
    const r = await window.papernote.fetchBinary(url, apiKey);
    return { status: r.status, data: r.data ? r.data.slice().buffer : null };
  }
  if (Capacitor.isNativePlatform()) { // Android
    let r = await CapacitorHttp.get({ url, headers: { 'Zotero-API-Key': apiKey }, responseType: 'arraybuffer', disableRedirects: true });
    if (r.status >= 300 && r.status < 400) {
      const location = Object.entries(r.headers).find(([k]) => k.toLowerCase() === 'location')?.[1];
      if (!location) return { status: r.status, data: null };
      r = await CapacitorHttp.get({ url: location, responseType: 'arraybuffer' });
    }
    if (r.status < 200 || r.status >= 300) return { status: r.status, data: null };
    const bin = atob(r.data as string);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { status: r.status, data: bytes.buffer };
  }
  const r = await fetch(url, { headers: { 'Zotero-API-Key': apiKey } }); // plain browser (dev server): blocked by CORS for S3-stored files
  return { status: r.status, data: r.ok ? await r.arrayBuffer() : null };
}

const BASE = 'https://api.zotero.org';

export interface ZItem {
  key: string;
  title: string;
  creators: string;
  year: string;
  itemType: string;
  numChildren: number;
}
export interface ZCollection { key: string; name: string; parent?: string | false }
export interface ZGroup { id: number; name: string; numItems: number }
export interface ZKeyInfo { userID: number; username: string; libraryAccess: boolean; filesAccess: boolean; groupsAccess: boolean }

/** A library path: "users/<id>" (My Library) or "groups/<id>". */
export type ZLib = string;
export const userLib = (s: Settings): ZLib => `users/${s.zoteroUserId}`;

// key/v as query params keep this a "simple" CORS request (no preflight). Not allowed for /file: see fetchBinary.
async function zfetch(s: Settings, url: string) {
  const sep = url.includes('?') ? '&' : '?';
  return fetch(`${BASE}/${url}${sep}key=${encodeURIComponent(s.zoteroApiKey)}&v=3`);
}

async function zget(s: Settings, lib: ZLib, path: string) {
  if (!s.zoteroUserId || !s.zoteroApiKey) throw new Error('설정에서 Zotero API Key를 입력하세요.');
  const r = await zfetch(s, `${lib}${path}`);
  if (r.status === 403) throw new Error('Zotero 권한 오류: API Key에 이 라이브러리 읽기 권한이 없거나 User ID가 키와 맞지 않아요.');
  if (r.status === 404) throw new Error('Zotero에서 찾을 수 없어요 (User ID 확인).');
  if (!r.ok) throw new Error(`Zotero 오류 ${r.status}`);
  return r;
}

/** Who owns this key and what it may read. Also used to fill in the numeric User ID automatically. */
export async function keyInfo(apiKey: string): Promise<ZKeyInfo> {
  const r = await fetch(`${BASE}/keys/${encodeURIComponent(apiKey.trim())}?v=3`);
  if (r.status === 404 || r.status === 403) throw new Error('API Key가 올바르지 않아요.');
  if (!r.ok) throw new Error(`Zotero 오류 ${r.status}`);
  const j = await r.json();
  const user = j.access?.user ?? {};
  return {
    userID: j.userID,
    username: j.username,
    libraryAccess: !!user.library,
    filesAccess: !!user.files,
    groupsAccess: !!j.access?.groups,
  };
}

export async function listGroups(s: Settings): Promise<ZGroup[]> {
  const r = await zget(s, userLib(s), '/groups?limit=100');
  const json = await r.json();
  return json.map((g: { id: number; data: { name: string }; meta?: { numItems?: number } }) => ({ id: g.id, name: g.data.name, numItems: g.meta?.numItems ?? 0 }));
}

/** Number of items of any kind in a library (to tell "empty / not synced" apart from a filter problem). */
export async function countAll(s: Settings, lib: ZLib) {
  const r = await zget(s, lib, '/items?limit=1');
  return Number(r.headers.get('Total-Results') ?? 0);
}

type Creator = { firstName?: string; lastName?: string; name?: string };

export async function listItems(s: Settings, lib: ZLib, opts: { q?: string; collection?: string; start?: number }) {
  const p = new URLSearchParams({ limit: '30', start: String(opts.start ?? 0), sort: 'dateModified', direction: 'desc' });
  if (opts.q) p.set('q', opts.q);
  const path = opts.collection ? `/collections/${opts.collection}/items/top` : '/items/top';
  const r = await zget(s, lib, `${path}?${p}`);
  const total = Number(r.headers.get('Total-Results') ?? 0);
  const json = await r.json();
  const items: ZItem[] = json
    .filter((it: { data: { itemType: string } }) => it.data.itemType !== 'attachment' && it.data.itemType !== 'note')
    .map((it: { key: string; data: Record<string, unknown>; meta: { numChildren?: number } }) => {
      const d = it.data;
      const cr = (d.creators as Creator[] | undefined) ?? [];
      const names = cr.map((c) => c.lastName || c.name || '').filter(Boolean);
      return {
        key: it.key,
        title: (d.title as string) || '(제목 없음)',
        creators: names.length > 2 ? `${names[0]} et al.` : names.join(', '),
        year: String(d.date ?? '').match(/\d{4}/)?.[0] ?? '',
        itemType: d.itemType as string,
        numChildren: it.meta?.numChildren ?? 0,
      };
    });
  return { items, total, fetched: json.length as number };
}

export async function listCollections(s: Settings, lib: ZLib): Promise<ZCollection[]> {
  const r = await zget(s, lib, '/collections?limit=100');
  const json = await r.json();
  return json
    .map((c: { key: string; data: { name: string; parentCollection?: string | false } }) => ({ key: c.key, name: c.data.name, parent: c.data.parentCollection }))
    .sort((a: ZCollection, b: ZCollection) => a.name.localeCompare(b.name));
}

/** Download the first stored PDF attachment of an item. */
export async function downloadPdf(s: Settings, lib: ZLib, itemKey: string): Promise<ArrayBuffer> {
  const r = await zget(s, lib, `/items/${itemKey}/children`);
  const kids = await r.json();
  const pdf = kids.find((k: { data: { itemType: string; contentType?: string; linkMode?: string } }) =>
    k.data.itemType === 'attachment' && k.data.contentType === 'application/pdf' && k.data.linkMode !== 'linked_url');
  if (!pdf) throw new Error('이 항목에 PDF 첨부가 없어요.');
  if (pdf.data.linkMode === 'linked_file') throw new Error('PDF가 "링크된 파일"이라 Zotero 서버에 없어요 (Zotero 저장소에 동기화된 파일만 가능).');
  let f: { status: number; data: ArrayBuffer | null };
  try {
    f = await fetchBinary(`${BASE}/${lib}/items/${pdf.key}/file?v=3`, s.zoteroApiKey);
  } catch {
    throw new Error('PDF를 내려받지 못했어요. 브라우저 개발 모드에서는 보안 정책 때문에 안 되고, Windows 앱이나 태블릿 앱에서는 돼요.');
  }
  if (f.status === 404) throw new Error('PDF 파일이 zotero.org에 업로드되지 않았어요. Zotero 데스크톱 → 설정 → 동기화 → 파일 동기화에서 "내 라이브러리의 첨부 파일 동기화"를 켜고 다시 동기화하세요.');
  if (!f.data) throw new Error(`PDF 다운로드 실패 (${f.status})`);
  return f.data;
}
