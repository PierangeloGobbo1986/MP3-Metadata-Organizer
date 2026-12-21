import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../js/core.js';
import * as s from '../js/scan.js';
import { validate } from '../js/validate.js';
import { state } from '../js/state.js';
import { change, undo, canUndo, clearHistory } from '../js/history.js';

const E = (...path) => ({ file: { name: path.at(-1) }, path });
// readTags stub: tags looked up by file name.
const tagsBy = map => async e => ({ fields: { ...(map[e.path.at(-1)] || {}) }, comment: '', picture: null });

async function load(entries, tags = {}) {
  const st = s.detectInput(entries);
  const rows = st.mode === 'artist'
    ? await s.buildArtistRows(st, tagsBy(tags))
    : await s.buildSimpleRows(st.files, tagsBy(tags));
  const albums = st.albums || [];
  const plan = () => s.planOutput(st.mode, rows, albums);
  const issues = () => validate(st.mode, rows, albums, plan());
  return { st, rows, albums, plan, issues };
}
const row = (rows, name) => rows.find(r => r.entry.path.at(-1) === name);
const paths = plan => plan.map(p => p.path);
const errorsOf = issues => issues.filter(i => i.level === 'error');
const warningsOf = issues => issues.filter(i => i.level === 'warning');

// ---------- core ----------

test('cleanWatermarks', () => {
  assert.equal(c.cleanWatermarks('Song_Name (SPOTISAVER)'), 'Song Name');
  assert.equal(c.cleanWatermarks('[Spoticatch] Discover - Artist - 2020'), 'Discover - Artist - 2020');
  assert.equal(c.cleanWatermarks('Title spotdown.org'), 'Title');
});

test('extractDiscTrack', () => {
  assert.deepEqual(c.extractDiscTrackFromFilename('1-08 - Title'), { disc: 1, track: 8, remainder: 'Title' });
  assert.deepEqual(c.extractDiscTrackFromFilename('2-05 - Titolo traccia'), { disc: 2, track: 5, remainder: 'Titolo traccia' });
  assert.deepEqual(c.extractDiscTrackFromFilename('08. Title'), { disc: null, track: 8, remainder: 'Title' });
  assert.deepEqual(c.extractDiscTrackFromFilename('08 - Title'), { disc: null, track: 8, remainder: 'Title' });
  assert.deepEqual(c.extractDiscTrackFromFilename('Title'), { disc: null, track: null, remainder: 'Title' });
});

test('parseTrackFileName: "ARTIST___01_Title_-_junk_128k" names', () => {
  const p = n => c.parseTrackFileName(n);
  assert.deepEqual(p('JOSS_STONE___01_Love_Me_-_DIG_IT_New_Roots_128k'),
    { scheme: 'prefixed', artist: 'JOSS STONE', disc: null, track: 1, title: 'Love Me' });
  assert.equal(p('JOSS_STONE___02_This_Aint_Love_-_DIG_IT_New_Roots_128k').title, 'This Aint Love');
  assert.deepEqual([p('ARTIST___1-03_Song_128k').disc, p('ARTIST___1-03_Song_128k').track, p('ARTIST___1-03_Song_128k').title], [1, 3, 'Song']);
  assert.deepEqual([p('JOSS_STONE___Love_Me_-_x_128k').track, p('JOSS_STONE___Love_Me_-_x_128k').title], [null, 'Love Me']);
  assert.deepEqual([p('50_CENT___01_In_Da_Club').track, p('50_CENT___01_In_Da_Club').title], [1, 'In Da Club']);
});

