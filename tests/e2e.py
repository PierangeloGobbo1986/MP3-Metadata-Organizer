"""End-to-end check in headless Chrome (MP3).

Artist folder with a single-disc album, three multi-disc albums (disc from "Disco 1/2"
subfolders, from "2-05 - Title" file names, from tags) and two loose tracks next to them
(single tracks: first in the table, green, saved at the top of the ZIP, track number kept);
section colours.
Guide button and guide page, column
resizing, drops ignored on the table page, consistency check that blocks the save,
album-level MusicBrainz release, undo (Ctrl+Z, "Undo", after "Reset all"), multi-row edit,
"⇩ selected", album and Ctrl+A selection, "Resolved" on a warning, ZIP output and the tags
written, Home. Then an album folder loaded on its own, and "ARTIST – 01 Title - ... (128k)"
names in an album folder and loose next to it.

Run: python3 tests/e2e.py   (needs playwright, mutagen, Google Chrome)
"""
import json, os, re, shutil, subprocess, sys, tempfile, time, zipfile
from playwright.sync_api import sync_playwright
from mutagen.id3 import ID3, TIT2, TALB, TPE1, TPOS, TRCK, COMM, APIC, TXXX, TSSE

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FRAME = b'\xff\xfb\x90\x00' + b'\x00' * 413
PNG = bytes.fromhex('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc0f01f00050001ff89993d1d0000000049454e44ae426082')
PORT = 8765


def make_mp3(path, **tags):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as f:
        f.write(FRAME * 20)
    t = ID3()
    for key, frame in (('title', TIT2), ('album', TALB), ('artist', TPE1), ('disc', TPOS), ('track', TRCK)):
        if key in tags:
            t.add(frame(encoding=3, text=tags[key]))
    if 'comment' in tags:
        t.add(COMM(encoding=3, lang='eng', desc='', text=tags['comment']))
    if tags.get('cover'):
        t.add(APIC(encoding=3, mime='image/png', type=3, desc='', data=PNG))
    if tags.get('encoder_only'):          # like files converted from a stream: no title, no track
        t.add(TXXX(encoding=3, desc='major_brand', text='dash'))
        t.add(TSSE(encoding=3, text='Lavf62.12.102'))
        t.save(path, v2_version=4)
        return
    t.save(path, v2_version=3)


def musicbrainz(route):
    url = route.request.url
    credit = [{'name': 'Daft Punk', 'joinphrase': ''}]
    if '/release?' in url:
        body = {'releases': [{'id': 'r1', 'title': 'Discovery', 'date': '2001-03-12', 'country': 'GB',
                              'track-count': 14, 'media': [{'format': 'CD'}], 'artist-credit': credit}]}
    elif '/release/r1' in url:
        body = {'media': [{'position': 1, 'tracks': [
            {'position': i, 'title': f'MB Track {i}', 'artist-credit': credit} for i in range(1, 15)]}]}
    else:
        body = {'recordings': []}
    route.fulfill(status=200, content_type='application/json',
                  headers={'access-control-allow-origin': '*'}, body=json.dumps(body))


def table(page):
    return page.evaluate("""() => Object.fromEntries([...document.querySelectorAll('#table tbody tr:not(.sep)')].map(tr =>
        [tr.querySelector('td.file').textContent,
         Object.fromEntries([...tr.querySelectorAll('input[type=text]')].map(i => [i.dataset.key, i.value]))]))""")


def row(page, name):
    return page.locator('#table tbody tr:not(.sep)', has=page.locator('td.file', has_text=re.compile('^' + re.escape(name) + '$')))


def edit(page, name, key, value):
    cell = row(page, name).locator(f'input[data-key={key}]')
    cell.fill(value)
    cell.dispatch_event('change')


def wait_ready(page):
    page.wait_for_function("document.getElementById('status').textContent.startsWith('Ready')", timeout=120000)


