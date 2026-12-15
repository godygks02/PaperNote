import { useEffect, useState } from 'react';
import { db } from './db';
import { Library } from './Library';
import { Reader } from './reader/Reader';
import { Vocab } from './Vocab';
import { Toaster, toast } from './toast';
import type { Paper, Settings } from './types';
import { keyInfo } from './zotero';

type Route =
  | { name: 'library' }
  | { name: 'vocab' }
  | { name: 'settings' }
  | { name: 'reader'; paperId: string; page?: number };

export function App() {
  const [route, setRoute] = useState<Route>({ name: 'library' });
  const [settings, setSettings] = useState<Settings | null>(null);
  const [paper, setPaper] = useState<Paper | null>(null);

  useEffect(() => { db.getSettings().then(setSettings); }, []);

  // History integration → Android back button / browser back work naturally.
  const go = (r: Route) => { history.pushState(r, ''); setRoute(r); };
  useEffect(() => {
    history.replaceState({ name: 'library' }, '');
    const onPop = (e: PopStateEvent) => setRoute((e.state as Route) ?? { name: 'library' });
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Android back button (called from MainActivity): any screen → library; on library, 'root' lets the app ask to exit.
  useEffect(() => {
    const w = window as unknown as { __papernoteBack?: () => string };
    w.__papernoteBack = () => {
      if (route.name === 'library') return 'root';
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); // save any note being typed
      const home: Route = { name: 'library' };
      history.replaceState(home, '');
      setRoute(home);
      return 'handled';
    };
    return () => { delete w.__papernoteBack; };
  }, [route]);

  useEffect(() => {
    if (route.name !== 'reader') return;
    db.getPaper(route.paperId).then((p) => (p ? setPaper(p) : (toast('논문을 찾을 수 없어요', 'error'), setRoute({ name: 'library' }))));
  }, [route]);

  // Android: the strips behind the status / navigation bar are drawn by the native side (MainActivity), so tell it our colors.
  useEffect(() => {
    const native = (window as unknown as { PaperNoteNative?: { setBars(color: string, dark: boolean): void } }).PaperNoteNative;
    if (!native) return;
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const sync = () => {
      const reader = document.querySelector('.reader');
      const color = getComputedStyle(reader ?? document.documentElement).getPropertyValue(reader ? (settings?.hideTopbar ? '--canvas' : '--surface') : '--bg');
      native.setBars(color.trim(), mq.matches || (!!reader && !!settings?.pdfDark));
    };
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, [route, settings, paper]);

  const saveSettings = (s: Settings) => { setSettings(s); db.putSettings(s); };

  if (!settings) return null;

  if (route.name === 'reader') {
    return (
      <>
        {paper?.id === route.paperId && (
          <Reader
            key={paper.id + ':' + (route.page ?? '')}
            paper={paper}
            settings={settings}
            initialPage={route.page}
            onBack={() => history.back()}
            onSettings={saveSettings}
          />
        )}
        <Toaster />
      </>
    );
  }

  return (
    <div className="shell">
      <nav className="nav">
        <div className="brand">PaperNote</div>
        <button className={route.name === 'library' ? 'on' : ''} onClick={() => go({ name: 'library' })}>📄 논문</button>
        <button className={route.name === 'vocab' ? 'on' : ''} onClick={() => go({ name: 'vocab' })}>📒 단어장</button>
        <button className={route.name === 'settings' ? 'on' : ''} onClick={() => go({ name: 'settings' })}>⚙ 설정</button>
      </nav>
      <main className="main">
        {route.name === 'library' && <Library settings={settings} onSettings={saveSettings} onOpen={(p) => go({ name: 'reader', paperId: p.id })} />}
        {route.name === 'vocab' && <Vocab onJump={(paperId, page) => go({ name: 'reader', paperId, page })} />}
        {route.name === 'settings' && <SettingsPage settings={settings} onSave={saveSettings} />}
      </main>
      <Toaster />
    </div>
  );
}

function SettingsPage({ settings, onSave }: { settings: Settings; onSave(s: Settings): void }) {
  const [s, setS] = useState(settings);
  const [check, setCheck] = useState('');
  /** Look the key up on zotero.org: fill in the numeric User ID and report what the key may read. */
  const verify = async (cur: Settings): Promise<Settings> => {
    try {
      const info = await keyInfo(cur.zoteroApiKey);
      const next = { ...cur, zoteroUserId: String(info.userID) };
      setS(next);
      const yes = (b: boolean) => (b ? '✓' : '✗');
      const fixed = cur.zoteroUserId && cur.zoteroUserId !== String(info.userID) ? ` (입력한 ${cur.zoteroUserId} → ${info.userID}로 고쳤어요)` : '';
      setCheck(`연결됨: ${info.username} · User ID ${info.userID}${fixed} · 내 라이브러리 읽기 ${yes(info.libraryAccess)} · PDF 파일 ${yes(info.filesAccess)} · 그룹 ${yes(info.groupsAccess)}`);
      return next;
    } catch (e) {
      setCheck((e as Error).message);
      return cur;
    }
  };
  return (
    <div className="page settings">
      <h2>설정</h2>
      <section className="card">
        <h3>Zotero 연동</h3>
        <p className="muted small">
          zotero.org 로그인 → Settings → <b>Security</b> 에서 “Your user ID”를 확인하고, “Create new private key”로 라이브러리 읽기 권한 API Key를 만드세요.
        </p>
        <label>API Key<input value={s.zoteroApiKey} type="password" onChange={(e) => { setS({ ...s, zoteroApiKey: e.target.value.trim() }); setCheck(''); }} /></label>
        <label>User ID <span className="muted small">(비워 두면 키로 자동 입력)</span><input value={s.zoteroUserId} inputMode="numeric" onChange={(e) => setS({ ...s, zoteroUserId: e.target.value.trim() })} /></label>
        <div className="row-btns" style={{ marginTop: 10 }}>
          <button className="ghost" disabled={!s.zoteroApiKey} onClick={() => verify(s)}>연결 확인</button>
        </div>
        {check && <div className="card diag small">{check}</div>}
      </section>
      <section className="card">
        <h3>필기</h3>
        <label className="row">
          <input type="checkbox" checked={s.penOnly} onChange={(e) => setS({ ...s, penOnly: e.target.checked })} />
          펜 전용 모드 — 손가락은 이동/확대만, 필기는 S펜으로만
        </label>
      </section>
      <button className="primary" onClick={async () => {
        const fixed = s.zoteroApiKey ? await verify(s) : s;
        onSave(fixed);
        toast('저장했어요');
      }}>저장</button>
    </div>
  );
}
