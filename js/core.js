// core.js: pure text/filename logic, ported from legacy/mp3_core.py.
// No DOM and no browser APIs here, so it can be unit tested with Node.

export const SUPPORTED_EXTENSIONS = ['.mp3', '.flac', '.ogg', '.opus', '.m4a', '.mp4'];

const WATERMARK_RE = new RegExp([
  '\\[Spoticatch\\]', '\\(Spoticatch\\)', '\\[SPOTISAVER\\]', '\\(SPOTISAVER\\)',
  'spotisaver', 'spotdown\\.org', 'spotdown', '\\[spotify-downloader\\]',
  'soundcloud-downloader',
].join('|'), 'gi');

const DISC_TRACK_RE = /^\s*(\d{1,2})[-_](\d{1,3})\b/;
const TRACK_ONLY_RE = /^\s*(\d{1,3})\s*[-_.]?\s+/;
const CD_SUBFOLDER_RE = /^(?:cd|disc|disco)\s*0*(\d{1,2})$/i;

export const FIELD_KEYS = ['title', 'artist', 'albumartist', 'album', 'track', 'disc', 'genre', 'year'];

const stripChars = (s, chars) => {
  let a = 0, b = s.length;
  while (a < b && chars.includes(s[a])) a++;
  while (b > a && chars.includes(s[b - 1])) b--;
  return s.slice(a, b);
};

export function cleanWatermarks(text) {
  if (!text) return text;
  let c = text.replace(WATERMARK_RE, '');
  c = c.replace(/_/g, ' ');
  c = c.replace(/\s{2,}/g, ' ');
  c = c.replace(/\s*-\s*-\s*/g, ' - ');
  return stripChars(c, ' -_');
}

export function sanitizeFilename(name) {
  let n = name.normalize('NFC');
  n = n.replace(/[\\/:*?"<>|]/g, '');
  n = n.replace(/\s{2,}/g, ' ');
  return stripChars(n, ' .');
}

export const splitFields = (name, sep = ' - ') => name.split(sep).map(p => p.trim());

export function splitExt(filename) {
  const i = filename.lastIndexOf('.');
  return i <= 0 ? [filename, ''] : [filename.slice(0, i), filename.slice(i)];
}

export function extractDiscTrackFromFilename(stem) {
  stem = stem.trim();
  let m = stem.match(DISC_TRACK_RE);
  if (m) {
    return { disc: parseInt(m[1], 10), track: parseInt(m[2], 10),
             remainder: stripChars(stem.slice(m[0].length).trim(), ' -_.') };
  }
  m = stem.match(TRACK_ONLY_RE);
  if (m) {
    return { disc: null, track: parseInt(m[1], 10),
             remainder: stripChars(stem.slice(m[0].length).trim(), ' -_.') };
  }
  return { disc: null, track: null, remainder: stem };
}

export function parseArtistTitleYear(stem) {
  stem = cleanWatermarks(stem);
  const parts = splitFields(stem);
  const r = { artist: null, title: null, year: null };
  if (parts.length >= 3) {
    r.artist = parts[0] || null;
    r.title = parts[1] || null;
    if (/^\d{4}$/.test(parts[2])) r.year = parts[2];
    else r.title = parts.slice(1).join(' - ');
  } else if (parts.length === 2) {
    r.artist = parts[0] || null;
    r.title = parts[1] || null;
  } else if (parts.length === 1) {
    r.title = parts[0] || null;
  }
  return r;
}

export function parseSpoticatchAlbumFolder(folderName) {
  const parts = splitFields(cleanWatermarks(folderName));
  const r = { album: null, artist: null, year: null };
  const isYear = s => /^\d{4}$/.test(s);
  if (parts.length >= 3 && isYear(parts[parts.length - 1])) {
    r.year = parts[parts.length - 1];
    r.artist = parts[parts.length - 2];
    r.album = parts.slice(0, -2).join(' - ');
  } else if (parts.length === 2 && isYear(parts[1])) {
    r.album = parts[0];
    r.year = parts[1];
  } else if (parts.length === 2) {
    r.album = parts[0];
    r.artist = parts[1];
  } else if (parts.length === 1) {
    r.album = parts[0];
  }
  return r;
}

export function detectCdSubfolder(folderName) {
  const m = folderName.trim().match(CD_SUBFOLDER_RE);
  return m ? parseInt(m[1], 10) : null;
}

// "3/12" -> 3 ; "abc" -> null
export function toInt(value) {
  if (value === null || value === undefined || value === '') return null;
  const m = String(value).match(/^\s*(\d+)/);
  return m ? parseInt(m[1], 10) : null;
}

export function buildTrackFilename(track, disc, title, isMultiDisc, ext) {
  const t = sanitizeFilename(cleanWatermarks(title || 'Unknown Title'));
  const tn = toInt(track), dn = toInt(disc);
  if (tn !== null) {
    const ts = String(tn).padStart(2, '0');
    const prefix = isMultiDisc && dn !== null ? `${dn}-${ts}` : ts;
    return `${prefix} - ${t}${ext}`;
  }
  return `${t}${ext}`;
}

export function buildSingleFilename(artist, title, year, ext) {
  const parts = [artist, title, year].filter(Boolean)
    .map(p => sanitizeFilename(cleanWatermarks(p)));
  return `${parts.length ? parts.join(' - ') : 'Unknown'}${ext}`;
}

// Returns a path not yet in `used` (a Set), appending " (2)", " (3)"... if needed.
export function uniquePath(path, used) {
  let p = path, n = 2;
  const [base, ext] = splitExt(path);
  while (used.has(p.toLowerCase())) p = `${base} (${n++})${ext}`;
  used.add(p.toLowerCase());
  return p;
}
