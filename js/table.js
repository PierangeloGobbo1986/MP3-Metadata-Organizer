// table.js: the editable table. Rendering, row selection, editing, column widths
// and the red / orange marks of the consistency checks.
// Every change of the data goes through change() (history.js), so it can be undone.
import * as core from './core.js';
import * as scan from './scan.js';
import { change } from './history.js';
import { state, $, setStatus, isArtist, albums, rowsOfAlbum, count } from './state.js';

const LABELS = { title: 'Titolo', artist: 'Artista', albumartist: 'Album Artist', album: 'Album',
                 track: 'Traccia', disc: 'Disco', genre: 'Genere', year: 'Anno' };
const ARTIST_COLS = ['title', 'artist', 'albumartist', 'album', 'track', 'disc', 'genre', 'year'];
const SIMPLE_COLS = ['title', 'artist', 'albumartist', 'album', 'genre', 'year'];
// Columns whose header has the "⇩ selezionate" button.
const COPY_DOWN = new Set(['albumartist', 'album', 'genre', 'year']);

// Filled by renderTable: row id -> <tr>, "rowId:key" -> <td>, album index -> header parts.
const trFor = new Map();
const tdFor = new Map();
const headerFor = new Map();
const rowById = id => state.rows.find(r => r.id === id);

// ---------- column widths ----------
// Dragging the right edge of a header changes that column only: the table gets
// wider and the columns on its right move; none of them shrinks.
// Custom widths are remembered in this browser.

const COL_DEFAULTS = { num: 48, file: 210, title: 210, artist: 170, albumartist: 240, album: 220,
                       track: 82, disc: 72, genre: 190, year: 160, __comment: 200, __source: 240, __reset: 90 };
const WIDTHS_KEY = 'mp3-metadata-organizer.column-widths';
const colWidths = (() => {
  try { return JSON.parse(localStorage.getItem(WIDTHS_KEY)) || {}; } catch (_) { return {}; }
})();
const widthOf = key => colWidths[key] || COL_DEFAULTS[key] || 150;
const saveWidths = () => {
  try { localStorage.setItem(WIDTHS_KEY, JSON.stringify(colWidths)); } catch (_) { /* storage unavailable */ }
};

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
  e.preventDefault();
  e.stopPropagation();
  const startX = e.clientX, startWidth = widthOf(key);
  handle.classList.add('active');
  handle.setPointerCapture(e.pointerId);
  const move = ev => {
    colWidths[key] = Math.max(40, Math.round(startWidth + ev.clientX - startX));
    setColWidth(key, colWidths[key]);
  };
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

// ---------- rendering ----------

export function renderTable() {
  trFor.clear(); tdFor.clear(); headerFor.clear();
  const cols = isArtist() ? ARTIST_COLS : SIMPLE_COLS;
  const keys = ['num', 'file', ...cols, '__comment', ...(isArtist() ? [] : ['__source']), '__reset'];
  const table = $('table');
  renderColumns(table, keys);
  renderHeader(table, cols);
  const body = table.tBodies[0];
  body.innerHTML = '';
  let lastAlbum = null;
  state.rows.forEach((row, i) => {
    if (isArtist() && row.albumIdx !== lastAlbum) {
      lastAlbum = row.albumIdx;
      body.append(albumHeader(row.albumIdx, keys.length));
    }
    body.append(rowElement(row, i, cols));
    syncRow(row);
  });
  albums().forEach((_, ai) => syncAlbumHeader(ai));
  $('dropzone').hidden = true;
  $('table-wrap').hidden = false;
}

// Back to the start page: empty table, drop area visible.
export function showStartPage() {
  trFor.clear(); tdFor.clear(); headerFor.clear();
  const table = $('table');
  table.querySelector('colgroup')?.remove();
  table.tHead.innerHTML = '';
  table.tBodies[0].innerHTML = '';
  $('table-wrap').hidden = true;
  $('dropzone').hidden = false;
}

