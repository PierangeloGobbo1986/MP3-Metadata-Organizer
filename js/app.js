// app.js: entry point. Loads the input (file picker or drag and drop on the
// start page), runs the MusicBrainz lookups in the background, and wires the
// toolbar, the "Home" button and the keyboard.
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

const START_MESSAGE = 'Drop a file, a playlist or an artist folder here, or use the buttons.';

// After every change of the data: checks, highlights, undo button.
hooks.changed = () => {
  refreshIssues();
  $('undo').disabled = !canUndo();
};

// Files are loaded only from the start page; the table page has "Home" to go back.
const onStartPage = () => !$('dropzone').hidden;

// ---------- loading ----------

async function load(entries) {
  const structure = scan.detectInput(entries);
  if (!structure) {
    setStatus('No supported audio files found (MP3, FLAC, Ogg, Opus, M4A).');
    return;
  }
  const token = ++state.token;
  Object.assign(state, {
    structure, mode: structure.mode, rootName: structure.rootName || '',
    rows: [], issues: [], selected: new Set(), active: null, dismissed: new Set(), dirty: false,
  });
  clearHistory();
  const needsFfmpeg = entries.some(e => /\.(flac|ogg|opus|m4a|mp4)$/i.test(e.path.at(-1)));
  setStatus(needsFfmpeg ? 'Loading the audio engine (about 30 MB, first time only)…' : 'Reading tags…');
  const progress = n => setStatus(`Reading tags: ${count(n, 'file', 'files')}…`);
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

function loadSummary() {
  const s = state.structure;
  const modeName = { single: 'single file', playlist: 'playlist', artist: s.albumRoot ? 'album folder' : 'artist folder' };
  const singles = (s.singles || []).length;
  const parts = [`Mode: ${modeName[s.mode]}, ${count(state.rows.length, 'track', 'tracks')}`
    + (isArtist() ? ` (${count(albums().length, 'album', 'albums')}`
      + `${singles ? `, ${count(singles, 'single track', 'single tracks')}` : ''})` : '') + '.'];
  if (s.skipped) parts.push(`${count(s.skipped, 'non-audio file', 'non-audio files')} ignored.`);
  if (s.excluded) {
    parts.push(`${count(s.excluded, 'audio file', 'audio files')} left out (outside the chosen folder).`);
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
    ? 'If needed, pick the MusicBrainz release of each album in its header, then save.'
    : 'If needed, pick the MusicBrainz source of each track, then save.';
  setStatus(`Ready. ${loadSummary()}\n${hint}`);
}

// "Home": back to the start page, ready for the next folder.
function goHome() {
  if (state.dirty && !confirm('Some changes have not been saved to a ZIP yet. Go back to the start page and lose them?')) return;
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

function undoLast() {
  if (!undo()) {
    setStatus('Nothing to undo.');
    return;
  }
  syncAll();
  hooks.changed();
  setStatus('Last change undone.');
}

// ---------- toolbar ----------

$('app-version').textContent = `v${VERSION}`;
$('app-version').title = `Version ${VERSION}, `
  + new Date(VERSION_DATE).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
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

// ---------- drag and drop ----------
// Accepted only on the start page. Elsewhere the drop is still caught, so the
// browser does not open the dropped file in place of the app.

let dragDepth = 0;
addEventListener('dragenter', e => {
  e.preventDefault();
  dragDepth++;
  if (onStartPage()) document.body.classList.add('dragging');
});
addEventListener('dragleave', () => {
  if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); }
});
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', async e => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  if (!onStartPage()) {
    setStatus('To load other files, go back to the start page with ⌂ Home first.');
    return;
  }
  load(await entriesFromDrop(e.dataTransfer));
});

// Test hook (used by tests/e2e*.py), not part of the interface.
window.__app = { state, load };
