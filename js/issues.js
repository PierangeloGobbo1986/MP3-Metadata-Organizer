// issues.js: the consistency checks as the user sees them. The indicator in the
// toolbar, the dialog listing problems and warnings (also shown before saving),
// and the "Resolved" button that hides a warning once checked.
// The rules themselves are in validate.js; the cell marks are drawn by table.js.
import * as scan from './scan.js';
import { validate } from './validate.js';
import { change } from './history.js';
import { markIssues, showIssueRows } from './table.js';
import { state, $, albums, isArtist, count } from './state.js';

let dialog = null;   // { saving, clearCount, resolve } while the dialog is open

// Runs the checks again and updates every place that shows them.
export function refreshIssues() {
  state.issues = state.rows.length
    ? validate(state.mode, state.rows, albums(), scan.planOutput(state.mode, state.rows, albums()))
      .filter(i => !(i.level === 'warning' && state.dismissed.has(i.id)))
    : [];
  markIssues(state.issues);
  updateIndicator();
  if (dialog) renderDialog();   // keeps an open dialog in step (after "Resolved" or an undo)
}

function updateIndicator() {
  const pill = $('issues-pill');
  const errors = state.issues.filter(i => i.level === 'error').length;
  const warnings = state.issues.length - errors;
  pill.hidden = !state.rows.length;
  pill.className = `pill ${errors ? 'error' : warnings ? 'warning' : 'ok'}`;
  pill.textContent = errors || warnings
    ? [errors ? count(errors, 'problem', 'problems') : null, warnings ? count(warnings, 'warning', 'warnings') : null]
      .filter(Boolean).join(' · ')
    : 'All consistent';
}

// ---------- dialog ----------

// Opens the dialog. With saving: true it ends with "Save" / "Save anyway",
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

  $('dlg-title').textContent = blocked ? 'Fix these problems before saving'
    : saving ? 'Check before saving'
    : warnings.length ? 'Consistency warnings' : 'All consistent';
  const intro = [];
  if (blocked) {
    intro.push('Saving is blocked while red problems remain. Click a problem to select the tracks involved: '
      + 'an edit made on one of them applies to all of them.');
  }
  if (warnings.length) {
    intro.push('Warnings do not block saving. Click a warning to see its tracks; '
      + 'press "Resolved" once you have checked it (Cmd+Z brings it back).');
  }
  if (!blocked && !warnings.length && !saving) intro.push('No problems: every check passed.');
  $('dlg-intro').textContent = intro.join(' ');

  const list = $('dlg-list');
  list.innerHTML = '';
  for (const [title, items] of [['To fix', errors], ['Warnings', warnings]]) {
    if (!items.length) continue;
    const heading = document.createElement('h3');
    heading.textContent = title;
    list.append(heading, ...items.map(issueCard));
  }

  const note = $('dlg-note');
  note.textContent = saving && clearCount
    ? `Embedded comments will be removed from ${count(clearCount, 'file', 'files')}.` : '';
  note.hidden = !note.textContent;
  const ok = $('dlg-ok');
  ok.hidden = blocked || !saving;
  ok.textContent = warnings.length ? 'Save anyway' : 'Save';
  $('dlg-cancel').textContent = blocked || !saving ? 'Close' : 'Cancel';
}

// One problem or warning: click the text to select its tracks; warnings also get "Resolved".
function issueCard(issue) {
  const card = document.createElement('div');
  card.className = `issue ${issue.level}`;
  const main = document.createElement('button');
  main.type = 'button';
  main.className = 'issue-main';
  main.title = 'Select the tracks involved';
  const scope = document.createElement('span');
  scope.className = 'scope';
  scope.textContent = issue.scope === null ? 'All albums'
    : issue.scope === 'singles' ? (isArtist() ? '♪ Single tracks' : '♪ Tracks')
    : `📁 ${albums()[issue.scope].folderName}`;
  main.append(scope, document.createTextNode(issue.message));
  main.onclick = () => closeDialog(false, issue);
  card.append(main);
  if (issue.level === 'warning') {
    const resolved = document.createElement('button');
    resolved.type = 'button';
    resolved.className = 'btn grey issue-resolve';
    resolved.textContent = 'Resolved';
    resolved.title = 'Hide this warning: you have checked it (Cmd+Z brings it back)';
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
