// musicbrainz.js: lookups via the MusicBrainz web service (JSON, CORS enabled).
// The service allows about one request per second, so calls are queued.

const BASE = 'https://musicbrainz.org/ws/2';
let last = 0;
let chain = Promise.resolve();

function throttled(url) {
  const run = async () => {
    const wait = Math.max(0, last + 1100 - Date.now());
    if (wait) await new Promise(r => setTimeout(r, wait));
    last = Date.now();
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`MusicBrainz HTTP ${res.status}`);
    return res.json();
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

const esc = s => String(s).replace(/(["\\])/g, '\\$1');
const credit = ac => (ac || []).map(a => (a.name || '') + (a.joinphrase || '')).join('');

export async function searchAlbumCandidates(album, artist, limit = 5) {
  try {
    let q = `release:"${esc(album)}"`;
    if (artist) q += ` AND artist:"${esc(artist)}"`;
    const data = await throttled(`${BASE}/release?query=${encodeURIComponent(q)}&limit=${limit}&fmt=json`);
    const out = [];
    for (const r of data.releases || []) {
      const tracks = [];
      try {
        const d = await throttled(`${BASE}/release/${r.id}?inc=recordings&fmt=json`);
        for (const m of d.media || []) {
          for (const t of m.tracks || []) {
            tracks.push({ position: t.position,
                          title: (t.recording && t.recording.title) || t.title, disc: m.position });
          }
        }
      } catch (_) { /* keep the release without tracks */ }
      out.push({ id: r.id, title: r.title, artist: credit(r['artist-credit']) || artist || '',
                 year: (r.date || '').slice(0, 4), tracks });
    }
    return out;
  } catch (e) { console.warn('MusicBrainz album search failed', e); return []; }
}

export async function searchRecordingCandidates(title, artist, limit = 5) {
  if (!title) return [];
  try {
    let q = `recording:"${esc(title)}"`;
    if (artist) q += ` AND artist:"${esc(artist)}"`;
    const data = await throttled(`${BASE}/recording?query=${encodeURIComponent(q)}&limit=${limit}&fmt=json`);
    return (data.recordings || []).map(r => {
      const rel = (r.releases || [])[0];
      return { title: r.title, artist: credit(r['artist-credit']) || artist || '',
               album: rel ? rel.title : null, year: rel ? (rel.date || '').slice(0, 4) : '' };
    });
  } catch (e) { console.warn('MusicBrainz recording search failed', e); return []; }
}
