# MP3 Metadata Organizer

Web app to clean up, rename and re-tag MP3, FLAC, M4A, Ogg and Opus files (downloads from Spoticatch, SpotiSaver, spotdown and similar), with optional help from MusicBrainz. It runs entirely in the browser: files are not uploaded anywhere, and only the MusicBrainz searches leave the computer. The original files are never modified: you get copies in a ZIP.

**User guide:** [guide.html](guide.html), also opened by the **📖 Guide** button at the top right of the app. It explains every function step by step.

The app started as a JavaScript port of a Python desktop app, kept in `legacy/` for reference only and no longer maintained.

## Use

1. Open the page published with GitHub Pages, or `index.html` from a local web server (see *Development*).
2. On the start page, drop a file, a playlist folder or an artist folder, or use **Choose files** / **Choose folder**. Files are loaded only from the start page.
3. Fix the table. If needed, choose a **MusicBrainz** source: one release per album in artist mode, one candidate per track in playlists.
4. Fix the red cells, check the orange ones, then press **Download ZIP**.
5. Press **⌂ Home** to go back to the start page and drop the next folder. If some changes have not been saved to a ZIP, Home asks first.

Modes, recognised automatically:

| Input | Mode | Output file name |
|---|---|---|
| one file | single file | `Artist - Title - Year.mp3` |
| folder with the tracks directly inside, and no subfolders with tracks | playlist | `Artist - Title - Year.mp3` |
| folder of album folders | artist | `Album - Year/NN - Title.mp3` (`D-NN - Title` when multi-disc) |
| album folder holding only disc subfolders (`Disc 1`, `CD2`); loose files next to them belong to the album | artist, one album | as above |
| folder of album folders plus loose tracks next to them | artist, with single tracks | albums as above; single tracks `Artist - Title - Year.mp3` at the top of the ZIP |

## Features

### Reading the files

- Watermarks (`[Spoticatch]`, `(SPOTISAVER)`, `spotdown.org`, underscores) are removed in every mode.
- The album folder name wins over the album tag of the files; the artist comes from the tags or from the artist folder.
- Track number and title come from the tags, or from the file name when the tags lack them: `01 - Title`, `2-05 - Title` (disc 2, track 5), `Artist - 01 - Title`, and names saved by some downloaders, `ARTIST – 01 Title - anything (128k)` and `ARTIST___01_Title_-_anything_128k` (the title is the text between the number and the next ` - `; the rest is dropped). For loose tracks (single tracks, playlists) a number counts only with a leading zero (`01 Title`), a disc (`2-05 Title`) or a separator after it (`1 - Title`, `5. Title`): in names such as `7 Years`, `3 Doors Down - Kryptonite` or `GREEN DAY – 21 Guns - …` it stays in the title.
- Disc number (artist mode), in this order: a disc subfolder of the album (`Disc 1`, `Disco 2`, `CD2`, `Disk 1`, `CD1 - Bonus`), the file name (`2-05 - Title`), the tags (`1/2`). An album is multi-disc when it has two different discs, or when its tags say 2 discs or more. All discs are saved in the album folder (`1-05 - Title`, `2-01 - Title`); the disc tag holds the disc number only. A disc typed in the table is always saved.
- Tracks sorted numerically (2 before 11).
- **Single tracks** (artist mode): loose files directly in the artist folder, next to the album folders. Artist from the tags or the artist folder name; title and track number from the tags or the file name; album, genre and year from the tags when present, otherwise left empty to fill in. No disc number, no MusicBrainz search.

### Editing

