// validate.js: consistency checks, run live (to highlight cells) and before saving.
// Errors block the save; warnings only ask for confirmation and can be marked "Resolved".
// Each issue: { id, level: 'error'|'warning', scope, message, cells: [{ rowId, key }] },
// scope being an album index, 'singles' (loose tracks) or null (the whole artist folder).
// The id stays the same as long as the situation does, so a warning marked
// "Resolved" comes back only if something about it changes.
import * as core from './core.js';

const COMPILATION_RE = /^(various( artists)?|artisti vari|vari|v\.?\s?a\.?|aa\.?\s?vv\.?)$/i;
const LABEL = { album: 'Album', year: 'Year', albumartist: 'Album Artist', genre: 'Genre' };
const MAX_LISTED = 8;

const text = v => (v === null || v === undefined ? '' : String(v).trim());
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const tracks = n => count(n, 'track', 'tracks');
const listNumbers = nums => (nums.length > MAX_LISTED ? `${nums.slice(0, MAX_LISTED).join(', ')}…` : nums.join(', '));

function groupBy(items, keyFn) {
  const groups = new Map();
  for (const it of items) {
    const k = keyFn(it);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(it);
  }
  return groups;
}

// The most common value is taken as the right one: the other groups are the
// rows to fix. On a tie every row is pointed out.
function outliers(groups) {
  const sorted = [...groups.values()].sort((a, b) => b.length - a.length);
  return sorted.length > 1 && sorted[0].length === sorted[1].length ? sorted.flat() : sorted.slice(1).flat();
}

const describe = groups => [...groups.entries()]
  .sort((a, b) => b[1].length - a[1].length)
  .map(([v, rs]) => `${v === '' ? '(empty)' : `"${v}"`} on ${tracks(rs.length)}`)
  .join(', ');

export function validate(mode, rows, albums, plan) {
  const issues = [];
  const add = (level, scope, message, cellRows = [], key = null) =>
    issues.push({ id: `${scope ?? 'all'}|${message}`, level, scope, message,
                  cells: cellRows.map(r => ({ rowId: r.id, key })) });

  // Loose tracks: playlist and single-file rows, and the single tracks of an artist folder.
  const loose = rows.filter(r => r.albumIdx < 0);
  const untitled = loose.filter(r => !text(r.fields.title));
  if (untitled.length) add('error', 'singles', `Empty title on ${tracks(untitled.length)}.`, untitled, 'title');
  for (const items of groupBy(plan.filter(p => p.row.albumIdx < 0), p => p.wanted.toLowerCase()).values()) {
    if (items.length < 2) continue;
    add('warning', 'singles', `The name "${items[0].wanted}" appears ${items.length} times: (2), (3)… will be added to the copies.`,
        items.map(p => p.row), 'title');
  }
  if (mode !== 'artist') return issues;

  albums.forEach((album, ai) => {
    const rs = rows.filter(r => r.albumIdx === ai);
    if (!rs.length) return;
    const compilation = rs.some(r => COMPILATION_RE.test(text(r.fields.albumartist)));

    const noTitle = rs.filter(r => !text(r.fields.title));
    if (noTitle.length) add('error', ai, `Empty title on ${tracks(noTitle.length)}.`, noTitle, 'title');

    // Album-level values must be the same on every track of the album.
    for (const key of ['album', 'year', 'albumartist', 'genre']) {
      if (key === 'genre' && compilation) continue;
      const g = groupBy(rs, r => text(r.fields[key]));
      if (g.size > 1) add('error', ai, `${LABEL[key]} differs between tracks of the same album: ${describe(g)}.`, outliers(g), key);
    }

    const noTrack = rs.filter(r => core.toInt(r.fields.track) === null);
    if (noTrack.length) add('error', ai, `Track number missing on ${tracks(noTrack.length)}.`, noTrack, 'track');

    const noDisc = rs.filter(r => core.toInt(r.fields.disc) === null);
    if (noDisc.length && noDisc.length < rs.length) {
      add('error', ai, `Disc number missing on ${tracks(noDisc.length)}, while the other tracks have one.`, noDisc, 'disc');
    }

    const numbered = rs.filter(r => core.toInt(r.fields.track) !== null);
    for (const [pos, dup] of groupBy(numbered, r => `${core.toInt(r.fields.disc) ?? ''}|${core.toInt(r.fields.track)}`)) {
      if (dup.length < 2) continue;
      const [d, t] = pos.split('|');
      add('error', ai, `Track ${t}${d ? ` of disc ${d}` : ''} repeated on ${tracks(dup.length)}.`, dup, 'track');
    }

    // Gaps in the numbering: only a warning, the album may simply be incomplete.
    for (const [d, group] of groupBy(numbered, r => core.toInt(r.fields.disc) ?? 0)) {
      const have = new Set(group.map(r => core.toInt(r.fields.track)));
      const missing = [];
      for (let i = 1; i <= Math.max(...have); i++) if (!have.has(i)) missing.push(i);
      if (missing.length) {
        const which = `${missing.length === 1 ? 'Track' : 'Tracks'} ${listNumbers(missing)}${d ? ` of disc ${d}` : ''}`;
        add('warning', ai, `${which} ${missing.length === 1 ? 'is' : 'are'} missing: the album may be incomplete.`);
      }
    }

    // Track artist: featurings are fine as long as the album artist is part of it.
    if (!compilation) {
      const odd = rs.filter(r => {
        const aa = text(r.fields.albumartist).toLowerCase();
        return aa && !text(r.fields.artist).toLowerCase().includes(aa);
      });
      if (odd.length) {
        const names = [...new Set(odd.map(r => `"${text(r.fields.artist)}"`))].slice(0, 3).join(', ');
        add('warning', ai, `Artist does not contain the Album Artist on ${tracks(odd.length)}: ${names}.`, odd, 'artist');
      }
    }
  });

  // Album artist across the albums of one artist folder: a warning only,
  // since collaboration albums can sit in an artist's folder.
  const byArtist = new Map();
  albums.forEach((_, ai) => {
    const rs = rows.filter(r => r.albumIdx === ai);
    if (!rs.length) return;
    const top = [...groupBy(rs, r => text(r.fields.albumartist)).entries()].sort((a, b) => b[1].length - a[1].length)[0][0];
    if (!top || COMPILATION_RE.test(top)) return;
    if (!byArtist.has(top)) byArtist.set(top, []);
    byArtist.get(top).push(ai);
  });
  if (byArtist.size > 1) {
    const sorted = [...byArtist.entries()].sort((a, b) => b[1].length - a[1].length);
    const flagged = (sorted[0][1].length === sorted[1][1].length ? sorted : sorted.slice(1)).flatMap(([, ais]) => ais);
    const desc = sorted.map(([v, ais]) => `"${v}" (${count(ais.length, 'album', 'albums')})`).join(', ');
    add('warning', null, `Album Artist differs between albums: ${desc}.`,
        rows.filter(r => flagged.includes(r.albumIdx)), 'albumartist');
  }

  // Two source albums that would be written into the same folder.
  for (const items of groupBy(plan.filter(p => p.row.albumIdx >= 0), p => p.path.split('/')[0].toLowerCase()).values()) {
    const ais = [...new Set(items.map(p => p.row.albumIdx))];
    if (ais.length < 2) continue;
    const names = ais.map(ai => `"${albums[ai].folderName}"`).join(', ');
    add('warning', null, `Albums ${names} would be written to the same folder "${items[0].path.split('/')[0]}".`,
        items.filter(p => p.row.albumIdx !== ais[0]).map(p => p.row), 'album');
  }
  return issues;
}
