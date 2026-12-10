// Klang Audio for Windows: the window, the local-file protocol and the folder scanner.
const { app, BrowserWindow, ipcMain, dialog, protocol, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');

const AUDIO = /\.(mp3|flac|wav|ogg|oga|opus|m4a|aac|wma|aiff?|webm)$/i;
const MIME = {
  mp3: 'audio/mpeg', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
  m4a: 'audio/mp4', aac: 'audio/aac', wma: 'audio/x-ms-wma', aif: 'audio/aiff', aiff: 'audio/aiff', webm: 'audio/webm',
};

// One origin for the app and its music, so the equaliser and meter may read the sound.
protocol.registerSchemesAsPrivileged([
  { scheme: 'klang', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

/** Files the user added (folders or single files): the only ones the app may play. */
const allowed = new Set();
const allowedDirs = new Set();
const isAllowed = (p) => {
  const n = path.normalize(p);
  if (allowed.has(n)) return true;
  for (const d of allowedDirs) if (n.startsWith(d + path.sep)) return true;
  return false;
};

function mediaResponse(req, file) {
  let st;
  try { st = fs.statSync(file); } catch { return new Response('not found', { status: 404 }); }
  const type = MIME[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream';
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
  if (m) {
    let start = m[1] ? parseInt(m[1], 10) : 0;
    let end = m[2] ? parseInt(m[2], 10) : st.size - 1;
    if (!m[1] && m[2]) { start = Math.max(0, st.size - parseInt(m[2], 10)); end = st.size - 1; }
    end = Math.min(end, st.size - 1);
    if (start > end || start >= st.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), {
      status: 206,
      headers: { 'Content-Type': type, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes' },
    });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)), {
    headers: { 'Content-Type': type, 'Content-Length': String(st.size), 'Accept-Ranges': 'bytes' },
  });
}

function appFile(rel) {
  const root = path.join(__dirname, 'app');
  const file = path.normalize(path.join(root, rel || 'index.html'));
  if (!file.startsWith(root + path.sep)) return new Response('no', { status: 403 });
  const ext = path.extname(file).slice(1);
  const type = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', ttf: 'font/ttf', png: 'image/png', svg: 'image/svg+xml' }[ext] || 'application/octet-stream';
  try { return new Response(fs.readFileSync(file), { headers: { 'Content-Type': type } }); } catch { return new Response('not found', { status: 404 }); }
}

function scan(dir, out, depth = 0) {
  if (depth > 12 || out.length > 20000) return;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) scan(p, out, depth + 1);
    else if (e.isFile() && AUDIO.test(e.name)) out.push(p);
  }
}

/** Title, artist, album and length from the file's tags; the file name when it has none. */
async function describe(files, onProgress) {
  let mm = null;
  try { mm = require('music-metadata'); } catch { /* tags are optional */ }
  const out = new Array(files.length);
  let next = 0, done = 0;
  async function worker() {
    while (next < files.length) {
      const i = next++;
      const f = files[i];
      const base = path.basename(f).replace(/\.[^.]+$/, '');
      const dash = base.split(' - ');
      const t = { path: f, title: dash.length > 1 ? dash.slice(1).join(' - ') : base, artist: dash.length > 1 ? dash[0] : '', album: path.basename(path.dirname(f)), dur: 0, ext: path.extname(f).slice(1).toLowerCase() };
      if (mm) {
        try {
          const m = await mm.parseFile(f, { duration: false, skipCovers: true });
          if (m.common.title) t.title = m.common.title;
          if (m.common.artist) t.artist = m.common.artist;
          if (m.common.album) t.album = m.common.album;
          if (m.format.duration) t.dur = m.format.duration;
          if (m.format.sampleRate) t.rate = m.format.sampleRate;
        } catch { /* unreadable tags: keep the file name */ }
      }
      out[i] = t;
      if (++done % 25 === 0) onProgress(done, files.length);
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  return out;
}

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 880, minWidth: 940, minHeight: 640,
    frame: false, backgroundColor: '#E4E2DD', show: false, title: 'Klang Audio',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.once('ready-to-show', () => win.show());
  win.loadURL('klang://app/index.html');
  win.on('maximize', () => win.webContents.send('win-state', true));
  win.on('unmaximize', () => win.webContents.send('win-state', false));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('klang://app/')) e.preventDefault(); });
}

