"""End-to-end check for FLAC / Ogg / Opus / M4A through ffmpeg.wasm in headless Chrome.

1. Playlist of the four formats: tags read, "⇩ selezionate" on Genere, comments cleared, untouched tags kept.
2. Artist folder with multi-disc FLAC and M4A albums whose disc number is only in the tags:
   files named 1-01 / 2-01, disc tag written as the disc number only (no total).

Run: python3 tests/e2e_formats.py   (needs playwright, mutagen, ffmpeg, Google Chrome)
"""
import json, os, shutil, subprocess, sys, tempfile, time, zipfile
from playwright.sync_api import sync_playwright
from mutagen.flac import FLAC
from mutagen.mp4 import MP4
from mutagen.oggopus import OggOpus
from mutagen.oggvorbis import OggVorbis

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8766


def make(path, codec):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=1', '-c:a', codec, path], check=True)


def table(page):
    return page.evaluate("""() => Object.fromEntries([...document.querySelectorAll('#table tbody tr:not(.sep)')].map(tr =>
        [tr.querySelector('td.file').textContent,
         Object.fromEntries([...tr.querySelectorAll('input[type=text]')].map(i => [i.dataset.key, i.value]))]))""")


def wait_ready(page):
    page.wait_for_function("document.getElementById('status').textContent.startsWith('Pronto')", timeout=240000)


def main():
    tmp = tempfile.mkdtemp()
    pl = os.path.join(tmp, 'Playlist')
    make(f'{pl}/Band - Flac Song - 2005.flac', 'flac')
    make(f'{pl}/Band - Ogg Song.ogg', 'libvorbis')
    make(f'{pl}/Band - Opus Song [Spoticatch].opus', 'libopus')
    make(f'{pl}/Band - M4a Song.m4a', 'aac')
    f = FLAC(f'{pl}/Band - Flac Song - 2005.flac'); f['comment'] = 'junk'; f['REPLAYGAIN_TRACK_GAIN'] = '-3 dB'; f.save()

    band = os.path.join(tmp, 'Band')
    one, two = f'{band}/Album One - Band - 2010', f'{band}/Album Two - Band - 2011'
    for name, disc in (('01 - X.flac', '1'), ('01 - Y.flac', '2')):
        make(f'{one}/{name}', 'flac')
        f = FLAC(f'{one}/{name}'); f['discnumber'] = disc; f['disctotal'] = '2'; f.save()
    for name, disc in (('01 - P.m4a', 1), ('01 - Q.m4a', 2)):
        make(f'{two}/{name}', 'aac')
        m = MP4(f'{two}/{name}'); m['disk'] = [(disc, 2)]; m.save()

    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', ROOT],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
            page = b.new_page(accept_downloads=True)
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.route('**/musicbrainz.org/**', lambda r: r.fulfill(
                status=200, content_type='application/json', headers={'access-control-allow-origin': '*'},
                body=json.dumps({'recordings': [], 'releases': []})))
            page.goto(f'http://localhost:{PORT}/index.html')

            # 1. Playlist
            page.set_input_files('#folder-input', pl)
            wait_ready(page)
            t = table(page)
            for name, r in t.items():
                print(name, r)
            flac = t['Band - Flac Song - 2005.flac']
            assert (flac['title'], flac['artist'], flac['year'], flac['__comment']) == ('Flac Song', 'Band', '2005', 'junk'), flac
            genre = page.query_selector_all('#table tbody tr input[data-key=genre]')[0]
            genre.fill('Rock'); genre.dispatch_event('change')
            page.locator('#table tbody td.num').first.click()                   # select all four rows,
            page.locator('#table tbody td.num').last.click(modifiers=['Shift'])  # the first stays active
            page.click('th:has-text("Genere") button')
            page.check('#clear-comments')
            page.click('#save-zip')
            page.wait_for_selector('#issues-dialog[open]')
            assert 'commenti' in page.inner_text('#dlg-note')
            with page.expect_download(timeout=240000) as dl:
                page.click('#dlg-ok')
            out1 = os.path.join(tmp, 'playlist.zip'); dl.value.save_as(out1)
            page.wait_for_function("document.getElementById('status').textContent.includes('salvati')", timeout=240000)
            print(page.inner_text('#status'))

            # 2. Artist folder, discs only in the tags
            page.uncheck('#clear-comments')
            page.set_input_files('#folder-input', band)
            wait_ready(page)
            t = table(page)
            print(t)
            assert [t[n]['disc'] for n in ('01 - X.flac', '01 - Y.flac', '01 - P.m4a', '01 - Q.m4a')] == ['1', '2', '1', '2'], t
            assert page.inner_text('#issues-pill') == 'Tutto coerente'
            with page.expect_download(timeout=240000) as dl:
                page.click('#save-zip')           # nothing to confirm: no dialog
            out2 = os.path.join(tmp, 'artist.zip'); dl.value.save_as(out2)
            page.wait_for_function("document.getElementById('status').textContent.includes('salvati')", timeout=240000)
            assert not errors, errors
            b.close()

        d1 = tempfile.mkdtemp(dir=tmp); zipfile.ZipFile(out1).extractall(d1)
        print(sorted(os.listdir(d1)))
        flac = FLAC(os.path.join(d1, 'Band - Flac Song - 2005.flac'))
        assert (flac['title'], flac['artist'], flac['genre'], flac['date']) == (['Flac Song'], ['Band'], ['Rock'], ['2005'])
        assert 'comment' not in flac, 'comment should be cleared'
        assert flac.get('REPLAYGAIN_TRACK_GAIN') == ['-3 dB'], 'untouched tags should survive'
        assert OggVorbis(os.path.join(d1, 'Band - Ogg Song.ogg'))['title'] == ['Ogg Song']
        assert OggOpus(os.path.join(d1, 'Band - Opus Song.opus'))['title'] == ['Opus Song']
        m4a = MP4(os.path.join(d1, 'Band - M4a Song.m4a'))
        assert m4a['\xa9nam'] == ['M4a Song'] and m4a['\xa9gen'] == ['Rock']

        z = zipfile.ZipFile(out2)
        names = sorted(n for n in z.namelist() if not n.endswith('/'))
        print(names)
        assert names == ['Album One - 2010/1-01 - X.flac', 'Album One - 2010/2-01 - Y.flac',
                         'Album Two - 2011/1-01 - P.m4a', 'Album Two - 2011/2-01 - Q.m4a'], names
        d2 = tempfile.mkdtemp(dir=tmp); z.extractall(d2)
        for name, disc in (('1-01 - X.flac', '1'), ('2-01 - Y.flac', '2')):
            f = FLAC(os.path.join(d2, 'Album One - 2010', name))
            print(name, dict(f.tags.items()))
            assert f['discnumber'] == [disc] and f['tracknumber'] == ['1'], dict(f.tags.items())
            assert 'disctotal' not in f and 'totaldiscs' not in f, dict(f.tags.items())
        for name, disc in (('1-01 - P.m4a', 1), ('2-01 - Q.m4a', 2)):
            m = MP4(os.path.join(d2, 'Album Two - 2011', name))
            print(name, m.tags.get('disk'), m.tags.get('trkn'))
            assert m['disk'] == [(disc, 0)], m.tags
        print('E2E FORMATS OK')
    finally:
        srv.terminate()
        shutil.rmtree(tmp, ignore_errors=True)


main()
