import { useEffect, useMemo, useState } from 'react';
import { db } from './db';
import type { Paper, VocabEntry } from './types';
import { BoxDots, Quiz } from './Quiz';

type Sort = 'count' | 'recent' | 'alpha';

function Ctx({ text, word }: { text: string; word: string }) {
  const stem = word.replace(/(e|y|s)$/, '');
  const re = new RegExp(`(\\b${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[a-z]*)`, 'ig');
  const parts = text.split(re);
  return <>{parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p))}</>;
}

export function Vocab({ onJump }: { onJump(paperId: string, page: number): void }) {
  const [list, setList] = useState<VocabEntry[]>([]);
  const [papers, setPapers] = useState<Paper[]>([]);
  const [sort, setSort] = useState<Sort>('count');
  const [paper, setPaper] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [mode, setMode] = useState<'list' | 'quiz'>('list');

  const refresh = () => db.listVocab().then(setList);
  useEffect(() => { refresh(); db.listPapers().then(setPapers); }, []);

  const shown = useMemo(() => {
    let xs = list;
    if (paper) xs = xs.filter((v) => v.occurrences.some((o) => o.paperId === paper));
    if (q) xs = xs.filter((v) => v.word.includes(q.toLowerCase()) || v.meanings.includes(q));
    const cmp: Record<Sort, (a: VocabEntry, b: VocabEntry) => number> = {
      count: (a, b) => b.count - a.count || b.lastAt - a.lastAt,
      recent: (a, b) => b.lastAt - a.lastAt,
      alpha: (a, b) => a.word.localeCompare(b.word),
    };
    return [...xs].sort(cmp[sort]);
  }, [list, sort, paper, q]);

  const paperTitles = useMemo(() => {
    const m = new Map<string, string>();
    for (const v of list) for (const o of v.occurrences) m.set(o.paperId, o.paperTitle);
    for (const p of papers) m.set(p.id, p.title);
    return m;
  }, [list, papers]);

  const remove = async (v: VocabEntry) => {
    if (!confirm(`‘${v.word}’를 단어장에서 삭제할까요?`)) return;
    await db.deleteVocab(v.word);
    refresh();
  };

  const exportCsv = () => {
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const rows = [['word', 'meaning', 'count', 'papers', 'context'].join(',')];
    for (const v of shown) {
      rows.push([v.word, v.meanings, String(v.count), [...new Set(v.occurrences.map((o) => o.paperTitle))].join(' / '), v.occurrences.at(-1)?.context ?? ''].map(esc).join(','));
    }
    const blob = new Blob(['﻿' + rows.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'vocabulary.csv';
    a.click();
  };

  return (
    <div className="page">
      <div className="tabs">
        <button className={mode === 'list' ? 'on' : ''} onClick={() => setMode('list')}>단어장 ({list.length})</button>
        <button className={mode === 'quiz' ? 'on' : ''} onClick={() => setMode('quiz')}>🃏 단어 시험</button>
        <div className="spacer" />
        {mode === 'list' && <button className="ghost" onClick={exportCsv}>CSV 내보내기</button>}
      </div>
      {mode === 'quiz' ? <Quiz list={list} paperTitles={paperTitles} onChanged={refresh} /> : <>
      <div className="zbar">
        <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="count">많이 몰랐던 순</option>
          <option value="recent">최근 순</option>
          <option value="alpha">알파벳 순</option>
        </select>
        <select value={paper} onChange={(e) => setPaper(e.target.value)}>
          <option value="">모든 논문</option>
          {[...paperTitles].map(([id, t]) => <option key={id} value={id}>{t}</option>)}
        </select>
        <input placeholder="단어·뜻 검색" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {!shown.length && <div className="empty"><p>단어가 없어요.</p><p className="muted">논문에서 단어를 탭하고 ‘단어장에 추가’를 누르세요.</p></div>}

      <div className="vlist">
        {shown.map((v) => {
          const srcs = [...new Set(v.occurrences.map((o) => o.paperId))];
          return (
            <div key={v.word} className={'card vcard' + (v.count >= 3 ? ' hot3' : v.count >= 2 ? ' hot' : '')}>
              <div className="v-head" onClick={() => setOpen(open === v.word ? null : v.word)}>
                <span className="v-word">{v.word}</span>
                {v.phonetic && <span className="muted small">{v.phonetic}</span>}
                {v.count >= 2 && <span className="badge hot">{v.count}번 몰랐음</span>}
                {v.quiz && <BoxDots v={v} />}
                <div className="spacer" />
                <span className="muted small">{srcs.length}개 논문</span>
              </div>
              <div className="v-mean">{v.meanings || <span className="muted">(뜻 없음)</span>}</div>
              {open === v.word && (
                <div className="v-more">
                  {v.definitions?.map((d, i) => (
                    <div key={i} className="small"><b>{d.pos}</b> {d.defs[0]}</div>
                  ))}
                  <div className="occ-list">
                    {v.occurrences.slice().reverse().map((o, i) => (
                      <button key={i} className="occ" onClick={() => onJump(o.paperId, o.page)}>
                        <div className="small"><b>{paperTitles.get(o.paperId) ?? o.paperTitle}</b> · p.{o.page} · {new Date(o.at).toLocaleDateString()}</div>
                        <div className="occ-ctx"><Ctx text={o.context} word={v.word} /></div>
                      </button>
                    ))}
                  </div>
                  <button className="ghost danger small" onClick={() => remove(v)}>단어 삭제</button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      </>}
    </div>
  );
}