function renderColumns(table, keys) {
  table.querySelector('colgroup')?.remove();
  const colgroup = document.createElement('colgroup');
  for (const key of keys) {
    const col = document.createElement('col');
    col.dataset.key = key;
    col.style.width = `${widthOf(key)}px`;
    colgroup.append(col);
  }
  table.prepend(colgroup);
  updateTableWidth();
}

function renderHeader(table, cols) {
  table.tHead.innerHTML = '';
  const tr = table.tHead.insertRow();
  const th = (label, key) => {
    const cell = document.createElement('th');
    cell.textContent = label;
    if (COPY_DOWN.has(key)) {
      const button = document.createElement('button');
      button.textContent = '⇩ selezionate';
      button.title = 'Copia il valore della riga attiva (numero in grassetto) in tutte le tracce selezionate';
      button.onclick = () => copyToSelected(key);
      cell.append(button);
    }
    const handle = document.createElement('span');
    handle.className = 'col-resize';
    handle.title = 'Trascina per allargare o stringere la colonna. Doppio clic: larghezza iniziale.';
    handle.addEventListener('pointerdown', e => startResize(e, key, handle));
    handle.addEventListener('dblclick', () => resetColWidth(key));
    cell.append(handle);
    tr.append(cell);
  };
  th('#', 'num');
  th('File', 'file');
  cols.forEach(key => th(LABELS[key], key));
  th('Commento', '__comment');
  if (!isArtist()) th('Fonte (MB)', '__source');
  th('', '__reset');
}

function rowElement(row, index, cols) {
  const tr = document.createElement('tr');
  trFor.set(row.id, tr);
  const num = tr.insertCell();
  num.className = 'num';
  num.textContent = index + 1;
  num.title = 'Clic: seleziona. Maiusc+clic: seleziona fino a qui. Cmd+clic: aggiungi o togli.';
  const file = tr.insertCell();
  file.className = 'file';
  file.textContent = row.entry.path.at(-1);
  file.title = row.entry.path.join(' / ');
  for (const el of [num, file]) el.addEventListener('click', e => onNumberClick(row, e));

  for (const key of [...cols, '__comment']) {
    const td = tr.insertCell();
    tdFor.set(`${row.id}:${key}`, td);
    const input = document.createElement('input');
    input.type = 'text';
    input.dataset.key = key;
    input.dataset.rowId = row.id;
    input.addEventListener('focus', () => setActive(row));
    input.addEventListener('change', () => onEdit(row, key, input.value));
    td.append(input);
  }
  if (!isArtist()) {
    const select = document.createElement('select');
    select.dataset.key = '__source';
    select.addEventListener('change', () => change(() => { scan.applyMb(row, Number(select.value)); syncRow(row); }));
    tr.insertCell().append(select);
  }
  const reset = document.createElement('button');
  reset.textContent = 'Reset';
  reset.className = 'btn grey';
  reset.title = 'Riporta la riga ai valori iniziali';
  reset.onclick = () => change(() => { scan.resetRow(row, albums()[row.albumIdx]); syncRow(row); });
  tr.insertCell().append(reset);
  return tr;
}

// Album header row (artist mode): folder name (click = select its tracks),
// MusicBrainz release menu for the whole album, problem / warning counts.
function albumHeader(ai, colCount) {
  const album = albums()[ai];
  const tr = document.createElement('tr');
  tr.className = 'sep';
  const td = tr.insertCell();
  td.colSpan = colCount;
  const inner = document.createElement('div');
  inner.className = 'sep-inner';
  const name = document.createElement('button');
  name.type = 'button';
  name.className = 'folder';
  name.textContent = `📁 ${album.folderName}`;
  name.title = "Seleziona tutte le tracce dell'album";
  name.onclick = () => selectRows(rowsOfAlbum(ai).map(r => r.id));
  const select = document.createElement('select');
  select.className = 'album-mb';
  select.title = "Release MusicBrainz per tutto l'album: album, anno e album artist su tutte le tracce, "
    + 'titoli abbinati per disco e numero di traccia';
  select.addEventListener('change', () => change(() => {
    const rows = rowsOfAlbum(ai);
    scan.applyAlbumMb(album, rows, Number(select.value));
    rows.forEach(syncRow);
  }));
  const badges = document.createElement('span');
  badges.className = 'badges';
  inner.append(name, select, badges);
  td.append(inner);
  headerFor.set(ai, { tr, select, badges });
  return tr;
}

