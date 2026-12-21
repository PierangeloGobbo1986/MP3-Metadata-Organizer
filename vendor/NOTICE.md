# Third-party code in this folder

- `browser-id3-writer.mjs` (MIT), `jsmediatags.min.js` (BSD-3-Clause), `jszip.min.js` (MIT or GPL-3.0): see the LICENSE-* files.
- `ffmpeg/` is `@ffmpeg/ffmpeg` 0.12.15 (MIT).
- `ffmpeg-core/` is `@ffmpeg/core` 0.12.10, FFmpeg compiled to WebAssembly, licensed GPL-2.0-or-later.
  Source: https://github.com/ffmpegwasm/ffmpeg.wasm and https://ffmpeg.org/download.html
  It is loaded only when FLAC, Ogg, Opus or M4A files are processed.
