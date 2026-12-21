// save.js: writes the renamed and re-tagged copies into a ZIP file that the
// browser downloads. The original files are never modified.
import * as core from './core.js';
import * as scan from './scan.js';
import { writeTags } from './tags.js';
import { confirmSave } from './issues.js';
import { state, $, setStatus, albums, count } from './state.js';

export async function saveZip() {
  if (!(await confirmSave())) return;
  const button = $('save-zip');
  button.disabled = true;
  try {
    const clearComments = $('clear-comments').checked;
    const plan = scan.planOutput(state.mode, state.rows, albums());
    const zip = new JSZip();
    const errors = [];
    let written = 0;
    for (const item of plan) {
      setStatus(`Scrittura ${written + errors.length + 1}/${plan.length}: ${item.path}`);
      try {
        const comment = clearComments ? '' : item.row.comment;
        const blob = await writeTags(item.row.entry, item.fields, comment, item.row.picture);
        zip.file(item.path, blob, { compression: 'STORE' });   // audio is already compressed
        written++;
      } catch (e) {
        errors.push(`${item.row.entry.path.at(-1)}: ${e.message}`);
      }
    }
    if (written) {
      setStatus('Creazione dello ZIP…');
      const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      download(blob, `${core.sanitizeFilename(state.rootName || 'MP3 organizzati')} organizzato.zip`);
      state.dirty = errors.length > 0;   // everything saved: "Home" will not ask for confirmation
    }
    let message = written ? `${count(written, 'file salvato', 'file salvati')} nello ZIP scaricato.` : 'Nessun file salvato.';
    if (errors.length) message += `\n${count(errors.length, 'errore', 'errori')}:\n${errors.slice(0, 10).join('\n')}`;
    setStatus(message);
  } finally {
    button.disabled = false;
  }
}

function download(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