test('parseTrackFileName: "ARTIST – 01 Title - junk (128k)" and "Artist - 01 - Title" names', () => {
  const p = (n, o) => c.parseTrackFileName(n, o);
  assert.deepEqual(p('JOSS STONE – 01 Love Me - DIG IT! New Roots (128k)'),
    { scheme: 'prefixed', artist: 'JOSS STONE', disc: null, track: 1, title: 'Love Me' });
  const ain = p("JOSS STONE – 02 This Ain't Love - DIG IT! New Roots (128k)");
  assert.deepEqual([ain.track, ain.title], [2, "This Ain't Love"]);
  const twelve = 'JOSS STONE – 12 Some Song - DIG IT! New Roots (128k)';
  assert.deepEqual([p(twelve).track, p(twelve).title], [12, 'Some Song']);
  assert.deepEqual([p('JOSS STONE – 03 Free Me (128k)').track, p('JOSS STONE – 03 Free Me (128k)').title], [3, 'Free Me']);
  assert.deepEqual([p('ARTIST — 1-05 Title - x').disc, p('ARTIST — 1-05 Title - x').track], [1, 5]);
  assert.deepEqual([p('Daft Punk - 01 - Digital Love').artist, p('Daft Punk - 01 - Digital Love').track,
    p('Daft Punk - 01 - Digital Love').title], ['Daft Punk', 1, 'Digital Love']);
  assert.deepEqual([p('2 Chainz – 01 Title').artist, p('2 Chainz – 01 Title').track], ['2 Chainz', 1]);
  // A number that may belong to the title: kept as a number for album tracks, in the title for loose tracks.
  const guns = 'GREEN DAY – 21 Guns - X (128k)';
  assert.deepEqual([p(guns).track, p(guns).title], [21, 'Guns']);
  assert.deepEqual([p(guns, { strict: true }).track, p(guns, { strict: true }).title], [null, '21 Guns']);
  assert.equal(p('Paul Simon - 50 Ways to Leave Your Lover').scheme, null);
  assert.deepEqual([p('7 Years', { strict: true }).scheme, p('7 Years', { strict: true }).title], [null, '7 Years']);
  assert.deepEqual([p('01 Love Me', { strict: true }).track, p('1 - Love Me', { strict: true }).track], [1, 1]);
});

test('parseTrackFileName leaves the usual names as they were', () => {
  const p = n => c.parseTrackFileName(n);
  assert.deepEqual([p('01 - Title').track, p('01 - Title').title], [1, 'Title']);
  assert.deepEqual([p('2-05 - Titolo traccia').disc, p('2-05 - Titolo traccia').track], [2, 5]);
  assert.equal(p('01 - Song - Remastered 2011').title, 'Song - Remastered 2011');
  assert.deepEqual([p('Paul Simon - 50 Ways to Leave Your Lover').track, p('Paul Simon - 50 Ways to Leave Your Lover').title],
    [null, 'Paul Simon - 50 Ways to Leave Your Lover']);
});

test('parseArtistTitleYear', () => {
  assert.deepEqual(c.parseArtistTitleYear('A - B - 2019'), { artist: 'A', title: 'B', year: '2019' });
  assert.deepEqual(c.parseArtistTitleYear('A - B - C'), { artist: 'A', title: 'B - C', year: null });
  assert.deepEqual(c.parseArtistTitleYear('A - B'), { artist: 'A', title: 'B', year: null });
});

test('parseSpoticatchAlbumFolder', () => {
  assert.deepEqual(c.parseSpoticatchAlbumFolder('[Spoticatch] Discover - Daft Punk - 2001'), { album: 'Discover', artist: 'Daft Punk', year: '2001' });
  assert.deepEqual(c.parseSpoticatchAlbumFolder('Album - 2020'), { album: 'Album', artist: null, year: '2020' });
  assert.deepEqual(c.parseSpoticatchAlbumFolder('Album - Artist'), { album: 'Album', artist: 'Artist', year: null });
  assert.deepEqual(c.parseSpoticatchAlbumFolder('Album'), { album: 'Album', artist: null, year: null });
});

test('detectCdSubfolder recognises the usual disc folder names', () => {
  const yes = { 'Disco 1': 1, 'disco 2': 2, CD1: 1, 'CD 2': 2, cd_03: 3, 'Disc 1': 1, 'Disk 2': 2, 'Disque 2': 2,
                'CD1 - Bonus': 1, 'Disc 2 of 2': 2, '[Spoticatch] CD2': 2, 'Disco 10': 10 };
  for (const [name, n] of Object.entries(yes)) assert.equal(c.detectCdSubfolder(name), n, name);
  for (const name of ['Bonus', 'Discovery', 'Disco 2000', 'CDs', 'Live 1999']) assert.equal(c.detectCdSubfolder(name), null, name);
});

