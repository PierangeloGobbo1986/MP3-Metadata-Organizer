// app.js: entry point. Loads the input (file picker or drag and drop), runs the
// MusicBrainz lookups in the background, and wires the toolbar and the keyboard.
//
// Modules: scan.js / core.js / validate.js hold the logic (no DOM, tested with
// Node); table.js draws and edits the table; issues.js shows the checks;
// history.js undoes; save.js writes the ZIP; tags.js / ffmpeg.js read and write
// tags; musicbrainz.js queries MusicBrainz; input.js reads pickers and drops.
import * as scan from './scan.js';
import { readTags } from './tags.js';
import { searchAlbumCandidates, searchRecordingCandidates } from './musicbrainz.js';
import { entriesFromFileList, entriesFromDrop } from './input.js';
import { VERSION, VERSION_DATE } from './version.js';
import { undo, canUndo, clearHistory } from './history.js';
import { refreshIssues, initIssueDialog } from './issues.js';
import { saveZip } from './save.js';
import { renderTable, showStartPage, syncAll, syncSource, syncAlbumHeader, selectAll, resetAll, pendingEdit } from './table.js';
import { state, hooks, $, setStatus, isArtist, albums, count } from './state.js';

const START_MESSAGE = 'Trascina qui un file, una playlist o la cartella di un artista, oppure usa i pulsanti.';
const UNSAVED = 'Ci sono modifiche non ancora salvate nello ZIP.';

// After every change of the data: checks, highlights, undo button.
hooks.changed = () => {
  refreshIssues();
  $('undo').disabled = !canUndo();
};

// ---------- loading ----------

async function load(entries) {
  if (state.dirty && !confirm(`${UNSAVED} Caricare i nuovi file e perderle?`)) return;
  const structure = scan.detectInput(entries);
  if (!structure) {
    setStatus('Nessun file audio supportato trovato (MP3, FLAC, Ogg, Opus, M4A).');
    return;
  }
  const token = ++state.token;
  Object.assign(state, {
    structure, mode: structure.mode, rootName: structure.rootName || '',
    rows: [], issues: [], selected: new Set(), active: null, dismissed: new Set(), dirty: false,
  });
  clearHistory();
  const needsFfmpeg = entries.some(e => /\.(flac|ogg|opus|m4a|mp4)$/i.test(e.path.at(-1)));
  setStatus(needsFfmpeg ? 'Caricamento del motore audio (circa 30 MB, solo la prima volta)…' : 'Lettura dei tag in corso…');
  const progress = n => setStatus(`Lettura dei tag: ${n} file…`);
  const rows = isArtist()
    ? await scan.buildArtistRows(structure, readTags, progress)
    : await scan.buildSimpleRows(structure.files, readTags, progress);
  if (token !== state.token) return;   // a newer load started meanwhile
  state.rows = rows;
  renderTable();
  hooks.changed();
  setToolbar(true);
  lookupMusicBrainz(token);
}

// "Home": back to the start page, ready for the next folder.
function goHome() {
  if (state.dirty && !confirm(`${UNSAVED} Tornare alla pagina iniziale e perderle?`)) return;
  state.token++;   // stops the MusicBrainz lookups still running
  Object.assign(state, {
    structure: null, mode: null, rootName: '',
    rows: [], issues: [], selected: new Set(), active: null, dismissed: new Set(), dirty: false,
  });
  clearHistory();
  showStartPage();
  hooks.changed();
  setToolbar(false);
  setStatus(START_MESSAGE);
  window.scrollTo(0, 0);
}

// Toolbar buttons that only make sense with files loaded.
function setToolbar(loaded) {
  $('home').hidden = !loaded;
  for (const id of ['reset-all', 'save-zip']) $(id).disabled = !loaded;
}

