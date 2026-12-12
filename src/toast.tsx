import { useEffect, useState } from 'react';

type Kind = 'info' | 'warn' | 'error';
interface T { id: number; msg: string; kind: Kind }
let listeners: ((t: T) => void)[] = [];
let n = 0;

export function toast(msg: string, kind: Kind = 'info') {
  const t = { id: ++n, msg, kind };
  listeners.forEach((l) => l(t));
}

export function Toaster() {
  const [items, setItems] = useState<T[]>([]);
  useEffect(() => {
    const l = (t: T) => {
      setItems((xs) => [...xs, t]);
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== t.id)), t.kind === 'warn' ? 4200 : 2800);
    };
    listeners.push(l);
    return () => { listeners = listeners.filter((x) => x !== l); };
  }, []);
  return (
    <div className="toaster">
      {items.map((t) => <div key={t.id} className={`toast toast-${t.kind}`}>{t.msg}</div>)}
    </div>
  );
}