test('parseDiscTag', () => {
  assert.deepEqual(c.parseDiscTag('1/2'), { disc: 1, total: 2 });
  assert.deepEqual(c.parseDiscTag(' 3 / 4 '), { disc: 3, total: 4 });
  assert.deepEqual(c.parseDiscTag('2'), { disc: 2, total: null });
  assert.deepEqual(c.parseDiscTag(null), { disc: null, total: null });
  assert.deepEqual(c.parseDiscTag('x'), { disc: null, total: null });
});

test('filename builders', () => {
  assert.equal(c.buildTrackFilename(3, null, 'T: x', false, '.mp3'), '03 - T x.mp3');
  assert.equal(c.buildTrackFilename('2/12', 1, 'T', true, '.mp3'), '1-02 - T.mp3');
  assert.equal(c.buildTrackFilename('abc', 'x', 'T', true, '.mp3'), 'T.mp3');
  assert.equal(c.buildSingleFilename('A', 'B', '2020', '.mp3'), 'A - B - 2020.mp3');
  assert.equal(c.buildSingleFilename(null, 'B', null, '.mp3'), 'B.mp3');
});

test('uniquePath numbers duplicates', () => {
  const used = new Set();
  assert.equal(c.uniquePath('a/x.mp3', used), 'a/x.mp3');
  assert.equal(c.uniquePath('a/x.mp3', used), 'a/x (2).mp3');
  assert.equal(c.uniquePath('a/x.mp3', used), 'a/x (3).mp3');
});

// ---------- input detection ----------

test('detectInput: single, playlist, artist', () => {
  assert.equal(s.detectInput([E('a.mp3')]).mode, 'single');
  assert.equal(s.detectInput([E('a.mp3'), E('b.mp3')]).mode, 'playlist');
  assert.equal(s.detectInput([E('P', 'a.mp3'), E('P', 'b.mp3'), E('P', 'cover.jpg')]).mode, 'playlist');
  assert.equal(s.detectInput([E('x.txt')]), null);
  const art = s.detectInput([E('Art', 'Alb1', '01.mp3'), E('Art', 'Alb1', '02.mp3'),
    E('Art', 'Alb2', 'CD1', '01.mp3'), E('Art', 'Alb2', 'CD2', '01.mp3')]);
  assert.equal(art.mode, 'artist');
  assert.equal(art.albums.length, 2);
  assert.equal(art.albumRoot, false);
});

test('detectInput: an album folder with only disc subfolders is one album', () => {
  const st = s.detectInput([E('Album - Artist - 2001', 'Disco 1', '01 - A.mp3'), E('Album - Artist - 2001', 'Disco 2', '01 - B.mp3')]);
  assert.equal(st.mode, 'artist');
  assert.equal(st.albumRoot, true);
  assert.deepEqual(st.albums.map(a => a.folderName), ['Album - Artist - 2001']);
});

test('detectInput: files in unknown subfolders are kept; loose tracks next to album folders are single tracks', () => {
  const st = s.detectInput([E('Art', 'Alb', 'Bonus', '01 - X.mp3'), E('Art', 'Alb', '01 - A.mp3')]);
  assert.equal(st.albums[0].files.length, 2);
  const mixed = s.detectInput([E('Art', 'b.mp3'), E('Art', 'a.mp3'), E('Art', 'Alb', '01 - x.mp3'), E('Other', 'z.mp3')]);
  assert.equal(mixed.mode, 'artist');
  assert.deepEqual(mixed.singles.map(e => e.path.at(-1)), ['a.mp3', 'b.mp3']);
  assert.deepEqual(mixed.albums.map(a => a.folderName), ['Alb']);
  assert.equal(mixed.excluded, 1);
  assert.equal(s.detectInput([E('P', 'a.mp3'), E('P', 'b.mp3')]).mode, 'playlist');
  const albumWithBonus = s.detectInput([E('Alb', 'CD1', '01 - a.mp3'), E('Alb', 'CD2', '01 - b.mp3'), E('Alb', 'bonus.mp3')]);
  assert.deepEqual([albumWithBonus.albumRoot, albumWithBonus.albums[0].files.length, albumWithBonus.singles.length], [true, 3, 0]);
});

