// app.js: UI wiring. Table, multi-row edit, consistency checks, MusicBrainz, save.
import * as core from './core.js';
import * as scan from './scan.js';
import { validate } from './validate.js';
import { readTags, writeTags } from './tags.js';
import { searchAlbumCandidates, searchRecordingCandidates } from './musicbrainz.js';
import { entriesFromFileList, entriesFromDrop } from './input.js';
import { VERSION, VERSION_DATE } from './version.js';

const $ = id => document.getElementById(id);
const state = { mode: null, rows: [], structure: null, selected: new Set(), active: null, token: 0, rootName: '', issues: [] };

const LABELS = { title: 'Titolo', artist: 'Artista', albumartist: 'Album Artist', album: 'Album',
                 track: 'Traccia', disc: 'Disco', genre: 'Genere', year: 'Anno' };
const APPLY_ALL = new Set(['albumartist', 'album', 'genre', 'year']);
const NARROW = new Set(['track', 'disc', 'year']);
const ARTIST_COLS = ['title', 'artist', 'albumartist', 'album', 'track', 'disc', 'genre', 'year'];
const SIMPLE_COLS = ['title', 'artist', 'albumartist', 'album', 'genre', 'year'];

// Column widths (px). Dragging a header edge changes one column: the table
// grows and the columns on the right move, none of them shrinks.
// Custom widths are remembered in this browser.
const COL_DEFAULTS = { num: 48, file: 210, title: 210, artist: 170, albumartist: 190, album: 190,
                       track: 82, disc: 72, genre: 150, year: 115, __comment: 200, __source: 240, __reset: 90 };
const WIDTHS_KEY = 'mp3-metadata-organizer.column-widths';
const colWidths = (() => { try { return JSON.parse(localStorage.getItem(WIDTHS_KEY)) || {}; } catch (_) { return {}; } })();
const widthOf = key => colWidths[key] || COL_DEFAULTS[key] || 150;
const saveWidths = () => { try { localStorage.setItem(WIDTHS_KEY, JSON.stringify(colWidths)); } catch (_) { /* private mode */ } };

const setStatus = t => { $('status').textContent = t; };
const isArtist = () => state.mode === 'artist';
const albums = () => (state.structure && state.structure.albums) || [];
const rowsOfAlbum = ai => state.rows.filter(r => r.albumIdx === ai);
const columns = () => (isArtist() ? ARTIST_COLS : SIMPLE_COLS);
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ---------- loading ----------
async function load(entries) {
  const structure = scan.detectInput(entries);
  if (!structure) { setStatus('Nessun file audio supportato trovato (MP3, FLAC, Ogg, Opus, M4A).'); return; }
  const token = ++state.token;
  Object.assign(state, { structure, mode: structure.mode, rootName: structure.rootName || '', rows: [], issues: [] });
  state.selected = new Set(); state.active = null;
  const needsFf = entries.some(e => /\.(flac|ogg|opus|m4a|mp4)$/i.test(e.path.at(-1)));
  setStatus(needsFf ? 'Caricamento del motore audio (circa 30 MB, solo la prima volta)…' : 'Lettura dei tag in corso…');
  const progress = n => setStatus(`Lettura dei tag: ${n} file…`);
  const rows = isArtist()
    ? await scan.buildArtistRows(structure, readTags, progress)
    : await scan.buildSimpleRows(structure.files, readTags, progress);
  if (token !== state.token) return;
  state.rows = rows;
  renderTable();
  for (const id of ['reset-all', 'save-zip', 'save-dir']) $(id).disabled = false;
  lookupMusicBrainz(token);
}

function loadSummary() {
  const s = state.structure;
  const names = { single: 'file singolo', playlist: 'playlist', artist: s.albumRoot ? 'cartella album' : 'cartella artista' };
  const parts = [`Modalità: ${names[s.mode]}, ${count(state.rows.length, 'traccia', 'tracce')}`
    + `${isArtist() ? ` in ${count(albums().length, 'album', 'album')}` : ''}.`];
  if (s.skipped) parts.push(`${count(s.skipped, 'file non audio ignorato', 'file non audio ignorati')}.`);
  if (s.excluded) parts.push(`${count(s.excluded, 'file audio escluso', 'file audio esclusi')} (in sottocartelle di una playlist o fuori dalla cartella scelta).`);
  return parts.join(' ');
}

