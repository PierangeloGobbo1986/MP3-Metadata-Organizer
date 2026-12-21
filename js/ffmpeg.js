// ffmpeg.js: tags of FLAC, M4A, Ogg and Opus files through ffmpeg compiled to
// WebAssembly (vendor/ffmpeg-core, about 30 MB, loaded only when first needed).
// The audio is always copied as it is, never re-encoded.
import { FFmpeg } from '../vendor/ffmpeg/index.js';

const MIME = { '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4' };
// FLAC / Ogg / Opus keep their tags near the start of the file: reading this much
// is usually enough (the whole file is read when it is not).
const HEAD_BYTES = 4 * 1024 * 1024;

let loading = null;
function engine() {
  loading ??= (async () => {
    const ffmpeg = new FFmpeg();
    await ffmpeg.load({
      coreURL: new URL('../vendor/ffmpeg-core/ffmpeg-core.js', import.meta.url).href,
      wasmURL: new URL('../vendor/ffmpeg-core/ffmpeg-core.wasm', import.meta.url).href,
    });
    return ffmpeg;
  })();
  return loading;
}

// One operation at a time: they all share the same temporary file names.
let queue = Promise.resolve();
function exclusive(task) {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

// "key=value" lines of ffmpeg's metadata format; keys lower-cased. Values escape
// "=", ";", "#", "\" and new lines with a backslash.
function parseFfmetadata(text) {
  const out = {};
  for (const line of text.split('\n')) {
    if (!line || line[0] === ';' || line[0] === '#') continue;
    if (line[0] === '[') break;                       // chapter / stream sections follow
    const i = line.indexOf('=');
    if (i < 1) continue;
    out[line.slice(0, i).toLowerCase()] = line.slice(i + 1).replace(/\\(.)/g, '$1');
  }
  return out;
}

function fieldsFromMetadata(m) {
  const pick = (...keys) => { for (const k of keys) if (m[k]) return m[k]; return null; };
  // FLAC / Ogg keep the number of discs in a separate DISCTOTAL (or TOTALDISCS) field:
  // joined as "1/2", like MP3 and M4A, so scan.js can tell a multi-disc album.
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

async function readMetadata(ffmpeg, blob, ext) {
  const input = `in${ext}`;
  try {
    await ffmpeg.writeFile(input, new Uint8Array(await blob.arrayBuffer()));
    await ffmpeg.exec(['-i', input, '-f', 'ffmetadata', 'meta.txt']);
    return parseFfmetadata(await ffmpeg.readFile('meta.txt', 'utf8'));
  } catch (_) {
    return {};
  } finally {
    for (const name of [input, 'meta.txt']) { try { await ffmpeg.deleteFile(name); } catch (_) { /* absent */ } }
  }
}

// Returns { fields, comment, picture } like tags.readTags (pictures stay in the file).
export function readTags(file, ext) {
  return exclusive(async () => {
    const ffmpeg = await engine();
    const mp4 = ext === '.m4a' || ext === '.mp4';      // M4A tags may sit at the end: whole file
    let m = await readMetadata(ffmpeg, mp4 ? file : file.slice(0, HEAD_BYTES), ext);
    // A large cover picture can push the tags past the first megabytes: read it all.
    if (!mp4 && file.size > HEAD_BYTES && !Object.values(fieldsFromMetadata(m)).some(Boolean)) {
      m = await readMetadata(ffmpeg, file, ext);
    }
    return { fields: fieldsFromMetadata(m), comment: m.comment || '', picture: null };
  });
}

// Returns a Blob with the same audio and the new tags. Tags not handled by the
// table (ReplayGain, cover art, lyrics...) are kept; empty values remove the tag.
// The disc is written as the disc number only: a separate disc total
// (DISCTOTAL / TOTALDISCS in FLAC and Ogg) is removed.
export function writeTags(file, ext, fields, comment) {
  return exclusive(async () => {
    const ffmpeg = await engine();
    const input = `in${ext}`, output = `out${ext}`;
    const mp4 = ext === '.m4a' || ext === '.mp4';
    const meta = {
      title: fields.title, artist: fields.artist, album_artist: fields.albumartist,
      album: fields.album, track: fields.track, disc: fields.disc ? String(fields.disc) : '',
      genre: fields.genre, date: fields.year, comment,
    };
    if (!mp4) Object.assign(meta, { disctotal: '', totaldiscs: '' });
    const args = ['-y', '-i', input, '-map', '0', '-c', 'copy', '-fflags', '+bitexact', '-flags:a', '+bitexact'];
    for (const [key, value] of Object.entries(meta)) args.push('-metadata', `${key}=${value ?? ''}`);
    args.push(output);
    try {
      await ffmpeg.writeFile(input, new Uint8Array(await file.arrayBuffer()));
      const code = await ffmpeg.exec(args);
      if (code !== 0) throw new Error(`ffmpeg ha restituito il codice ${code}`);
      return new Blob([await ffmpeg.readFile(output)], { type: MIME[ext] || 'application/octet-stream' });
    } finally {
      for (const name of [input, output]) { try { await ffmpeg.deleteFile(name); } catch (_) { /* absent */ } }
    }
  });
}
