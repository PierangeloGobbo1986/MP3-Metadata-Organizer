#!/usr/bin/env python3
"""
mp3_core.py
===========
Shared core logic for the Ultimate MP3 Renamer & Metadata Organizer.

This module contains every piece of low-level logic that is reused across
the three GUI modes (Single File, Playlist, Artist Folder):

  - watermark / junk-text removal from filenames and existing metadata
  - filename parsing (artist / title / year, track / disc numbers)
  - audio tag reading and writing for MP3, FLAC, OGG/Opus and M4A
  - MusicBrainz lookups (album search for Artist Folder mode,
    recording search for Playlist / Single File mode)
  - safe copy of original files (originals are never modified in place)

No tkinter imports live here on purpose, so this module can be unit
tested or reused headlessly.
"""

import os
import re
import shutil
import unicodedata

from mutagen import File as MutagenFile
from mutagen.mp3 import MP3
from mutagen.easyid3 import EasyID3
from mutagen.id3 import ID3, ID3NoHeaderError, COMM
from mutagen.flac import FLAC
from mutagen.oggvorbis import OggVorbis
from mutagen.oggopus import OggOpus
from mutagen.mp4 import MP4

try:
    import musicbrainzngs
    MUSICBRAINZ_AVAILABLE = True
except ImportError:
    MUSICBRAINZ_AVAILABLE = False


# =============================================================================
# CONSTANTS
# =============================================================================

SUPPORTED_EXTENSIONS = {'.mp3', '.flac', '.ogg', '.opus', '.m4a', '.mp4'}

# Watermark / junk patterns left behind by download tools such as
# Spoticatch, SpotiSaver, spotdown.org, etc. Applied to filenames AND to
# any pre-existing metadata fields (title, artist, album, comments).
WATERMARK_PATTERNS = [
    r'\[Spoticatch\]',
    r'\(Spoticatch\)',
    r'\[SPOTISAVER\]',
    r'\(SPOTISAVER\)',
    r'spotisaver',
    r'spotdown\.org',
    r'spotdown',
    r'\[spotify-downloader\]',
    r'soundcloud-downloader',
]

_WATERMARK_RE = re.compile('|'.join(WATERMARK_PATTERNS), re.IGNORECASE)

# Matches "1-08", "2_05" etc at the start of a filename -> disc, track
_DISC_TRACK_RE = re.compile(r'^\s*(\d{1,2})[-_](\d{1,3})\b')
# Matches a plain leading track number "08 - Title", "08. Title", "08 Title"
_TRACK_ONLY_RE = re.compile(r'^\s*(\d{1,3})\s*[-_.]?\s+')

MUSICBRAINZ_APP_NAME = "UltimateMP3Organizer"
MUSICBRAINZ_APP_VERSION = "1.0"
# Set via set_musicbrainz_contact() before performing any lookup.
_MB_CONTACT_EMAIL = None


# =============================================================================
# GENERIC TEXT / FILENAME CLEANING
# =============================================================================

def clean_watermarks(text):
    """Remove known watermark/junk patterns from a string. Returns cleaned text
    (does not strip whitespace at the edges; caller should do that)."""
    if not text:
        return text
    cleaned = _WATERMARK_RE.sub('', text)
    # collapse leftover double spaces/underscores caused by removal
    cleaned = cleaned.replace('_', ' ')
    cleaned = re.sub(r'\s{2,}', ' ', cleaned)
    cleaned = re.sub(r'\s*-\s*-\s*', ' - ', cleaned)
    return cleaned.strip(' -_')


def sanitize_filename(name):
    """Make a string safe to use as a filename component on macOS/Windows."""
    name = unicodedata.normalize('NFC', name)
    name = re.sub(r'[\\/:*?"<>|]', '', name)
    name = re.sub(r'\s{2,}', ' ', name)
    return name.strip(' .')


def split_fields(name, sep=' - '):
    """Split a filename (without extension) on ' - ' into trimmed parts."""
    return [p.strip() for p in name.split(sep)]


# =============================================================================
# FILENAME PARSING
# =============================================================================

