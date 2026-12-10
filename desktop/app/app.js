// Klang Audio for Windows: the player page.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const host = window.klang || null; // null when the page is opened in a plain browser (tests)
  const audio = $('audio');
  const FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const LABELS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];
  const PRESETS = [
    ['flat', 'ปกติ', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
    ['bass', 'เบสหนัก', [7, 6, 4, 2, 0, -1, 0, 0, 1, 1]],
    ['vocal', 'เสียงร้อง', [-2, -2, -1, 1, 3, 4, 4, 2, 0, -1]],
    ['bright', 'ใส', [-1, 0, 0, 0, 0, 1, 3, 4, 5, 5]],
  ];

  // ---------------------------------------------------------------- saved state
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem('klang.' + k)); return v ?? d; } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem('klang.' + k, JSON.stringify(v)); } catch { /* full or blocked */ } };

  const S = {
    library: load('library', []),      // {path, title, artist, album, dur, ext, url?}
    dirs: load('dirs', []),
    queue: [],                          // indexes into library
    cur: -1,
    shuffle: load('shuffle', false),
    repeat: load('repeat', 'all'),      // all | one | off
    vol: load('vol', 70),
    gains: load('gains', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    preset: load('preset', 'flat'),
    level: load('level', true),
    mode: 'player',
    query: '',
  };
  const savedQueue = load('queue', null);

  const urlOf = (t) => t.url || ('klang://media/' + encodeURIComponent(t.path));
  const fmt = (s) => { if (!isFinite(s) || s <= 0) return '0:00'; s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
  const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600); };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  // ---------------------------------------------------------------- sound chain
  // player → 10 EQ bands → loudness leveller (or straight) → meter → speakers
  let ctx = null, filters = [], analyser = null, levelOut = null, flatOut = null;
  function ensureGraph() {
    if (ctx) return;
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = ctx.createMediaElementSource(audio);
    let node = src;
    filters = FREQS.map((f, i) => {
      const b = ctx.createBiquadFilter();
      b.type = i === 0 ? 'lowshelf' : i === 9 ? 'highshelf' : 'peaking';
      b.frequency.value = f; b.Q.value = 1.1; b.gain.value = S.gains[i];
      node.connect(b); node = b; return b;
    });
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -24; comp.knee.value = 12; comp.ratio.value = 3; comp.attack.value = 0.05; comp.release.value = 0.4;
    levelOut = ctx.createGain(); flatOut = ctx.createGain();
    analyser = ctx.createAnalyser(); analyser.fftSize = 1024; analyser.smoothingTimeConstant = 0.78;
    node.connect(comp); comp.connect(levelOut); node.connect(flatOut);
    levelOut.connect(analyser); flatOut.connect(analyser); analyser.connect(ctx.destination);
    applyLevel();
  }
  function applyLevel() {
    if (levelOut) { levelOut.gain.value = S.level ? 1.4 : 0; flatOut.gain.value = S.level ? 0 : 1; }
    $('levelNote').textContent = S.level ? 'เปิด' : 'ปิด';
    $('levelKey').textContent = S.level ? 'เปิด' : 'ปิด';
    $('levelKey').classList.toggle('on', S.level);
    $('levelKey').setAttribute('aria-pressed', String(S.level));
  }

  // ---------------------------------------------------------------- playing
  const current = () => S.library[S.queue[S.cur]];

  function play() {
    if (!current()) { if (S.library.length) setQueue(S.library.map((_, i) => i), 0, true); return; }
    ensureGraph();
    if (ctx.state === 'suspended') ctx.resume();
    audio.volume = S.vol / 100;
    const p = audio.play();
    if (p && p.catch) p.catch((e) => { if (e.name !== 'AbortError') toast('เล่นไฟล์นี้ไม่ได้: ' + (current()?.title || '')); });
  }

  function go(i, autoplay) {
    if (!S.queue.length) return;
    S.cur = ((i % S.queue.length) + S.queue.length) % S.queue.length;
    const t = current();
    audio.src = urlOf(t);
    audio.load();
    save('queue', { q: S.queue, cur: S.cur });
    drawNow(); drawQueue();
    if (autoplay) play();
  }

  function setQueue(list, start, autoplay) {
    S.queue = list.slice();
    go(start, autoplay);
  }

  function step(dir) {
    const n = S.queue.length; if (!n) return;
    if (dir < 0 && audio.currentTime > 3) { audio.currentTime = 0; return; }
    if (S.shuffle && n > 1) { let j = S.cur; while (j === S.cur) j = Math.floor(Math.random() * n); return go(j, true); }
    go(S.cur + dir, true);
  }

  audio.addEventListener('ended', () => {
    if (S.repeat === 'one') { audio.currentTime = 0; play(); return; }
    if (S.repeat === 'off' && !S.shuffle && S.cur === S.queue.length - 1) { drawNow(); return; }
    step(1);
  });
  audio.addEventListener('play', drawNow);
  audio.addEventListener('pause', drawNow);
  audio.addEventListener('loadedmetadata', () => {
    const t = current(); if (t && !t.dur && isFinite(audio.duration)) { t.dur = audio.duration; saveLibrary(); drawQueue(); }
    drawNow();
  });
  audio.addEventListener('error', () => { if (audio.src) toast('เปิดไฟล์ไม่ได้: ' + (current()?.title || '')); });

  // ---------------------------------------------------------------- drawing
  function drawNow() {
    const t = current();
    const playing = !audio.paused && !audio.ended;
    $('title').textContent = t ? t.title : 'ยังไม่มีเพลง';
    $('artist').textContent = t ? [t.artist || 'ไม่ทราบศิลปิน', t.album].filter(Boolean).join(' · ') : 'เพิ่มโฟลเดอร์เพลงในคลังเพลง หรือลากไฟล์มาวาง';
    $('status').textContent = S.queue.length ? `กำลังเล่น · คิว ${S.cur + 1} / ${S.queue.length}` : 'คิวว่าง';
    $('fmt').textContent = (playing ? 'เล่นอยู่' : 'หยุด') + (t?.ext ? ' · ' + t.ext : '') + (t?.rate ? ' · ' + (t.rate / 1000) + ' kHz' : '');
    $('icoPlay').style.display = playing ? 'none' : '';
    $('icoPause').style.display = playing ? '' : 'none';
    $('play').setAttribute('aria-label', playing ? 'หยุดชั่วคราว' : 'เล่น');
    const dur = isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (t?.dur || 0);
    $('tdur').textContent = fmt(dur);
    $('seek').max = String(Math.max(1, dur));
    if ('mediaSession' in navigator && t) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist || '', album: t.album || '' });
      navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
    }
  }

  function trackRow(t, n, now, onClick) {
    const b = el('button', 'row' + (now ? ' now' : ''));
    b.type = 'button';
    b.append(el('span', 'n', String(n)));
    const tx = el('span', 'tx'); tx.append(el('b', '', t.title), el('span', '', t.artist || 'ไม่ทราบศิลปิน')); b.append(tx);
    b.append(el('span', 'len', t.dur ? fmt(t.dur) : '—'));
    b.addEventListener('click', onClick);
    return b;
  }

  function matches(t) {
    const q = S.query.trim().toLowerCase();
    return !q || (t.title + ' ' + (t.artist || '') + ' ' + (t.album || '')).toLowerCase().includes(q);
  }

  function drawQueue() {
    const box = $('queue'); box.replaceChildren();
    let total = 0, shown = 0;
    S.queue.forEach((li, qi) => {
      const t = S.library[li]; if (!t) return;
      total += t.dur || 0;
      if (shown >= 400 && qi !== S.cur) return; // long queues: the first 400 rows
      shown++;
      box.append(trackRow(t, qi + 1, qi === S.cur, () => go(qi, true)));
    });
    if (!S.queue.length) box.append(el('div', 'empty', 'คิวว่าง เลือกเพลงจากคลังเพลง หรือกดเล่นทั้งหมด'));
    $('qInfo').textContent = `${S.queue.length} เพลง · ${fmt(total)}`;
    const nowRow = box.querySelector('.now'); if (nowRow) nowRow.scrollIntoView({ block: 'nearest' });
  }

  function drawLibrary() {
    const box = $('libList'); box.replaceChildren();
    const hits = [];
    S.library.forEach((t, i) => { if (matches(t)) hits.push(i); });
    hits.slice(0, 1500).forEach((li, k) => {
      box.append(trackRow(S.library[li], k + 1, S.queue[S.cur] === li, () => setQueue(hits, k, true)));
    });
    if (!S.library.length) box.append(el('div', 'empty', 'ยังไม่มีเพลง กด “เพิ่มโฟลเดอร์เพลง” เพื่อเลือกโฟลเดอร์ เช่น Music แอปจะอ่านชื่อเพลง ศิลปิน และอัลบั้มจากไฟล์ให้เอง'));
    else if (!hits.length) box.append(el('div', 'empty', 'ไม่พบเพลงที่ตรงกับคำค้น'));
    $('libInfo').textContent = S.query ? `พบ ${hits.length} จาก ${S.library.length} เพลง` : `${S.library.length} เพลง`;
    $('playAll').disabled = !hits.length;
    $('dirs').textContent = S.dirs.length ? S.dirs.join(' · ') : 'ยังไม่มี';
  }

  const LATER = {
    youtube: ['ยูทูป', 'ค้นหาและเล่นคลิปยูทูปจะมาในเวอร์ชันถัดไปของแอป Windows ระหว่างนี้ใช้ในแอปมือถือได้ตามเดิม'],
    web: ['เว็บ', 'เบราว์เซอร์ในตัวพร้อมตัวบล็อกโฆษณาจะมาในเวอร์ชันถัดไปของแอป Windows'],
  };
  function setMode(m) {
    S.mode = m;
    document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
    $('v-player').hidden = m !== 'player';
    $('v-library').hidden = m !== 'library';
    $('v-settings').hidden = m !== 'settings';
    $('v-later').hidden = !LATER[m];
    if (LATER[m]) { $('laterTitle').textContent = LATER[m][0]; $('laterText').textContent = LATER[m][1]; }
    if (m === 'library' || m === 'settings') drawLibrary();
  }

  // the meter on the black display
  const meter = $('meter'), mctx = meter.getContext('2d');
  let bins = null;
  function frame() {
    requestAnimationFrame(frame);
    const w = meter.clientWidth, h = meter.clientHeight; if (!w) return;
    const dpr = window.devicePixelRatio || 1;
    if (meter.width !== Math.round(w * dpr)) { meter.width = Math.round(w * dpr); meter.height = Math.round(h * dpr); }
    mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    mctx.clearRect(0, 0, w, h);
    const N = 56, gap = 3, bw = (w - gap * (N - 1)) / N;
    const live = analyser && !audio.paused;
    if (live) { if (!bins) bins = new Uint8Array(analyser.frequencyBinCount); analyser.getByteFrequencyData(bins); }
    for (let i = 0; i < N; i++) {
      let v = 0;
      if (live) { const k = Math.floor(Math.pow(i / N, 1.7) * bins.length * 0.55); v = bins[k] / 255; }
      const bh = Math.max(3, v * h);
      mctx.fillStyle = v > 0.05 ? (i < N / 3 ? '#F01E14' : '#E9E9E9') : '#2A2A2A';
      mctx.fillRect(i * (bw + gap), h - bh, bw, bh);
    }
    if (!audio.paused) {
      $('tnow').textContent = fmt(audio.currentTime);
      if (!seeking) $('seek').value = String(audio.currentTime);
    }
  }

  // ---------------------------------------------------------------- library
  function saveLibrary() { save('library', S.library.map(({ url, ...t }) => t).filter((t) => t.path)); save('dirs', S.dirs); }

  function addTracks(list, autoplay) {
    if (!list || !list.length) { toast('ไม่พบไฟล์เพลง'); return; }
    const have = new Set(S.library.map((t) => t.path || t.url));
    const start = S.library.length;
    for (const t of list) if (!have.has(t.path || t.url)) { S.library.push(t); have.add(t.path || t.url); }
    const added = S.library.length - start;
    saveLibrary();
    toast(added ? `เพิ่ม ${added} เพลงเข้าคลังแล้ว` : 'เพลงเหล่านี้อยู่ในคลังแล้ว');
    if (added && (autoplay || !S.queue.length)) {
      const idx = []; for (let i = start; i < S.library.length; i++) idx.push(i);
      setQueue(idx, 0, autoplay && audio.paused);
    }
    drawLibrary(); drawQueue();
  }

  // without Windows (plain browser): files chosen by hand, played from memory
  function browserFiles() {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'audio/*'; inp.multiple = true;
    inp.onchange = () => addTracks(Array.from(inp.files).map((f) => ({ title: f.name.replace(/\.[^.]+$/, ''), artist: '', album: '', dur: 0, ext: f.name.split('.').pop().toLowerCase(), url: URL.createObjectURL(f) })), true);
    inp.click();
  }

  $('addFolder').addEventListener('click', async () => {
    if (!host) return browserFiles();
    toast('กำลังอ่านโฟลเดอร์…');
    const r = await host.pickFolder();
    if (!r) return;
    if (!S.dirs.includes(r.dir)) S.dirs.push(r.dir);
    addTracks(r.tracks, false);
  });
  $('addFiles').addEventListener('click', async () => {
    if (!host) return browserFiles();
    const r = await host.pickFiles(); if (r) addTracks(r, true);
  });
  $('playAll').addEventListener('click', () => {
    const hits = []; S.library.forEach((t, i) => { if (matches(t)) hits.push(i); });
    if (hits.length) { setQueue(hits, 0, true); setMode('player'); }
  });
  $('rescan').addEventListener('click', async () => {
    if (!host || !S.dirs.length) return toast('ยังไม่มีโฟลเดอร์ให้สแกน');
    const r = await host.rescan(S.dirs);
    if (r) addTracks(r, false);
  });
  $('clearLib').addEventListener('click', () => {
    audio.pause(); audio.removeAttribute('src'); audio.load();
    S.library = []; S.dirs = []; S.queue = []; S.cur = -1;
    saveLibrary(); save('queue', null);
    drawNow(); drawQueue(); drawLibrary(); toast('ล้างคลังเพลงแล้ว');
  });
  if (host) host.onScan((d, n) => toast(`กำลังอ่านแท็กเพลง ${d} / ${n}`));

  // drag and drop from Explorer
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; $('drop').classList.add('show'); });
  window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('drop').classList.remove('show'); } });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', async (e) => {
    e.preventDefault(); dragDepth = 0; $('drop').classList.remove('show');
    const files = e.dataTransfer?.files; if (!files?.length) return;
    if (host) { toast('กำลังอ่านไฟล์…'); addTracks(await host.addDropped(files), true); }
    else addTracks(Array.from(files).filter((f) => f.type.startsWith('audio/')).map((f) => ({ title: f.name.replace(/\.[^.]+$/, ''), artist: '', album: '', dur: 0, ext: f.name.split('.').pop().toLowerCase(), url: URL.createObjectURL(f) })), true);
  });

  // ---------------------------------------------------------------- controls
  $('play').addEventListener('click', () => { if (audio.paused || audio.ended) play(); else audio.pause(); });
  $('prev').addEventListener('click', () => step(-1));
  $('next').addEventListener('click', () => step(1));
  function drawShuffleRepeat() {
    $('shuffle').classList.toggle('on', S.shuffle); $('shuffle').setAttribute('aria-pressed', String(S.shuffle));
    $('repeat').classList.toggle('on', S.repeat !== 'off');
    $('rep1').textContent = S.repeat === 'one' ? '1' : '';
    $('repeat').setAttribute('aria-label', { all: 'เล่นซ้ำ: ทั้งคิว', one: 'เล่นซ้ำ: เพลงเดียว', off: 'เล่นซ้ำ: ปิด' }[S.repeat]);
  }
  $('shuffle').addEventListener('click', () => { S.shuffle = !S.shuffle; save('shuffle', S.shuffle); drawShuffleRepeat(); });
  $('repeat').addEventListener('click', () => { S.repeat = { all: 'one', one: 'off', off: 'all' }[S.repeat]; save('repeat', S.repeat); drawShuffleRepeat(); });

  let seeking = false;
  $('seek').addEventListener('input', (e) => { seeking = true; $('tnow').textContent = fmt(+e.target.value); });
  $('seek').addEventListener('change', (e) => { seeking = false; if (current()) { audio.currentTime = +e.target.value; $('tnow').textContent = fmt(audio.currentTime); } });

  function drawVol() { $('volN').textContent = String(S.vol); $('vol').value = String(S.vol); $('knob').style.transform = `rotate(${Math.round(-135 + S.vol * 2.7)}deg)`; }
  $('vol').addEventListener('input', (e) => { S.vol = +e.target.value; audio.volume = S.vol / 100; drawVol(); save('vol', S.vol); });
  $('levelKey').addEventListener('click', () => { S.level = !S.level; save('level', S.level); applyLevel(); });

  // EQ
  const bandInputs = [], bandLabels = [];
  FREQS.forEach((f, i) => {
    const d = el('div', 'band');
    const g = el('span', ''); bandLabels.push(g);
    const r = document.createElement('input'); r.type = 'range'; r.min = '-12'; r.max = '12'; r.step = '1';
    r.setAttribute('aria-label', `ย่าน ${LABELS[i]} เฮิรตซ์`);
    r.addEventListener('input', () => { S.gains[i] = +r.value; S.preset = 'custom'; applyEq(); });
    bandInputs.push(r);
    d.append(g, r, el('span', '', LABELS[i]));
    $('eq').append(d);
  });
  const presetKeys = PRESETS.map(([id, label, g]) => {
    const b = el('button', 'key', label); b.type = 'button';
    b.addEventListener('click', () => { S.gains = g.slice(); S.preset = id; applyEq(); });
    $('presets').append(b); return [id, b];
  });
  function applyEq() {
    S.gains.forEach((g, i) => { bandInputs[i].value = String(g); bandLabels[i].textContent = (g > 0 ? '+' : '') + g; if (filters[i]) filters[i].gain.value = g; });
    presetKeys.forEach(([id, b]) => b.classList.toggle('on', id === S.preset));
    save('gains', S.gains); save('preset', S.preset);
  }

  // search: filters the library and jumps there
  $('q').addEventListener('input', (e) => { S.query = e.target.value; if (S.mode !== 'library') setMode('library'); else drawLibrary(); });
  $('qgo').addEventListener('click', () => { setMode('library'); $('q').focus(); });
  document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  document.querySelectorAll('[data-win]').forEach((b) => b.addEventListener('click', () => host ? host.win(b.dataset.win) : null));

  // keyboard: space plays, arrows seek, not while typing
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
    if (e.code === 'Space' && e.target.tagName !== 'BUTTON') { e.preventDefault(); $('play').click(); }
    else if (e.ctrlKey && e.code === 'ArrowRight') step(1);
    else if (e.ctrlKey && e.code === 'ArrowLeft') step(-1);
  });

  // Windows media keys and the volume overlay
  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession;
    ms.setActionHandler('play', play);
    ms.setActionHandler('pause', () => audio.pause());
    ms.setActionHandler('previoustrack', () => step(-1));
    ms.setActionHandler('nexttrack', () => step(1));
    try { ms.setActionHandler('seekto', (d) => { audio.currentTime = d.seekTime; }); } catch { /* older */ }
  }

  // ---------------------------------------------------------------- start
  (async () => {
    if (host && (S.dirs.length || S.library.length)) await host.allow({ dirs: S.dirs, files: S.library.map((t) => t.path).filter(Boolean) });
    applyLevel(); applyEq(); drawVol(); drawShuffleRepeat(); setMode('player');
    if (savedQueue && Array.isArray(savedQueue.q) && savedQueue.q.every((i) => S.library[i])) {
      S.queue = savedQueue.q; S.cur = Math.min(savedQueue.cur || 0, S.queue.length - 1);
      if (S.queue.length) { audio.src = urlOf(current()); audio.load(); }
    } else if (S.library.length) {
      S.queue = S.library.map((_, i) => i); S.cur = 0; audio.src = urlOf(current()); audio.load();
    }
    drawNow(); drawQueue();
    requestAnimationFrame(frame);
  })();

  window.__klangTest = { S, audio, get ctx() { return ctx; }, addTracks, go, setMode };
})();
