// scan.js: input detection, table rows, MusicBrainz choices and the output plan.
// Ported from legacy/scan_engine.py and legacy/track_row.py, then extended
// (disc numbers from tags, album-level MusicBrainz choice).
// Pure logic: tag reading is injected as `readTags`, so it runs in Node too.
import * as core from './core.js';

// An entry is { file, path: ['Artist', 'Album', 'Disco 1', '01 - Title.mp3'] }.
// Loose files have a path of length 1.

const fileName = e => e.path[e.path.length - 1];
const isAudio = e => core.SUPPORTED_EXTENSIONS.includes(core.splitExt(fileName(e))[1].toLowerCase());
const numeric = (a, b) => a.localeCompare(b, undefined, { numeric: true });
const byName = (a, b) => numeric(fileName(a), fileName(b));
const byPath = (a, b) => numeric(a.path.join('/'), b.path.join('/'));

// One album folder. `depth` is the index of the album folder in each path.
// Every audio file below it is kept, whatever subfolder it is in.
function buildAlbum(folderName, files, depth) {
  const album = {
    folderName, files: [],
    discMap: new Map(),          // file entry -> disc number from its subfolder or name (or null)
    discTotal: 0,                // highest disc total found in the tags ("2/2" -> 2)
    mbCandidates: [], mbIndex: -1, mbStatus: 'pending',   // MusicBrainz releases and the chosen one
  };
  for (const e of [...files].sort(byPath)) {
    // Disc from a "Disco 1" / "CD2" subfolder, else from a "2-05 - Title" file name.
    // The disc tag of the file is the last resort, read in buildArtistRows.
    let disc = e.path.length > depth + 2 ? core.detectCdSubfolder(e.path[depth + 1]) : null;
    if (disc === null) disc = core.parseTrackFileName(core.splitExt(fileName(e))[0]).disc;
    album.discMap.set(e, disc);
    album.files.push(e);
  }
  return album;
}

// Decide the mode and group the files. Returns null if nothing usable.
//   loose files                                   -> 'single' or 'playlist'
//   folder with audio files directly inside only  -> 'playlist'
//   folder of album folders                       -> 'artist'
//   ... with loose tracks next to the album folders -> 'artist', loose tracks as `singles`
//   album folder holding only disc subfolders (Disco 1, CD2...) -> 'artist' with one album
export function detectInput(entries) {
  const audio = entries.filter(isAudio);
  const skipped = entries.length - audio.length;
  if (!audio.length) return null;

  if (!audio.some(e => e.path.length > 1)) {
    const files = [...audio].sort(byName);
    return { mode: files.length === 1 ? 'single' : 'playlist', rootName: null, files, skipped, excluded: 0 };
  }

  const root = audio.find(e => e.path.length > 1).path[0];
  const inRoot = audio.filter(e => e.path.length > 1 && e.path[0] === root);
  const outside = audio.length - inRoot.length;
  const direct = inRoot.filter(e => e.path.length === 2).sort(byName);
  const nested = inRoot.filter(e => e.path.length > 2);
  if (!nested.length) return { mode: 'playlist', rootName: root, files: direct, skipped, excluded: outside };

  const subNames = [...new Set(nested.map(e => e.path[1]))].sort(numeric);
  // Disc subfolders only: the folder is one album, loose files at its top included.
  if (subNames.every(n => core.detectCdSubfolder(n) !== null)) {
    return { mode: 'artist', rootName: root, albumRoot: true, singles: [], albums: [buildAlbum(root, inRoot, 0)],
             skipped, excluded: outside };
  }
  const albums = subNames.map(n => buildAlbum(n, nested.filter(e => e.path[1] === n), 1));
  return { mode: 'artist', rootName: root, albumRoot: false, singles: direct, albums, skipped, excluded: outside };
}

let nextId = 1;

// A table row: the values read from the file (original*) and the values being
// edited, plus the MusicBrainz candidates for playlist / single-file rows.
// albumIdx is the album of the row, or -1 for a loose track (playlist, single
// file, or single track of an artist folder).
function makeRow(entry, fields, comment, picture) {
  return {
    id: nextId++, entry,
    originalFields: { ...fields }, fields: { ...fields },
    originalComment: comment || '', comment: comment || '',
    picture: picture || null,
    mbCandidates: [], mbIndex: -1, albumIdx: -1,
  };
}

function cleanCommon(f) {
  for (const k of ['title', 'artist', 'album', 'albumartist']) {
    if (f[k]) f[k] = core.cleanWatermarks(f[k]);
  }
  return f;
}

function normalizeTags(fields) {
  const f = {};
  for (const k of core.FIELD_KEYS) f[k] = fields[k] === undefined || fields[k] === '' ? null : fields[k];
  if (f.track) f.track = core.toInt(f.track);
  if (f.disc) f.disc = core.toInt(f.disc);
  if (f.year) f.year = String(f.year).slice(0, 4);
  return f;
}

