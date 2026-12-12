import { createStore, get, set, del, values } from 'idb-keyval';
import type { AnnoDoc, Folder, Paper, Settings, VocabEntry } from './types';

const papers = createStore('pn-papers', 's');
const pdfs = createStore('pn-pdfs', 's');
const annos = createStore('pn-annos', 's');
const vocab = createStore('pn-vocab', 's');
const settings = createStore('pn-settings', 's');
const folders = createStore('pn-folders', 's');

const defaultSettings: Settings = { zoteroUserId: '', zoteroApiKey: '', penOnly: false };

export const db = {
  listPapers: () => values<Paper>(papers),
  getPaper: (id: string) => get<Paper>(id, papers),
  putPaper: (p: Paper) => set(p.id, p, papers),
  async deletePaper(id: string) {
    await del(id, papers);
    await del(id, pdfs);
    await del(id, annos);
  },
  getPdf: (id: string) => get<ArrayBuffer>(id, pdfs),
  putPdf: (id: string, data: ArrayBuffer) => set(id, data, pdfs),
  getAnno: (id: string) => get<AnnoDoc>(id, annos),
  putAnno: (d: AnnoDoc) => set(d.paperId, d, annos),
  listVocab: () => values<VocabEntry>(vocab),
  getVocab: (word: string) => get<VocabEntry>(word.toLowerCase(), vocab),
  putVocab: (v: VocabEntry) => set(v.word.toLowerCase(), v, vocab),
  deleteVocab: (word: string) => del(word.toLowerCase(), vocab),
  listFolders: () => values<Folder>(folders),
  putFolder: (f: Folder) => set(f.id, f, folders),
  deleteFolder: (id: string) => del(id, folders),
  async getSettings(): Promise<Settings> {
    return { ...defaultSettings, ...((await get<Settings>('settings', settings)) ?? {}) };
  },
  putSettings: (s: Settings) => set('settings', s, settings),
};