- **Sections and colours**: in artist mode the single tracks come first, under **♪ Single tracks**, then the albums; a thick line separates the sections. Single tracks (and playlist tracks) are green, album tracks light blue, with a lighter and a darker shade alternating from one single track, or one album, to the next. Selected rows turn lavender.
- **Selection**: click a row number for one track, Shift+click for a range, Cmd+click (Ctrl+click on Windows) to add or remove a track, click an album name for all its tracks (**♪ Single tracks** for all single tracks), Cmd+A outside the cells for all tracks.
- **Multi-row edit**: a value typed in a selected row goes to every selected track (disc numbers skip the single tracks).
- **⇩ selected** (headers of Album Artist, Album, Genre, Year): copies the value of the active row (bold number) into the selected tracks only.
- **Undo**: Cmd+Z (Ctrl+Z) or **↶ Undo**, one step at a time: edits, ⇩ selected, MusicBrainz choices, Reset, Reset all, Resolved. While still typing in a cell, Cmd+Z first undoes the typing.
- **Reset** per row (in artist mode the album's MusicBrainz release is kept) and **Reset all**.
- **Resizable columns**: drag the right edge of a header; the other columns move right without shrinking. Double-click the edge for the initial width. Widths are remembered by the browser.

### MusicBrainz

Automatic searches in the background, one request per second. Artist mode: one release per album, chosen in the album header; it sets album, year and album artist on every track, and title and artist of each track matched by disc and track number. Playlists: the **Source (MB)** menu works per track. Only the fields provided by MusicBrainz change.

### Consistency checks

Always on; the indicator in the toolbar opens the list, and clicking an item selects the tracks involved.

- **Problems** (red, they block saving), within each album in artist mode: Album, Year, Album Artist or Genre differing between tracks; a missing or repeated track number on the same disc; a disc number on some tracks only; an empty title (single and playlist tracks too).
- **Warnings** (orange, they do not block): Album Artist differing between albums, Artist not containing the Album Artist (featurings are fine), two albums saved into the same folder, gaps in the track numbering, the same file name twice among playlist tracks or single tracks. Each warning has a **Resolved** button (Cmd+Z brings it back; the warning returns if the situation changes).
- Compilations (Album Artist "Various Artists"): genre and artist are not checked.

### Saving

**Download ZIP** builds a ZIP with the renamed, re-tagged copies, already in album folders, and downloads it. Single tracks go at the top of the ZIP, next to the album folders, as in the folder loaded; their track number, like that of playlist tracks, goes in the tag only. With **Clear embedded comments** on, the files' comments are removed (after confirmation). The ZIP is built in memory: for very large libraries (over 1–2 GB) work one artist at a time.

## Formats and limits

- **MP3**: read and written directly (ID3v2.3). Kept: title, artist, album artist, album, track, disc, genre, year, the first comment and the cover. Other frames (lyrics, play counts…) are not carried over.
- **FLAC, M4A, Ogg, Opus**: read and written with ffmpeg compiled for the browser (WebAssembly), about 30 MB, downloaded the first time it is needed. The audio is copied, never re-encoded; tags not shown in the table (ReplayGain, cover…) are kept. Track totals ("3/12") become "3". Every file goes through the browser's memory, so very large files can be slow.
- MusicBrainz: the browser cannot send a custom `User-Agent`, and requests are limited to one per second, so large artist folders take a while.

## Version

The version number is shown next to the app name (set in `js/version.js`). If it does not match the latest version below, the browser is using old files: reload with Cmd+Shift+R (Ctrl+Shift+R on Windows).

| Version | Date | Changes |
|---|---|---|
| 1.13.0 | 21/12/2026 | File names like `ARTIST – 01 Title - anything (128k)` (en dash) and `Artist - 01 - Title`: track number and title from the name |
| 1.12.0 | 21/12/2026 | Track number and title from the file name also for single tracks and playlist tracks (Track column in every mode, number written in the tag); names starting with a number (`7 Years`) stay whole |
| 1.11.0 | 21/12/2026 | Artist folders with loose tracks next to the albums: single tracks first in the table and at the top of the ZIP; green and light-blue rows with alternating shades, thick lines between sections |
| 1.10.0 | 21/12/2026 | App, messages and README in English; user guide (guide.html) with a Guide button on both pages; files loaded only from the start page |
| 1.9.0 | 21/12/2026 | Home button instead of the two file-picker buttons, with confirmation when changes are not saved |
| 1.8.0 | 21/12/2026 | ⇩ only on the selected tracks; album and select-all selection; Undo (Cmd+Z); Resolved on warnings; Save to folder removed; code split into modules |
| 1.7.0 | 21/12/2026 | Resizable columns |
| 1.6.0 | 21/12/2026 | Version number next to the app name |
| 1.5.0 | 21/12/2026 | File names like `ARTIST___01_Title_-_anything_128k` |
| 1.4.0 | 21/12/2026 | Disc tag with the disc number only, no total |
| 1.3.0 | 21/12/2026 | Discs from subfolders, file names and tags; consistency checks with dialog; MusicBrainz per album |
| 1.2.0 | 21/12/2026 | App icon |
| 1.1.0 | 21/12/2026 | FLAC, M4A, Ogg, Opus; new look |
| 1.0.0 | 21/12/2026 | First web version (MP3) |

## Development

```
python3 -m http.server 8000     # then open http://localhost:8000
node --test tests/core.test.mjs # logic tests (Node 20 or later)
python3 tests/e2e.py            # MP3: full run in Chrome (playwright, mutagen)
python3 tests/e2e_formats.py    # FLAC, M4A, Ogg, Opus (also needs ffmpeg)
```

No build step: the app is static files. With every published change, update `js/version.js`, the *Version* table above, this README and the guide (`guide.html`).

### Structure

| File | Role |
|---|---|
| `index.html`, `css/style.css` | Page and style |
| `guide.html`, `css/guide.css` | User guide |
| `js/app.js` | Start-up: loading files, Home, MusicBrainz searches, buttons, keyboard, drag and drop |
| `js/state.js` | Shared state of the page and small helpers |
| `js/table.js` | Table: drawing, selection, editing, ⇩ selected, column widths, highlights |
| `js/issues.js` | Consistency checks on screen: indicator, dialog, Resolved, confirmation before saving |
| `js/history.js` | Undo: every change goes through here and can be undone |
| `js/save.js` | Building and downloading the ZIP |
| `js/scan.js` | Logic: modes, rows, discs, MusicBrainz choices, output names and folders |
| `js/validate.js` | Logic: consistency rules |
| `js/core.js` | Logic: name cleaning; reading track, disc, title and folder names |
| `js/tags.js`, `js/ffmpeg.js` | Reading and writing tags (MP3; FLAC, M4A, Ogg, Opus) |
| `js/musicbrainz.js` | MusicBrainz searches, one per second |
| `js/input.js` | Files and folders from pickers and drag and drop |
| `js/version.js` | Version number |

The logic modules (`core.js`, `scan.js`, `validate.js`, `history.js`) do not use the browser and are covered by the Node tests. The libraries in `vendor/` are `browser-id3-writer`, `jsmediatags`, `JSZip` and `ffmpeg.wasm`; the ffmpeg core is GPL-2.0-or-later: see `vendor/NOTICE.md`.

### Icon and installation

The icon is in `icons/` (favicon, logo, install icon). Thanks to `manifest.json`, Chrome and Edge can install the page as an app, and Safari on macOS can add it to the Dock: both show this icon.

### Publishing

On GitHub: Settings → Pages → Source: Deploy from a branch → `main` / root.