// In the name of a loose track, a leading number is a track number only when it
// cannot be part of the title: zero-padded ("01 Title"), with a disc ("2-05 Title")
// or followed by a separator ("1 - Title", "5. Title"). "7 Years", "21 Guns" and
// "3 Doors Down - Kryptonite" are titles (and artists), not numbers.
const LOOSE_NUMBER_RE = /^(?:0\d|\d{1,2}-\d{2}(?!\d)|\d{1,3}\s*[-._](?!\d))/;

// Fields of a loose track: tags first, then the file name ("Artist - Title - Year",
// "01 - Title", "ARTIST___01_Title_-_..."), then the fallbacks (artist from the
// folder for single tracks, album "Unknown" in playlists). Track number from the
// tags or the name; no disc number.
function looseTrackFields(entry, tagFields, fallback) {
  const f = normalizeTags(tagFields);
  const stem = core.splitExt(fileName(entry))[0];
  const cleaned = core.cleanWatermarks(stem);
  const named = core.parseTrackFileName(stem);
  const numbered = named.scheme === 'prefixed' || (named.scheme === 'leading' && LOOSE_NUMBER_RE.test(cleaned));
  const guess = named.scheme === 'prefixed' ? { artist: named.artist, title: named.title, year: null }
    : numbered ? { artist: null, title: named.title, year: null }
    : core.parseArtistTitleYear(cleaned);
  if (!f.title) f.title = guess.title || cleaned;
  if (!f.artist) f.artist = fallback.artist || guess.artist;
  if (!f.year) f.year = guess.year;
  if (!f.albumartist) f.albumartist = f.artist;
  if (!f.album) f.album = fallback.album;
  if (!f.track && numbered) f.track = named.track;
  cleanCommon(f);
  f.disc = null;
  return f;
}

// Playlist / single-file rows.
export async function buildSimpleRows(files, readTags, onProgress) {
  const rows = [];
  for (const entry of files) {
    const { fields, comment, picture } = await readTags(entry);
    rows.push(makeRow(entry, looseTrackFields(entry, fields || {}, { artist: null, album: 'Unknown' }), comment, picture));
    onProgress?.(rows.length);
  }
  return rows;
}

const sortKey = row => [core.toInt(row.fields.disc) ?? 0, core.toInt(row.fields.track) ?? Infinity];

// Artist-folder rows: the single tracks (loose files next to the album folders)
// first, with the artist of the folder and the rest left to fill in; then the
// albums, where the album folder name always wins over existing album tags.
export async function buildArtistRows(structure, readTags, onProgress) {
  const rows = [];
  let done = 0;
  for (const entry of structure.singles || []) {
    const { fields, comment, picture } = await readTags(entry);
    rows.push(makeRow(entry, looseTrackFields(entry, fields || {}, { artist: structure.rootName, album: null }), comment, picture));
    onProgress?.(++done);
  }
  for (let ai = 0; ai < structure.albums.length; ai++) {
    const album = structure.albums[ai];
    const guess = core.parseSpoticatchAlbumFolder(album.folderName);
    const albumTitle = guess.album || album.folderName;
    const artistGuess = guess.artist || (structure.albumRoot ? null : structure.rootName);
    album.titleGuess = albumTitle;
    album.artistGuess = artistGuess;

    // Read every file first: whether the album has several discs depends on all of them.
    const items = [];
    for (const entry of album.files) {
      const tags = await readTags(entry);
      const fromTag = core.parseDiscTag(tags.fields && tags.fields.disc);
      items.push({ entry, tags, disc: album.discMap.get(entry) ?? fromTag.disc, total: fromTag.total });
      onProgress?.(++done);
    }
    const discs = new Set(items.map(i => i.disc).filter(d => d !== null));
    album.discTotal = Math.max(0, ...items.map(i => i.total ?? 0));
    const multiDisc = discs.size >= 2 || album.discTotal >= 2;

    const albumRows = items.map(({ entry, tags, disc }) => {
      const f = normalizeTags(tags.fields || {});
      const named = core.parseTrackFileName(core.splitExt(fileName(entry))[0]);
      if (!f.title) f.title = named.title;
      f.title = core.cleanWatermarks(f.title);
      if (!f.artist) f.artist = artistGuess;
      f.album = albumTitle;
      // Album artist is an album-level value: fall back to the folder artist,
      // not to a track artist that may carry a "feat.".
      if (!f.albumartist) f.albumartist = artistGuess || f.artist;
      if (!f.year) f.year = guess.year;
      if (!f.track) f.track = named.track;
      f.disc = multiDisc ? (disc ?? 1) : null;
      cleanCommon(f);
      const row = makeRow(entry, f, tags.comment, tags.picture);
      row.albumIdx = ai;
      return row;
    });
    albumRows.sort((a, b) => {
      const [d1, t1] = sortKey(a), [d2, t2] = sortKey(b);
      return d1 - d2 || (t1 === t2 ? 0 : t1 < t2 ? -1 : 1);
    });
    rows.push(...albumRows);
  }
  return rows;
}