async function lookupMusicBrainz(token) {
  const rows = state.rows;
  const total = isArtist() ? albums().length : rows.length;
  let done = 0;
  const tick = () => setStatus(`${loadSummary()}\nMusicBrainz: ${done}/${total}…`);
  tick();
  if (isArtist()) {
    for (let ai = 0; ai < albums().length; ai++) {
      const album = albums()[ai];
      album.mbCandidates = await searchAlbumCandidates(album.titleGuess, album.artistGuess, 5);
      if (token !== state.token) return;
      album.mbStatus = 'done';
      syncAlbumHeader(ai);
      done++; tick();
    }
  } else {
    for (const row of rows) {
      row.mbCandidates = await searchRecordingCandidates(row.fields.title, row.fields.artist, 5);
      if (token !== state.token) return;
      syncRow(row); done++; tick();
    }
  }
  const hint = isArtist()
    ? 'Se serve, scegli la release MusicBrainz di ogni album nella sua intestazione, poi salva.'
    : 'Se serve, scegli la fonte MusicBrainz di ogni traccia, poi salva.';
  setStatus(`Pronto. ${loadSummary()}\n${hint}`);
}

// ---------- table ----------
const trFor = new Map();       // row id -> <tr>
const tdFor = new Map();       // `${row id}:${key}` -> <td>
const headerFor = new Map();   // album index -> { tr, sel, badges }

function renderTable() {
  trFor.clear(); tdFor.clear(); headerFor.clear();
  const cols = columns();
  const keys = ['num', 'file', ...cols, '__comment', ...(isArtist() ? [] : ['__source']), '__reset'];
  const table = $('table');
  table.querySelector('colgroup')?.remove();
  const colgroup = document.createElement('colgroup');
  for (const k of keys) {
    const col = document.createElement('col'); col.dataset.key = k; col.style.width = `${widthOf(k)}px`;
    colgroup.append(col);
  }
  table.prepend(colgroup);
  updateTableWidth();

  const head = table.tHead; head.innerHTML = '';
  const hr = head.insertRow();
  const th = (txt, key) => {
    const c = document.createElement('th'); c.textContent = txt;
    if (APPLY_ALL.has(key)) {
      const b = document.createElement('button'); b.textContent = '⇩ tutti';
      b.title = `Applica il valore della riga attiva a tutte le righe (${txt})`;
      b.onclick = () => applyToAll(key);
      c.append(b);
    }
    const handle = document.createElement('span'); handle.className = 'col-resize';
    handle.title = 'Trascina per allargare o stringere la colonna. Doppio clic: larghezza iniziale.';
    handle.addEventListener('pointerdown', e => startResize(e, key, handle));
    handle.addEventListener('dblclick', () => resetColWidth(key));
    c.append(handle);
    hr.append(c);
  };
  th('#', 'num'); th('File', 'file');
  cols.forEach(k => th(LABELS[k], k));
  th('Commento', '__comment');
  if (!isArtist()) th('Fonte (MB)', '__source');
  th('', '__reset');
  const colCount = hr.cells.length;

  const body = $('table').tBodies[0]; body.innerHTML = '';
  let lastAlbum = null;
  state.rows.forEach((row, i) => {
    if (isArtist() && row.albumIdx !== lastAlbum) {
      lastAlbum = row.albumIdx;
      body.append(albumHeader(row.albumIdx, colCount));
    }
    const tr = body.insertRow(); trFor.set(row.id, tr);
    const num = tr.insertCell(); num.className = 'num'; num.textContent = i + 1;
    const fc = tr.insertCell(); fc.className = 'file';
    fc.textContent = row.entry.path.at(-1); fc.title = row.entry.path.join(' / ');
    for (const k of [...cols, '__comment']) {
      const td = tr.insertCell(); if (NARROW.has(k)) td.className = 'narrow';
      tdFor.set(`${row.id}:${k}`, td);
      const inp = document.createElement('input'); inp.type = 'text';
      inp.dataset.key = k;
      inp.addEventListener('focus', () => setActive(row));
      inp.addEventListener('change', () => onEdit(row, k, inp.value));
      td.append(inp);
    }
    if (!isArtist()) {
      const sc = tr.insertCell(); const sel = document.createElement('select');
      sel.dataset.key = '__source';
      sel.addEventListener('change', () => { scan.applyMb(row, Number(sel.value)); syncRow(row); refreshIssues(); });
      sc.append(sel);
    }
    const rc = tr.insertCell(); const rb = document.createElement('button');
    rb.textContent = 'Reset'; rb.className = 'btn grey';
    rb.onclick = () => { scan.resetRow(row, albums()[row.albumIdx]); syncRow(row); refreshIssues(); };
    rc.append(rb);
    for (const el of [num, fc]) el.addEventListener('click', e => onSelect(row, e));
    syncRow(row);
  });
  albums().forEach((_, ai) => syncAlbumHeader(ai));
  $('dropzone').hidden = true; $('table-wrap').hidden = false;
  refreshIssues();
}