def extract_disc_track_from_filename(stem):
    """
    Try to detect disc/track numbers encoded at the start of a filename stem.

    Returns a dict: {'disc': int|None, 'track': int|None, 'remainder': str}
    where 'remainder' is the stem with the leading number(s) stripped.

    Recognizes:
        "1-08 - Title"   -> disc=1, track=8
        "2_05 Title"     -> disc=2, track=5
        "08 - Title"     -> disc=None, track=8
        "08. Title"      -> disc=None, track=8
        "Title"          -> disc=None, track=None
    """
    stem = stem.strip()

    m = _DISC_TRACK_RE.match(stem)
    if m:
        disc, track = int(m.group(1)), int(m.group(2))
        remainder = stem[m.end():].strip(' -_.')
        return {'disc': disc, 'track': track, 'remainder': remainder}

    m = _TRACK_ONLY_RE.match(stem)
    if m:
        track = int(m.group(1))
        remainder = stem[m.end():].strip(' -_.')
        return {'disc': None, 'track': track, 'remainder': remainder}

    return {'disc': None, 'track': None, 'remainder': stem}


def parse_artist_title_year(stem):
    """
    Parse a "Artist - Title - Year" style filename stem (used by Single File
    and Playlist modes as a best-effort guess). Any missing piece is None.
    Tolerates 2 or 3 dash-separated fields.
    """
    stem = clean_watermarks(stem)
    parts = split_fields(stem)
    result = {'artist': None, 'title': None, 'year': None}

    if len(parts) >= 3:
        result['artist'] = parts[0] or None
        result['title'] = parts[1] or None
        year_candidate = parts[2]
        if re.fullmatch(r'\d{4}', year_candidate):
            result['year'] = year_candidate
        else:
            # not actually a year; treat as part of title
            result['title'] = ' - '.join(parts[1:])
    elif len(parts) == 2:
        result['artist'] = parts[0] or None
        result['title'] = parts[1] or None
    elif len(parts) == 1:
        result['title'] = parts[0] or None

    return result


def parse_spoticatch_album_folder(folder_name):
    """
    Parse "[Spoticatch] Album Title - Artist - Year" folder names.
    Returns dict {'album': ..., 'artist': ..., 'year': ...}, any of which
    may be None if not found.
    """
    name = clean_watermarks(folder_name)
    parts = split_fields(name)
    result = {'album': None, 'artist': None, 'year': None}

    if len(parts) >= 3 and re.fullmatch(r'\d{4}', parts[-1]):
        result['year'] = parts[-1]
        result['artist'] = parts[-2]
        result['album'] = ' - '.join(parts[:-2])
    elif len(parts) == 2 and re.fullmatch(r'\d{4}', parts[-1]):
        # "Album Title - Year" with no artist in the folder name.
        result['album'] = parts[0]
        result['year'] = parts[1]
    elif len(parts) == 2:
        result['album'] = parts[0]
        result['artist'] = parts[1]
    elif len(parts) == 1:
        result['album'] = parts[0]

    return result


CD_SUBFOLDER_RE = re.compile(r'^(?:cd|disc|disco)\s*0*(\d{1,2})$', re.IGNORECASE)


def detect_cd_subfolder(folder_name):
    """Return disc number if folder_name looks like a CD/Disc subfolder, else None."""
    m = CD_SUBFOLDER_RE.match(folder_name.strip())
    return int(m.group(1)) if m else None


# =============================================================================
# TAG READ / WRITE (multi-format)
# =============================================================================

# Canonical field set used throughout the app.
FIELD_KEYS = ['title', 'artist', 'albumartist', 'album', 'track', 'disc', 'genre', 'year']


def _read_mp3(filepath):
    try:
        audio = EasyID3(filepath)
    except ID3NoHeaderError:
        return {k: None for k in FIELD_KEYS}, []
    data = {
        'title': audio.get('title', [None])[0],
        'artist': audio.get('artist', [None])[0],
        'albumartist': audio.get('albumartist', [None])[0],
        'album': audio.get('album', [None])[0],
        'track': audio.get('tracknumber', [None])[0],
        'disc': audio.get('discnumber', [None])[0],
        'genre': audio.get('genre', [None])[0],
        'year': audio.get('date', [None])[0],
    }
    comments = []
    try:
        id3 = ID3(filepath)
        for frame in id3.getall('COMM'):
            text = ' '.join(frame.text) if hasattr(frame, 'text') else str(frame)
            if text:
                comments.append(text)
    except Exception:
        pass
    return data, comments


def _read_vorbis_like(audio):
    """FLAC / OggVorbis / OggOpus share a similar tag dict interface."""
    def first(key):
        val = audio.get(key)
        return val[0] if val else None

    data = {
        'title': first('title'),
        'artist': first('artist'),
        'albumartist': first('albumartist'),
        'album': first('album'),
        'track': first('tracknumber'),
        'disc': first('discnumber'),
        'genre': first('genre'),
        'year': first('date') or first('year'),
    }
    comments = audio.get('comment', []) or []
    return data, list(comments)