def main():
    tmp = tempfile.mkdtemp()
    art = os.path.join(tmp, 'Daft Punk')
    discover = f'{art}/[Spoticatch] Discover - Daft Punk - 2001'
    for n in (1, 2, 11):
        make_mp3(f'{discover}/{n:02d} - Song_{n} (SPOTISAVER).mp3', album='Old tag album',
                 comment='downloaded by tool', cover=(n == 1))
    homework = f'{art}/Homework - Daft Punk - 1997'           # disc from "Disco 1" / "Disco 2" subfolders
    make_mp3(f'{homework}/Disco 1/01 - Alpha.mp3')
    make_mp3(f'{homework}/Disco 1/02 - Beta.mp3', artist='Daft Punk feat. Romanthony')
    make_mp3(f'{homework}/Disco 2/01 - Gamma.mp3')
    alive = f'{art}/Alive 2007 - Daft Punk - 2007'            # disc from "2-05 - Title" names
    make_mp3(f'{alive}/1-01 - Intro.mp3')
    make_mp3(f'{alive}/1-02 - Robot Rock.mp3', artist='Daft Pnuk')
    make_mp3(f'{alive}/2-05 - Titolo traccia.mp3')
    ram = f'{art}/Random Access Memories - Daft Punk - 2013'  # disc only in the tags
    make_mp3(f'{ram}/01 - Give Life Back.mp3', disc='1/2', track='1')
    make_mp3(f'{ram}/01 - Horizon.mp3', disc='2/2', track='1')
    make_mp3(f'{art}/One More Time.mp3')                      # loose tracks next to the albums
    make_mp3(f'{art}/Daft Punk - Aerodynamic.mp3', title='Aerodynamic', track='4')
    joss = os.path.join(tmp, 'Joss Stone')                    # "ARTIST – 01 Title - ... (128k)" names, no tags
    joss_names = ['JOSS STONE – 01 Love Me - DIG IT! New Roots (128k).mp3', "JOSS STONE – 02 This Ain't Love - DIG IT! New Roots (128k).mp3"]
    for name in joss_names:
        make_mp3(f'{joss}/New Roots/{name}', encoder_only=True)
    joss_loose = 'JOSS STONE – 05 Right To Be Wrong - DIG IT! Colour Me Free (128k).mp3'   # loose next to the album folder
    make_mp3(f'{joss}/{joss_loose}', encoder_only=True)

    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', ROOT],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
            page = browser.new_page(accept_downloads=True, viewport={'width': 1400, 'height': 900})
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
            page.route('**/musicbrainz.org/**', musicbrainz)
            page.goto(f'http://localhost:{PORT}/index.html')
            assert page.inner_text('#app-version').startswith('v1.'), page.inner_text('#app-version')
            assert page.get_attribute('#guide', 'href') == 'guide.html' and page.is_visible('#guide')
            assert page.is_hidden('#home')
            assert page.inner_text('#status').startswith('Drop a file')
            guide = browser.new_page(viewport={'width': 1200, 'height': 900})
            guide.goto(f'http://localhost:{PORT}/guide.html')
            guide.wait_for_selector('#app-version:not(:empty)')
            assert guide.inner_text('#app-version') == page.inner_text('#app-version')
            assert guide.locator('section.card').count() == 14 and guide.locator('.toc a').count() == 14
            assert guide.evaluate("[...document.querySelectorAll('.toc a')].every(a => document.querySelector(a.getAttribute('href')))")
            guide.screenshot(path='/tmp/e2e_guide.png', full_page=True)
            guide.close()

            page.set_input_files('#folder-input', art)
            wait_ready(page)
            t = table(page)
            assert [t[n]['disc'] for n in ('01 - Alpha.mp3', '02 - Beta.mp3', '01 - Gamma.mp3')] == ['1', '1', '2'], t
            assert [t[n]['disc'] for n in ('1-01 - Intro.mp3', '1-02 - Robot Rock.mp3', '2-05 - Titolo traccia.mp3')] == ['1', '1', '2']
            assert (t['2-05 - Titolo traccia.mp3']['track'], t['2-05 - Titolo traccia.mp3']['title']) == ('5', 'Titolo traccia')
            assert [t[n]['disc'] for n in ('01 - Give Life Back.mp3', '01 - Horizon.mp3')] == ['1', '2']
            assert t['01 - Song_1 (SPOTISAVER).mp3']['disc'] == '' and t['01 - Song_1 (SPOTISAVER).mp3']['album'] == 'Discover'
            assert t['02 - Beta.mp3']['albumartist'] == 'Daft Punk'

            # Single tracks: at the top, artist from the folder, track from tags or name, no disc cell, rest to fill in.
            assert page.inner_text('#table tbody tr:first-child').startswith('♪ Single tracks')
            singles = ['Daft Punk - Aerodynamic.mp3', 'One More Time.mp3']
            assert list(t)[:2] == singles, list(t)
            assert t['One More Time.mp3'] == {'title': 'One More Time', 'artist': 'Daft Punk', 'albumartist': 'Daft Punk',
                                              'album': '', 'track': '', 'genre': '', 'year': '', '__comment': ''}, t['One More Time.mp3']
            assert (t['Daft Punk - Aerodynamic.mp3']['title'], t['Daft Punk - Aerodynamic.mp3']['track']) == ('Aerodynamic', '4')
            assert page.locator('tr.sep').count() == 5 and '2 single tracks' in page.inner_text('#status')
            # Colours: single tracks green, one shade per track; albums light blue, one shade per album.
            tones = page.evaluate("""() => [...document.querySelectorAll('#table tbody tr')].map(tr =>
                tr.classList.contains('sep') ? 'sep' : (tr.classList.contains('tone-green') ? 'g' : 'b')
                + (tr.classList.contains('shade-a') ? 'a' : 'b'))""")
            print('tones:', ' '.join(tones))
            assert tones[:4] == ['sep', 'ga', 'gb', 'sep'], tones
            sections = ' '.join(tones[3:]).split('sep')[1:]
            shades = [set(s.split()) for s in sections]
            assert all(len(s) == 1 for s in shades) and [s.pop() for s in shades] == ['ba', 'bb', 'ba', 'bb'], tones
            assert page.evaluate("getComputedStyle(document.querySelector('tr.sep td')).borderTopWidth") == '3px'
            page.screenshot(path='/tmp/e2e_loaded.png', full_page=True)
            pill = page.inner_text('#issues-pill')
            print('pill at load:', pill)
            assert 'warning' in pill and 'problem' not in pill
            assert page.locator('td.cell-warning input[data-key=artist]').count() == 1    # "Daft Pnuk"
            assert page.is_visible('#guide')                                              # also on the table page

            # Files dropped on the table page are ignored (the browser does not open them either).
            rows_before = len(table(page))
            dropped = page.evaluate_handle("() => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'x.mp3', { type: 'audio/mpeg' })); return dt; }")
            page.dispatch_event('#table-wrap', 'drop', {'dataTransfer': dropped})
            assert 'Home' in page.inner_text('#status') and len(table(page)) == rows_before and page.is_visible('#table-wrap')

            # Resizable columns: widening "Titolo" moves the next columns right without shrinking any.
            geometry = "() => ({ table: document.getElementById('table').getBoundingClientRect().width, cells: " \
                       "[...document.querySelectorAll('#table thead th')].map(th => { const r = th.getBoundingClientRect(); return [r.left, r.width]; }) })"
            before = page.evaluate(geometry)
            handle = page.locator('#table thead th').nth(2).locator('.col-resize')
            box = handle.bounding_box()
            x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
            page.mouse.move(x, y); page.mouse.down(); page.mouse.move(x + 120, y, steps=6); page.mouse.up()
            after = page.evaluate(geometry)
            near = lambda a, b: abs(a - b) <= 1.5
            assert near(after['table'], before['table'] + 120), (before['table'], after['table'])
            assert near(after['cells'][2][1], before['cells'][2][1] + 120)
            for i, ((l0, w0), (l1, w1)) in enumerate(zip(before['cells'], after['cells'])):
                if i != 2:
                    assert near(w0, w1), ('column shrank or grew', i, w0, w1)
                if i > 2:
                    assert near(l1, l0 + 120), ('column did not move right', i, l0, l1)
            title_input = row(page, '01 - Alpha.mp3').locator('input[data-key=title]').bounding_box()['width']
            assert title_input > before['cells'][2][1] + 100, title_input
            assert '"title":330' in page.evaluate("localStorage.getItem('mp3-metadata-organizer.column-widths')")
            page.screenshot(path='/tmp/e2e_resized.png')
            handle.dblclick()
            assert near(page.evaluate(geometry)['table'], before['table'])

            # A different year on one track blocks the save.
            edit(page, '02 - Song_2 (SPOTISAVER).mp3', 'year', '2009')
            assert 'cell-error' in row(page, '02 - Song_2 (SPOTISAVER).mp3').locator('input[data-key=year]').locator('xpath=..').get_attribute('class')
            page.click('#save-zip')
            page.wait_for_selector('#issues-dialog[open]')
            print('--- blocking dialog ---\n' + page.inner_text('#issues-dialog'))
            assert page.is_hidden('#dlg-ok')
            assert 'Year differs' in page.inner_text('#dlg-list')
            page.screenshot(path='/tmp/e2e_dialog_blocked.png')
            page.click('#dlg-list .issue.error .issue-main')
            page.wait_for_selector('#issues-dialog:not([open])', state='attached')
            selected = page.eval_on_selector_all('#table tbody tr.selected td.file', 'tds => tds.map(t => t.textContent)')
            assert selected == ['02 - Song_2 (SPOTISAVER).mp3'], selected
            edit(page, '02 - Song_2 (SPOTISAVER).mp3', 'year', '2001')
            assert page.locator('td.cell-error').count() == 0

            # MusicBrainz release chosen once for the whole "Discover" album.
            page.select_option('tr.sep:has-text("Discover") select', '0')
            t = table(page)
            songs = [f'{n:02d} - Song_{n} (SPOTISAVER).mp3' for n in (1, 2, 11)]
            assert [t[n]['title'] for n in songs] == ['MB Track 1', 'MB Track 2', 'MB Track 11'], t
            assert all(t[n]['album'] == 'Discovery' and t[n]['year'] == '2001' for n in songs)
            assert t['01 - Alpha.mp3']['album'] == 'Homework'

            # Undo (Ctrl+Z here, Cmd+Z on a Mac): the MusicBrainz choice goes away; then chosen again.
            page.click('h1')
            page.keyboard.press('Control+z')
            t = table(page)
            assert [t[n]['title'] for n in songs] == ['Song 1', 'Song 2', 'Song 11'] and t[songs[1]]['year'] == '2001', t
            assert page.input_value('tr.sep:has-text("Discover") select') == '-1'
            page.select_option('tr.sep:has-text("Discover") select', '0')

            # Multi-row edit: genre on the three Discover tracks.
            row(page, songs[0]).locator('td.num').click()
            row(page, songs[2]).locator('td.num').click(modifiers=['Shift'])
            edit(page, songs[0], 'genre', 'Electronic')
            t = table(page)
            assert [t[n]['genre'] for n in songs] == ['Electronic'] * 3 and t['01 - Alpha.mp3']['genre'] == ''

            # "⇩ selezionate" copies the active row's value into the selected tracks only.
            row(page, '1-01 - Intro.mp3').locator('td.num').click()          # one row: nothing to copy into
            page.click('th:has-text("Genre") button')
            assert 'Select the tracks first' in page.inner_text('#status') and table(page)['1-02 - Robot Rock.mp3']['genre'] == ''
            row(page, '01 - Alpha.mp3').locator('td.num').click()
            edit(page, '01 - Alpha.mp3', 'genre', 'House')
            page.click('tr.sep:has-text("Homework") button.folder')        # selects the album, Alpha stays active
            assert page.locator('#table tbody tr.selected').count() == 3
            page.click('th:has-text("Genre") button')
            t = table(page)
            assert [t[n]['genre'] for n in ('01 - Alpha.mp3', '02 - Beta.mp3', '01 - Gamma.mp3')] == ['House'] * 3, t
            assert [t[n]['genre'] for n in songs] == ['Electronic'] * 3 and t['1-01 - Intro.mp3']['genre'] == ''
            page.screenshot(path='/tmp/e2e_table.png')

            # Single tracks are filled in by hand; a disc number typed for several rows skips them.
            edit(page, 'One More Time.mp3', 'year', '2000')
            row(page, 'One More Time.mp3').locator('td.num').click()
            row(page, '01 - Alpha.mp3').locator('td.num').click(modifiers=['Control'])
            edit(page, '01 - Alpha.mp3', 'disc', '2')
            fields = lambda name: page.evaluate("n => window.__app.state.rows.find(r => r.entry.path.at(-1) === n).fields", name)
            assert fields('01 - Alpha.mp3')['disc'] == '2' and fields('One More Time.mp3')['disc'] is None
            page.click('h1')
            page.keyboard.press('Control+z')
            assert table(page)['01 - Alpha.mp3']['disc'] == '1' and table(page)['One More Time.mp3']['year'] == '2000'
            page.click('tr.sep:has-text("Single tracks") button.folder')
            assert page.locator('#table tbody tr.selected').count() == 2

            # Ctrl+A outside the cells selects every track.
            page.click('h1')
            page.keyboard.press('Control+a')
            assert page.locator('#table tbody tr.selected').count() == 13
            row(page, '01 - Gamma.mp3').locator('td.num').click()

            # "Undo" button, and undo after an unwanted "Reset all".
            edit(page, '01 - Gamma.mp3', 'title', 'Oops')
            page.click('#undo')
            assert table(page)['01 - Gamma.mp3']['title'] == 'Gamma'
            page.click('#reset-all')
            assert table(page)[songs[0]]['title'] == 'Song 1' and table(page)['01 - Alpha.mp3']['genre'] == ''
            page.keyboard.press('Control+z')
            t = table(page)
            assert t[songs[0]]['title'] == 'MB Track 1' and t['01 - Alpha.mp3']['genre'] == 'House', t

            # "Resolved" hides a warning and its orange cell; Ctrl+Z brings it back.
            warnings_at_start = int(page.inner_text('#issues-pill').split()[0])
            page.click('#issues-pill')
            page.wait_for_selector('#issues-dialog[open]')
            pnuk = lambda: page.locator('#dlg-list .issue.warning', has_text='Daft Pnuk')
            pnuk().locator('.issue-resolve').click()
            assert pnuk().count() == 0 and page.locator('td.cell-warning input[data-key=artist]').count() == 0
            assert int(page.inner_text('#issues-pill').split()[0]) == warnings_at_start - 1
            page.screenshot(path='/tmp/e2e_dialog_review.png')
            page.keyboard.press('Control+z')
            assert pnuk().count() == 1
            pnuk().locator('.issue-resolve').click()
            page.click('#dlg-cancel')

            # Warnings only: the save goes ahead after confirmation, with the comment notice.
            page.check('#clear-comments')
            page.click('#save-zip')
            page.wait_for_selector('#issues-dialog[open]')
            print('--- warnings dialog ---\n' + page.inner_text('#issues-dialog'))
            assert page.is_visible('#dlg-ok') and page.inner_text('#dlg-ok') == 'Save anyway'
            assert 'Daft Pnuk' not in page.inner_text('#dlg-list')               # marked "Resolved"
            assert 'comments' in page.inner_text('#dlg-note')
            page.screenshot(path='/tmp/e2e_dialog_warnings.png')
            with page.expect_download() as dl:
                page.click('#dlg-ok')
            out = os.path.join(tmp, 'out.zip')
            dl.value.save_as(out)
            page.wait_for_function("document.getElementById('status').textContent.includes('saved')")
            print(page.inner_text('#status'))

            # Home after saving: straight back to the start page, nothing to confirm.
            assert page.is_visible('#home') and page.locator('#pick-files').count() == 0
            page.click('#home')
            assert page.is_visible('#dropzone') and page.is_hidden('#table-wrap') and page.is_hidden('#home')
            assert page.is_disabled('#save-zip') and page.is_hidden('#issues-pill') and page.is_disabled('#undo')
            assert page.inner_text('#status').startswith('Drop a file')
            guide = browser.new_page(viewport={'width': 1200, 'height': 900})
            guide.goto(f'http://localhost:{PORT}/guide.html')
            guide.wait_for_selector('#app-version:not(:empty)')
            assert guide.inner_text('#app-version') == page.inner_text('#app-version')
            assert guide.locator('section.card').count() == 14 and guide.locator('.toc a').count() == 14
            assert guide.evaluate("[...document.querySelectorAll('.toc a')].every(a => document.querySelector(a.getAttribute('href')))")
            guide.screenshot(path='/tmp/e2e_guide.png', full_page=True)
            guide.close()
            page.screenshot(path='/tmp/e2e_home.png')

            # An album folder dropped on its own, with disc subfolders, is one album.
            page.set_input_files('#folder-input', homework)
            wait_ready(page)
            t = table(page)
            assert len(t) == 3 and [t[n]['disc'] for n in ('01 - Alpha.mp3', '02 - Beta.mp3', '01 - Gamma.mp3')] == ['1', '1', '2'], t
            assert page.locator('tr.sep').count() == 1
            assert 'album folder' in page.inner_text('#status')

            # Home with unsaved changes asks first: cancel keeps the table, confirm goes back.
            edit(page, '01 - Alpha.mp3', 'title', 'Changed')
            page.once('dialog', lambda d: d.dismiss())
            page.click('#home')
            assert page.is_visible('#table-wrap') and table(page)['01 - Alpha.mp3']['title'] == 'Changed'
            page.once('dialog', lambda d: d.accept())
            page.click('#home')
            assert page.is_visible('#dropzone') and page.is_hidden('#table-wrap')

            # "ARTIST___01_Title_-_..." files without tags: track and title from the name,
            # artist and album from the folders; consistent, so no dialog.
            page.uncheck('#clear-comments')
            page.set_input_files('#folder-input', joss)
            wait_ready(page)
            t = table(page)
            assert [(t[n]['track'], t[n]['title'], t[n]['artist'], t[n]['album']) for n in [joss_loose, *joss_names]] == [
                ('5', 'Right To Be Wrong', 'Joss Stone', ''),
                ('1', 'Love Me', 'Joss Stone', 'New Roots'), ('2', "This Ain't Love", 'Joss Stone', 'New Roots')], t
            assert page.inner_text('#issues-pill') == 'All consistent'
            with page.expect_download() as dl:
                page.click('#save-zip')
            out_joss = os.path.join(tmp, 'joss.zip')
            dl.value.save_as(out_joss)
            page.wait_for_function("document.getElementById('status').textContent.includes('saved')")
            assert not errors, errors
            browser.close()

        z = zipfile.ZipFile(out)
        names = sorted(n for n in z.namelist() if not n.endswith('/'))
        print(names)
        assert names == sorted([
            'Discovery - 2001/01 - MB Track 1.mp3', 'Discovery - 2001/02 - MB Track 2.mp3', 'Discovery - 2001/11 - MB Track 11.mp3',
            'Homework - 1997/1-01 - Alpha.mp3', 'Homework - 1997/1-02 - Beta.mp3', 'Homework - 1997/2-01 - Gamma.mp3',
            'Alive 2007 - 2007/1-01 - Intro.mp3', 'Alive 2007 - 2007/1-02 - Robot Rock.mp3', 'Alive 2007 - 2007/2-05 - Titolo traccia.mp3',
            'Random Access Memories - 2013/1-01 - Give Life Back.mp3', 'Random Access Memories - 2013/2-01 - Horizon.mp3',
            'Daft Punk - Aerodynamic.mp3', 'Daft Punk - One More Time - 2000.mp3']), names
        d = tempfile.mkdtemp(dir=tmp)
        z.extractall(d)

        def tags(rel):
            full = ID3(os.path.join(d, rel))
            return {k: str(v) for k, v in full.items() if not k.startswith(('APIC', 'COMM'))}, full

        one, raw = tags('Discovery - 2001/01 - MB Track 1.mp3')
        print(one)
        assert (one['TIT2'], one['TALB'], one['TPE1'], one['TPE2']) == ('MB Track 1', 'Discovery', 'Daft Punk', 'Daft Punk')
        assert (one['TCON'], one['TRCK'], one['TDRC']) == ('Electronic', '1', '2001') and 'TPOS' not in one
        assert not raw.getall('COMM'), 'comment should be cleared'
        assert raw.getall('APIC'), 'cover art should be preserved'
        beta = tags('Homework - 1997/1-02 - Beta.mp3')[0]
        assert (beta['TPOS'], beta['TPE1'], beta['TPE2']) == ('1', 'Daft Punk feat. Romanthony', 'Daft Punk'), beta
        gamma = tags('Homework - 1997/2-01 - Gamma.mp3')[0]
        assert (gamma['TPOS'], gamma['TCON']) == ('2', 'House'), gamma
        tt = tags('Alive 2007 - 2007/2-05 - Titolo traccia.mp3')[0]
        assert (tt['TPOS'], tt['TRCK'], tt['TIT2']) == ('2', '5', 'Titolo traccia'), tt
        assert tags('Random Access Memories - 2013/2-01 - Horizon.mp3')[0]['TPOS'] == '2'
        omt = tags('Daft Punk - One More Time - 2000.mp3')[0]
        assert (omt['TIT2'], omt['TPE1'], omt['TPE2'], omt['TDRC']) == ('One More Time', 'Daft Punk', 'Daft Punk', '2000'), omt
        assert not {'TALB', 'TRCK', 'TPOS'} & set(omt), omt
        assert tags('Daft Punk - Aerodynamic.mp3')[0]['TRCK'] == '4'

        zj = zipfile.ZipFile(out_joss)
        jn = sorted(n for n in zj.namelist() if not n.endswith('/'))
        assert jn == ['Joss Stone - Right To Be Wrong.mp3', 'New Roots/01 - Love Me.mp3', "New Roots/02 - This Ain't Love.mp3"], jn
        dj = tempfile.mkdtemp(dir=tmp)
        zj.extractall(dj)
        love = ID3(os.path.join(dj, 'New Roots/01 - Love Me.mp3'))
        assert (str(love['TIT2']), str(love['TRCK']), str(love['TPE1']), str(love['TALB'])) == ('Love Me', '1', 'Joss Stone', 'New Roots')
        loose = ID3(os.path.join(dj, 'Joss Stone - Right To Be Wrong.mp3'))
        assert (str(loose['TIT2']), str(loose['TRCK']), str(loose['TPE1'])) == ('Right To Be Wrong', '5', 'Joss Stone')
        assert 'TALB' not in loose and 'TPOS' not in loose
        print('E2E OK')
    finally:
        srv.terminate()
        shutil.rmtree(tmp, ignore_errors=True)


main()