// ---------- disc numbers ----------

test('disc from "Disco 1" / "Disco 2" subfolders', async () => {
  const { rows, plan } = await load([
    E('Daft Punk', 'Homework - Daft Punk - 1997', 'Disco 1', '01 - Alpha.mp3'),
    E('Daft Punk', 'Homework - Daft Punk - 1997', 'Disco 1', '02 - Beta.mp3'),
    E('Daft Punk', 'Homework - Daft Punk - 1997', 'Disco 2', '01 - Gamma.mp3'),
  ]);
  assert.deepEqual(rows.map(r => [r.fields.disc, r.fields.track]), [[1, 1], [1, 2], [2, 1]]);
  const p = plan();
  assert.deepEqual(paths(p), ['Homework - 1997/1-01 - Alpha.mp3', 'Homework - 1997/1-02 - Beta.mp3', 'Homework - 1997/2-01 - Gamma.mp3']);
  assert.deepEqual(p.map(x => x.fields.disc), [1, 1, 2]);
});

test('disc from "2-05 - Title" file names, no subfolders', async () => {
  const { rows, plan } = await load([
    E('Daft Punk', 'Alive 2007 - Daft Punk - 2007', '1-01 - Intro.mp3'),
    E('Daft Punk', 'Alive 2007 - Daft Punk - 2007', '1-02 - Robot Rock.mp3'),
    E('Daft Punk', 'Alive 2007 - Daft Punk - 2007', '2-05 - Titolo traccia.mp3'),
  ]);
  const t = row(rows, '2-05 - Titolo traccia.mp3');
  assert.deepEqual([t.fields.disc, t.fields.track, t.fields.title], [2, 5, 'Titolo traccia']);
  assert.deepEqual(paths(plan()), ['Alive 2007 - 2007/1-01 - Intro.mp3', 'Alive 2007 - 2007/1-02 - Robot Rock.mp3',
    'Alive 2007 - 2007/2-05 - Titolo traccia.mp3']);
});

test('disc from the tags when folders and names say nothing', async () => {
  const { rows, plan } = await load([
    E('Art', 'Alb - Art - 2013', '01 - A.mp3'), E('Art', 'Alb - Art - 2013', '02 - B.mp3'), E('Art', 'Alb - Art - 2013', '01 - C.mp3'),
  ], { '01 - A.mp3': { disc: '1/2' }, '02 - B.mp3': { disc: '1/2' }, '01 - C.mp3': { disc: '2/2' } });
  assert.deepEqual(rows.map(r => r.fields.disc), [1, 1, 2]);
  assert.deepEqual(paths(plan()), ['Alb - 2013/1-01 - A.mp3', 'Alb - 2013/1-02 - B.mp3', 'Alb - 2013/2-01 - C.mp3']);
});

test('only disc 2 of 2: still a multi-disc album', async () => {
  const { plan } = await load([E('Art', 'Alb', '01 - A.mp3')], { '01 - A.mp3': { disc: '2/2' } });
  const [p] = plan();
  assert.equal(p.path, 'Alb/2-01 - A.mp3');
  assert.equal(p.fields.disc, 2);
});

test('single-disc album: disc left empty, no prefix', async () => {
  const { rows, plan } = await load([E('Art', 'Alb', '01 - A.mp3'), E('Art', 'Alb', '02 - B.mp3')],
    { '01 - A.mp3': { disc: '1/1' }, '02 - B.mp3': { disc: '1/1' } });
  assert.deepEqual(rows.map(r => r.fields.disc), [null, null]);
  assert.deepEqual(plan().map(p => [p.path, p.fields.disc]), [['Alb/01 - A.mp3', null], ['Alb/02 - B.mp3', null]]);
});

test('album folder dropped alone with CD1/CD2', async () => {
  const { plan } = await load([E('Album - Artist - 2001', 'CD1', '01 - A.mp3'), E('Album - Artist - 2001', 'CD2', '01 - B.mp3')]);
  assert.deepEqual(paths(plan()), ['Album - 2001/1-01 - A.mp3', 'Album - 2001/2-01 - B.mp3']);
});

