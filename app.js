/* Story-Rangliste – statische App, keine Laufzeit-API-Aufrufe */
(() => {
  'use strict';

  const STORAGE_KEY = 'story-rangliste-v1';
  const STATUS = [
    ['offen', 'Offen'],
    ['nachholen', 'Nachholen (spielen)'],
    ['video_geplant', 'Als Video schauen'],
    ['gespielt', 'Bereits gespielt'],
    ['video_geschaut', 'Video geschaut'],
    ['kein_interesse', 'Kein Interesse'],
  ];
  const RATINGS = [['gut', 'Gut'], ['mittel', 'Mittel'], ['schlecht', 'Schlecht']];
  const RATEABLE = new Set(['gespielt', 'video_geschaut']);
  const PLATFORM_SHORT = {
    'PC': 'PC', 'Xbox Series X|S': 'Xbox Series', 'Xbox One': 'Xbox One', 'PS4': 'PS4', 'PS5': 'PS5',
    'Nintendo Switch': 'Switch', 'Nintendo Switch 2': 'Switch 2', 'Meta Quest 3': 'Quest 3',
  };

  const $ = (s) => document.querySelector(s);
  const els = {
    list: $('#list'), progress: $('#progress'), search: $('#search'),
    fStatus: $('#f-status'), fRating: $('#f-rating'), fPlatform: $('#f-platform'),
    filterInfo: $('#filter-info'), more: $('#btn-more'), poolInfo: $('#pool-info'),
    removed: $('#removed'), removedList: $('#removed-list'), removedCount: $('#removed-count'),
    doneList: $('#done-list'), doneCount: $('#done-count'),
    toast: $('#toast'), file: $('#file-import'), menu: $('#menu'),
  };

  let DATA = null;          // games.json
  let BY_ID = new Map();
  let state = null;         // { v, order:[], done:[], removed:[], meta:{id:{status,rating}} }
  const open = new Set();   // aufgeklappte Einträge (nur Sitzung)
  const filter = { q: '', status: '', rating: '', platform: '' };

  /* ---------- Hilfen ---------- */
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const statusLabel = (s) => (STATUS.find(([k]) => k === s) || STATUS[0])[1];
  const meta = (id) => state.meta[id] || { status: 'offen', rating: null };
  const fmtHours = (h) => (h == null ? '' : `≈ ${String(h).replace('.', ',')} h`);
  const ytUrl = (t) => 'https://www.youtube.com/results?search_query=' + encodeURIComponent(`${t} all cutscenes movie german`);

  function thumbUrl(url) {
    if (!url) return null;
    // RAWG liefert verkleinerte Varianten über /media/resize/<breite>/-/...
    if (url.includes('media.rawg.io/media/') && !/\/media\/(resize|crop)\//.test(url)) {
      return url.replace('/media/', '/media/resize/200/-/');
    }
    return url;
  }
  function initials(title) {
    return title.replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  }
  function hue(id) { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
  function coverHtml(g) {
    const ph = `<div class="ph" style="background:hsl(${hue(g.id)} 35% 28%)" aria-hidden="true">${esc(initials(g.title))}</div>`;
    const src = thumbUrl(g.cover);
    if (!src) return ph;
    return `<img class="thumb" src="${esc(src)}" alt="" loading="lazy" decoding="async" data-ph="1">`;
  }

  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => els.toast.classList.remove('show'), 2800);
  }

  /* ---------- Zustand ---------- */
  function initialState() {
    return { v: 1, order: DATA.games.filter((g) => g.liste === 'start').map((g) => g.id), done: [], removed: [], meta: {} };
  }
  function sanitize(s) {
    const seen = new Set();
    const keep = (id) => BY_ID.has(id) && !seen.has(id) && seen.add(id);
    const out = { v: 1, order: [], done: [], removed: [], meta: {} };
    out.order = (Array.isArray(s.order) ? s.order : []).filter(keep);
    out.done = (Array.isArray(s.done) ? s.done : []).filter(keep);
    out.removed = (Array.isArray(s.removed) ? s.removed : []).filter(keep);
    const okStatus = new Set(STATUS.map(([k]) => k));
    const okRating = new Set(RATINGS.map(([k]) => k));
    for (const [id, m] of Object.entries(s.meta || {})) {
      if (!BY_ID.has(id) || !m) continue;
      const status = okStatus.has(m.status) ? m.status : 'offen';
      const rating = okRating.has(m.rating) && RATEABLE.has(status) ? m.rating : null;
      if (status !== 'offen' || rating) out.meta[id] = { status, rating };
    }
    for (const id of out.order) if (out.meta[id] && out.meta[id].status === 'kein_interesse') delete out.meta[id];
    for (const id of out.removed) out.meta[id] = { status: 'kein_interesse', rating: null };
    // Gespielt/geschaut + Wertung = erledigt (auch für ältere Spielstände und Importe)
    out.done = out.done.filter((id) => isDone(out.meta[id]));
    const moved = out.order.filter((id) => isDone(out.meta[id]));
    out.order = out.order.filter((id) => !isDone(out.meta[id]));
    out.done.unshift(...moved);
    return out;
  }
  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return sanitize(JSON.parse(raw));
    } catch (e) { console.warn('Gespeicherter Zustand unlesbar', e); }
    return initialState();
  }
  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
    catch (e) { toast('Speichern fehlgeschlagen (Speicher voll oder privat-Modus?)'); }
  }
  function isDone(m) { return !!(m && RATEABLE.has(m.status) && m.rating); }
  function setMeta(id, patch) {
    const m = { ...meta(id), ...patch };
    if (!RATEABLE.has(m.status)) m.rating = null;
    if (m.status === 'offen' && !m.rating) delete state.meta[id]; else state.meta[id] = m;
  }

  /* ---------- Aktionen ---------- */
  function moveTo(id, pos) {
    const from = state.order.indexOf(id);
    if (from < 0) return;
    const to = Math.max(0, Math.min(state.order.length - 1, pos));
    state.order.splice(from, 1);
    state.order.splice(to, 0, id);
    save(); render(); flash(id);
  }
  function removeItem(id) {
    const i = state.order.indexOf(id);
    if (i < 0) return;
    state.order.splice(i, 1);
    if (!state.removed.includes(id)) state.removed.unshift(id);
    setMeta(id, { status: 'kein_interesse', rating: null });
    open.delete(id);
    save(); render();
    toast(`„${BY_ID.get(id).title}“ → Kein Interesse / Entfernt`);
  }
  function completeItem(id) {
    const i = state.order.indexOf(id);
    if (i < 0) return;
    state.order.splice(i, 1);
    if (!state.done.includes(id)) state.done.unshift(id);
    open.delete(id);
    save(); render();
    const m = meta(id);
    toast(`„${BY_ID.get(id).title}“ → Erledigt (${statusLabel(m.status)}, ${RATINGS.find(([k]) => k === m.rating)[1]})`);
  }
  function reopenItem(id) {
    state.done = state.done.filter((x) => x !== id);
    if (!state.order.includes(id)) state.order.push(id);
    setMeta(id, { rating: null }); // Status bleibt, Wertung wird gelöscht
    save(); render();
    toast(`„${BY_ID.get(id).title}“ zurück in der Liste (Platz ${state.order.length})`);
  }
  function restoreItem(id) {
    state.removed = state.removed.filter((x) => x !== id);
    if (!state.order.includes(id)) state.order.push(id);
    setMeta(id, { status: 'offen', rating: null });
    save(); render();
    toast(`„${BY_ID.get(id).title}“ wiederhergestellt (Platz ${state.order.length})`);
  }
  function poolCandidates() {
    const used = new Set([...state.order, ...state.done, ...state.removed]);
    const reserve = DATA.games.filter((g) => g.liste === 'reserve' && !used.has(g.id));
    const leftoverStart = DATA.games.filter((g) => g.liste === 'start' && !used.has(g.id));
    return [...reserve, ...leftoverStart];
  }
  function addTen() {
    const cands = poolCandidates();
    if (!cands.length) { toast('Der Reserve-Pool ist leer – keine weiteren Titel verfügbar.'); return; }
    const add = cands.slice(0, 10);
    const firstNew = state.order.length;
    state.order.push(...add.map((g) => g.id));
    save(); render();
    toast(add.length < 10 ? `Nur noch ${add.length} Titel im Pool – alle hinzugefügt.` : '10 neue Titel am Ende angehängt.');
    const li = els.list.children[firstNew];
    if (li && li.dataset.id) li.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function resetAll() {
    if (!confirm('Wirklich auf das Original zurücksetzen?\n\nReihenfolge, Status, Wertungen, erledigte und entfernte Titel gehen verloren. (Tipp: vorher exportieren.)')) return;
    state = initialState(); open.clear(); save(); render();
    toast('Liste auf Original zurückgesetzt.');
  }
  function exportJson() {
    const payload = { app: 'story-rangliste', version: 1, exportiert: new Date().toISOString(), state };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `story-rangliste-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  async function importJson(file) {
    try {
      const obj = JSON.parse(await file.text());
      const s = obj && obj.state ? obj.state : obj;
      if (!s || !Array.isArray(s.order)) throw new Error('Kein gültiges Story-Rangliste-Backup.');
      const clean = sanitize(s);
      if (!confirm(`Import überschreibt die aktuelle Liste.\n\n${clean.order.length} Titel in der Liste, ${clean.done.length} erledigt, ${clean.removed.length} entfernt. Fortfahren?`)) return;
      state = clean; open.clear(); save(); render();
      toast('Import erfolgreich.');
    } catch (e) {
      toast('Import fehlgeschlagen: ' + e.message);
    }
  }

  /* ---------- Filter ---------- */
  function matches(g) {
    const m = meta(g.id);
    if (filter.q && !g.title.toLowerCase().includes(filter.q)) return false;
    if (filter.status && m.status !== filter.status) return false;
    if (filter.rating === 'ohne' && m.rating) return false;
    if (filter.rating && filter.rating !== 'ohne' && m.rating !== filter.rating) return false;
    if (filter.platform && !g.platforms.includes(filter.platform)) return false;
    return true;
  }
  const filterActive = () => !!(filter.q || filter.status || filter.rating || filter.platform);

  /* ---------- Rendern ---------- */
  function itemHtml(g, rank) {
    const m = meta(g.id);
    const isOpen = open.has(g.id);
    const statusOpts = STATUS.map(([k, l]) => `<option value="${k}"${k === m.status ? ' selected' : ''}>${l}</option>`).join('');
    const ratingSel = RATEABLE.has(m.status)
      ? `<select class="sel-rating ${m.rating || ''}" data-act="rating" aria-label="Wertung">
           <option value="">– Wertung –</option>
           ${RATINGS.map(([k, l]) => `<option value="${k}"${k === m.rating ? ' selected' : ''}>${l}</option>`).join('')}
         </select>` : '';
    const pr = g.pruefen && g.pruefen.length;
    const typ = g.typ ? ` · ${g.typ === 'remake' ? 'Remake' : 'Remaster'}` : '';
    return `<li class="item${isOpen ? ' open' : ''}" data-id="${esc(g.id)}" data-status="${m.status}">
      <div class="handle" data-drag aria-label="Ziehen zum Verschieben" title="Ziehen zum Verschieben">⋮⋮</div>
      <input class="rank" type="number" inputmode="numeric" min="1" max="${state.order.length}" value="${rank}" data-act="pos"
        aria-label="Position (Zahl eingeben + Enter)" title="Neue Position eingeben + Enter">
      ${coverHtml(g)}
      <div class="body">
        <button type="button" class="title-btn" data-act="toggle" aria-expanded="${isOpen}">
          <span class="title">${esc(g.title)}${pr ? '<span class="tag-pruefen">(prüfen)</span>' : ''}<span class="chev" aria-hidden="true"></span></span>
          <div class="meta">${g.year} · ${esc(g.genre)}${typ} · ${fmtHours(g.hours)}</div>
        </button>
        <div class="controls">
          <select class="sel-status" data-act="status" aria-label="Status">${statusOpts}</select>
          ${ratingSel}
          <a class="icon-btn yt" href="${ytUrl(g.title)}" target="_blank" rel="noopener" title="YouTube: alle Cutscenes (deutsch)" aria-label="YouTube-Suche Cutscenes">▶</a>
          <button type="button" class="icon-btn rm" data-act="remove" title="Entfernen (Kein Interesse)" aria-label="Entfernen">✕</button>
        </div>
      </div>
      <div class="details">
        <p>${esc(g.story)}</p>
        <div class="chips">${g.platforms.map((p) => `<span class="chip">${esc(PLATFORM_SHORT[p] || p)}</span>`).join('')}</div>
        <p class="note">Hauptstory ${fmtHours(g.hours)} · Erschienen ${g.year}</p>
        ${g.hinweis ? `<p class="note">ℹ︎ ${esc(g.hinweis)}</p>` : ''}
        ${pr ? `<ul class="pruefen">${g.pruefen.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
      </div>
    </li>`;
  }

  function render() {
    const total = state.order.length;
    const rows = [];
    state.order.forEach((id, i) => {
      const g = BY_ID.get(id);
      if (g && matches(g)) rows.push(itemHtml(g, i + 1));
    });
    els.list.innerHTML = rows.length ? rows.join('') :
      `<li class="empty">${total ? 'Keine Titel passen zum Filter.' : 'Die Liste ist leer – füge mit „+10 Titel“ neue hinzu.'}</li>`;

    // Fortschritt
    const c = { gespielt: 0, video_geschaut: 0, nachholen: 0, video_geplant: 0, offen: 0 };
    for (const id of [...state.order, ...state.done]) { const s = meta(id).status; if (s in c) c[s]++; }
    els.progress.innerHTML =
      `<b>${c.gespielt}</b> gespielt · <b>${c.video_geschaut}</b> Video geschaut · <b>${c.nachholen}</b> nachholen · ` +
      `<b>${c.video_geplant}</b> Video geplant · <b>${c.offen}</b> offen <span class="muted">(${total} in der Liste, ${state.done.length} erledigt)</span>`;

    els.filterInfo.hidden = !filterActive();
    if (filterActive()) els.filterInfo.textContent = `${rows.length} von ${total} Titeln angezeigt – Nummern zeigen den Gesamtrang.`;

    const pool = poolCandidates().length;
    els.more.disabled = false;
    els.poolInfo.textContent = pool ? `${pool} Titel im Reserve-Pool` : 'Reserve-Pool ist leer';

    // Erledigt
    els.doneCount.textContent = `(${state.done.length})`;
    els.doneList.innerHTML = state.done.length ? state.done.map((id) => {
      const g = BY_ID.get(id), m = meta(id);
      const opts = RATINGS.map(([k, l]) => `<option value="${k}"${k === m.rating ? ' selected' : ''}>${l}</option>`).join('');
      return `<li data-id="${esc(id)}">${coverHtml(g)}<div><div class="title">${esc(g.title)}</div><div class="meta">${esc(statusLabel(m.status))} · ${g.year}</div></div>
        <div class="done-ctl"><select class="sel-rating ${m.rating}" data-act="done-rating" aria-label="Wertung">${opts}</select>
        <button type="button" data-act="reopen" title="Zurück in die Rangliste (Wertung wird gelöscht)">Zurück</button></div></li>`;
    }).join('') : '<li class="muted" style="display:block">Noch nichts erledigt. Titel mit Status „gespielt“ bzw. „Video geschaut“ und Wertung landen hier.</li>';

    // Entfernt
    els.removedCount.textContent = `(${state.removed.length})`;
    els.removedList.innerHTML = state.removed.length ? state.removed.map((id) => {
      const g = BY_ID.get(id);
      return `<li data-id="${esc(id)}">${coverHtml(g)}<div><div class="title">${esc(g.title)}</div><div class="meta">${g.year} · ${esc(g.genre)}</div></div>
        <button type="button" data-act="restore">Wiederherstellen</button></li>`;
    }).join('') : '<li class="muted" style="display:block">Noch keine Titel entfernt.</li>';
  }

  function flash(id) {
    const li = els.list.querySelector(`.item[data-id="${CSS.escape(id)}"]`);
    if (!li) return;
    li.scrollIntoView({ behavior: 'smooth', block: 'center' });
    li.classList.remove('flash'); void li.offsetWidth; li.classList.add('flash');
  }

  /* ---------- Ereignisse ---------- */
  function bindEvents() {
    // Fehlende Cover -> Platzhalter
    document.addEventListener('error', (e) => {
      const img = e.target;
      if (img.tagName !== 'IMG' || !img.dataset.ph) return;
      const li = img.closest('[data-id]');
      const g = li && BY_ID.get(li.dataset.id);
      if (!g) return;
      const div = document.createElement('div');
      div.className = 'ph'; div.style.background = `hsl(${hue(g.id)} 35% 28%)`; div.textContent = initials(g.title);
      img.replaceWith(div);
    }, true);

    els.list.addEventListener('click', (e) => {
      const t = e.target.closest('[data-act]');
      if (!t) return;
      const id = t.closest('.item').dataset.id;
      if (t.dataset.act === 'toggle') {
        const li = t.closest('.item');
        if (open.has(id)) open.delete(id); else open.add(id);
        li.classList.toggle('open', open.has(id));
        t.setAttribute('aria-expanded', open.has(id));
      } else if (t.dataset.act === 'remove') {
        removeItem(id);
      }
    });
    els.list.addEventListener('change', (e) => {
      const t = e.target;
      const li = t.closest('.item');
      if (!li) return;
      const id = li.dataset.id;
      if (t.dataset.act === 'status') {
        if (t.value === 'kein_interesse') { removeItem(id); return; }
        setMeta(id, { status: t.value });
        save(); render();
        if (RATEABLE.has(t.value)) {
          const sel = els.list.querySelector(`.item[data-id="${CSS.escape(id)}"] .sel-rating`);
          if (sel) sel.focus();
        }
      } else if (t.dataset.act === 'rating') {
        setMeta(id, { rating: t.value || null });
        if (isDone(meta(id))) completeItem(id); else { save(); render(); }
      }
    });
    els.list.addEventListener('keydown', (e) => {
      const t = e.target;
      if (t.dataset.act !== 'pos') return;
      if (e.key === 'Enter') {
        e.preventDefault();
        const n = parseInt(t.value, 10);
        const id = t.closest('.item').dataset.id;
        if (Number.isFinite(n)) { t.blur(); moveTo(id, n - 1); }
      } else if (e.key === 'Escape') { t.blur(); }
    });
    els.list.addEventListener('focusout', (e) => {
      const t = e.target;
      if (t.dataset && t.dataset.act === 'pos') {
        const id = t.closest('.item').dataset.id;
        t.value = state.order.indexOf(id) + 1; // ohne Enter: zurücksetzen
      }
    });
    els.list.addEventListener('focusin', (e) => { if (e.target.dataset.act === 'pos') e.target.select(); });

    els.doneList.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act="reopen"]');
      if (b) reopenItem(b.closest('li').dataset.id);
    });
    els.doneList.addEventListener('change', (e) => {
      const t = e.target;
      if (t.dataset.act !== 'done-rating') return;
      setMeta(t.closest('li').dataset.id, { rating: t.value });
      save(); render();
    });
    els.removedList.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act="restore"]');
      if (b) restoreItem(b.closest('li').dataset.id);
    });

    els.more.addEventListener('click', addTen);
    $('#btn-reset').addEventListener('click', () => { els.menu.open = false; resetAll(); });
    $('#btn-export').addEventListener('click', () => { els.menu.open = false; exportJson(); });
    $('#btn-import').addEventListener('click', () => { els.menu.open = false; els.file.click(); });
    els.file.addEventListener('change', () => { if (els.file.files[0]) importJson(els.file.files[0]); els.file.value = ''; });
    document.addEventListener('click', (e) => { if (els.menu.open && !els.menu.contains(e.target)) els.menu.open = false; });

    let qt;
    els.search.addEventListener('input', () => {
      clearTimeout(qt);
      qt = setTimeout(() => { filter.q = els.search.value.trim().toLowerCase(); render(); }, 120);
    });
    els.fStatus.addEventListener('change', () => { filter.status = els.fStatus.value; render(); });
    els.fRating.addEventListener('change', () => { filter.rating = els.fRating.value; render(); });
    els.fPlatform.addEventListener('change', () => { filter.platform = els.fPlatform.value; render(); });

    els.list.addEventListener('pointerdown', onDragStart);
  }

  function fillFilters() {
    els.fStatus.innerHTML = '<option value="">Alle Status</option>' +
      STATUS.filter(([k]) => k !== 'kein_interesse').map(([k, l]) => `<option value="${k}">${l}</option>`).join('');
    els.fRating.innerHTML = '<option value="">Alle Wertungen</option>' +
      RATINGS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('') + '<option value="ohne">Ohne Wertung</option>';
    els.fPlatform.innerHTML = '<option value="">Alle Plattformen</option>' +
      DATA.plattformen.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
  }

  /* ---------- Drag & Drop (Maus + Touch über Pointer Events) ---------- */
  let drag = null;

  function onDragStart(e) {
    const handle = e.target.closest('[data-drag]');
    if (!handle || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const li = handle.closest('.item');
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const items = [...els.list.querySelectorAll('.item')];
    const gap = 6;
    drag = {
      li, handle, id: li.dataset.id, pointerId: e.pointerId,
      items,
      from: items.indexOf(li),
      to: items.indexOf(li),
      startY: e.clientY, lastY: e.clientY,
      startScroll: window.scrollY,
      h: li.offsetHeight + gap,
      mids: items.map((el) => { const r = el.getBoundingClientRect(); return r.top + window.scrollY + r.height / 2; }),
      raf: 0,
    };
    li.classList.add('dragging');
    els.list.classList.add('is-dragging');
    document.body.classList.add('no-select');
    handle.addEventListener('pointermove', onDragMove);
    handle.addEventListener('pointerup', onDragEnd);
    handle.addEventListener('pointercancel', onDragEnd);
    drag.raf = requestAnimationFrame(autoScroll);
  }

  function updateDrag() {
    const d = drag;
    const dy = d.lastY - d.startY + (window.scrollY - d.startScroll);
    d.li.style.transform = `translateY(${dy}px)`;
    const center = d.mids[d.from] + dy;
    let to = d.from;
    // nach unten: alle folgenden, deren Mitte überschritten ist
    while (to < d.items.length - 1 && center > d.mids[to + 1]) to++;
    while (to > 0 && center < d.mids[to - 1]) to--;
    if (to !== d.to) {
      d.to = to;
      d.items.forEach((el, i) => {
        if (el === d.li) return;
        let shift = 0;
        if (d.from < to && i > d.from && i <= to) shift = -d.h;
        if (d.from > to && i >= to && i < d.from) shift = d.h;
        el.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    }
  }
  function onDragMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag.lastY = e.clientY;
    updateDrag();
  }
  function autoScroll() {
    if (!drag) return;
    const edge = 70, y = drag.lastY, vh = window.innerHeight;
    let v = 0;
    if (y < edge + 90) v = -Math.ceil((edge + 90 - y) / 6); // Toolbar oben beachten
    else if (y > vh - edge) v = Math.ceil((y - (vh - edge)) / 6);
    if (v) { window.scrollBy(0, v); updateDrag(); }
    drag.raf = requestAnimationFrame(autoScroll);
  }
  function onDragEnd(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag; drag = null;
    cancelAnimationFrame(d.raf);
    d.handle.removeEventListener('pointermove', onDragMove);
    d.handle.removeEventListener('pointerup', onDragEnd);
    d.handle.removeEventListener('pointercancel', onDragEnd);
    document.body.classList.remove('no-select');
    els.list.classList.remove('is-dragging');
    d.items.forEach((el) => { el.style.transform = ''; });
    d.li.classList.remove('dragging');
    if (d.to === d.from) return;

    // Sichtbare Reihenfolge -> Gesamtreihenfolge (funktioniert auch bei aktivem Filter)
    const visible = d.items.map((el) => el.dataset.id).filter((id) => id !== d.id);
    state.order.splice(state.order.indexOf(d.id), 1);
    if (d.to < visible.length) {
      state.order.splice(state.order.indexOf(visible[d.to]), 0, d.id);
    } else {
      state.order.splice(state.order.indexOf(visible[visible.length - 1]) + 1, 0, d.id);
    }
    save(); render();
    const li = els.list.querySelector(`.item[data-id="${CSS.escape(d.id)}"]`);
    if (li) { li.classList.add('flash'); }
  }

  /* ---------- Start ---------- */
  async function init() {
    try {
      const res = await fetch('games.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(res.status);
      DATA = await res.json();
    } catch (e) {
      els.list.innerHTML = '<li class="empty">games.json konnte nicht geladen werden. (Lokal bitte über einen Webserver öffnen, nicht per Doppelklick.)</li>';
      return;
    }
    BY_ID = new Map(DATA.games.map((g) => [g.id, g]));
    state = load();
    fillFilters();
    bindEvents();
    render();
  }
  init();
})();