def _read_m4a(audio):
    def first(key):
        val = audio.tags.get(key) if audio.tags else None
        if not val:
            return None
        v = val[0]
        if isinstance(v, tuple):  # e.g. trkn = (track, total)
            return str(v[0])
        return str(v)

    data = {
        'title': first('\xa9nam'),
        'artist': first('\xa9ART'),
        'albumartist': first('aART'),
        'album': first('\xa9alb'),
        'track': first('trkn'),
        'disc': first('disk'),
        'genre': first('\xa9gen'),
        'year': first('\xa9day'),
    }
    comments = []
    if audio.tags and '\xa9cmt' in audio.tags:
        comments = [str(c) for c in audio.tags['\xa9cmt']]
    return data, comments


def read_metadata(filepath):
    """
    Read metadata from any supported audio file.
    Returns (metadata_dict, comments_list).
    metadata_dict always has all FIELD_KEYS, missing values are None.
    """
    ext = os.path.splitext(filepath)[1].lower()
    try:
        if ext == '.mp3':
            return _read_mp3(filepath)
        elif ext == '.flac':
            return _read_vorbis_like(FLAC(filepath))
        elif ext == '.ogg':
            return _read_vorbis_like(OggVorbis(filepath))
        elif ext == '.opus':
            return _read_vorbis_like(OggOpus(filepath))
        elif ext in ('.m4a', '.mp4'):
            return _read_m4a(MP4(filepath))
    except Exception as e:
        print(f"  [WARN] Could not read tags from {os.path.basename(filepath)}: {e}")

    return {k: None for k in FIELD_KEYS}, []


def _write_mp3(filepath, fields):
    try:
        audio = EasyID3(filepath)
    except ID3NoHeaderError:
        audio = EasyID3()
        audio.save(filepath)
        audio = EasyID3(filepath)

    mapping = {
        'title': 'title', 'artist': 'artist', 'albumartist': 'albumartist',
        'album': 'album', 'track': 'tracknumber', 'disc': 'discnumber',
        'genre': 'genre', 'year': 'date',
    }
    for key, tag in mapping.items():
        value = fields.get(key)
        if value:
            audio[tag] = str(value)
        elif tag in audio:
            del audio[tag]
    audio.save()


def _write_vorbis_like(filepath, fields, cls):
    audio = cls(filepath)
    mapping = {
        'title': 'title', 'artist': 'artist', 'albumartist': 'albumartist',
        'album': 'album', 'track': 'tracknumber', 'disc': 'discnumber',
        'genre': 'genre', 'year': 'date',
    }
    for key, tag in mapping.items():
        value = fields.get(key)
        if value:
            audio[tag] = str(value)
        elif tag in audio:
            del audio[tag]
    audio.save()


def _write_m4a(filepath, fields):
    audio = MP4(filepath)
    if audio.tags is None:
        audio.add_tags()
    simple_map = {
        'title': '\xa9nam', 'artist': '\xa9ART', 'albumartist': 'aART',
        'album': '\xa9alb', 'genre': '\xa9gen', 'year': '\xa9day',
    }
    for key, tag in simple_map.items():
        value = fields.get(key)
        if value:
            audio.tags[tag] = [str(value)]
        elif tag in audio.tags:
            del audio.tags[tag]

    track = fields.get('track')
    if track:
        try:
            audio.tags['trkn'] = [(int(track), 0)]
        except (ValueError, TypeError):
            pass
    disc = fields.get('disc')
    if disc:
        try:
            audio.tags['disk'] = [(int(disc), 0)]
        except (ValueError, TypeError):
            pass

    audio.save()


def write_metadata(filepath, fields):
    """Write the given canonical fields dict to filepath. Missing/empty
    values clear the corresponding tag rather than leaving stale data."""
    ext = os.path.splitext(filepath)[1].lower()
    if ext == '.mp3':
        _write_mp3(filepath, fields)
    elif ext == '.flac':
        _write_vorbis_like(filepath, fields, FLAC)
    elif ext == '.ogg':
        _write_vorbis_like(filepath, fields, OggVorbis)
    elif ext == '.opus':
        _write_vorbis_like(filepath, fields, OggOpus)
    elif ext in ('.m4a', '.mp4'):
        _write_m4a(filepath, fields)
    else:
        raise ValueError(f"Unsupported file extension: {ext}")


