// ffmpeg.js: tags for FLAC, M4A, Ogg and Opus through ffmpeg.wasm (loaded on
// demand, about 30 MB, served from vendor/). Audio is copied, never re-encoded.
import { FFmpeg } from '../vendor/ffmpeg/index.js';

let ffmpeg = null;
let loading = null;

export function ensureLoaded() {
  loading ??= (async () => {
    const f = new FFmpeg();
    await f.load({
      coreURL: new URL('../vendor/ffmpeg-core/ffmpeg-core.js', import.meta.url).href,
      wasmURL: new URL('../vendor/ffmpeg-core/ffmpeg-core.wasm', import.meta.url).href,
    });
    ffmpeg = f;
    return f;
  })();
  return loading;
}

const HEAD_BYTES = 4 * 1024 * 1024;   // Vorbis comments sit at the start of FLAC/Ogg/Opus
const MIME = { '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4' };

export function parseFfmetadata(text) {
  const out = {};
  for (const line of text.split('\n')) {
    if (!line || line[0] === ';' || line[0] === '#') continue;
    if (line[0] === '[') break;                       // chapter / stream sections
    const i = line.indexOf('=');
    if (i < 1) continue;
    const key = line.slice(0, i).toLowerCase();
    out[key] = line.slice(i + 1).replace(/\\(.)/g, '$1');
  }
  return out;
}

export function fieldsFromMetadata(m) {
  const pick = (...keys) => { for (const k of keys) if (m[k]) return m[k]; return null; };
  // FLAC / Ogg keep the number of discs in a separate DISCTOTAL (or TOTALDISCS) field.
  let disc = pick('disc', 'discnumber');
  const total = pick('disctotal', 'totaldiscs');
  if (disc && total && !String(disc).includes('/')) disc = `${disc}/${total}`;
  return {
    title: pick('title'), artist: pick('artist'),
    albumartist: pick('album_artist', 'albumartist'), album: pick('album'),
    track: pick('track', 'tracknumber'), disc,
    genre: pick('genre'), year: pick('date', 'year'),
  };
}

export async function readTags(file, ext) {
  const f = await ensureLoaded();
  const vorbis = ext !== '.m4a' && ext !== '.mp4';
  const blob = vorbis ? file.slice(0, HEAD_BYTES) : file;
  const input = `in${ext}`;
  try {
    await f.writeFile(input, new Uint8Array(await blob.arrayBuffer()));
    await f.exec(['-i', input, '-f', 'ffmetadata', 'meta.txt']);
    const m = parseFfmetadata(await f.readFile('meta.txt', 'utf8'));
    return { fields: fieldsFromMetadata(m), comment: m.comment || '', picture: null };
  } catch (_) {
    return { fields: {}, comment: '', picture: null };
  } finally {
    for (const n of [input, 'meta.txt']) { try { await f.deleteFile(n); } catch (_) { /* absent */ } }
  }
}

// Returns a Blob with the same audio and updated tags. Existing tags that are
// not edited here (ReplayGain, cover art, lyrics...) are kept; empty values
// clear the corresponding tag.
export async function writeTags(file, ext, fields, comment) {
  const f = await ensureLoaded();
  const input = `in${ext}`, output = `out${ext}`;
  // Disc: "1/2" in M4A; DISCNUMBER=1 plus DISCTOTAL=2 in FLAC / Ogg / Opus.
  const mp4 = ext === '.m4a' || ext === '.mp4';
  const disc = fields.disc ? (mp4 && fields.discTotal ? `${fields.disc}/${fields.discTotal}` : String(fields.disc)) : '';
  const meta = {
    title: fields.title, artist: fields.artist, album_artist: fields.albumartist,
    album: fields.album, track: fields.track, disc,
    genre: fields.genre, date: fields.year, comment,
  };
  if (!mp4) Object.assign(meta, { disctotal: fields.disc && fields.discTotal ? String(fields.discTotal) : '', totaldiscs: '' });
  const args = ['-y', '-i', input, '-map', '0', '-c', 'copy', '-fflags', '+bitexact', '-flags:a', '+bitexact'];
  for (const [k, v] of Object.entries(meta)) args.push('-metadata', `${k}=${v ?? ''}`);
  args.push(output);
  try {
    await f.writeFile(input, new Uint8Array(await file.arrayBuffer()));
    const code = await f.exec(args);
    if (code !== 0) throw new Error(`ffmpeg ha restituito il codice ${code}`);
    const data = await f.readFile(output);
    return new Blob([data], { type: MIME[ext] || 'application/octet-stream' });
  } finally {
    for (const n of [input, output]) { try { await f.deleteFile(n); } catch (_) { /* absent */ } }
  }
}
