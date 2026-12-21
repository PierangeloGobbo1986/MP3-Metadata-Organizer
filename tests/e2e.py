"""End-to-end check in headless Chrome: loads fixture MP3s, edits, saves a ZIP, verifies tags.
Run: python3 tests/e2e.py   (needs playwright, mutagen, Google Chrome)"""
import io, json, os, shutil, subprocess, sys, tempfile, time, zipfile
from playwright.sync_api import sync_playwright
from mutagen.id3 import ID3, TIT2, TALB, TPE1, COMM, APIC

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FRAME = b'\xff\xfb\x90\x00' + b'\x00' * 413

def make_mp3(path, **tags):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'wb').write(FRAME * 20)
    t = ID3()
    if 'title' in tags: t.add(TIT2(encoding=3, text=tags['title']))
    if 'album' in tags: t.add(TALB(encoding=3, text=tags['album']))
    if 'artist' in tags: t.add(TPE1(encoding=3, text=tags['artist']))
    if 'comment' in tags: t.add(COMM(encoding=3, lang='eng', desc='', text=tags['comment']))
    if tags.get('cover'):
        png = bytes.fromhex('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc0f01f00050001ff89993d1d0000000049454e44ae426082')
        t.add(APIC(encoding=3, mime='image/png', type=3, desc='', data=png))
    t.save(path, v2_version=3)

def main():
    tmp = tempfile.mkdtemp()
    art = os.path.join(tmp, 'Daft Punk')
    alb = os.path.join(art, '[Spoticatch] Discover - Daft Punk - 2001')
    for n in (1, 2, 11):
        make_mp3(f'{alb}/{n:02d} - Song_{n} (SPOTISAVER).mp3', album='Old tag album', comment='downloaded by tool', cover=(n == 1))
    make_mp3(f'{art}/Live/CD1/1-01 - A.mp3'); make_mp3(f'{art}/Live/CD2/2-01 - B.mp3')
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8765', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
            page = b.new_page(accept_downloads=True)
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
            def mb(route):
                url = route.request.url
                if '/release?' in url:
                    body = {'releases': [{'id': 'r1', 'title': 'Discovery', 'date': '2001-03-12', 'artist-credit': [{'name': 'Daft Punk', 'joinphrase': ''}]}]}
                elif '/release/r1' in url:
                    body = {'media': [{'position': 1, 'tracks': [{'position': i, 'title': f'MB Track {i}'} for i in range(1, 15)]}]}
                else:
                    body = {'recordings': []}
                route.fulfill(status=200, content_type='application/json', headers={'access-control-allow-origin': '*'}, body=json.dumps(body))
            page.route('**/musicbrainz.org/**', mb)
            page.goto('http://localhost:8765/index.html')
            page.set_input_files('#folder-input', art)
            page.wait_for_selector('#table tbody tr.sep')
            page.wait_for_function("document.getElementById('status').textContent.startsWith('Pronto')", timeout=30000)
            rows = page.eval_on_selector_all('#table tbody tr:not(.sep)', "trs => trs.map(t => [...t.querySelectorAll('input[type=text]')].map(i => i.value))")
            print('rows:', rows)
            assert [r[4] for r in rows[:3]] == ['1', '2', '11'], rows
            assert all(r[3] == 'Discover' for r in rows[:3]), rows
            assert rows[3][5] == '1' and rows[4][5] == '2', rows
            # MusicBrainz source of row 2 -> title from candidate
            page.select_option('#table tbody tr:nth-of-type(3) select', '0')
            # multi-row edit: select rows 1-3 (click # of first, shift-click third), edit genre of the first
            nums = page.query_selector_all('#table tbody td.num')
            nums[0].click(); nums[2].click(modifiers=['Shift'])
            g = page.query_selector_all('#table tbody tr:not(.sep)')[0].query_selector('input[data-key=genre]')
            g.fill('Electronic'); g.dispatch_event('change')
            genres = page.eval_on_selector_all('input[data-key=genre]', 'els => els.map(e => e.value)')
            assert genres[:3] == ['Electronic'] * 3 and genres[3] == '', genres
            page.check('#clear-comments')
            page.once('dialog', lambda d: d.accept())
            with page.expect_download() as dl:
                page.click('#save-zip')
            path = os.path.join(tmp, 'out.zip'); dl.value.save_as(path)
            page.wait_for_function("document.getElementById('status').textContent.includes('salvati')")
            print(page.inner_text('#status'))
            assert not errors, errors
            b.close()
        z = zipfile.ZipFile(path); names = sorted(z.namelist()); print(names)
        assert 'Discover - 2001/01 - MB Track 1.mp3' not in names  # row 1 stayed 'Originale'
        assert 'Discover - 2001/01 - Song 1.mp3' in names
        assert 'Discovery - 2001/02 - MB Track 2.mp3' in names, names
        assert 'Discover - 2001/11 - Song 11.mp3' in names
        d = tempfile.mkdtemp(); z.extractall(d)
        t = ID3(f'{d}/Discover - 2001/01 - Song 1.mp3')
        print({k: str(v) for k, v in t.items() if not k.startswith('APIC')}, [k for k in t if k.startswith('APIC')])
        assert str(t['TIT2']) == 'Song 1' and str(t['TALB']) == 'Discover' and str(t['TPE1']) == 'Daft Punk'
        assert str(t['TCON']) == 'Electronic' and str(t['TRCK']) == '1' and str(t['TDRC']) == '2001'
        assert not t.getall('COMM'), 'comment should be cleared'
        assert t.getall('APIC'), 'cover art should be preserved'
        print('E2E OK')
    finally:
        srv.terminate(); shutil.rmtree(tmp, ignore_errors=True)

main()