test('disc typed by hand is always saved', async () => {
  const { rows, plan } = await load([E('Art', 'Alb', '01 - A.mp3'), E('Art', 'Alb', '02 - B.mp3'), E('Art', 'Alb', '03 - C.mp3')]);
  assert.deepEqual(rows.map(r => r.fields.disc), [null, null, null]);
  rows[0].fields.disc = '1'; rows[1].fields.disc = '1'; rows[2].fields.disc = '2';
  const p = plan();
  assert.deepEqual(paths(p), ['Alb/1-01 - A.mp3', 'Alb/1-02 - B.mp3', 'Alb/2-03 - C.mp3']);
  assert.deepEqual(p.map(x => x.fields.disc), [1, 1, 2]);
});

test('artist rows: folder album wins, numeric sort, album artist from the folder', async () => {
  const entries = [1, 2, 3, 11, 12, 21].map(n => E('Art', '[Spoticatch] Discover - Art - 2001', `${String(n).padStart(2, '0')} - Song ${n}.mp3`));
  const tags = Object.fromEntries(entries.map(e => [e.path.at(-1), { album: 'Old album' }]));
  tags['02 - Song 2.mp3'].artist = 'Art feat. Guest';
  const { rows, plan } = await load(entries, tags);
  assert.deepEqual(rows.map(r => r.fields.track), [1, 2, 3, 11, 12, 21]);
  assert.ok(rows.every(r => r.fields.album === 'Discover' && r.fields.year === '2001' && r.fields.disc === null));
  assert.ok(rows.every(r => r.fields.albumartist === 'Art'));
  assert.ok(paths(plan()).includes('Discover - 2001/01 - Song 1.mp3'));
});

test('artist folder of "ARTIST___01_Title_-_..." files: track and title from the name, artist and album from folders', async () => {
  const names = ['JOSS_STONE___01_Love_Me_-_DIG_IT_New_Roots_128k.mp3', 'JOSS_STONE___02_This_Aint_Love_-_DIG_IT_New_Roots_128k.mp3'];
  const { rows, plan, issues } = await load(names.map(n => E('Joss Stone', 'New Roots', n)));
  assert.deepEqual(rows.map(r => [r.fields.track, r.fields.title, r.fields.artist, r.fields.album]),
    [[1, 'Love Me', 'Joss Stone', 'New Roots'], [2, 'This Aint Love', 'Joss Stone', 'New Roots']]);
  assert.deepEqual(paths(plan()), ['New Roots/01 - Love Me.mp3', 'New Roots/02 - This Aint Love.mp3']);
  assert.deepEqual(issues(), []);
});

test('playlist: track and title from numbered names; titles starting with a number stay whole', async () => {
  const { rows, plan } = await load(['JOSS_STONE___01_Love_Me_-_DIG_IT_New_Roots_128k.mp3', 'Paul Simon - 50 Ways to Leave Your Lover.mp3',
    '7 Years.mp3', '3 Doors Down - Kryptonite.mp3', '05. Song.mp3', '2-05 - Other.mp3'].map(n => E('P', n)));
  const f = n => row(rows, n).fields;
  const got = n => [f(n).track, f(n).artist, f(n).title, f(n).disc];
  assert.deepEqual(got('JOSS_STONE___01_Love_Me_-_DIG_IT_New_Roots_128k.mp3'), [1, 'JOSS STONE', 'Love Me', null]);
  assert.deepEqual(got('Paul Simon - 50 Ways to Leave Your Lover.mp3'), [null, 'Paul Simon', '50 Ways to Leave Your Lover', null]);
  assert.deepEqual(got('7 Years.mp3'), [null, null, '7 Years', null]);
  assert.deepEqual(got('3 Doors Down - Kryptonite.mp3'), [null, '3 Doors Down', 'Kryptonite', null]);
  assert.deepEqual(got('05. Song.mp3'), [5, null, 'Song', null]);
  assert.deepEqual(got('2-05 - Other.mp3'), [5, null, 'Other', null]);
  const joss = plan().find(p => p.row.entry.path.at(-1).startsWith('JOSS'));
  assert.deepEqual([joss.path, joss.fields.track, joss.fields.disc], ['JOSS STONE - Love Me.mp3', 1, null]);
});