function albumHeader(ai, colCount) {
  const album = albums()[ai];
  const tr = document.createElement('tr'); tr.className = 'sep';
  const td = tr.insertCell(); td.colSpan = colCount;
  const inner = document.createElement('div'); inner.className = 'sep-inner';
  const name = document.createElement('span'); name.className = 'folder';
  name.textContent = `📁 ${album.folderName}`;
  const sel = document.createElement('select'); sel.className = 'album-mb';
  sel.title = "Release MusicBrainz per tutto l'album: album, anno e album artist per tutte le tracce, titoli abbinati per disco e numero di traccia";
  sel.addEventListener('change', () => {
    const rows = rowsOfAlbum(ai);
    scan.applyAlbumMb(album, rows, Number(sel.value));
    rows.forEach(syncRow);
    refreshIssues();
  });
  const badges = document.createElement('span'); badges.className = 'badges';
  inner.append(name, sel, badges); td.append(inner);
  headerFor.set(ai, { tr, sel, badges });
  return tr;
}

function setColWidth(key, width) {
  const col = $('table').querySelector(`col[data-key="${key}"]`);
  if (col) col.style.width = `${width}px`;
  updateTableWidth();
}

// The table is exactly as wide as its columns, so a wider column never squeezes the others.
function updateTableWidth() {
  const total = [...$('table').querySelectorAll('col')].reduce((sum, c) => sum + parseFloat(c.style.width), 0);
  $('table').style.width = `${total}px`;
}

