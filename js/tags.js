// tags.js: reading and writing tags. MP3 is handled here (jsmediatags, loaded
// as a global script, to read; browser-id3-writer to write); FLAC, M4A, Ogg and
// Opus go through ffmpeg.js.
import { ID3Writer } from '../vendor/browser-id3-writer.mjs';
import * as ff from './ffmpeg.js';
import { splitExt } from './core.js';

const frameText = f => (f && f.data !== undefined ? String(f.data) : null);
const extOf = entry => splitExt(entry.path.at(-1))[1].toLowerCase();

// Returns { fields, comment, picture }; fields uses the keys of core.FIELD_KEYS.
export function readTags(entry) {
  const ext = extOf(entry);
  if (ext !== '.mp3') return ff.readTags(entry.file, ext);
  return readMp3Tags(entry);
}

function readMp3Tags(entry) {
  const empty = { fields: {}, comment: '', picture: null };
  return new Promise(resolve => {
    if (!window.jsmediatags) return resolve(empty);
    window.jsmediatags.read(entry.file, {
      onSuccess: ({ tags }) => {
        const c = tags.comment;
        resolve({
          fields: {
            title: tags.title || null,
            artist: tags.artist || null,
            albumartist: frameText(tags.TPE2),
            album: tags.album || null,
            track: tags.track || null,
            disc: frameText(tags.TPOS),
            genre: tags.genre || null,
            year: tags.year || frameText(tags.TDRC),
          },
          comment: (c && typeof c === 'object' ? c.text : c) || '',
          picture: tags.picture || null,
        });
      },
      onError: () => resolve(empty),
    });
  });
}

// Returns a Blob: the same audio with the new tags.
// MP3: a fresh ID3v2.3 tag with the table fields, the comment and the cover;
// other frames of the original (lyrics, play counts...) are not carried over.
export async function writeTags(entry, fields, comment, picture) {
  const ext = extOf(entry);
  if (ext !== '.mp3') return ff.writeTags(entry.file, ext, fields, comment);
  return writeMp3(entry.file, fields, comment, picture);
}

async function writeMp3(file, fields, comment, picture) {
  const w = new ID3Writer(await file.arrayBuffer());
  const set = (frame, value) => { if (value) w.setFrame(frame, value); };
  set('TIT2', fields.title);
  if (fields.artist) w.setFrame('TPE1', [fields.artist]);
  set('TPE2', fields.albumartist);
  set('TALB', fields.album);
  if (fields.track) w.setFrame('TRCK', String(fields.track));
  if (fields.disc) w.setFrame('TPOS', String(fields.disc));
  if (fields.genre) w.setFrame('TCON', [fields.genre]);
  if (/^\d{4}$/.test(fields.year || '')) w.setFrame('TYER', fields.year);
  if (comment) w.setFrame('COMM', { description: '', text: comment, language: 'eng' });
  if (picture && picture.data && picture.data.length) {
    try {
      w.setFrame('APIC', { type: 3, data: new Uint8Array(picture.data).buffer,
                           description: picture.description || '' });
    } catch (_) { /* unknown image type: skip the cover */ }
  }
  w.addTag();
  return w.getBlob();
}
