import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../js/core.js';
import * as s from '../js/scan.js';

test('cleanWatermarks', () => {
  assert.equal(c.cleanWatermarks('Song_Name (SPOTISAVER)'), 'Song Name');
  assert.equal(c.cleanWatermarks('[Spoticatch] Discover - Artist - 2020'), 'Discover - Artist - 2020');
  assert.equal(c.cleanWatermarks('Title spotdown.org'), 'Title');
});

test('extractDiscTrack', () => {
  assert.deepEqual(c.extractDiscTrackFromFilename('1-08 - Title'), { disc: 1, track: 8, remainder: 'Title' });
  assert.deepEqual(c.extractDiscTrackFromFilename('08. Title'), { disc: null, track: 8, remainder: 'Title' });
  assert.deepEqual(c.extractDiscTrackFromFilename('08 - Title'), { disc: null, track: 8, remainder: 'Title' });
  assert.deepEqual(c.extractDiscTrackFromFilename('Title'), { disc: null, track: null, remainder: 'Title' });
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

test('detectCdSubfolder', () => {
  assert.equal(c.detectCdSubfolder('CD1'), 1);
  assert.equal(c.detectCdSubfolder('Disc 2'), 2);
  assert.equal(c.detectCdSubfolder('Disco03'), 3);
  assert.equal(c.detectCdSubfolder('Bonus'), null);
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

const E = (...path) => ({ file: { name: path.at(-1) }, path });

test('detectInput: single, playlist, artist', () => {
  assert.equal(s.detectInput([E('a.mp3')]).mode, 'single');
  assert.equal(s.detectInput([E('a.mp3'), E('b.mp3')]).mode, 'playlist');
  assert.equal(s.detectInput([E('P', 'a.mp3'), E('P', 'b.mp3'), E('P', 'cover.jpg')]).mode, 'playlist');
  assert.equal(s.detectInput([E('x.txt')]), null);
  const art = s.detectInput([E('Art', 'Alb1', '01.mp3'), E('Art', 'Alb1', '02.mp3'),
    E('Art', 'Alb2', 'CD1', '01.mp3'), E('Art', 'Alb2', 'CD2', '01.mp3')]);
  assert.equal(art.mode, 'artist');
  assert.equal(art.albums.length, 2);
  assert.equal(art.albums[0].isMultiDisc, false);
  assert.equal(art.albums[1].isMultiDisc, true);
});

test('artist rows: folder album wins, numeric sort, multi-disc', async () => {
  const entries = [];
  for (const n of [1, 2, 3, 11, 12, 21]) entries.push(E('Art', '[Spoticatch] Discover - Art - 2001', `${String(n).padStart(2, '0')} - Song ${n}.mp3`));
  entries.push(E('Art', 'Live', 'CD1', '1-01 - A.mp3'), E('Art', 'Live', 'CD2', '2-01 - B.mp3'));
  const st = s.detectInput(entries);
  const readTags = async () => ({ fields: { album: 'Old album', title: null }, comment: 'junk', picture: null });
  const rows = await s.buildArtistRows(st, readTags);
  const disc = rows.filter(r => r.albumIdx === 0);
  assert.deepEqual(disc.map(r => r.fields.track), [1, 2, 3, 11, 12, 21]);
  assert.ok(disc.every(r => r.fields.album === 'Discover' && r.fields.year === '2001' && r.fields.disc === null));
  const live = rows.filter(r => r.albumIdx === 1);
  assert.deepEqual(live.map(r => r.fields.disc), [1, 2]);
  const plan = s.planOutput('artist', rows, st.albums);
  assert.ok(plan.some(p => p.path === 'Discover - 2001/01 - Song 1.mp3'));
  assert.ok(plan.some(p => p.path.endsWith('/2-01 - B.mp3')));
});

test('MB candidates matching by position', () => {
  const cands = [{ title: 'Alb', artist: 'Art', year: '2001', tracks: [{ position: 1, title: 'One', disc: 1 }, { position: 2, title: 'Two', disc: 1 }] }];
  assert.equal(s.buildRowCandidates(cands, 2, null)[0].title, 'Two');
  assert.equal(s.buildRowCandidates(cands, 9, null)[0].title, null);
});
