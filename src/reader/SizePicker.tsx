import { useState } from 'react';

export const PEN_SIZES = [1.2, 2.2, 4];
export const PEN_MIN = 0.4;
export const PEN_MAX = 12;

/** Popover for a free pen width: slider + preview, and the user's saved widths.
 *  onPick previews live; onDone fires once on close with the final width and saved list. */
export function SizePicker({ value, custom, onPick, onDone }: {
  value: number;
  custom: number[];
  onPick(s: number): void;
  onDone(size: number, custom: number[]): void;
}) {
  const [draft, setDraft] = useState(value);
  const [list, setList] = useState(custom);
  const pick = (s: number) => { setDraft(s); onPick(s); };
  const save = () => {
    const s = Math.round(draft * 10) / 10;
    onDone(s, [...list.filter((x) => x !== s), s].sort((a, b) => a - b).slice(-6));
  };
  return (
    <>
      <div className="cp-backdrop no-gesture" onPointerDown={() => onDone(draft, list)} />
      <div className="colorpicker no-gesture" onPointerDown={(e) => e.stopPropagation()}>
        <div className="sp-preview"><i style={{ height: Math.max(1, draft * 1.5) }} /></div>
        <div className="cp-row">
          <input
            type="range"
            min={PEN_MIN}
            max={PEN_MAX}
            step={0.1}
            value={draft}
            onChange={(e) => pick(+e.target.value)}
            style={{ flex: 1 }}
            aria-label="펜 굵기"
          />
          <span className="cp-hex" style={{ flex: 'none', width: 34, textAlign: 'right' }}>{draft.toFixed(1)}</span>
        </div>
        <button className="primary small-btn" onClick={save}>내 굵기에 저장</button>
        {list.length > 0 && (
          <div className="cp-custom">
            <div className="small muted">내 굵기 (길게 누르거나 우클릭하면 삭제)</div>
            <div className="sp-list">
              {list.map((s) => (
                <button
                  key={s}
                  className={'size' + (draft === s ? ' on' : '')}
                  onClick={() => onDone(s, list)}
                  onContextMenu={(e) => { e.preventDefault(); setList(list.filter((x) => x !== s)); }}
                  title={`굵기 ${s}`}
                >
                  <i style={{ width: Math.min(26, s * 2.5), height: Math.min(26, s * 2.5) }} />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
