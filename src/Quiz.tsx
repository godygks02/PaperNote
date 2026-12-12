import { useEffect, useMemo, useRef, useState } from 'react';
import { db } from './db';
import type { VocabEntry } from './types';

type Scope = 'all' | 'hard' | 'weak' | `paper:${string}`;
type Dir = 'word' | 'meaning';
interface Answer { word: string; ok: boolean }

const box = (v: VocabEntry) => v.quiz?.box ?? 0;

/** Weakest first: low Leitner box, often-unknown, often-wrong, not seen for a while. */
function priority(v: VocabEntry) {
  const q = v.quiz;
  const days = q ? (Date.now() - q.lastAt) / 864e5 : 30;
  return box(v) * 10 - v.count * 3 - (q?.wrong ?? 0) * 2 - Math.min(days, 30) * 0.5 + Math.random() * 4;
}

export function Quiz({ list, paperTitles, onChanged }: { list: VocabEntry[]; paperTitles: Map<string, string>; onChanged(): void }) {
  const [scope, setScope] = useState<Scope>('weak');
  const [dir, setDir] = useState<Dir>('word');
  const [size, setSize] = useState(10);
  const [queue, setQueue] = useState<VocabEntry[] | null>(null);
  const [idx, setIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const retried = useRef(new Set<string>());

  const pool = useMemo(() => list.filter((v) => {
    if (scope === 'hard') return v.count >= 2 || (v.quiz?.wrong ?? 0) > 0;
    if (scope === 'weak') return box(v) < 3;
    if (scope.startsWith('paper:')) return v.occurrences.some((o) => o.paperId === scope.slice(6));
    return true;
  }), [list, scope]);

  const start = (words?: VocabEntry[]) => {
    const deck = words ?? [...pool].sort((a, b) => priority(a) - priority(b)).slice(0, size || pool.length);
    retried.current = new Set();
    setQueue(deck);
    setIdx(0);
    setFlipped(false);
    setAnswers([]);
  };

  const card = queue?.[idx];
  const done = queue && idx >= queue.length;

  const answer = async (ok: boolean) => {
    if (!card || !flipped) return;
    const cur = (await db.getVocab(card.word)) ?? card;
    const q = cur.quiz ?? { box: 0, right: 0, wrong: 0, lastAt: 0 };
    const first = !retried.current.has(card.word);
    cur.quiz = ok
      ? { ...q, box: first ? Math.min(5, q.box + 1) : q.box, right: q.right + 1, lastAt: Date.now() }
      : { ...q, box: 0, wrong: q.wrong + 1, lastAt: Date.now() };
    await db.putVocab(cur);
    if (first) setAnswers((a) => [...a, { word: card.word, ok }]);
    // missed cards come back once at the end of the session
    if (!ok && first) {
      retried.current.add(card.word);
      setQueue((qq) => qq && [...qq, cur]);
    }
    setFlipped(false);
    setIdx((i) => i + 1);
    onChanged();
  };

  // keyboard: space = flip, ←/1 = 몰라요, →/2 = 알아요
  useEffect(() => {
    if (!queue || done) return;
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setFlipped((f) => !f); }
      else if (e.key === 'ArrowLeft' || e.key === '1') answer(false);
      else if (e.key === 'ArrowRight' || e.key === '2') answer(true);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  // swipe on touch screens (after flipping): right = 알아요, left = 몰라요
  const swipe = useRef<{ x: number; id: number } | null>(null);
  const [dx, setDx] = useState(0);

  if (!list.length) {
    return <div className="empty"><p>단어장이 비어 있어요.</p><p className="muted">논문을 읽으면서 단어를 추가하면 여기서 시험을 볼 수 있어요.</p></div>;
  }

  /* ---------- setup ---------- */
  if (!queue) {
    const papers = [...paperTitles].filter(([id]) => list.some((v) => v.occurrences.some((o) => o.paperId === id)));
    return (
      <div className="quiz-setup card">
        <h3>단어 시험</h3>
        <label>범위
          <select value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
            <option value="weak">아직 못 외운 단어</option>
            <option value="hard">자주 몰랐던 단어 (2번 이상 · 시험 오답)</option>
            <option value="all">전체 단어</option>
            {papers.map(([id, t]) => <option key={id} value={`paper:${id}`}>논문: {t}</option>)}
          </select>
        </label>
        <label>방향
          <div className="seg">
            <button className={dir === 'word' ? 'on' : ''} onClick={() => setDir('word')}>단어 → 뜻</button>
            <button className={dir === 'meaning' ? 'on' : ''} onClick={() => setDir('meaning')}>뜻 → 단어</button>
          </div>
        </label>
        <label>문제 수
          <div className="seg">
            {[10, 20, 0].map((n) => <button key={n} className={size === n ? 'on' : ''} onClick={() => setSize(n)}>{n || '전체'}</button>)}
          </div>
        </label>
        <button className="primary big" disabled={!pool.length} onClick={() => start()}>
          시작하기 ({Math.min(size || pool.length, pool.length)}문제)
        </button>
        {!pool.length && <div className="muted small">이 범위에 해당하는 단어가 없어요.</div>}
      </div>
    );
  }

  /* ---------- result ---------- */
  if (done) {
    const right = answers.filter((a) => a.ok).length;
    const wrongWords = answers.filter((a) => !a.ok).map((a) => a.word);
    const pct = answers.length ? Math.round((right / answers.length) * 100) : 0;
    return (
      <div className="quiz-setup card">
        <h3>결과</h3>
        <div className="quiz-score">{pct}<small>%</small></div>
        <div className="muted">{answers.length}문제 중 {right}개 알았어요</div>
        {wrongWords.length > 0 && (
          <div className="quiz-wrong">
            <div className="small muted">몰랐던 단어</div>
            {wrongWords.map((w) => <span key={w} className="badge hot">{w}</span>)}
          </div>
        )}
        <div className="row-btns">
          {wrongWords.length > 0 && (
            <button className="primary hot" onClick={() => start(list.filter((v) => wrongWords.includes(v.word)))}>몰랐던 단어 다시</button>
          )}
          <button className="primary" onClick={() => setQueue(null)}>새 시험</button>
        </div>
      </div>
    );
  }

  /* ---------- card ---------- */
  const c = card!;
  const occ = c.occurrences[c.occurrences.length - 1];
  const front = dir === 'word'
    ? <><div className="fc-word">{c.word}</div>{c.phonetic && <div className="muted">{c.phonetic}</div>}</>
    : <div className="fc-mean">{c.meanings || '(뜻 없음)'}</div>;
  const back = dir === 'word'
    ? <div className="fc-mean">{c.meanings || '(뜻 없음)'}</div>
    : <><div className="fc-word">{c.word}</div>{c.phonetic && <div className="muted">{c.phonetic}</div>}</>;
  const total = queue.length;
  const isRetry = retried.current.has(c.word) && idx >= total - retried.current.size;

  return (
    <div className="quiz">
      <div className="quiz-top">
        <button className="ghost small" onClick={() => setQueue(null)}>✕ 그만하기</button>
        <div className="quiz-bar"><i style={{ width: `${(idx / total) * 100}%` }} /></div>
        <span className="muted small">{idx + 1} / {total}</span>
      </div>

      <div
        className={'flashcard' + (flipped ? ' flipped' : '')}
        style={{ transform: dx ? `translateX(${dx}px) rotate(${dx / 30}deg)` : undefined }}
        onPointerDown={(e) => { swipe.current = { x: e.clientX, id: e.pointerId }; }}
        onPointerMove={(e) => { if (swipe.current?.id === e.pointerId && flipped && e.pointerType !== 'mouse') setDx(e.clientX - swipe.current.x); }}
        onPointerUp={(e) => {
          const moved = swipe.current ? e.clientX - swipe.current.x : 0;
          swipe.current = null;
          setDx(0);
          if (flipped && Math.abs(moved) > 90 && e.pointerType !== 'mouse') answer(moved > 0);
          else if (Math.abs(moved) < 10) setFlipped((f) => !f);
        }}
        onPointerCancel={() => { swipe.current = null; setDx(0); }}
      >
        {isRetry && <span className="badge hot fc-retry">다시</span>}
        {c.count >= 2 && <span className="badge hot fc-count">{c.count}번 몰랐음</span>}
        <div className="fc-face">{front}</div>
        {flipped ? (
          <div className="fc-back">
            {back}
            {occ && (
              <div className="fc-ctx">
                <div className="small muted">{paperTitles.get(occ.paperId) ?? occ.paperTitle} · p.{occ.page}</div>
                <Ctx text={occ.context} word={c.word} hide={false} />
              </div>
            )}
          </div>
        ) : (
          <div className="fc-hint muted small">
            {dir === 'word' && occ ? <Ctx text={occ.context} word={c.word} hide={false} /> : null}
            <div>탭해서 뒤집기 (Space)</div>
          </div>
        )}
      </div>

      <div className="quiz-actions">
        <button className="qa no" disabled={!flipped} onClick={() => answer(false)}>✗ 몰라요</button>
        <button className="qa yes" disabled={!flipped} onClick={() => answer(true)}>✓ 알아요</button>
      </div>
      <div className="muted small center">← 몰라요 · → 알아요 · 태블릿에서는 카드를 좌우로 밀어도 돼요</div>
    </div>
  );
}

function Ctx({ text, word }: { text: string; word: string; hide: boolean }) {
  const stem = word.replace(/(e|y|s)$/, '');
  const re = new RegExp(`(\\b${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[a-z]*)`, 'ig');
  const parts = text.split(re);
  return <div className="occ-ctx">{parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p))}</div>;
}

export function BoxDots({ v }: { v: VocabEntry }) {
  const b = box(v);
  return (
    <span className="boxdots" title={`암기 단계 ${b}/5 · 시험 ${v.quiz?.right ?? 0}✓ ${v.quiz?.wrong ?? 0}✗`}>
      {[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= b ? 'on' : ''} />)}
    </span>
  );
}
