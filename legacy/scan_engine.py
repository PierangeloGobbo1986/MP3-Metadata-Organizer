#!/usr/bin/env python3
"""
scan_engine.py
================
Bridges mp3_core.py (low-level IO/parsing/MusicBrainz) and track_table.py
(the editable table widget) for all three input shapes: a single file, a
playlist folder (loose tracks), or an artist folder (albums, optionally
multi-disc). The GUI calls `load_input(path)` and gets back a ScanResult
with everything the table needs, regardless of which shape was detected.

No tkinter imports here either, so this stays unit-testable.
"""

import os
import mp3_core as core
from track_row import TrackRow


class AlbumInfo:
    """One album folder discovered under an artist folder."""

    def __init__(self, folder_path, folder_name):
        self.folder_path = folder_path
        self.folder_name = folder_name
        self.files = []
        self.disc_map = {}
        self.is_multi_disc = False
        self.mb_candidates = []


class ScanResult:
    """Everything the GUI needs after loading an input path."""

    def __init__(self, mode, rows, albums=None, row_album_index=None, source_path=None):
        self.mode = mode  # 'single' | 'playlist' | 'artist'
        self.rows = rows  # list[TrackRow]
        self.albums = albums or []  # list[AlbumInfo], only for 'artist'
        self.row_album_index = row_album_index or []  # parallel to rows, only for 'artist'
        self.source_path = source_path


def _clean_common_fields(fields):
    for key in ('title', 'artist', 'album', 'albumartist'):
        if fields.get(key):
            fields[key] = core.clean_watermarks(fields[key])
    return fields


def _build_single_or_playlist_row(filepath, artist_fallback=None):
    fields, comments = core.read_metadata(filepath)
    stem = os.path.splitext(os.path.basename(filepath))[0]
    cleaned_stem = core.clean_watermarks(stem)
    guess = core.parse_artist_title_year(cleaned_stem)

    if not fields.get('title'):
        fields['title'] = guess['title'] or cleaned_stem
    if not fields.get('artist'):
        fields['artist'] = guess['artist'] or artist_fallback
    if not fields.get('year'):
        fields['year'] = guess['year']
    if not fields.get('albumartist'):
        fields['albumartist'] = fields.get('artist')
    if not fields.get('album'):
        fields['album'] = 'Unknown'

    _clean_common_fields(fields)
    fields['track'] = None
    fields['disc'] = None

    comment_text = comments[0] if comments else ""
    row = TrackRow(filepath, fields, original_comment=comment_text)
    row.mb_candidates = core.search_recording_candidates(
        title=fields.get('title'), artist=fields.get('artist'), limit=5
    )
    return row


def load_single_file(filepath):
    row = _build_single_or_playlist_row(filepath)
    return ScanResult(mode='single', rows=[row], source_path=filepath)


def load_playlist(folder):
    files = core.list_audio_files(folder, recursive=False)
    rows = [_build_single_or_playlist_row(f) for f in sorted(files)]
    return ScanResult(mode='playlist', rows=rows, source_path=folder)


def _scan_albums(artist_folder):
    albums = []
    try:
        entries = sorted(os.listdir(artist_folder))
    except OSError:
        return albums

    for entry in entries:
        album_path = os.path.join(artist_folder, entry)
        if not os.path.isdir(album_path):
            continue

        album = AlbumInfo(album_path, entry)
        try:
            sub_entries = sorted(os.listdir(album_path))
        except OSError:
            continue

        cd_subfolders = []
        for sub in sub_entries:
            sub_path = os.path.join(album_path, sub)
            if os.path.isdir(sub_path):
                disc_num = core.detect_cd_subfolder(sub)
                if disc_num is not None:
                    cd_subfolders.append((sub_path, disc_num))

        if cd_subfolders:
            for cd_path, disc_num in cd_subfolders:
                for f in core.list_audio_files(cd_path, recursive=False):
                    album.files.append(f)
                    album.disc_map[f] = disc_num
            album.is_multi_disc = len({d for _, d in cd_subfolders}) >= 2
        else:
            files = core.list_audio_files(album_path, recursive=False)
            discs_found = set()
            for f in files:
                stem = os.path.splitext(os.path.basename(f))[0]
                parsed = core.extract_disc_track_from_filename(core.clean_watermarks(stem))
                if parsed['disc'] is not None:
                    album.disc_map[f] = parsed['disc']
                    discs_found.add(parsed['disc'])
                else:
                    album.disc_map[f] = None
                album.files.append(f)
            album.is_multi_disc = len(discs_found) >= 2

        if album.files:
            albums.append(album)

    return albums


