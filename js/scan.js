// scan.js: input detection and row building, ported from legacy/scan_engine.py
// and legacy/track_row.py. Pure logic: tag reading is injected as `readTags`.
import * as core from './core.js';

// An entry is { file: File|Blob-like with .name, path: ['Root','Album','01.mp3'] }.
// Loose files have path of length 1.

const isAudio = e => core.SUPPORTED_EXTENSIONS.includes(
  core.splitExt(e.path[e.path.length - 1])[1].toLowerCase());
const byName = (a, b) => a.path[a.path.length - 1]
  .localeCompare(b.path[b.path.length - 1], undefined, { numeric: true });

// Decide the mode and group the files. Returns null if nothing usable.
export function detectInput(entries) {
  const audio = entries.filter(isAudio);
  const skipped = entries.length - audio.length;
  if (!audio.length) return null;

  const hasFolder = audio.some(e => e.path.length > 1);
  if (!hasFolder) {
    const files = [...audio].sort(byName);
    return { mode: files.length === 1 ? 'single' : 'playlist',
             rootName: null, files, skipped };
  }

  const root = audio.find(e => e.path.length > 1).path[0];
  const inRoot = audio.filter(e => e.path[0] === root);
  const direct = inRoot.filter(e => e.path.length === 2).sort(byName);
  if (direct.length) return { mode: 'playlist', rootName: root, files: direct, skipped };

  const albumNames = [...new Set(inRoot.map(e => e.path[1]))]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const albums = [];
  for (const name of albumNames) {
    const files = inRoot.filter(e => e.path[1] === name);
    const cd = files.filter(e => e.path.length === 4 && core.detectCdSubfolder(e.path[2]) !== null);
    const album = { folderName: name, files: [], discMap: new Map(), isMultiDisc: false, mbCandidates: [] };
    if (cd.length) {
      cd.sort((a, b) => core.detectCdSubfolder(a.path[2]) - core.detectCdSubfolder(b.path[2]) || byName(a, b));
      for (const e of cd) { album.files.push(e); album.discMap.set(e, core.detectCdSubfolder(e.path[2])); }
      album.isMultiDisc = new Set(album.discMap.values()).size >= 2;
    } else {
      const found = new Set();
      for (const e of files.filter(f => f.path.length === 3).sort(byName)) {
        const stem = core.splitExt(e.path[2])[0];
        const parsed = core.extractDiscTrackFromFilename(core.cleanWatermarks(stem));
        album.discMap.set(e, parsed.disc);
        if (parsed.disc !== null) found.add(parsed.disc);
        album.files.push(e);
      }
      album.isMultiDisc = found.size >= 2;
    }
    if (album.files.length) albums.push(album);
  }
  if (!albums.length) return null;
  return { mode: 'artist', rootName: root, albums, skipped };
}

export const EDITABLE_FIELDS = ['title', 'artist', 'albumartist', 'album', 'track', 'disc', 'genre', 'year'];
let nextId = 1;

export function makeRow(entry, fields, comment, picture) {
  return {
    id: nextId++, entry,
    originalFields: { ...fields }, fields: { ...fields },
    originalComment: comment || '', comment: comment || '',
    picture: picture || null,
    mbCandidates: [], mbIndex: -1, albumIdx: -1,
  };
}

export function mbOptions(row) {
  return ['Originale', ...row.mbCandidates.map((_, i) => `MusicBrainz ${i + 1}/${row.mbCandidates.length}`)];
}

export function applyMb(row, index) {
  row.mbIndex = index;
  row.fields = { ...row.originalFields };
  if (index < 0) return;
  const cand = row.mbCandidates[index];
  for (const k of EDITABLE_FIELDS) if (cand[k]) row.fields[k] = cand[k];
}

export function resetRow(row) {
  row.fields = { ...row.originalFields };
  row.comment = row.originalComment;
  row.mbIndex = -1;
}

function cleanCommon(f) {
  for (const k of ['title', 'artist', 'album', 'albumartist']) {
    if (f[k]) f[k] = core.cleanWatermarks(f[k]);
  }
  return f;
}

function normalizeTags(fields) {
  const f = { ...fields };
  for (const k of FIELD_NULL) if (f[k] === undefined || f[k] === '') f[k] = null;
  if (f.track) f.track = core.toInt(f.track);
  if (f.disc) f.disc = core.toInt(f.disc);
  if (f.year) f.year = String(f.year).slice(0, 4);
  return f;
}
const FIELD_NULL = core.FIELD_KEYS;

