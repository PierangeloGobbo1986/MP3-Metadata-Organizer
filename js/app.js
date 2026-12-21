// app.js: UI wiring. Table, multi-row edit, MusicBrainz in background, save.
import * as core from './core.js';
import * as scan from './scan.js';
import { readTags, writeTags } from './tags.js';
import { searchAlbumCandidates, searchRecordingCandidates } from './musicbrainz.js';
import { entriesFromFileList, entriesFromDrop } from './input.js';

const $ = id => document.getElementById(id);
const state = { mode: null, rows: [], structure: null, selected: new Set(), active: null, token: 0, rootName: '' };

const LABELS = { title: 'Titolo', artist: 'Artista', albumartist: 'Album Artist', album: 'Album',
                 track: 'Traccia', disc: 'Disco', genre: 'Genere', year: 'Anno' };
const APPLY_ALL = new Set(['albumartist', 'album', 'genre', 'year']);
const NARROW = new Set(['track', 'disc', 'year']);

const setStatus = t => { $('status').textContent = t; };
const columns = () => (state.mode === 'artist'
  ? ['title', 'artist', 'albumartist', 'album', 'track', 'disc', 'genre', 'year']
  : ['title', 'artist', 'albumartist', 'album', 'genre', 'year']);

// ---------- loading ----------
async function load(entries) {
  const structure = scan.detectInput(entries);
  if (!structure) { setStatus('Nessun file audio supportato trovato (MP3, FLAC, Ogg, Opus, M4A).'); return; }
  const token = ++state.token;
  state.structure = structure; state.mode = structure.mode; state.rootName = structure.rootName || '';
  state.selected.clear(); state.active = null;
  const needsFf = entries.some(e => /\.(flac|ogg|opus|m4a|mp4)$/i.test(e.path.at(-1)));
  setStatus(needsFf ? 'Caricamento del motore audio (circa 30 MB, solo la prima volta)…' : 'Lettura dei tag in corso…');
  const progress = n => setStatus(`Lettura dei tag: ${n} file…`);
  const rows = structure.mode === 'artist'
    ? await scan.buildArtistRows(structure, readTags, progress)
    : await scan.buildSimpleRows(structure.files, readTags, progress);
  if (token !== state.token) return;
  state.rows = rows;
  renderTable();
  for (const id of ['reset-all', 'save-zip', 'save-dir']) $(id).disabled = false;
  const names = { single: 'file singolo', playlist: 'playlist', artist: 'cartella artista' };
  const skipped = structure.skipped ? `\n${structure.skipped} file non audio ignorati.` : '';
  setStatus(`Modalità: ${names[structure.mode]}, ${rows.length} tracce.${skipped}\nRicerca su MusicBrainz in corso…`);
  lookupMusicBrainz(token);
}

async function lookupMusicBrainz(token) {
  const rows = state.rows;
  let done = 0;
  const total = state.mode === 'artist' ? state.structure.albums.length : rows.length;
  const tick = () => setStatus(`${rows.length} tracce caricate.\nMusicBrainz: ${done}/${total}`);
  if (state.mode === 'artist') {
    for (let ai = 0; ai < state.structure.albums.length; ai++) {
      const album = state.structure.albums[ai];
      album.mbCandidates = await searchAlbumCandidates(album.titleGuess, album.artistGuess, 5);
      if (token !== state.token) return;
      for (const row of rows.filter(r => r.albumIdx === ai)) {
        row.mbCandidates = scan.buildRowCandidates(album.mbCandidates, core.toInt(row.fields.track), row.discScan);
        refreshSource(row);
      }
      done++; tick();
    }
  } else {
    for (const row of rows) {
      row.mbCandidates = await searchRecordingCandidates(row.fields.title, row.fields.artist, 5);
      if (token !== state.token) return;
      refreshSource(row); done++; tick();
    }
  }
  setStatus(`Pronto: ${rows.length} tracce. Controlla la tabella, scegli le fonti MusicBrainz se servono, poi salva.`);
}

// ---------- table ----------
const trFor = new Map();