test('real "ARTIST – 01 Title - ... (128k)" names: album folder and loose track next to it', async () => {
  const album = ['JOSS STONE – 01 Love Me - DIG IT! New Roots (128k).mp3', "JOSS STONE – 02 This Ain't Love - DIG IT! New Roots (128k).mp3"];
  const { rows, plan, issues } = await load([E('Joss Stone', 'JOSS STONE – 05 Right To Be Wrong - DIG IT! Colour Me Free (128k).mp3'),
    ...album.map(n => E('Joss Stone', 'New Roots', n))]);
  assert.deepEqual(rows.map(r => [r.albumIdx, r.fields.track, r.fields.title, r.fields.artist, r.fields.album]), [
    [-1, 5, 'Right To Be Wrong', 'Joss Stone', null],
    [0, 1, 'Love Me', 'Joss Stone', 'New Roots'],
    [0, 2, "This Ain't Love", 'Joss Stone', 'New Roots']]);
  assert.deepEqual(paths(plan()), ['Joss Stone - Right To Be Wrong.mp3', 'New Roots/01 - Love Me.mp3', "New Roots/02 - This Ain't Love.mp3"]);
  assert.deepEqual(issues(), []);
});

test('artist folder with an album folder and a loose numbered track: every number and title from the names', async () => {
  const album = ['JOSS_STONE___01_Love_Me_-_DIG_IT_New_Roots_128k.mp3', 'JOSS_STONE___02_This_Aint_Love_-_DIG_IT_New_Roots_128k.mp3'];
  const { rows, plan, issues } = await load([E('Joss Stone', 'JOSS_STONE___05_Right_To_Be_Wrong_-_DIG_IT_x_128k.mp3'),
    ...album.map(n => E('Joss Stone', 'New Roots', n))]);
  assert.deepEqual(rows.map(r => [r.albumIdx, r.fields.track, r.fields.disc, r.fields.title, r.fields.artist, r.fields.album]), [
    [-1, 5, null, 'Right To Be Wrong', 'Joss Stone', null],
    [0, 1, null, 'Love Me', 'Joss Stone', 'New Roots'],
    [0, 2, null, 'This Aint Love', 'Joss Stone', 'New Roots']]);
  const p = plan();
  assert.deepEqual(paths(p), ['Joss Stone - Right To Be Wrong.mp3', 'New Roots/01 - Love Me.mp3', 'New Roots/02 - This Aint Love.mp3']);
  assert.equal(p[0].fields.track, 5);
  assert.deepEqual(issues(), []);
});

test('single tracks: first in the table, artist from the folder, rest from tags or name, saved at the top of the ZIP', async () => {
  const { rows, plan, issues } = await load([
    E('Daft Punk', 'Daft Punk - One More Time.mp3'), E('Daft Punk', 'Aerodynamic.mp3'),
    E('Daft Punk', 'Discovery - 2001', '01 - Digital Love.mp3'), E('Daft Punk', 'Discovery - 2001', '02 - Too Long.mp3'),
  ], { 'Aerodynamic.mp3': { genre: 'House', year: '2001' } });
  const singles = rows.filter(r => r.albumIdx < 0);
  assert.deepEqual(rows.slice(0, 2).map(r => r.albumIdx), [-1, -1]);
  assert.deepEqual(singles.map(r => [r.fields.title, r.fields.artist, r.fields.album, r.fields.track, r.fields.disc]),
    [['Aerodynamic', 'Daft Punk', null, null, null], ['One More Time', 'Daft Punk', null, null, null]]);
  assert.equal(singles[0].fields.genre, 'House');
  assert.deepEqual(paths(plan()), ['Daft Punk - Aerodynamic - 2001.mp3', 'Daft Punk - One More Time.mp3',
    'Discovery - 2001/01 - Digital Love.mp3', 'Discovery - 2001/02 - Too Long.mp3']);
  assert.deepEqual(issues(), []);
  singles[0].fields.title = '';
  singles[1].fields.title = 'Same'; rows[2].fields.title = 'Same';
  const found = issues();
  assert.ok(found.some(i => i.scope === 'singles' && i.level === 'error' && /Empty title on 1 track/.test(i.message)));
  assert.ok(!found.some(i => /same folder/.test(i.message)));
});

