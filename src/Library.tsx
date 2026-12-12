import { useEffect, useRef, useState, type ReactNode } from 'react';
import { db } from './db';
import { openPdf, readTitle } from './pdf';
import { uid, type Folder, type Paper, type ReadStatus, type Settings } from './types';
import { countAll, downloadPdf, keyInfo, listCollections, listGroups, listItems, userLib, type ZCollection, type ZGroup, type ZItem, type ZLib } from './zotero';
import { toast } from './toast';

export async function importPdf(data: ArrayBuffer, fallbackTitle: string, extra: Partial<Paper> = {}): Promise<Paper> {
  const doc = await openPdf(data);
  const meta = await readTitle(doc);
  const p: Paper = {
    id: uid(),
    title: extra.title || meta.title || fallbackTitle.replace(/\.pdf$/i, ''),
    authors: extra.authors || meta.author,
    addedAt: Date.now(),
    numPages: doc.numPages,
    ...extra,
  };
  await db.putPdf(p.id, data);
  await db.putPaper(p);
  doc.destroy();
  return p;
}

const STATUS: Record<ReadStatus, { label: string; next: ReadStatus }> = {
  unread: { label: '아직 안 읽음', next: 'reading' },
  reading: { label: '읽는 중', next: 'done' },
  done: { label: '다 읽음', next: 'unread' },
};
type FolderSel = 'all' | 'none' | string;

