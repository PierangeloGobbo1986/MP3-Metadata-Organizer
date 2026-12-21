// issues.js: the consistency checks as the user sees them. The indicator in the
// toolbar, the dialog listing problems and warnings (also shown before saving),
// and the "Risolto" button that hides a warning once checked.
// The rules themselves are in validate.js; the cell marks are drawn by table.js.
import * as scan from './scan.js';
import { validate } from './validate.js';
import { change } from './history.js';
import { markIssues, showIssueRows } from './table.js';
import { state, $, albums, count } from './state.js';

let dialog = null;   // { saving, clearCount, resolve } while the dialog is open

// Runs the checks again and updates every place that shows them.
export function refreshIssues() {
  if (!state.rows.length) return;
  const plan = scan.planOutput(state.mode, state.rows, albums());
  state.issues = validate(state.mode, state.rows, albums(), plan)
    .filter(i => !(i.level === 'warning' && state.dismissed.has(i.id)));
  markIssues(state.issues);
  updateIndicator();
  if (dialog) renderDialog();   // keeps an open dialog in step (after "Risolto" or an undo)
}

function updateIndicator() {
  const pill = $('issues-pill');
  const errors = state.issues.filter(i => i.level === 'error').length;
  const warnings = state.issues.length - errors;
  pill.hidden = !state.rows.length;
  pill.className = `pill ${errors ? 'error' : warnings ? 'warning' : 'ok'}`;
  pill.textContent = errors || warnings
    ? [errors ? count(errors, 'problema', 'problemi') : null, warnings ? count(warnings, 'avviso', 'avvisi') : null]
      .filter(Boolean).join(' · ')
    : 'Tutto coerente';
}

// ---------- dialog ----------

// Opens the dialog. With saving: true it ends with "Salva" / "Salva comunque",
// unless problems block the save. Resolves to true when the user confirms saving.
function openDialog({ saving = false, clearCount = 0 } = {}) {
  return new Promise(resolve => {
    dialog = { saving, clearCount, resolve };
    renderDialog();
    $('issues-dialog').showModal();
  });
}

function closeDialog(confirmed, issue = null) {
  if (!dialog) return;
  const { resolve } = dialog;
  dialog = null;
  $('issues-dialog').close();
  resolve(confirmed);
  if (issue) showIssueRows(issue);
}

function renderDialog() {
  const { saving, clearCount } = dialog;
  const errors = state.issues.filter(i => i.level === 'error');
  const warnings = state.issues.filter(i => i.level === 'warning');
  const blocked = errors.length > 0;

  $('dlg-title').textContent = blocked ? 'Prima di salvare correggi questi problemi'
    : saving ? 'Controlla prima di salvare'
    : warnings.length ? 'Avvisi di coerenza' : 'Tutto coerente';
  const intro = [];
  if (blocked) {
    intro.push('Il salvataggio è bloccato finché restano problemi in rosso. Clicca un problema per selezionare '
      + 'le tracce coinvolte: la modifica fatta su una di esse vale per tutte.');
  }
  if (warnings.length) {
    intro.push('Gli avvisi non bloccano il salvataggio. Clicca un avviso per vedere le tracce; '
      + 'premi "Risolto" quando l\'hai controllato (Cmd+Z per ripristinarlo).');
  }
  if (!blocked && !warnings.length && !saving) intro.push('Nessun problema: tutti i controlli sono superati.');
  $('dlg-intro').textContent = intro.join(' ');

  const list = $('dlg-list');
  list.innerHTML = '';
  for (const [title, items] of [['Da correggere', errors], ['Avvisi', warnings]]) {
    if (!items.length) continue;
    const heading = document.createElement('h3');
    heading.textContent = title;
    list.append(heading, ...items.map(issueCard));
  }

  const note = $('dlg-note');
  note.textContent = saving && clearCount
    ? `Verranno rimossi i commenti incorporati da ${count(clearCount, 'file', 'file')}.` : '';
  note.hidden = !note.textContent;
  const ok = $('dlg-ok');
  ok.hidden = blocked || !saving;
  ok.textContent = warnings.length ? 'Salva comunque' : 'Salva';
  $('dlg-cancel').textContent = blocked || !saving ? 'Chiudi' : 'Annulla';
}

// One problem or warning: click the text to select its tracks; warnings also get "Risolto".
function issueCard(issue) {
  const card = document.createElement('div');
  card.className = `issue ${issue.level}`;
  const main = document.createElement('button');
  main.type = 'button';
  main.className = 'issue-main';
  main.title = 'Seleziona le tracce coinvolte';
  const scope = document.createElement('span');
  scope.className = 'scope';
  scope.textContent = issue.scope !== null ? `📁 ${albums()[issue.scope].folderName}` : 'Tutti gli album';
  main.append(scope, document.createTextNode(issue.message));
  main.onclick = () => closeDialog(false, issue);
  card.append(main);
  if (issue.level === 'warning') {
    const resolved = document.createElement('button');
    resolved.type = 'button';
    resolved.className = 'btn grey issue-resolve';
    resolved.textContent = 'Risolto';
    resolved.title = "Nascondi l'avviso: l'hai controllato (Cmd+Z per ripristinarlo)";
    resolved.onclick = () => change(() => { state.dismissed.add(issue.id); });
    card.append(resolved);
  }
  return card;
}

// Before saving: shows the dialog when there is something to fix, to confirm,
// or comments about to be removed. Resolves to true when saving may go ahead.
export async function confirmSave() {
  refreshIssues();
  const clearCount = $('clear-comments').checked ? state.rows.filter(r => r.originalComment).length : 0;
  if (!state.issues.length && !clearCount) return true;
  return openDialog({ saving: true, clearCount });
}

// Buttons of the dialog, Esc, and the indicator in the toolbar (wired once at start).
export function initIssueDialog() {
  $('dlg-ok').onclick = () => closeDialog(true);
  $('dlg-cancel').onclick = () => closeDialog(false);
  $('issues-dialog').addEventListener('cancel', e => { e.preventDefault(); closeDialog(false); });
  $('issues-pill').onclick = () => openDialog();
}