app.whenReady().then(() => {
  protocol.handle('klang', (req) => {
    const u = new URL(req.url);
    if (u.host === 'app') return appFile(decodeURIComponent(u.pathname.slice(1)));
    if (u.host === 'media') {
      const file = decodeURIComponent(u.pathname.slice(1));
      if (!isAllowed(file)) return new Response('not allowed', { status: 403 });
      return mediaResponse(req, file);
    }
    return new Response('no', { status: 404 });
  });

  ipcMain.handle('win', (_e, what) => {
    if (!win) return;
    if (what === 'min') win.minimize();
    else if (what === 'max') win.isMaximized() ? win.unmaximize() : win.maximize();
    else if (what === 'close') win.close();
  });

  // remembered folders and files come back on start
  ipcMain.handle('allow', (_e, list) => {
    for (const p of list.dirs || []) allowedDirs.add(path.normalize(p));
    for (const p of list.files || []) allowed.add(path.normalize(p));
    return true;
  });

  ipcMain.handle('pick-folder', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'เลือกโฟลเดอร์เพลง' });
    if (r.canceled || !r.filePaths[0]) return null;
    const dir = path.normalize(r.filePaths[0]);
    allowedDirs.add(dir);
    const files = [];
    scan(dir, files);
    const tracks = await describe(files, (d, n) => win.webContents.send('scan-progress', d, n));
    return { dir, tracks };
  });

  ipcMain.handle('pick-files', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], title: 'เลือกไฟล์เพลง', filters: [{ name: 'เพลง', extensions: ['mp3', 'flac', 'wav', 'ogg', 'opus', 'm4a', 'aac', 'aiff', 'webm'] }] });
    if (r.canceled) return null;
    r.filePaths.forEach((p) => allowed.add(path.normalize(p)));
    return describe(r.filePaths.map((p) => path.normalize(p)), () => {});
  });

  ipcMain.handle('rescan', async (_e, dirs) => {
    const files = [];
    for (const d of dirs || []) { const n = path.normalize(d); if (allowedDirs.has(n)) scan(n, files); }
    return describe(files, (d, n) => win.webContents.send('scan-progress', d, n));
  });

  ipcMain.handle('add-dropped', async (_e, paths) => {
    const files = [];
    for (const p of paths || []) {
      try {
        const st = fs.statSync(p);
        if (st.isDirectory()) { allowedDirs.add(path.normalize(p)); scan(p, files); }
        else if (AUDIO.test(p)) { allowed.add(path.normalize(p)); files.push(path.normalize(p)); }
      } catch { /* gone */ }
    }
    return describe(files, (d, n) => win.webContents.send('scan-progress', d, n));
  });

  createWindow();

  // KLANG_SELFTEST=<folder> <png>: scan the folder, play the first song for 3 s, save a picture, report, quit (CI and local checks)
  if (process.env.KLANG_SELFTEST) {
    const [dir, png] = process.env.KLANG_SELFTEST.split('|');
    const errors = [];
    win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
    win.webContents.once('did-finish-load', async () => {
      try {
        allowedDirs.add(path.normalize(dir));
        const files = []; scan(dir, files);
        const tracks = await describe(files, () => {});
        await win.webContents.executeJavaScript(`window.__klangTest.addTracks(${JSON.stringify(tracks)}, true)`);
        await new Promise((r) => setTimeout(r, 3500));
        const state = await win.webContents.executeJavaScript(`(() => { const T = window.__klangTest; return { n: T.S.library.length, paused: T.audio.paused, t: T.audio.currentTime, err: T.audio.error && T.audio.error.code, title: document.getElementById('title').textContent }; })()`);
        await win.webContents.executeJavaScript(`(() => { const s = document.getElementById('seek'); s.value = '10'; s.dispatchEvent(new Event('change')); })()`);
        await new Promise((r) => setTimeout(r, 800));
        state.afterSeek = await win.webContents.executeJavaScript('window.__klangTest.audio.currentTime');
        fs.writeFileSync(png, (await win.webContents.capturePage()).toPNG());
        console.log('SELFTEST ' + JSON.stringify({ state, tracks: tracks.map((t) => [t.title, t.artist, Math.round(t.dur)]), errors }));
      } catch (e) { console.log('SELFTEST FAILED ' + e.stack); }
      app.exit(0);
    });
  }
});

app.on('window-all-closed', () => app.quit());
