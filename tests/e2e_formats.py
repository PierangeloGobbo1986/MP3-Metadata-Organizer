"""End-to-end check for FLAC / Ogg / Opus / M4A (+ MP3) through ffmpeg.wasm in headless Chrome.
Run: python3 tests/e2e_formats.py   (needs playwright, mutagen, ffmpeg, Google Chrome)"""
import json, os, shutil, subprocess, sys, tempfile, time, zipfile
from playwright.sync_api import sync_playwright
from mutagen import File

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def make(path, codec):
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=1', '-c:a', codec, path], check=True)

def main():
    tmp = tempfile.mkdtemp(); pl = os.path.join(tmp, 'Playlist'); os.makedirs(pl)
    make(f'{pl}/Band - Flac Song - 2005.flac', 'flac')
    make(f'{pl}/Band - Ogg Song.ogg', 'libvorbis')
    make(f'{pl}/Band - Opus Song [Spoticatch].opus', 'libopus')
    make(f'{pl}/Band - M4a Song.m4a', 'aac')
    from mutagen.flac import FLAC
    f = FLAC(f'{pl}/Band - Flac Song - 2005.flac'); f['comment'] = 'junk'; f['REPLAYGAIN_TRACK_GAIN'] = '-3 dB'; f.save()
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8766', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
            page = b.new_page(accept_downloads=True)
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.route('**/musicbrainz.org/**', lambda r: r.fulfill(status=200, content_type='application/json', headers={'access-control-allow-origin': '*'}, body=json.dumps({'recordings': []})))
            page.goto('http://localhost:8766/index.html')
            page.set_input_files('#folder-input', pl)
            page.wait_for_function("document.getElementById('status').textContent.startsWith('Pronto')", timeout=180000)
            rows = page.eval_on_selector_all('#table tbody tr:not(.sep)', "trs => trs.map(t => [...t.querySelectorAll('input[type=text]')].map(i => i.value))")
            for r in rows: print(r)
            assert len(rows) == 4
            by_title = {r[0]: r for r in rows}
            assert by_title['Flac Song'][1] == 'Band' and by_title['Flac Song'][5] == '2005' and by_title['Flac Song'][6] == 'junk', by_title
            # edit genre on all rows via the "tutti" header button of Genere
            page.query_selector_all('#table tbody tr input[data-key=genre]')[0].fill('Rock')
            page.query_selector_all('#table tbody tr input[data-key=genre]')[0].dispatch_event('change')
            page.click('th:has-text("Genere") button')
            page.check('#clear-comments'); page.once('dialog', lambda d: d.accept())
            with page.expect_download(timeout=180000) as dl:
                page.click('#save-zip')
            page.wait_for_function("document.getElementById('status').textContent.includes('salvati')", timeout=180000)
            out = os.path.join(tmp, 'out.zip'); dl.value.save_as(out)
            print(page.inner_text('#status')); assert not errors, errors
            b.close()
        z = zipfile.ZipFile(out); print(z.namelist())
        d = tempfile.mkdtemp(); z.extractall(d)
        for name in z.namelist():
            a = File(os.path.join(d, name), easy=name.endswith(('.flac', '.ogg', '.opus', '.m4a')) and False)
            print(name, dict(a.tags.items()) if a.tags is not None else None)
        flac = FLAC(os.path.join(d, 'Band - Flac Song - 2005.flac'))
        assert flac['title'] == ['Flac Song'] and flac['artist'] == ['Band'] and flac['genre'] == ['Rock'] and flac['date'] == ['2005']
        assert 'comment' not in flac, 'comment should be cleared'
        assert flac.get('REPLAYGAIN_TRACK_GAIN') == ['-3 dB'], 'untouched tags should survive'
        from mutagen.oggvorbis import OggVorbis; from mutagen.oggopus import OggOpus; from mutagen.mp4 import MP4
        assert OggVorbis(os.path.join(d, 'Band - Ogg Song.ogg'))['title'] == ['Ogg Song']
        assert OggOpus(os.path.join(d, 'Band - Opus Song.opus'))['title'] == ['Opus Song']
        assert MP4(os.path.join(d, 'Band - M4a Song.m4a'))['\xa9nam'] == ['M4a Song']
        assert MP4(os.path.join(d, 'Band - M4a Song.m4a'))['\xa9gen'] == ['Rock']
        print('E2E FORMATS OK')
    finally:
        srv.terminate(); shutil.rmtree(tmp, ignore_errors=True)

main()
