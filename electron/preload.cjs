// Exposes a tiny native bridge to the web app (runs in the sandboxed preload).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('papernote', {
  /** GET a Zotero API URL from the main process (no CORS), following redirects to file storage. */
  fetchBinary: (url, apiKey) => ipcRenderer.invoke('fetch-binary', url, apiKey),
});