function startResize(e, key, handle) {
  e.preventDefault(); e.stopPropagation();
  const startX = e.clientX, startWidth = widthOf(key);
  handle.classList.add('active');
  handle.setPointerCapture(e.pointerId);
  const move = ev => { colWidths[key] = Math.max(40, Math.round(startWidth + ev.clientX - startX)); setColWidth(key, colWidths[key]); };
  const end = () => {
    handle.classList.remove('active');
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', end);
    handle.removeEventListener('pointercancel', end);
    saveWidths();
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}

function resetColWidth(key) {
  delete colWidths[key];
  setColWidth(key, widthOf(key));
  saveWidths();
}

function syncAlbumHeader(ai) {
  const h = headerFor.get(ai); if (!h) return;
  const album = albums()[ai];
  h.sel.innerHTML = '';
  if (album.mbStatus !== 'done' || !album.mbCandidates.length) {
    h.sel.add(new Option(album.mbStatus !== 'done' ? 'MusicBrainz: ricerca in corso…' : 'MusicBrainz: nessun risultato', -1));
    h.sel.disabled = true;
    return;
  }
  h.sel.disabled = false;
  h.sel.add(new Option('MusicBrainz: originale (valori dei file)', -1));
  album.mbCandidates.forEach((c, i) => h.sel.add(new Option(scan.releaseLabel(c, i), i)));
  h.sel.value = album.mbIndex;
}

function syncRow(row) {
  const tr = trFor.get(row.id); if (!tr) return;
  for (const inp of tr.querySelectorAll('input[type=text]')) {
    const k = inp.dataset.key;
    inp.value = k === '__comment' ? row.comment : (row.fields[k] ?? '');
  }
  const sel = tr.querySelector('select[data-key=__source]');
  if (sel) {
    sel.innerHTML = '';
    scan.mbOptions(row).forEach((label, i) => sel.add(new Option(label, i - 1)));
    sel.value = row.mbIndex;
  }
  const changed = core.FIELD_KEYS.some(k => String(row.fields[k] ?? '') !== String(row.originalFields[k] ?? ''))
    || row.comment !== row.originalComment;
  tr.classList.toggle('changed', changed);
  syncRowClasses(row);
}

function syncRowClasses(row) {
  const tr = trFor.get(row.id); if (!tr) return;
  tr.classList.toggle('selected', state.selected.has(row.id));
  tr.classList.toggle('active', state.active === row.id);
}

function setActive(row) {
  const prev = state.active; state.active = row.id;
  for (const id of [prev, row.id]) { const r = state.rows.find(x => x.id === id); if (r) syncRowClasses(r); }
}

function onSelect(row, e) {
  const idx = state.rows.indexOf(row);
  if (e.shiftKey && state.active !== null) {
    const a = state.rows.findIndex(r => r.id === state.active);
    const [lo, hi] = [Math.min(a, idx), Math.max(a, idx)];
    for (let i = lo; i <= hi; i++) state.selected.add(state.rows[i].id);
  } else if (e.metaKey || e.ctrlKey) {
    if (state.selected.has(row.id)) state.selected.delete(row.id); else state.selected.add(row.id);
    state.active = row.id;
  } else {
    state.selected = new Set([row.id]); state.active = row.id;
  }
  state.rows.forEach(syncRowClasses);
}

// Text edits apply to every selected row when the edited row is in a multi-selection.
function onEdit(row, key, value) {
  const targets = state.selected.size > 1 && state.selected.has(row.id)
    ? state.rows.filter(r => state.selected.has(r.id)) : [row];
  for (const r of targets) {
    if (key === '__comment') r.comment = value;
    else r.fields[key] = value.trim() === '' ? null : value;
    syncRow(r);
  }
  refreshIssues();
}

function applyToAll(key) {
  const src = state.rows.find(r => r.id === state.active) || state.rows[0];
  if (!src) return;
  const value = src.fields[key];
  for (const r of state.rows) { r.fields[key] = value; syncRow(r); }
  refreshIssues();
  setStatus(`${LABELS[key]} "${value ?? ''}" applicato a tutte le ${state.rows.length} righe.`);
}

// ---------- consistency ----------
function buildPlan() { return scan.planOutput(state.mode, state.rows, albums()); }

function refreshIssues() {
  if (!state.rows.length) return;
  state.issues = validate(state.mode, state.rows, albums(), buildPlan());
  for (const td of document.querySelectorAll('#table td.cell-error, #table td.cell-warning')) {
    td.classList.remove('cell-error', 'cell-warning');
    td.removeAttribute('title');
  }
  const marks = new Map();
  for (const issue of state.issues) {
    for (const c of issue.cells) {
      const k = `${c.rowId}:${c.key}`;
      const m = marks.get(k) || { error: false, msgs: [] };
      if (issue.level === 'error') m.error = true;
      m.msgs.push(issue.message);
      marks.set(k, m);
    }
  }
  for (const [k, m] of marks) {
    const td = tdFor.get(k); if (!td) continue;
    td.classList.add(m.error ? 'cell-error' : 'cell-warning');
    td.title = m.msgs.join('\n');
  }
  for (const [ai, h] of headerFor) {
    const own = state.issues.filter(i => i.scope === ai);
    const e = own.filter(i => i.level === 'error').length, w = own.length - e;
    h.badges.innerHTML = '';
    if (e) h.badges.append(badge('error', count(e, 'problema', 'problemi')));
    if (w) h.badges.append(badge('warning', count(w, 'avviso', 'avvisi')));
  }
  updatePill();
}

function badge(level, txt) {
  const b = document.createElement('span'); b.className = `badge ${level}`; b.textContent = txt;
  return b;
}

function updatePill() {
  const pill = $('issues-pill');
  const e = state.issues.filter(i => i.level === 'error').length, w = state.issues.length - e;
  pill.hidden = !state.rows.length;
  pill.className = `pill ${e ? 'error' : w ? 'warning' : 'ok'}`;
  pill.textContent = e || w
    ? [e ? count(e, 'problema', 'problemi') : null, w ? count(w, 'avviso', 'avvisi') : null].filter(Boolean).join(' · ')
    : 'Tutto coerente';
  pill.title = 'Mostra i controlli di coerenza';
}

// Select the rows behind an issue (so one edit fixes them all) and scroll to them.
function focusIssue(issue) {
  const ids = [...new Set(issue.cells.map(c => c.rowId))];
  if (ids.length) {
    state.selected = new Set(ids); state.active = ids[0];
    state.rows.forEach(syncRowClasses);
    const first = issue.cells[0];
    trFor.get(first.rowId)?.scrollIntoView({ block: 'center' });
    tdFor.get(`${first.rowId}:${first.key}`)?.querySelector('input')?.focus();
  } else if (issue.scope !== null) {
    headerFor.get(issue.scope)?.tr.scrollIntoView({ block: 'center' });
  }
}

function showDialog({ errors = [], warnings = [], clearCount = 0, saving = false }) {
  const dlg = $('save-dialog');
  const blocked = errors.length > 0;
  $('dlg-title').textContent = blocked ? 'Prima di salvare correggi questi problemi'
    : saving ? 'Controlla prima di salvare'
    : warnings.length ? 'Avvisi di coerenza' : 'Tutto coerente';
  $('dlg-intro').textContent = blocked
    ? 'Il salvataggio è bloccato finché restano problemi in rosso. Clicca un problema per selezionare le tracce coinvolte: la modifica fatta su una di esse vale per tutte.'
    : warnings.length ? 'Gli avvisi non bloccano il salvataggio. Clicca un avviso per vedere le tracce coinvolte.'
    : saving ? '' : 'Nessun problema: titoli, numeri di traccia e di disco e dati degli album sono coerenti.';
  const shown = [...errors, ...warnings];
  const list = $('dlg-list'); list.innerHTML = '';
  for (const [title, items] of [['Da correggere', errors], ['Avvisi', warnings]]) {
    if (!items.length) continue;
    const h = document.createElement('h3'); h.textContent = title; list.append(h);
    for (const issue of items) {
      const b = document.createElement('button'); b.type = 'button';
      b.className = `issue ${issue.level}`; b.dataset.i = shown.indexOf(issue);
      const scope = document.createElement('span'); scope.className = 'scope';
      scope.textContent = issue.scope !== null ? `📁 ${albums()[issue.scope].folderName}` : 'Tutti gli album';
      b.append(scope, document.createTextNode(issue.message));
      list.append(b);
    }
  }
  const note = $('dlg-note');
  note.textContent = saving && clearCount ? `Verranno rimossi i commenti incorporati da ${count(clearCount, 'file', 'file')}.` : '';
  note.hidden = !note.textContent;
  const ok = $('dlg-ok');
  ok.hidden = blocked || !saving;
  ok.textContent = warnings.length ? 'Salva comunque' : 'Salva';
  $('dlg-cancel').textContent = blocked || !saving ? 'Chiudi' : 'Annulla';
  return new Promise(resolve => {
    const finish = (result, issue) => {
      dlg.close();
      resolve(result);
      if (issue) focusIssue(issue);
    };
    ok.onclick = () => finish(true);
    $('dlg-cancel').onclick = () => finish(false);
    dlg.oncancel = e => { e.preventDefault(); finish(false); };
    list.onclick = e => {
      const b = e.target.closest('.issue');
      if (b) finish(false, shown[Number(b.dataset.i)]);
    };
    dlg.showModal();
  });
}

async function confirmSave() {
  refreshIssues();
  const errors = state.issues.filter(i => i.level === 'error');
  const warnings = state.issues.filter(i => i.level === 'warning');
  const clearCount = $('clear-comments').checked ? state.rows.filter(r => r.originalComment).length : 0;
  if (!errors.length && !warnings.length && !clearCount) return true;
  return showDialog({ errors, warnings, clearCount, saving: true });
}

// ---------- save ----------
async function processPlan(plan, sink) {
  const clear = $('clear-comments').checked;
  const errors = []; let written = 0;
  for (const item of plan) {
    setStatus(`Scrittura ${written + errors.length + 1}/${plan.length}: ${item.path}`);
    try {
      const blob = await writeTags(item.row.entry, item.fields, clear ? '' : item.row.comment, item.row.picture);
      await sink(item.path, blob); written++;
    } catch (e) { errors.push(`${item.row.entry.path.at(-1)}: ${e.message}`); }
  }
  return { written, errors };
}

function report(res, where) {
  let msg = `${res.written} file salvati ${where}.`;
  if (res.errors.length) msg += `\n${res.errors.length} errori:\n` + res.errors.slice(0, 10).join('\n');
  setStatus(msg);
}

async function saveZip() {
  if (!(await confirmSave())) return;
  const zip = new JSZip();
  const res = await processPlan(buildPlan(), (p, b) => { zip.file(p, b, { compression: 'STORE' }); });
  if (!res.written) return report(res, 'nello ZIP');
  setStatus('Creazione dello ZIP…');
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${core.sanitizeFilename(state.rootName || 'MP3 organizzati')} organizzato.zip`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  report(res, 'nello ZIP scaricato');
}

async function saveDir() {
  if (!(await confirmSave())) return;
  let root;
  try { root = await window.showDirectoryPicker({ mode: 'readwrite' }); }
  catch (_) { return; }
  const res = await processPlan(buildPlan(), async (path, blob) => {
    const parts = path.split('/'); let dir = root;
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
    const fh = await dir.getFileHandle(parts.at(-1), { create: true });
    const w = await fh.createWritable(); await w.write(blob); await w.close();
  });
  report(res, `nella cartella "${root.name}"`);
}

// ---------- wiring ----------
$('app-version').textContent = `v${VERSION}`;
$('app-version').title = `Versione ${VERSION} del ${VERSION_DATE.split('-').reverse().join('/')}`;
$('pick-files').onclick = () => $('file-input').click();
$('pick-folder').onclick = () => $('folder-input').click();
document.querySelectorAll('[data-pick]').forEach(b => {
  b.onclick = () => $(b.dataset.pick === 'files' ? 'file-input' : 'folder-input').click();
});
$('file-input').onchange = e => { load(entriesFromFileList(e.target.files)); e.target.value = ''; };
$('folder-input').onchange = e => { load(entriesFromFileList(e.target.files)); e.target.value = ''; };
$('reset-all').onclick = () => {
  for (const album of albums()) album.mbIndex = -1;
  for (const r of state.rows) { scan.resetRow(r); syncRow(r); }
  albums().forEach((_, ai) => syncAlbumHeader(ai));
  refreshIssues();
  setStatus('Tutte le righe sono state ripristinate.');
};
$('issues-pill').onclick = () => showDialog({
  errors: state.issues.filter(i => i.level === 'error'),
  warnings: state.issues.filter(i => i.level === 'warning'),
});
$('save-zip').onclick = saveZip;
$('save-dir').onclick = saveDir;
if ('showDirectoryPicker' in window) $('save-dir').hidden = false;

let dragDepth = 0;
addEventListener('dragenter', e => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', async e => {
  e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging');
  load(await entriesFromDrop(e.dataTransfer));
});

// Test hook (used by tests/e2e): not part of the UI.
window.__app = { state, load };