// ---------- MusicBrainz ----------

// Fields a per-track choice changes (playlist / single file).
const RECORDING_KEYS = ['title', 'artist', 'album', 'year'];
// Fields a whole-album choice changes (artist mode).
const RELEASE_KEYS = ['title', 'artist', 'albumartist', 'album', 'year'];

export function mbOptions(row) {
  const n = row.mbCandidates.length;
  return ['Original', ...row.mbCandidates.map((c, i) => {
    const extra = [c.album, c.year ? `(${c.year})` : ''].filter(Boolean).join(' ');
    return `MusicBrainz ${i + 1}/${n}${extra ? ` · ${extra}` : ''}`;
  })];
}

export function releaseLabel(c, i) {
  const bits = [c.title, c.artist, c.year || 'no date', c.trackCount ? `${c.trackCount} tracks` : null,
                c.format, c.country, c.disambiguation].filter(Boolean);
  return `${i + 1}. ${bits.join(' · ')}`;
}

// Per-track choice: only the fields MusicBrainz provides change; other edits stay.
export function applyMb(row, index) {
  for (const k of RECORDING_KEYS) row.fields[k] = row.originalFields[k];
  row.mbIndex = index;
  if (index < 0) return;
  const c = row.mbCandidates[index];
  for (const k of RECORDING_KEYS) if (c[k]) row.fields[k] = c[k];
}

// The release track on the same disc (1 when the album has a single disc) and position.
export function matchTrack(release, track, disc) {
  if (track === null || track === undefined) return null;
  const d = disc ?? 1;
  return (release.tracks || []).find(t => t.position === track && (t.disc ?? 1) === d) || null;
}

// Whole-album choice: album, year and album artist from the release for every
// track; title and artist from the release track with the same disc and number.
// Tracks without a match keep their title and artist.
export function applyAlbumMb(album, rows, index) {
  album.mbIndex = index;
  const release = index >= 0 ? album.mbCandidates[index] : null;
  for (const row of rows) {
    for (const k of RELEASE_KEYS) row.fields[k] = row.originalFields[k];
    row.mbIndex = index;
    if (!release) continue;
    if (release.title) row.fields.album = release.title;
    if (release.year) row.fields.year = release.year;
    if (release.artist) row.fields.albumartist = release.artist;
    const t = matchTrack(release, core.toInt(row.fields.track), core.toInt(row.fields.disc));
    if (t) {
      if (t.title) row.fields.title = t.title;
      if (t.artist || release.artist) row.fields.artist = t.artist || release.artist;
    }
  }
}

// Row reset. In artist mode the album's MusicBrainz choice is kept.
export function resetRow(row, album) {
  row.fields = { ...row.originalFields };
  row.comment = row.originalComment;
  row.mbIndex = -1;
  if (album && album.mbIndex >= 0) applyAlbumMb(album, [row], album.mbIndex);
}

// ---------- output ----------

// Output plan: [{ row, path, wanted, fields }]. `path` is unique ("(2)" added
// when needed), `wanted` is the name before that.
export function planOutput(mode, rows, albums) {
  const used = new Set();
  // An album is multi-disc when it has two disc numbers, or when its tags said so ("2/2").
  const multiDisc = new Map();
  if (mode === 'artist') {
    albums.forEach((album, ai) => {
      const discs = rows.filter(r => r.albumIdx === ai).map(r => core.toInt(r.fields.disc)).filter(d => d !== null);
      multiDisc.set(ai, new Set(discs).size >= 2 || (album.discTotal || 0) >= 2);
    });
  }
  return rows.map(row => {
    const ext = core.splitExt(fileName(row.entry))[1];
    const f = { ...row.fields };
    let wanted;
    if (row.albumIdx >= 0) {             // album track: "Album - Year/NN - Title"
      const album = albums[row.albumIdx];
      const dir = core.sanitizeFilename(
        `${f.album || album.folderName} - ${f.year || ''}`.replace(/^[ -]+|[ -]+$/g, ''));
      f.disc = core.toInt(f.disc);
      wanted = `${dir}/${core.buildTrackFilename(f.track, f.disc, f.title, multiDisc.get(row.albumIdx), ext)}`;
    } else {                             // loose track, at the top of the ZIP: "Artist - Title - Year"
      f.track = core.toInt(f.track);     // kept in the tag only
      f.disc = null;
      wanted = core.buildSingleFilename(f.artist, f.title, f.year, ext);
    }
    return { row, path: core.uniquePath(wanted, used), wanted, fields: f };
  });
}