def write_comment(filepath, comment_text):
    """Write a single comment string to the file, replacing any existing
    comment frames/fields. Pass an empty string or None to clear it."""
    ext = os.path.splitext(filepath)[1].lower()
    try:
        if ext == '.mp3':
            try:
                id3 = ID3(filepath)
            except ID3NoHeaderError:
                id3 = ID3()
            id3.delall('COMM')
            if comment_text:
                id3.add(COMM(encoding=3, lang='eng', desc='', text=[comment_text]))
            id3.save(filepath)
        elif ext == '.flac':
            audio = FLAC(filepath)
            if comment_text:
                audio['comment'] = [comment_text]
            elif 'comment' in audio:
                del audio['comment']
            audio.save()
        elif ext in ('.ogg', '.opus'):
            cls = OggVorbis if ext == '.ogg' else OggOpus
            audio = cls(filepath)
            if comment_text:
                audio['comment'] = [comment_text]
            elif 'comment' in audio:
                del audio['comment']
            audio.save()
        elif ext in ('.m4a', '.mp4'):
            audio = MP4(filepath)
            if audio.tags is None:
                audio.add_tags()
            if comment_text:
                audio.tags['\xa9cmt'] = [comment_text]
            elif '\xa9cmt' in audio.tags:
                del audio.tags['\xa9cmt']
            audio.save()
    except Exception as e:
        print(f"  [WARN] Could not write comment on {os.path.basename(filepath)}: {e}")


def clear_comments(filepath):
    """Remove embedded comment fields (e.g. left by download tools)."""
    ext = os.path.splitext(filepath)[1].lower()
    try:
        if ext == '.mp3':
            try:
                id3 = ID3(filepath)
                id3.delall('COMM')
                id3.save(filepath)
            except ID3NoHeaderError:
                pass
        elif ext == '.flac':
            audio = FLAC(filepath)
            if 'comment' in audio:
                del audio['comment']
                audio.save()
        elif ext in ('.ogg', '.opus'):
            cls = OggVorbis if ext == '.ogg' else OggOpus
            audio = cls(filepath)
            if 'comment' in audio:
                del audio['comment']
                audio.save()
        elif ext in ('.m4a', '.mp4'):
            audio = MP4(filepath)
            if audio.tags and '\xa9cmt' in audio.tags:
                del audio.tags['\xa9cmt']
                audio.save()
    except Exception as e:
        print(f"  [WARN] Could not clear comments on {os.path.basename(filepath)}: {e}")


# =============================================================================
# MUSICBRAINZ LOOKUPS
# =============================================================================

def set_musicbrainz_contact(email):
    """Configure the MusicBrainz user-agent. Call once at app startup."""
    global _MB_CONTACT_EMAIL
    _MB_CONTACT_EMAIL = email
    if MUSICBRAINZ_AVAILABLE:
        musicbrainzngs.set_useragent(
            MUSICBRAINZ_APP_NAME, MUSICBRAINZ_APP_VERSION,
            contact=email or "unknown@example.com",
        )


def search_album_candidates(album_name, artist_name=None, limit=5):
    """
    Search MusicBrainz for release candidates matching an album (+ optional
    artist). Returns a list of candidate dicts:
        {'id', 'title', 'artist', 'year', 'tracks': [{'position','title','disc'}]}
    Empty list on failure or no results.
    """
    if not MUSICBRAINZ_AVAILABLE:
        return []
    try:
        query = {'release': album_name}
        if artist_name:
            query['artist'] = artist_name
        result = musicbrainzngs.search_releases(limit=limit, **query)
    except Exception as e:
        print(f"  [WARN] MusicBrainz album search failed: {e}")
        return []

    candidates = []
    for release in result.get('release-list', []):
        rel_id = release.get('id')
        title = release.get('title', album_name)
        artist = release.get('artist-credit-phrase', artist_name or '')
        year = (release.get('date') or '')[:4]

        tracks = []
        try:
            detail = musicbrainzngs.get_release_by_id(
                rel_id, includes=['recordings'])
            media = detail.get('release', {}).get('medium-list', [])
            for medium in media:
                disc_num = medium.get('position', 1)
                for track in medium.get('track-list', []):
                    recording = track.get('recording', {})
                    track_title = recording.get('title', track.get('title', ''))
                    tracks.append({
                        'position': track.get('position'),
                        'title': track_title,
                        'disc': disc_num,
                    })
        except Exception as e:
            print(f"  [WARN] Could not fetch track list for release {rel_id}: {e}")

        candidates.append({
            'id': rel_id, 'title': title, 'artist': artist,
            'year': year, 'tracks': tracks,
        })

    return candidates


