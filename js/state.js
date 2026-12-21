// state.js: what the page knows about the loaded input, shared by the UI modules,
// plus small DOM and wording helpers used everywhere.

export const state = {
  token: 0,              // bumped at every load: late async results of an older load are dropped
  structure: null,       // result of scan.detectInput(): mode, root folder, albums or files
  mode: null,            // 'single' | 'playlist' | 'artist'
  rootName: '',          // name of the folder that was loaded (used for the ZIP name)
  rows: [],              // one per audio file, in table order (see scan.js)
  selected: new Set(),   // ids of the selected rows
  active: null,          // id of the row last clicked or edited: the source for "⇩ selezionate"
  issues: [],            // consistency issues on screen (warnings marked "Risolto" excluded)
  dismissed: new Set(),  // ids of the warnings marked "Risolto"
  dirty: false,          // changes made since loading or since the last ZIP
};

// Set by app.js: runs after every change of the data (checks, highlights, undo button).
export const hooks = { changed: () => {} };

export const $ = id => document.getElementById(id);
export const setStatus = text => { $('status').textContent = text; };
export const isArtist = () => state.mode === 'artist';
export const albums = () => (state.structure && state.structure.albums) || [];
export const rowsOfAlbum = ai => state.rows.filter(r => r.albumIdx === ai);
export const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