// ---------- MusicBrainz ----------

test('per-track choice changes only MusicBrainz fields; Originale restores them', async () => {
  const { rows } = await load([E('Band - Song.mp3')]);
  const r = rows[0];
  r.mbCandidates = [{ title: 'Song (Remastered)', artist: 'Band', album: 'Best Of', year: '2010' }];
  r.fields.genre = 'Rock';
  s.applyMb(r, 0);
  assert.deepEqual([r.fields.title, r.fields.album, r.fields.year, r.fields.genre], ['Song (Remastered)', 'Best Of', '2010', 'Rock']);
  s.applyMb(r, -1);
  assert.deepEqual([r.fields.title, r.fields.album, r.fields.genre], ['Song', 'Unknown', 'Rock']);
  assert.equal(s.mbOptions(r)[1], 'MusicBrainz 1/1 · Best Of (2010)');
});

test('album-level choice: album values for all tracks, titles by disc and position', async () => {
  const { rows, albums } = await load([
    E('Art', 'Alb - Art - 2001', 'CD1', '01 - a.mp3'), E('Art', 'Alb - Art - 2001', 'CD1', '02 - b.mp3'),
    E('Art', 'Alb - Art - 2001', 'CD2', '01 - c.mp3'), E('Art', 'Alb - Art - 2001', 'CD2', '09 - extra.mp3'),
  ]);
  const album = albums[0];
  album.mbCandidates = [{ title: 'Album', artist: 'Artist', year: '2002', trackCount: 3, format: '2×CD', country: 'GB', tracks: [
    { disc: 1, position: 1, title: 'One', artist: 'Artist' }, { disc: 1, position: 2, title: 'Two', artist: 'Artist feat. X' },
    { disc: 2, position: 1, title: 'Uno', artist: 'Artist' }] }];
  rows.forEach(r => { r.fields.genre = 'Pop'; });
  s.applyAlbumMb(album, rows, 0);
  assert.deepEqual(rows.map(r => r.fields.title), ['One', 'Two', 'Uno', 'extra']);
  assert.equal(rows[1].fields.artist, 'Artist feat. X');
  assert.ok(rows.every(r => r.fields.album === 'Album' && r.fields.year === '2002' && r.fields.albumartist === 'Artist' && r.fields.genre === 'Pop'));
  assert.equal(s.releaseLabel(album.mbCandidates[0], 0), '1. Album · Artist · 2002 · 3 tracks · 2×CD · GB');
  // A row reset keeps the album's choice; "Originale" drops it.
  rows[0].fields.title = 'typo';
  s.resetRow(rows[0], album);
  assert.equal(rows[0].fields.title, 'One');
  s.applyAlbumMb(album, rows, -1);
  assert.deepEqual(rows.map(r => r.fields.album), ['Alb', 'Alb', 'Alb', 'Alb']);
  assert.equal(rows[0].fields.title, 'a');
});

test('matchTrack never borrows a title from another disc', () => {
  const rel = { tracks: [{ disc: 1, position: 1, title: 'One' }] };
  assert.equal(s.matchTrack(rel, 1, null).title, 'One');
  assert.equal(s.matchTrack(rel, 1, 2), null);
});

// ---------- consistency checks ----------

const cleanAlbum = () => [1, 2, 3].map(n => E('Art', 'Alb - Art - 2001', `0${n} - T${n}.mp3`));

test('a consistent album has no issues', async () => {
  const { issues } = await load(cleanAlbum());
  assert.deepEqual(issues(), []);
});

test('different year on one track is an error that points at that track', async () => {
  const { rows, issues } = await load(cleanAlbum());
  rows[1].fields.year = '2009';
  const [err] = errorsOf(issues());
  assert.match(err.message, /Year differs/);
  assert.deepEqual(err.cells, [{ rowId: rows[1].id, key: 'year' }]);
});

test('genre must match inside an album, except compilations', async () => {
  const { rows, issues } = await load(cleanAlbum());
  rows[0].fields.genre = 'Rock';
  assert.match(errorsOf(issues())[0].message, /Genre differs/);
  rows.forEach(r => { r.fields.albumartist = 'Various Artists'; });
  assert.deepEqual(errorsOf(issues()), []);
});