def search_recording_candidates(title, artist=None, limit=5):
    """
    Search MusicBrainz for a single recording (used by Playlist / Single
    File modes, where there is no album context).
    Returns a list of candidate dicts:
        {'title', 'artist', 'album', 'year'}
    """
    if not MUSICBRAINZ_AVAILABLE or not title:
        return []
    try:
        query = {'recording': title}
        if artist:
            query['artist'] = artist
        result = musicbrainzngs.search_recordings(limit=limit, **query)
    except Exception as e:
        print(f"  [WARN] MusicBrainz recording search failed: {e}")
        return []

    candidates = []
    for rec in result.get('recording-list', []):
        rec_title = rec.get('title', title)
        rec_artist = rec.get('artist-credit-phrase', artist or '')
        release_list = rec.get('release-list', [])
        album = release_list[0].get('title') if release_list else None
        year = (release_list[0].get('date', '') if release_list else '')[:4]
        candidates.append({
            'title': rec_title, 'artist': rec_artist,
            'album': album, 'year': year,
        })

    return candidates


# =============================================================================
# FILE OPERATIONS
# =============================================================================

def safe_copy(src, dst):
    """Copy src to dst, preserving metadata timestamps, never touching src.
    Creates parent directories as needed. Raises on failure."""
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copy2(src, dst)


def list_audio_files(folder, recursive=True):
    """Return a sorted list of supported audio file paths under folder."""
    results = []
    if recursive:
        for root, _dirs, files in os.walk(folder):
            for f in files:
                if os.path.splitext(f)[1].lower() in SUPPORTED_EXTENSIONS:
                    results.append(os.path.join(root, f))
    else:
        for f in os.listdir(folder):
            full = os.path.join(folder, f)
            if os.path.isfile(full) and os.path.splitext(f)[1].lower() in SUPPORTED_EXTENSIONS:
                results.append(full)
    return sorted(results)


def detect_input_type(path):
    """
    Decide which mode applies to a given dropped/selected path.
    Returns one of: 'single', 'playlist', 'artist', or None if unusable.

    Rule:
      - a single audio file              -> 'single'
      - a folder containing audio files
        directly inside it               -> 'playlist'
      - a folder whose audio files live
        in subfolders (one level down)   -> 'artist'
      - an empty/unreadable folder       -> None
    """
    if os.path.isfile(path):
        ext = os.path.splitext(path)[1].lower()
        return 'single' if ext in SUPPORTED_EXTENSIONS else None

    if not os.path.isdir(path):
        return None

    direct_audio = list_audio_files(path, recursive=False)
    if direct_audio:
        return 'playlist'

    try:
        subentries = os.listdir(path)
    except OSError:
        return None

    for entry in subentries:
        sub_path = os.path.join(path, entry)
        if os.path.isdir(sub_path) and list_audio_files(sub_path, recursive=True):
            return 'artist'

    return None


def build_track_filename(track_field, disc_field, title, is_multi_disc, ext):
    """
    Build the final output filename for a track inside an Artist Folder album.
        single disc:  "01 - Title.ext"
        multi disc:   "1-01 - Title.ext"
        no track num: "Title.ext"
    """
    title_clean = sanitize_filename(clean_watermarks(title or 'Unknown Title'))
    try:
        track_int = int(track_field) if track_field else None
    except (ValueError, TypeError):
        track_int = None
    try:
        disc_int = int(disc_field) if disc_field else None
    except (ValueError, TypeError):
        disc_int = None

    if track_int is not None:
        track_str = f"{track_int:02d}"
        if is_multi_disc and disc_int is not None:
            prefix = f"{disc_int}-{track_str}"
        else:
            prefix = track_str
        return f"{prefix} - {title_clean}{ext}"
    return f"{title_clean}{ext}"


def build_single_filename(artist, title, year, ext):
    """Build output filename for Playlist / Single File modes:
    "Artist - Title - Year.ext" (omits empty fields gracefully)."""
    parts = [p for p in [artist, title, year] if p]
    clean_parts = [sanitize_filename(clean_watermarks(p)) for p in parts]
    name = ' - '.join(clean_parts) if clean_parts else 'Unknown'
    return f"{name}{ext}"