function loadSummary() {
  const s = state.structure;
  const modeName = { single: 'file singolo', playlist: 'playlist', artist: s.albumRoot ? 'cartella album' : 'cartella artista' };
  const parts = [`Modalità: ${modeName[s.mode]}, ${count(state.rows.length, 'traccia', 'tracce')}`
    + `${isArtist() ? ` in ${count(albums().length, 'album', 'album')}` : ''}.`];
  if (s.skipped) parts.push(`${count(s.skipped, 'file non audio ignorato', 'file non audio ignorati')}.`);
  if (s.excluded) {
    parts.push(`${count(s.excluded, 'file audio escluso', 'file audio esclusi')} `
      + '(in sottocartelle di una playlist o fuori dalla cartella scelta).');
  }
  return parts.join(' ');
}

// One search per album (artist mode) or per track (playlist, single file).
// MusicBrainz allows about one request per second, so this takes a while; the
// table stays usable meanwhile.
async function lookupMusicBrainz(token) {
  const total = isArtist() ? albums().length : state.rows.length;
  let done = 0;
  const progress = () => setStatus(`${loadSummary()}\nMusicBrainz: ${done}/${total}…`);
  progress();
  if (isArtist()) {
    for (const [ai, album] of albums().entries()) {
      album.mbCandidates = await searchAlbumCandidates(album.titleGuess, album.artistGuess, 5);
      if (token !== state.token) return;
      album.mbStatus = 'done';
      syncAlbumHeader(ai);
      done++; progress();
    }
  } else {
    for (const row of state.rows) {
      row.mbCandidates = await searchRecordingCandidates(row.fields.title, row.fields.artist, 5);
      if (token !== state.token) return;
      syncSource(row);
      done++; progress();
    }
  }
  const hint = isArtist()
    ? 'Se serve, scegli la release MusicBrainz di ogni album nella sua intestazione, poi salva.'
    : 'Se serve, scegli la fonte MusicBrainz di ogni traccia, poi salva.';
  setStatus(`Pronto. ${loadSummary()}\n${hint}`);
}

function undoLast() {
  if (!undo()) {
    setStatus('Niente da annullare.');
    return;
  }
  syncAll();
  hooks.changed();
  setStatus("Annullata l'ultima modifica.");
}

// ---------- toolbar ----------

$('app-version').textContent = `v${VERSION}`;
$('app-version').title = `Versione ${VERSION} del ${VERSION_DATE.split('-').reverse().join('/')}`;

setStatus(START_MESSAGE);
for (const button of document.querySelectorAll('[data-pick]')) {
  button.onclick = () => $(button.dataset.pick === 'files' ? 'file-input' : 'folder-input').click();
}
for (const id of ['file-input', 'folder-input']) {
  $(id).onchange = e => {
    load(entriesFromFileList(e.target.files));
    e.target.value = '';
  };
}
$('home').onclick = goHome;
$('undo').onclick = undoLast;
$('reset-all').onclick = resetAll;
$('save-zip').onclick = saveZip;
initIssueDialog();

// ---------- keyboard ----------
// Cmd/Ctrl+Z: undo. Inside a cell with typing not confirmed yet, the browser
// undoes the typing instead. Cmd/Ctrl+A outside the cells: select every track.

addEventListener('keydown', e => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || !state.rows.length) return;
  const key = e.key.toLowerCase();
  const inCell = e.target instanceof HTMLInputElement && e.target.type === 'text';
  if (key === 'z' && !e.shiftKey) {
    if (inCell && pendingEdit(e.target)) return;
    e.preventDefault();
    undoLast();
  } else if (key === 'a' && !inCell && !$('issues-dialog').open) {
    e.preventDefault();
    selectAll();
  }
});

// ---------- drag and drop (anywhere on the page) ----------

let dragDepth = 0;
addEventListener('dragenter', e => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
addEventListener('dragleave', () => {
  if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); }
});
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', async e => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  load(await entriesFromDrop(e.dataTransfer));
});

// Test hook (used by tests/e2e*.py), not part of the interface.
window.__app = { state, load };