def _build_row_candidates(album_candidates, track_num, disc_num):
    """For a given track position, build a list of candidate field-dicts,
    one per album-level MusicBrainz release, using the matching track title."""
    results = []
    track_num_str = str(track_num) if track_num is not None else None
    for candidate in album_candidates:
        track_title = None
        for t in candidate.get('tracks', []):
            t_pos = str(t.get('position')) if t.get('position') is not None else None
            same_disc = (disc_num is None) or (t.get('disc') == disc_num) or \
                        (t.get('disc') in (None, 1) and disc_num in (None, 1))
            if t_pos == track_num_str and same_disc:
                track_title = t.get('title')
                break
        if track_title is None and track_num_str is not None:
            for t in candidate.get('tracks', []):
                t_pos = str(t.get('position')) if t.get('position') is not None else None
                if t_pos == track_num_str:
                    track_title = t.get('title')
                    break
        results.append({
            'title': track_title,
            'artist': candidate.get('artist'),
            'album': candidate.get('title'),
            'year': candidate.get('year'),
        })
    return results


def load_artist_folder(artist_folder):
    albums = _scan_albums(artist_folder)
    rows = []
    row_album_index = []

    for album_idx, album in enumerate(albums):
        folder_guess = core.parse_spoticatch_album_folder(album.folder_name)
        album_title_guess = folder_guess['album'] or album.folder_name
        artist_guess = folder_guess['artist'] or os.path.basename(artist_folder.rstrip('/\\'))
        year_guess = folder_guess['year']

        mb_candidates = core.search_album_candidates(
            album_name=album_title_guess, artist_name=artist_guess, limit=5
        )
        album.mb_candidates = mb_candidates

        album_rows = []
        for f in sorted(album.files):
            fields, comments = core.read_metadata(f)
            stem = os.path.splitext(os.path.basename(f))[0]
            cleaned_stem = core.clean_watermarks(stem)
            parsed = core.extract_disc_track_from_filename(cleaned_stem)

            if not fields.get('title'):
                fields['title'] = parsed['remainder'] or cleaned_stem
            fields['title'] = core.clean_watermarks(fields['title'])

            if not fields.get('artist'):
                fields['artist'] = artist_guess
            # The album folder name is the authoritative source here: it's
            # the structure the user has organized, while pre-existing
            # album tags in the files are often inconsistent or stale
            # (e.g. missing disc info, slightly different wording per
            # track). So the folder-derived guess always wins when one
            # was actually parsed from the folder name.
            if album_title_guess:
                fields['album'] = album_title_guess
            elif not fields.get('album'):
                fields['album'] = album.folder_name
            if not fields.get('albumartist'):
                fields['albumartist'] = fields.get('artist')
            if not fields.get('year'):
                fields['year'] = year_guess
            if not fields.get('track'):
                fields['track'] = parsed['track']

            disc_from_scan = album.disc_map.get(f)
            if album.is_multi_disc:
                fields['disc'] = disc_from_scan or fields.get('disc') or 1
            else:
                fields['disc'] = None

            _clean_common_fields(fields)

            comment_text = comments[0] if comments else ""
            row = TrackRow(f, fields, original_comment=comment_text, extra_columns=['track', 'disc'])
            row.mb_candidates = _build_row_candidates(mb_candidates, fields.get('track'), disc_from_scan)

            album_rows.append(row)

        # Sort by actual (disc, track) as numbers, not by filename text, so
        # "2" sorts before "11" instead of after it. Rows with no track
        # number go last, in their original file order.
        def _sort_key(row):
            disc = row.fields.get('disc')
            track = row.fields.get('track')
            try:
                disc_n = int(disc) if disc is not None else 0
            except (ValueError, TypeError):
                disc_n = 0
            try:
                track_n = int(track) if track is not None else float('inf')
            except (ValueError, TypeError):
                track_n = float('inf')
            return (disc_n, track_n)

        album_rows.sort(key=_sort_key)

        for row in album_rows:
            rows.append(row)
            row_album_index.append(album_idx)

    return ScanResult(mode='artist', rows=rows, albums=albums,
                       row_album_index=row_album_index, source_path=artist_folder)


def load_input(path):
    """Top-level entry point: detect the input shape and load accordingly.
    Returns a ScanResult, or None if the path is unusable / empty."""
    kind = core.detect_input_type(path)
    if kind == 'single':
        return load_single_file(path)
    elif kind == 'playlist':
        return load_playlist(path)
    elif kind == 'artist':
        return load_artist_folder(path)
    return None