// Playlist / single rows (title + artist guess from the filename).
export async function buildSimpleRows(files, readTags, onProgress) {
  const rows = [];
  for (const entry of files) {
    const { fields, comment, picture } = await readTags(entry);
    const f = normalizeTags(fields);
    const stem = core.splitExt(entry.path[entry.path.length - 1])[0];
    const cleaned = core.cleanWatermarks(stem);
    const guess = core.parseArtistTitleYear(cleaned);
    if (!f.title) f.title = guess.title || cleaned;
    if (!f.artist) f.artist = guess.artist;
    if (!f.year) f.year = guess.year;
    if (!f.albumartist) f.albumartist = f.artist;
    if (!f.album) f.album = 'Unknown';
    cleanCommon(f);
    f.track = null; f.disc = null;
    rows.push(makeRow(entry, f, comment, picture));
    onProgress?.(rows.length);
  }
  return rows;
}

const sortKey = row => {
  const d = core.toInt(row.fields.disc), t = core.toInt(row.fields.track);
  return [d ?? 0, t ?? Infinity];
};

// Artist-folder rows. Album folder name always wins over existing album tags.
export async function buildArtistRows(structure, readTags, onProgress) {
  const rows = [];
  let done = 0;
  for (let ai = 0; ai < structure.albums.length; ai++) {
    const album = structure.albums[ai];
    const guess = core.parseSpoticatchAlbumFolder(album.folderName);
    const albumTitle = guess.album || album.folderName;
    const artistGuess = guess.artist || structure.rootName;
    album.titleGuess = albumTitle;
    album.artistGuess = artistGuess;

    const albumRows = [];
    for (const entry of album.files) {
      const { fields, comment, picture } = await readTags(entry);
      const f = normalizeTags(fields);
      const stem = core.splitExt(entry.path[entry.path.length - 1])[0];
      const cleaned = core.cleanWatermarks(stem);
      const parsed = core.extractDiscTrackFromFilename(cleaned);
      if (!f.title) f.title = parsed.remainder || cleaned;
      f.title = core.cleanWatermarks(f.title);
      if (!f.artist) f.artist = artistGuess;
      f.album = albumTitle;
      if (!f.albumartist) f.albumartist = f.artist;
      if (!f.year) f.year = guess.year;
      if (!f.track) f.track = parsed.track;
      const discScan = album.discMap.get(entry) ?? null;
      f.disc = album.isMultiDisc ? (discScan || f.disc || 1) : null;
      cleanCommon(f);
      const row = makeRow(entry, f, comment, picture);
      row.albumIdx = ai;
      row.discScan = discScan;
      albumRows.push(row);
      onProgress?.(++done);
    }
    albumRows.sort((a, b) => {
      const [d1, t1] = sortKey(a), [d2, t2] = sortKey(b);
      return d1 - d2 || (t1 === t2 ? 0 : t1 < t2 ? -1 : 1);
    });
    rows.push(...albumRows);
  }
  return rows;
}

// Per-row candidates from album-level MusicBrainz releases, by track position.
export function buildRowCandidates(albumCandidates, track, disc) {
  const tn = track != null ? String(track) : null;
  return albumCandidates.map(c => {
    let title = null;
    const tracks = c.tracks || [];
    for (const t of tracks) {
      const pos = t.position != null ? String(t.position) : null;
      const sameDisc = disc == null || t.disc === disc || ((t.disc == null || t.disc === 1) && (disc == null || disc === 1));
      if (pos === tn && sameDisc) { title = t.title; break; }
    }
    if (title === null && tn !== null) {
      for (const t of tracks) if (t.position != null && String(t.position) === tn) { title = t.title; break; }
    }
    return { title, artist: c.artist, album: c.title, year: c.year };
  });
}

// Output plan: [{ row, path, fields, clearComment }] with unique relative paths.
export function planOutput(mode, rows, albums) {
  const used = new Set();
  return rows.map(row => {
    const ext = core.splitExt(row.entry.path[row.entry.path.length - 1])[1];
    const f = { ...row.fields };
    let path;
    if (mode === 'artist') {
      const album = albums[row.albumIdx];
      const dir = core.sanitizeFilename(
        `${f.album || album.folderName} - ${f.year || ''}`.replace(/^[ -]+|[ -]+$/g, ''));
      if (!album.isMultiDisc) f.disc = null;
      path = `${dir}/${core.buildTrackFilename(f.track, f.disc, f.title, album.isMultiDisc, ext)}`;
    } else {
      f.track = null; f.disc = null;
      path = core.buildSingleFilename(f.artist, f.title, f.year, ext);
    }
    return { row, path: core.uniquePath(path, used), fields: f };
  });
}