function renderTable() {
  trFor.clear();
  const cols = columns();
  const head = $('table').tHead; head.innerHTML = '';
  const hr = head.insertRow();
  const th = (txt, key) => {
    const c = document.createElement('th'); c.textContent = txt;
    if (key && APPLY_ALL.has(key)) {
      const b = document.createElement('button'); b.textContent = '⇩ tutti';
      b.title = `Applica il valore della riga attiva a tutte le righe (${txt})`;
      b.onclick = () => applyToAll(key);
      c.append(b);
    }
    hr.append(c);
  };
  th('#'); th('File');
  cols.forEach(k => th(LABELS[k], k));
  th('Commento'); th('Fonte (MB)'); th('');

  const body = $('table').tBodies[0]; body.innerHTML = '';
  let lastAlbum = -2;
  state.rows.forEach((row, i) => {
    if (state.mode === 'artist' && row.albumIdx !== lastAlbum) {
      lastAlbum = row.albumIdx;
      const sep = body.insertRow(); sep.className = 'sep';
      const c = sep.insertCell(); c.colSpan = cols.length + 5;
      c.textContent = `📁 ${state.structure.albums[row.albumIdx].folderName}`;
    }
    const tr = body.insertRow(); trFor.set(row.id, tr);
    const num = tr.insertCell(); num.className = 'num'; num.textContent = i + 1;
    const fc = tr.insertCell(); fc.className = 'file';
    fc.textContent = row.entry.path[row.entry.path.length - 1]; fc.title = row.entry.path.join(' / ');
    for (const k of [...cols, '__comment']) {
      const td = tr.insertCell(); if (NARROW.has(k)) td.className = 'narrow';
      const inp = document.createElement('input'); inp.type = 'text';
      inp.dataset.key = k;
      inp.addEventListener('focus', () => { setActive(row); });
      inp.addEventListener('change', () => onEdit(row, k, inp.value));
      td.append(inp);
    }
    const sc = tr.insertCell(); const sel = document.createElement('select');
    sel.dataset.key = '__source';
    sel.addEventListener('change', () => { scan.applyMb(row, Number(sel.value)); syncRow(row); });
    sc.append(sel);
    const rc = tr.insertCell(); const rb = document.createElement('button');
    rb.textContent = 'Reset'; rb.className = 'btn grey';
    rb.onclick = () => { scan.resetRow(row); syncRow(row); };
    rc.append(rb);
    for (const el of [num, fc]) el.addEventListener('click', e => onSelect(row, e));
    syncRow(row);
  });
  $('dropzone').hidden = true; $('table-wrap').hidden = false;
}

function refreshSource(row) { syncRow(row); }

function syncRow(row) {
  const tr = trFor.get(row.id); if (!tr) return;
  for (const inp of tr.querySelectorAll('input[type=text]')) {
    const k = inp.dataset.key;
    inp.value = k === '__comment' ? row.comment : (row.fields[k] ?? '');
  }
  const sel = tr.querySelector('select');
  sel.innerHTML = '';
  scan.mbOptions(row).forEach((label, i) => sel.add(new Option(label, i - 1)));
  sel.value = row.mbIndex;
  const changed = core.FIELD_KEYS.some(k => (row.fields[k] ?? '') !== (row.originalFields[k] ?? '')) || row.comment !== row.originalComment;
  tr.classList.toggle('changed', changed);
  tr.classList.toggle('selected', state.selected.has(row.id));
  tr.classList.toggle('active', state.active === row.id);
}

function setActive(row) {
  const prev = state.active; state.active = row.id;
  for (const id of [prev, row.id]) { const r = state.rows.find(x => x.id === id); if (r) syncRowClasses(r); }
}
function syncRowClasses(row) {
  const tr = trFor.get(row.id); if (!tr) return;
  tr.classList.toggle('selected', state.selected.has(row.id));
  tr.classList.toggle('active', state.active === row.id);
}

function onSelect(row, e) {
  const idx = state.rows.indexOf(row);
  if (e.shiftKey && state.active !== null) {
    const a = state.rows.findIndex(r => r.id === state.active);
    const [lo, hi] = [Math.min(a, idx), Math.max(a, idx)];
    for (let i = lo; i <= hi; i++) state.selected.add(state.rows[i].id);
  } else if (e.metaKey || e.ctrlKey) {
    state.selected.has(row.id) ? state.selected.delete(row.id) : state.selected.add(row.id);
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
}

function applyToAll(key) {
  const src = state.rows.find(r => r.id === state.active) || state.rows[0];
  if (!src) return;
  const value = src.fields[key];
  for (const r of state.rows) { r.fields[key] = value; syncRow(r); }
  setStatus(`${LABELS[key]} "${value ?? ''}" applicato a tutte le ${state.rows.length} righe.`);
}

// ---------- save ----------
function buildPlan() { return scan.planOutput(state.mode, state.rows, state.structure.albums); }

function confirmComments() {
  if (!$('clear-comments').checked) return true;
  const n = state.rows.filter(r => r.originalComment).length;
  return confirm(`Verranno rimossi i commenti incorporati da ${n} file. Continuare?`);
}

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
  if (!confirmComments()) return;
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
  if (!confirmComments()) return;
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
$('pick-files').onclick = () => $('file-input').click();
$('pick-folder').onclick = () => $('folder-input').click();
$('file-input').onchange = e => { load(entriesFromFileList(e.target.files)); e.target.value = ''; };
$('folder-input').onchange = e => { load(entriesFromFileList(e.target.files)); e.target.value = ''; };
$('reset-all').onclick = () => { state.rows.forEach(r => { scan.resetRow(r); syncRow(r); }); setStatus('Tutte le righe sono state ripristinate.'); };
$('save-zip').onclick = saveZip;
$('save-dir').onclick = saveDir;
document.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => $(b.dataset.pick === 'files' ? 'file-input' : 'folder-input').click());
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
