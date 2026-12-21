// core.js: pure text/filename logic, ported from legacy/mp3_core.py.
// No DOM and no browser APIs here, so it can be unit tested with Node.

export const SUPPORTED_EXTENSIONS = ['.mp3', '.flac', '.ogg', '.opus', '.m4a', '.mp4'];

const WATERMARK_RE = new RegExp([
  '\\[Spoticatch\\]', '\\(Spoticatch\\)', '\\[SPOTISAVER\\]', '\\(SPOTISAVER\\)',
  'spotisaver', 'spotdown\\.org', 'spotdown', '\\[spotify-downloader\\]',
  'soundcloud-downloader',
].join('|'), 'gi');

// "2-05 - Title": disc 2, track 5.
const DISC_TRACK_RE = /^\s*(\d{1,2})[-_](\d{1,3})\b/;
// "08 - Title", "08. Title", "08 Title": track 8.
const TRACK_ONLY_RE = /^\s*(\d{1,3})\s*[-_.]?\s+/;
// Disc subfolders: "Disco 1", "CD2", "CD 2", "Disc 1", "Disk 2", "Disque 1", "CD1 - Bonus", "Disc 2 of 2".
const CD_SUBFOLDER_RE = /^(?:disco|disque|disc|disk|cd)[\s._-]*0*(\d{1,2})(?!\d)/i;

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

// "ARTIST___01_Title_-_anything_128k" (files saved by stream/video downloaders):
// artist, 2+ underscores, track number (or "1-01"), title up to the first " - ".
// What follows the " - " (source, album, bitrate) changes from file to file and is dropped.
const PREFIXED_NUMBERED_RE = /^(.+?)_{2,}(?:(\d{1,2})-)?(\d{1,3})[\s_.-]+(.+)$/;
const PREFIXED_RE = /^(.+?)_{2,}(.+)$/;
const BITRATE_RE = /[\s([-]*\b\d{2,3}\s?k(?:bps)?[)\]]?\s*$/i;

function titleFromRest(rest) {
  let t = rest.replace(/_/g, ' ').replace(/\s{2,}/g, ' ').trim();
  const cut = t.indexOf(' - ');
  if (cut > 0) t = t.slice(0, cut);
  return cleanWatermarks(t.replace(BITRATE_RE, '')) || null;
}

// Track number, disc and title from a file name without extension.
// scheme: 'prefixed' ("ARTIST___01_Title_-_..."), 'leading' ("01 - Title", "2-05 - Title") or null.
export function parseTrackFileName(stem) {
  const raw = stem.replace(WATERMARK_RE, '').trim();
  let m = raw.match(PREFIXED_NUMBERED_RE);
  if (m) {
    const title = titleFromRest(m[4]);
    if (title) {
      return { scheme: 'prefixed', artist: cleanWatermarks(m[1]) || null,
               disc: m[2] ? parseInt(m[2], 10) : null, track: parseInt(m[3], 10), title };
    }
  }
  const cleaned = cleanWatermarks(stem);
  const lead = extractDiscTrackFromFilename(cleaned);
  if (lead.track !== null) {
    return { scheme: 'leading', artist: null, disc: lead.disc, track: lead.track, title: lead.remainder || cleaned };
  }
  m = raw.match(PREFIXED_RE);
  if (m) {
    const title = titleFromRest(m[2]);
    if (title) return { scheme: 'prefixed', artist: cleanWatermarks(m[1]) || null, disc: null, track: null, title };
  }
  return { scheme: null, artist: null, disc: null, track: null, title: cleaned };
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
  const m = (cleanWatermarks(folderName) || '').match(CD_SUBFOLDER_RE);
  return m ? parseInt(m[1], 10) : null;
}

// Disc tag as stored in files: "2/3" -> { disc: 2, total: 3 }, "2" -> { disc: 2, total: null }.
export function parseDiscTag(value) {
  const m = value === null || value === undefined ? null : String(value).match(/^\s*(\d+)\s*(?:\/\s*(\d+))?/);
  if (!m) return { disc: null, total: null };
  return { disc: parseInt(m[1], 10) || null, total: m[2] ? parseInt(m[2], 10) || null : null };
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