export function syncAlbumHeader(ai) {
  const header = headerFor.get(ai);
  if (!header) return;
  const album = albums()[ai];
  const { select } = header;
  select.innerHTML = '';
  if (album.mbStatus !== 'done' || !album.mbCandidates.length) {
    const text = album.mbStatus !== 'done' ? 'MusicBrainz: ricerca in corso…' : 'MusicBrainz: nessun risultato';
    select.add(new Option(text, -1));
    select.disabled = true;
    return;
  }
  select.disabled = false;
  select.add(new Option('MusicBrainz: originale (valori dei file)', -1));
  album.mbCandidates.forEach((c, i) => select.add(new Option(scan.releaseLabel(c, i), i)));
  select.value = album.mbIndex;
}

const storedValue = (row, key) => String(key === '__comment' ? row.comment : (row.fields[key] ?? ''));

// Puts a row's values back into its cells (after an edit, a MusicBrainz choice or an undo).
export function syncRow(row) {
  const tr = trFor.get(row.id);
  if (!tr) return;
  for (const input of tr.querySelectorAll('input[type=text]')) input.value = storedValue(row, input.dataset.key);
  syncSource(row);
  const changed = core.FIELD_KEYS.some(k => String(row.fields[k] ?? '') !== String(row.originalFields[k] ?? ''))
    || row.comment !== row.originalComment;
  tr.classList.toggle('changed', changed);
  syncRowClasses(row);
}

// Only the MusicBrainz menu of a row (playlist / single file). Used when results
// arrive, so a cell being typed in at that moment is left alone.
export function syncSource(row) {
  const select = trFor.get(row.id)?.querySelector('select[data-key=__source]');
  if (!select) return;
  select.innerHTML = '';
  scan.mbOptions(row).forEach((label, i) => select.add(new Option(label, i - 1)));
  select.value = row.mbIndex;
}

export function syncAll() {
  state.rows.forEach(syncRow);
  albums().forEach((_, ai) => syncAlbumHeader(ai));
}

// True when a cell holds typing not confirmed yet (confirmed by Enter or by leaving the cell).
export function pendingEdit(input) {
  const row = rowById(Number(input.dataset.rowId));
  return Boolean(row) && input.value !== storedValue(row, input.dataset.key);
}

// ---------- selection ----------

function syncRowClasses(row) {
  const tr = trFor.get(row.id);
  if (!tr) return;
  tr.classList.toggle('selected', state.selected.has(row.id));
  tr.classList.toggle('active', state.active === row.id);
}

const syncSelection = () => state.rows.forEach(syncRowClasses);

function setActive(row) {
  state.active = row.id;
  syncSelection();
}

// Click on the number or the file name: select that row only. Shift adds the
// range from the active row; Cmd/Ctrl adds or removes one row.
function onNumberClick(row, e) {
  const index = state.rows.indexOf(row);
  const from = state.rows.findIndex(r => r.id === state.active);
  if (e.shiftKey && from >= 0) {
    for (let i = Math.min(from, index); i <= Math.max(from, index); i++) state.selected.add(state.rows[i].id);
  } else if (e.metaKey || e.ctrlKey) {
    if (state.selected.has(row.id)) state.selected.delete(row.id);
    else state.selected.add(row.id);
    state.active = row.id;
  } else {
    state.selected = new Set([row.id]);
    state.active = row.id;
  }
  syncSelection();
}

export function selectRows(ids, activeId = ids[0]) {
  state.selected = new Set(ids);
  state.active = activeId ?? null;
  syncSelection();
}

// Cmd/Ctrl+A: every track; the active row stays the source for "⇩ selezionate".
export function selectAll() {
  selectRows(state.rows.map(r => r.id), state.active ?? state.rows[0]?.id);
}

// ---------- editing ----------

