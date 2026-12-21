// history.js: undo (Cmd/Ctrl+Z and the "Annulla" button).
// Before every change of the data, a snapshot of everything the user can edit
// is stored; undo puts the last snapshot back. Rows never change order after
// loading, so they are restored by position.
import { state, hooks, albums } from './state.js';

const MAX_STEPS = 200;
const stack = [];

function remember() {
  stack.push({
    rows: state.rows.map(r => ({ fields: { ...r.fields }, comment: r.comment, mbIndex: r.mbIndex })),
    albumChoices: albums().map(a => a.mbIndex),
    dismissed: new Set(state.dismissed),
  });
  if (stack.length > MAX_STEPS) stack.shift();
}

// The one way to change the data: stores an undo step, applies the change,
// then refreshes what depends on it.
export function change(mutate) {
  remember();
  mutate();
  state.dirty = true;
  hooks.changed();
}

// Restores the state before the last change. Returns false when there is nothing to undo.
export function undo() {
  const snapshot = stack.pop();
  if (!snapshot) return false;
  snapshot.rows.forEach((saved, i) => {
    const row = state.rows[i];
    row.fields = { ...saved.fields };
    row.comment = saved.comment;
    row.mbIndex = saved.mbIndex;
  });
  albums().forEach((album, i) => { album.mbIndex = snapshot.albumChoices[i]; });
  state.dismissed = new Set(snapshot.dismissed);
  return true;
}

export const canUndo = () => stack.length > 0;
export const clearHistory = () => { stack.length = 0; };
