import { useState } from 'react';

const PALETTE = [
  '#000000', '#374151', '#6b7280', '#9ca3af', '#d1d5db', '#ffffff',
  '#7f1d1d', '#dc2626', '#f87171', '#fecaca', '#c2410c', '#f97316',
  '#fdba74', '#a16207', '#eab308', '#fde047', '#fef08a', '#3f6212',
  '#16a34a', '#4ade80', '#bbf7d0', '#0f766e', '#14b8a6', '#99f6e4',
  '#1e3a8a', '#2563eb', '#60a5fa', '#bfdbfe', '#4c1d95', '#9333ea',
  '#c084fc', '#e9d5ff', '#9d174d', '#db2777', '#f472b6', '#fbcfe8',
];

/** Popover palette: presets, any color via the system picker, and the user's saved colors. */
export function ColorPicker({ value, custom, onPick, onCustom, onClose }: {
  value: string;
  custom: string[];
  onPick(c: string): void;
  onCustom(list: string[]): void;
  onClose(): void;
}) {
  const [draft, setDraft] = useState(value);
  const save = () => {
    const c = draft.toLowerCase();
    onCustom([c, ...custom.filter((x) => x !== c)].slice(0, 8));
    onPick(c);
  };
  return (
    <>
      <div className="cp-backdrop no-gesture" onPointerDown={onClose} />
      <div className="colorpicker no-gesture" onPointerDown={(e) => e.stopPropagation()}>
        <div className="cp-grid">
          {PALETTE.map((c) => (
            <button key={c} className={'cp-sw' + (value === c ? ' on' : '')} style={{ background: c }} onClick={() => { onPick(c); onClose(); }} aria-label={c} />
          ))}
        </div>
        <div className="cp-row">
          <input type="color" value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="직접 고르기" />
          <span className="cp-hex">{draft}</span>
          <button className="primary small-btn" onClick={() => { save(); onClose(); }}>내 색에 저장</button>
        </div>
        {custom.length > 0 && (
          <div className="cp-custom">
            <div className="small muted">내 색 (길게 누르거나 우클릭하면 삭제)</div>
            <div className="cp-grid">
              {custom.map((c) => (
                <button
                  key={c}
                  className={'cp-sw' + (value === c ? ' on' : '')}
                  style={{ background: c }}
                  onClick={() => { onPick(c); onClose(); }}
                  onContextMenu={(e) => { e.preventDefault(); onCustom(custom.filter((x) => x !== c)); }}
                  aria-label={c}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
