import { useEffect, useState } from 'react';
import { addToVocab, findVocab, lookup, type LookupResult } from '../dict';
import type { Highlight, HlStyle, Paper, VocabEntry } from '../types';
import { toast } from '../toast';

export const HL_COLORS = ['#fde047', '#86efac', '#7dd3fc', '#f9a8d4', '#fdba74', '#c4b5fd'];

interface Props {
  colors?: string[];
  text: string;
  context: string;
  page: number;
  paper: Paper;
  highlight: Highlight | null;
  hlStyle: HlStyle;
  onColor(c: string): void;
  onStyle(s: HlStyle): void;
  onDelete(): void;
  onClose(): void;
}

export function LookupPanel(p: Props) {
  const [res, setRes] = useState<LookupResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [known, setKnown] = useState<VocabEntry | null>(null);
  const canLookup = p.text.length > 0 && p.text.length <= 400 && /[A-Za-z]/.test(p.text);

  useEffect(() => {
    let alive = true;
    setRes(null);
    setKnown(null);
    if (!canLookup) return;
    setLoading(true);
    lookup(p.text).then(async (r) => {
      if (!alive) return;
      setRes(r);
      setLoading(false);
      if (r.isWord) setKnown((await findVocab(r)) ?? null);
    });
    return () => { alive = false; };
  }, [p.text]);

  const add = async () => {
    if (!res) return;
    const { entry, existed } = await addToVocab(res, {
      paperId: p.paper.id, paperTitle: p.paper.title, page: p.page, context: p.context, at: Date.now(),
    });
    setKnown(entry);
    if (existed) toast(`‘${entry.word}’ 이미 단어장에 있어요 — 벌써 ${entry.count}번째 몰랐어요!`, 'warn');
    else toast(`‘${entry.word}’ 단어장에 추가했어요`);
  };

  const style = p.highlight?.style ?? p.hlStyle;

  return (
    <div className="panel" onPointerDown={(e) => e.stopPropagation()}>
      <div className="panel-row">
        <div className="swatches">
          {(p.colors ?? HL_COLORS).map((c) => (
            <button key={c} className={'swatch' + (p.highlight?.color === c ? ' on' : '')} style={{ background: c }} onClick={() => p.onColor(c)} aria-label="색칠" />
          ))}
        </div>
        <div className="seg">
          {([['highlight', '형광'], ['underline', '밑줄'], ['strike', '취소선']] as const).map(([k, label]) => (
            <button key={k} className={style === k ? 'on' : ''} onClick={() => p.onStyle(k)}>{label}</button>
          ))}
        </div>
        <button className="ghost" onClick={() => navigator.clipboard?.writeText(p.text).then(() => toast('복사했어요'))}>복사</button>
        {p.highlight && <button className="ghost danger" onClick={p.onDelete}>삭제</button>}
        <button className="ghost close" onClick={p.onClose} aria-label="닫기">✕</button>
      </div>

      {canLookup && (
        <div className="lookup">
          {loading && <div className="muted">검색 중…</div>}
          {res && (
            <>
              <div className="lk-head">
                <span className="lk-word">{res.isWord ? res.headword : ''}</span>
                {res.phonetic && <span className="muted">{res.phonetic}</span>}
                {known && (
                  <span className={'badge' + (known.count >= 2 ? ' hot' : '')}>단어장에 있음 · {known.count}번 몰랐음</span>
                )}
              </div>
              {res.isWord && res.ko.length > 0 ? (
                <ul className="lk-ko">
                  {res.ko.map((k, i) => <li key={i}><b>{k.pos}</b> {k.terms.join(', ')}</li>)}
                </ul>
              ) : (
                res.koText && <div className="lk-trans">{res.koText}</div>
              )}
              {res.isWord && res.en.length > 0 && (
                <details className="lk-en">
                  <summary>영영 뜻</summary>
                  {res.en.map((m, i) => (
                    <div key={i}><b>{m.pos}</b><ol>{m.defs.map((d, j) => <li key={j}>{d}</li>)}</ol></div>
                  ))}
                </details>
              )}
              {res.error && <div className="muted">{res.error}</div>}
              {res.isWord && (
                <div className="lk-actions">
                  <button className={known ? 'primary hot' : 'primary'} onClick={add}>
                    {known ? `또 몰랐어요 (+1)` : '단어장에 추가'}
                  </button>
                  <a className="ghost" href={`https://en.dict.naver.com/#/search?query=${encodeURIComponent(res.headword)}`} target="_blank" rel="noreferrer">네이버 사전</a>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
