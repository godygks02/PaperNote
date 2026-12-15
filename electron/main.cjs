// Electron shell for the Windows desktop app.
// The built web app (dist/) is served from a fixed custom origin (app://papernote)
// so IndexedDB data (papers, notes, vocabulary) stays put across updates.
const { app, BrowserWindow, protocol, net, shell, Menu, ipcMain } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const DIST = path.join(__dirname, '..', 'dist');
const DEV_URL = process.env.PAPERNOTE_DEV_URL; // e.g. http://localhost:5173 for live reload

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

if (!app.requestSingleInstanceLock()) app.quit();

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 700,
    minHeight: 500,
    backgroundColor: '#111318',
    title: 'PaperNote',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, preload: path.join(__dirname, 'preload.cjs') },
  });
  win.loadURL(DEV_URL || 'app://papernote/index.html');

  // Links (e.g. Naver dictionary) open in the system browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://') && !(DEV_URL && url.startsWith(DEV_URL))) {
      e.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });
  // Pinch zoom is handled by the app itself, not by Chromium page zoom.
  win.webContents.setVisualZoomLevelLimits(1, 1);
}

/**
 * GET a Zotero file URL, stopping at the redirect to S3 so the API key header is not forwarded there.
 * Resolves with `location` for a redirect, otherwise with the response itself.
 */
function zoteroFile(url, apiKey) {
  return new Promise((resolve, reject) => {
    const req = net.request({ url, redirect: 'manual', headers: { 'Zotero-API-Key': apiKey } });
    req.on('redirect', (status, _method, location) => resolve({ status, location })); // not followed, so Electron cancels it
    req.on('response', (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const ok = res.statusCode >= 200 && res.statusCode < 300;
        resolve({ status: res.statusCode, data: ok ? new Uint8Array(Buffer.concat(chunks)) : null });
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  protocol.handle('app', (req) => {
    const { pathname } = new URL(req.url);
    const file = path.normalize(path.join(DIST, decodeURIComponent(pathname)));
    if (!file.startsWith(DIST)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  // Zotero file downloads redirect to S3, which sends no CORS headers; fetch them here instead.
  ipcMain.handle('fetch-binary', async (_e, url, apiKey) => {
    if (typeof url !== 'string' || !url.startsWith('https://api.zotero.org/')) throw new Error('blocked url');
    const z = await zoteroFile(url, String(apiKey ?? ''));
    if (!z.location) return { status: z.status, data: z.data };
    const r = await net.fetch(z.location);
    return { status: r.status, data: r.ok ? new Uint8Array(await r.arrayBuffer()) : null };
  });
  createWindow();
});

app.on('window-all-closed', () => app.quit());