export function Library({ settings, onOpen, onSettings }: { settings: Settings; onOpen(p: Paper): void; onSettings(s: Settings): void }) {
  const [papers, setPapers] = useState<Paper[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [folder, setFolder] = useState<FolderSel>('all');
  const [statusF, setStatusF] = useState<'all' | ReadStatus>('all');
  const [tab, setTab] = useState<'local' | 'zotero'>('local');
  const [busy, setBusy] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = async () => {
    const [ps, fs] = await Promise.all([db.listPapers(), db.listFolders()]);
    setPapers(ps.sort((a, b) => (b.openedAt ?? b.addedAt) - (a.openedAt ?? a.addedAt)));
    setFolders(fs.sort((a, b) => a.name.localeCompare(b.name)));
  };
  useEffect(() => { refresh(); }, []);

  const targetFolder = folder !== 'all' && folder !== 'none' ? folder : null;
  const isUnfiled = (p: Paper) => !p.folderId || !folders.some((f) => f.id === p.folderId);

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    let last: Paper | null = null;
    const list = Array.from(files); // FileList empties once the input is reset
    for (const f of list) {
      if (!/pdf$/i.test(f.type) && !/\.pdf$/i.test(f.name)) continue;
      setBusy(`${f.name} 불러오는 중…`);
      try { last = await importPdf(await f.arrayBuffer(), f.name, { folderId: targetFolder }); }
      catch { toast(`${f.name}: PDF를 열 수 없어요`, 'error'); }
    }
    setBusy('');
    await refresh();
    if (last && list.length === 1) onOpen(last);
  };

  const update = async (p: Paper, patch: Partial<Paper>) => {
    const cur = (await db.getPaper(p.id)) ?? p;
    await db.putPaper({ ...cur, ...patch });
    refresh();
  };

  const remove = async (p: Paper) => {
    if (!confirm(`"${p.title}"와 필기를 삭제할까요? (단어장은 유지)`)) return;
    await db.deletePaper(p.id);
    refresh();
  };

  // inline name editor (window.prompt is not available in Electron)
  const [editing, setEditing] = useState<{ id: string | null; value: string } | null>(null);
  const saveEditing = async () => {
    if (!editing) return;
    const name = editing.value.trim();
    const target = editing.id ? folders.find((f) => f.id === editing.id) : null;
    setEditing(null);
    if (!name) return;
    if (target) { await db.putFolder({ ...target, name }); await refresh(); return; }
    const f: Folder = { id: uid(), name, createdAt: Date.now() };
    await db.putFolder(f);
    await refresh();
    setFolder(f.id);
  };
  const nameInput = (
    <input
      className="fchip-input"
      autoFocus
      placeholder="폴더 이름"
      value={editing?.value ?? ''}
      onChange={(e) => setEditing((x) => x && { ...x, value: e.target.value })}
      onKeyDown={(e) => { if (e.key === 'Enter') saveEditing(); if (e.key === 'Escape') setEditing(null); }}
      onBlur={saveEditing}
    />
  );
  const deleteFolder = async (f: Folder) => {
    const inside = papers.filter((x) => x.folderId === f.id);
    const msg = inside.length ? `\n안의 논문 ${inside.length}개는 '미분류'로 옮겨져요.` : '';
    if (!confirm(`"${f.name}" 폴더를 삭제할까요?${msg}`)) return;
    for (const p of inside) await db.putPaper({ ...p, folderId: null });
    await db.deleteFolder(f.id);
    setFolder('all');
    refresh();
  };

  const dropTo = async (target: string | null) => {
    const p = papers.find((x) => x.id === dragId);
    setDragId(null); setDropOn(null);
    if (p && (isUnfiled(p) ? null : p.folderId) !== target) {
      await update(p, { folderId: target });
      toast(`"${p.title}" → ${target ? folders.find((f) => f.id === target)?.name : '미분류'}`);
    }
  };
  const dropProps = (key: string, target: string | null) => ({
    onDragOver: (e: React.DragEvent) => { if (dragId) { e.preventDefault(); e.stopPropagation(); setDropOn(key); } },
    onDragLeave: () => setDropOn((d) => (d === key ? null : d)),
    onDrop: (e: React.DragEvent) => { if (dragId) { e.preventDefault(); e.stopPropagation(); dropTo(target); } },
  });

  const inFolder = papers.filter((p) => folder === 'all' || (folder === 'none' ? isUnfiled(p) : p.folderId === folder));
  const shown = inFolder.filter((p) => statusF === 'all' || (p.status ?? 'unread') === statusF);
  const curFolder = folders.find((f) => f.id === folder);

  return (
    <div
      className="page"
      onDragOver={(e) => { if (!dragId) e.preventDefault(); }}
      onDrop={(e) => { if (!dragId) { e.preventDefault(); onFiles(e.dataTransfer.files); } }}
    >
      <div className="tabs">
        <button className={tab === 'local' ? 'on' : ''} onClick={() => setTab('local')}>내 논문 ({papers.length})</button>
        <button className={tab === 'zotero' ? 'on' : ''} onClick={() => setTab('zotero')}>Zotero</button>
        <div className="spacer" />
        {tab === 'local' && <button className="primary" onClick={() => fileRef.current?.click()}>+ PDF 불러오기</button>}
        <input ref={fileRef} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(e) => { onFiles(e.target.files); e.target.value = ''; }} />
      </div>
      {busy && <div className="muted pad">{busy}</div>}

      {tab === 'local' && (
        <>
          <div className="folders">
            <button className={'fchip' + (folder === 'all' ? ' on' : '')} onClick={() => setFolder('all')}>전체 <span>{papers.length}</span></button>
            <button className={'fchip' + (folder === 'none' ? ' on' : '') + (dropOn === 'none' ? ' drop' : '')} onClick={() => setFolder('none')} {...dropProps('none', null)}>
              미분류 <span>{papers.filter(isUnfiled).length}</span>
            </button>
            {folders.map((f) => editing?.id === f.id ? <span key={f.id}>{nameInput}</span> : (
              <button key={f.id} className={'fchip' + (folder === f.id ? ' on' : '') + (dropOn === f.id ? ' drop' : '')} onClick={() => setFolder(f.id)} {...dropProps(f.id, f.id)}>
                📁 {f.name} <span>{papers.filter((p) => p.folderId === f.id).length}</span>
              </button>
            ))}
            {editing && editing.id === null ? nameInput : <button className="fchip add" onClick={() => setEditing({ id: null, value: '' })}>+ 새 폴더</button>}
          </div>

          <div className="filterbar">
            <div className="seg">
              {(['all', 'unread', 'reading', 'done'] as const).map((k) => (
                <button key={k} className={statusF === k ? 'on' : ''} onClick={() => setStatusF(k)}>
                  {k !== 'all' && <i className={`light ${k}`} />}{k === 'all' ? '전체' : STATUS[k].label}
                </button>
              ))}
            </div>
            <div className="spacer" />
            {curFolder && (
              <>
                <button className="ghost small" onClick={() => setEditing({ id: curFolder.id, value: curFolder.name })}>이름 변경</button>
                <button className="ghost small danger" onClick={() => deleteFolder(curFolder)}>폴더 삭제</button>
              </>
            )}
          </div>

          {shown.length === 0 ? (
            <div className="empty">
              <p>{papers.length ? '이 조건에 맞는 논문이 없어요.' : '아직 논문이 없어요.'}</p>
              <p className="muted">
                PDF를 불러오거나(드래그 앤 드롭 가능) Zotero 탭에서 가져오세요.
                {curFolder && ` 지금 불러오면 "${curFolder.name}" 폴더에 들어가요.`}
              </p>
            </div>
          ) : (
            <div className="grid">
              {shown.map((p) => {
                const st = p.status ?? 'unread';
                return (
                  <div
                    key={p.id}
                    className={'card paper-card' + (dragId === p.id ? ' dragging' : '')}
                    onClick={() => onOpen(p)}
                    draggable
                    onDragStart={(e) => { setDragId(p.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', p.id); }}
                    onDragEnd={() => { setDragId(null); setDropOn(null); }}
                  >
                    <button
                      className="light-btn"
                      title={`${STATUS[st].label} (눌러서 변경)`}
                      aria-label={STATUS[st].label}
                      onClick={(e) => { e.stopPropagation(); update(p, { status: STATUS[st].next }); }}
                    >
                      <i className={`light ${st}`} />
                    </button>
                    <div className="pc-title">{p.title}</div>
                    <div className="muted small">{[p.authors, p.year].filter(Boolean).join(' · ')}</div>
                    <div className="pc-foot">
                      <span className="muted small">
                        {p.numPages ? `${p.lastPage ?? 1} / ${p.numPages}쪽` : ''} {p.zoteroKey && <span className="tag">Zotero</span>}
                      </span>
                      <div className="pc-actions" onClick={(e) => e.stopPropagation()}>
                        <select
                          className="mini"
                          value={isUnfiled(p) ? '' : p.folderId!}
                          onChange={(e) => update(p, { folderId: e.target.value || null })}
                          title="폴더 이동"
                        >
                          <option value="">📁 미분류</option>
                          {folders.map((f) => <option key={f.id} value={f.id}>📁 {f.name}</option>)}
                        </select>
                        <button className="ghost danger small" onClick={() => remove(p)}>삭제</button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {tab === 'zotero' && <ZoteroBrowser settings={settings} papers={papers} onImported={async (p) => { await refresh(); onOpen(p); }} onOpen={onOpen} onSettings={onSettings} />}
    </div>
  );
}

function ZoteroBrowser({ settings, papers, onImported, onOpen, onSettings }: { settings: Settings; papers: Paper[]; onImported(p: Paper): void; onOpen(p: Paper): void; onSettings(s: Settings): void }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<ZItem[]>([]);
  const [total, setTotal] = useState(0);
  const [cols, setCols] = useState<ZCollection[]>([]);
  const [col, setCol] = useState('');
  const [groups, setGroups] = useState<ZGroup[]>([]);
  const [lib, setLib] = useState<ZLib>(() => { try { return localStorage.getItem('pn-zlib') || ''; } catch { return ''; } });
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [dl, setDl] = useState('');
  const [offset, setOffset] = useState(0);
  const [diag, setDiag] = useState<ReactNode>(null);
  const configured = !!(settings.zoteroUserId && settings.zoteroApiKey);
  const curLib = lib && (lib === userLib(settings) || groups.some((g) => `groups/${g.id}` === lib)) ? lib : userLib(settings);

  /** Explain an empty list: wrong User ID, items only in a group, or nothing synced to zotero.org. */
  const diagnose = async () => {
    try {
      const info = await keyInfo(settings.zoteroApiKey);
      if (String(info.userID) !== settings.zoteroUserId) {
        setDiag(
          <>
            <b>User ID가 API Key와 맞지 않아요.</b> 이 키의 주인은 <b>{info.username}</b> (User ID <b>{info.userID}</b>)인데 설정에는 {settings.zoteroUserId}이 들어 있어요.
            <div><button className="primary small-btn" onClick={() => onSettings({ ...settings, zoteroUserId: String(info.userID) })}>User ID를 {info.userID}로 고치기</button></div>
          </>,
        );
        return;
      }
      if (!info.libraryAccess && curLib === userLib(settings)) {
        setDiag(<><b>이 API Key에 ‘내 라이브러리 읽기’ 권한이 없어요.</b> zotero.org → Settings → Security → 키 편집에서 <b>Allow library access</b>를 켜세요.</>);
        return;
      }
      const n = await countAll(settings, curLib);
      if (n === 0) {
        const withItems = groups.filter((g) => g.numItems > 0);
        setDiag(
          <>
            <b>zotero.org의 {curLib.startsWith('groups/') ? '이 그룹' : '내 라이브러리'}에 항목이 0개예요.</b> (키 주인: {info.username})
            <ul>
              {withItems.length > 0 && <li>논문이 <b>그룹 라이브러리</b>에 있는 것 같아요 → 위의 라이브러리 선택에서 {withItems.map((g) => `‘${g.name}’`).join(', ')}을(를) 골라 보세요.</li>}
              <li>Zotero 데스크톱 → 편집 → 설정 → <b>동기화</b>에 로그인된 계정이 <b>{info.username}</b>인지 확인하세요. 다른 계정이면 그 계정에서 API Key를 새로 만들어야 해요.</li>
              <li>브라우저에서 <b>zotero.org/{info.username}/library</b>를 열어 논문이 보이는지 확인하세요. 거기도 비어 있으면 아직 동기화가 안 된 거예요 (Zotero 오른쪽 위 동기화 버튼의 오류 표시 확인).</li>
              <li>PDF까지 가져오려면 같은 동기화 화면의 <b>파일 동기화</b>에서 “내 라이브러리의 첨부 파일 동기화”를 체크하세요.</li>
            </ul>
          </>,
        );
        return;
      }
      setDiag(<>라이브러리에는 항목이 {n}개 있지만 이 조건(컬렉션/검색어)에 맞는 논문이 없어요.</>);
    } catch (e) {
      setDiag((e as Error).message);
    }
  };

  const load = async (start = 0) => {
    setLoading(true); setErr(''); setDiag(null);
    try {
      const r = await listItems(settings, curLib, { q, collection: col || undefined, start });
      setItems(start ? [...items, ...r.items] : r.items);
      setTotal(r.total);
      setOffset(start + r.fetched);
      if (!start && !r.items.length) diagnose();
    } catch (e) {
      setErr((e as Error).message);
      setItems([]);
      diagnose();
    }
    setLoading(false);
  };

  useEffect(() => {
    if (!configured) return;
    listGroups(settings).then(setGroups).catch(() => setGroups([]));
  }, [configured, settings.zoteroUserId, settings.zoteroApiKey]);
  useEffect(() => {
    if (!configured) return;
    setCols([]);
    listCollections(settings, curLib).then(setCols).catch(() => {});
  }, [configured, curLib]);
  useEffect(() => { if (configured) load(0); }, [col, configured, curLib]);

  const pickLib = (v: string) => {
    setLib(v);
    setCol('');
    try { localStorage.setItem('pn-zlib', v); } catch { /* noop */ }
  };

  const open = async (it: ZItem) => {
    const existing = papers.find((p) => p.zoteroKey === it.key);
    if (existing) return onOpen(existing);
    setDl(it.key);
    try {
      const data = await downloadPdf(settings, curLib, it.key);
      const p = await importPdf(data, it.title, { title: it.title, authors: it.creators, year: it.year, zoteroKey: it.key });
      onImported(p);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
    setDl('');
  };

  if (!configured) {
    return (
      <div className="empty">
        <p>Zotero 연결이 필요해요.</p>
        <p className="muted">설정에 Zotero API Key를 넣으세요. User ID는 키로 자동으로 찾아줘요.<br />zotero.org → Settings → Security에서 키를 만들 수 있어요.</p>
      </div>
    );
  }

  return (
    <div>
      <form className="zbar" onSubmit={(e) => { e.preventDefault(); load(0); }}>
        <select value={curLib} onChange={(e) => pickLib(e.target.value)} title="라이브러리">
          <option value={userLib(settings)}>📚 내 라이브러리</option>
          {groups.map((g) => <option key={g.id} value={`groups/${g.id}`}>👥 {g.name} ({g.numItems})</option>)}
        </select>
        <select value={col} onChange={(e) => setCol(e.target.value)}>
          <option value="">전체 항목</option>
          {cols.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
        </select>
        <input placeholder="제목·저자 검색" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="primary" type="submit">검색</button>
      </form>
      {err && <div className="error pad">{err}</div>}
      <div className="zlist">
        {items.map((it) => {
          const have = papers.some((p) => p.zoteroKey === it.key);
          return (
            <div key={it.key} className="zitem" onClick={() => open(it)}>
              <div>
                <div className="pc-title">{it.title}</div>
                <div className="muted small">{[it.creators, it.year].filter(Boolean).join(' · ')}</div>
              </div>
              <span className={'tag' + (have ? ' ok' : '')}>{dl === it.key ? '다운로드 중…' : have ? '열기' : 'PDF 가져오기'}</span>
            </div>
          );
        })}
        {loading && <div className="muted pad">불러오는 중…</div>}
        {!loading && offset < total && <button className="ghost wide" onClick={() => load(offset)}>더 보기</button>}
        {!loading && !items.length && (diag ? <div className="card diag">{diag}</div> : !err && <div className="muted pad">항목이 없어요. 원인을 확인하는 중…</div>)}
      </div>
    </div>
  );
}