test('missing or repeated track numbers and partial discs are errors', async () => {
  const { rows, issues } = await load(cleanAlbum());
  rows[2].fields.track = null;
  assert.match(errorsOf(issues())[0].message, /Track number missing/);
  rows[2].fields.track = 2;
  assert.match(errorsOf(issues())[0].message, /Track 2 repeated/);
  rows[2].fields.track = 3;
  rows[0].fields.disc = 1;
  assert.match(errorsOf(issues())[0].message, /Disc number missing on 2 tracks/);
});

test('gaps and odd track artists are warnings; featurings are fine', async () => {
  const { rows, issues } = await load(cleanAlbum());
  rows[1].fields.track = 5;
  rows[0].fields.artist = 'Art feat. Guest';
  rows[2].fields.artist = 'Atr';
  const w = warningsOf(issues());
  assert.deepEqual(errorsOf(issues()), []);
  assert.ok(w.some(i => /Tracks 2, 4 are missing/.test(i.message)));
  const artistWarning = w.find(i => /Artist does not contain/.test(i.message));
  assert.deepEqual(artistWarning.cells, [{ rowId: rows[2].id, key: 'artist' }]);
});

test('album artist across albums and shared output folders are warnings', async () => {
  const { rows, albums, issues } = await load([
    E('Art', 'A1 - Art - 2001', '01 - x.mp3'), E('Art', 'A2 - Art - 2002', '01 - y.mp3'), E('Art', 'A3 - Art - 2003', '01 - z.mp3'),
  ]);
  const third = rows.find(r => r.albumIdx === 2);
  third.fields.albumartist = 'Art & Friend';
  third.fields.artist = 'Art & Friend';
  let w = warningsOf(issues());
  assert.equal(errorsOf(issues()).length, 0);
  assert.ok(w.some(i => /Album Artist differs between albums/.test(i.message) && i.cells[0].rowId === third.id));
  rows.filter(r => r.albumIdx === 1).forEach(r => { r.fields.album = 'A1'; r.fields.year = '2001'; });
  w = warningsOf(issues());
  assert.ok(w.some(i => /same folder "A1 - 2001"/.test(i.message)));
  assert.equal(albums.length, 3);
});

test('empty title is an error, duplicate playlist names a warning', async () => {
  const { rows, issues } = await load([E('P', 'Band - Song.mp3'), E('P', 'Band - Song (live).mp3')]);
  rows.forEach(r => { r.fields.title = 'Song'; });
  assert.match(warningsOf(issues())[0].message, /appears 2 times/);
  rows[0].fields.title = '';
  assert.match(errorsOf(issues())[0].message, /Empty title/);
});

test('every issue has a stable id, the same as long as the situation is the same', async () => {
  const { rows, issues } = await load(cleanAlbum());
  rows[1].fields.track = 5;
  const first = issues();
  assert.ok(first.length && first.every(i => typeof i.id === 'string' && i.id.length));
  rows[0].fields.genre = 'Rock';                  // unrelated change: the gap warning keeps its id
  rows[1].fields.genre = 'Rock';
  rows[2].fields.genre = 'Rock';
  assert.ok(issues().some(i => i.id === first[0].id));
});

test('undo restores fields, comments, MusicBrainz choices and dismissed warnings, one step at a time', async () => {
  const { st, rows } = await load(cleanAlbum());
  Object.assign(state, { structure: st, mode: st.mode, rows, dismissed: new Set() });
  clearHistory();
  assert.equal(canUndo(), false);
  change(() => { rows[0].fields.title = 'Edited'; rows[1].comment = 'note'; });
  change(() => { st.albums[0].mbIndex = 2; state.dismissed.add('w1'); });
  assert.equal(undo(), true);
  assert.deepEqual([st.albums[0].mbIndex, state.dismissed.has('w1'), rows[0].fields.title], [-1, false, 'Edited']);
  assert.equal(undo(), true);
  assert.deepEqual([rows[0].fields.title, rows[1].comment], ['T1', '']);
  assert.equal(undo(), false);
});