// A typed value goes to every selected row when the edited row is part of a
// multi-selection. Nothing is recorded when no value actually changes, so that
// undo never has to step over empty changes.
function onEdit(row, key, value) {
  const newValue = key === '__comment' ? value : (value.trim() === '' ? null : value);
  const targets = state.selected.size > 1 && state.selected.has(row.id)
    ? state.rows.filter(r => state.selected.has(r.id)) : [row];
  if (targets.every(r => storedValue(r, key) === String(newValue ?? ''))) return;
  change(() => {
    for (const r of targets) {
      if (key === '__comment') r.comment = newValue;
      else r.fields[key] = newValue;
      syncRow(r);
    }
  });
}

// "⇩ selezionate": copies the active row's value into the other selected rows.
function copyToSelected(key) {
  const source = rowById(state.active);
  const targets = state.rows.filter(r => state.selected.has(r.id) && r !== source);
  if (!source || !targets.length) {
    setStatus('Seleziona prima le tracce: clic sul numero di una riga, poi Maiusc+clic o Cmd+clic sulle altre. '
      + "Clic sul nome di un album: tutte le sue tracce. Cmd+A: tutte le tracce. "
      + 'Il valore copiato è quello della riga attiva, col numero in grassetto.');
    return;
  }
  const value = source.fields[key];
  if (targets.every(r => storedValue(r, key) === String(value ?? ''))) {
    setStatus(`Le tracce selezionate hanno già ${LABELS[key]} "${value ?? ''}".`);
    return;
  }
  change(() => {
    for (const r of targets) { r.fields[key] = value; syncRow(r); }
  });
  setStatus(`${LABELS[key]} "${value ?? ''}" copiato in ${count(targets.length, 'traccia selezionata', 'tracce selezionate')}.`);
}

export function resetAll() {
  change(() => {
    for (const album of albums()) album.mbIndex = -1;
    for (const row of state.rows) scan.resetRow(row);
    syncAll();
  });
  setStatus('Tutte le righe sono tornate ai valori iniziali (Cmd+Z per annullare).');
}

// ---------- consistency marks ----------

// Red (problem) or orange (warning) cells with the messages as tooltip, and
// the counts in the album headers.
export function markIssues(issues) {
  for (const td of $('table').querySelectorAll('td.cell-error, td.cell-warning')) {
    td.classList.remove('cell-error', 'cell-warning');
    td.removeAttribute('title');
  }
  const marks = new Map();
  for (const issue of issues) {
    for (const cell of issue.cells) {
      const key = `${cell.rowId}:${cell.key}`;
      const mark = marks.get(key) || { error: false, messages: [] };
      if (issue.level === 'error') mark.error = true;
      mark.messages.push(issue.message);
      marks.set(key, mark);
    }
  }
  for (const [key, mark] of marks) {
    const td = tdFor.get(key);
    if (!td) continue;
    td.classList.add(mark.error ? 'cell-error' : 'cell-warning');
    td.title = mark.messages.join('\n');
  }
  for (const [ai, header] of headerFor) {
    const own = issues.filter(i => i.scope === ai);
    const errors = own.filter(i => i.level === 'error').length;
    const warnings = own.length - errors;
    header.badges.innerHTML = '';
    if (errors) header.badges.append(badge('error', count(errors, 'problema', 'problemi')));
    if (warnings) header.badges.append(badge('warning', count(warnings, 'avviso', 'avvisi')));
  }
}

function badge(level, text) {
  const el = document.createElement('span');
  el.className = `badge ${level}`;
  el.textContent = text;
  return el;
}

// Selects the rows behind an issue (one edit then fixes them all) and brings them into view.
export function showIssueRows(issue) {
  const ids = [...new Set(issue.cells.map(c => c.rowId))];
  if (ids.length) {
    selectRows(ids);
    const first = issue.cells[0];
    trFor.get(first.rowId)?.scrollIntoView({ block: 'center' });
    tdFor.get(`${first.rowId}:${first.key}`)?.querySelector('input')?.focus();
  } else if (issue.scope !== null) {
    headerFor.get(issue.scope)?.tr.scrollIntoView({ block: 'center' });
  }
}
