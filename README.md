# MP3 Metadata Organizer

Web app per pulire, rinominare e correggere i tag di file MP3, FLAC, M4A, Ogg e Opus (download Spoticatch, SpotiSaver, spotdown e simili), con ricerca opzionale su MusicBrainz. Funziona interamente nel browser: i file non vengono caricati su nessun server. Solo le ricerche su MusicBrainz escono dal computer.

È nata come traduzione in JavaScript dell'app desktop Python, conservata in `legacy/` solo come riferimento e non più mantenuta.

## Uso

1. Apri `index.html` da un server web (vedi sotto) oppure la pagina pubblicata con GitHub Pages.
2. Trascina nella pagina un file, una cartella playlist o una cartella artista, oppure usa **File audio** e **Cartella**.
3. Modifica la tabella e, se serve, scegli una fonte **MusicBrainz**: una release per album in modalità artista, un candidato per traccia nelle playlist.
4. Correggi le celle evidenziate in rosso, poi salva.

Modalità riconosciute in automatico:

| Input | Modalità | Nome del file in uscita |
|---|---|---|
| un solo file | file singolo | `Artista - Titolo - Anno.mp3` |
| cartella con MP3 direttamente dentro | playlist | `Artista - Titolo - Anno.mp3` |
| cartella con sottocartelle album | artista | `Album - Anno/NN - Titolo.mp3` (`D-NN - Titolo` se multidisco) |
| cartella album con sole sottocartelle disco (`Disco 1`, `CD2`) | artista, un album | come sopra |

### Funzioni

- Pulizia dei watermark (`[Spoticatch]`, `(SPOTISAVER)`, `spotdown.org`, underscore) in tutte le modalità.
- Numero di traccia e di disco solo in modalità artista, con ordinamento numerico. Il disco viene preso, in quest'ordine, da una sottocartella dell'album (`Disco 1`, `CD2`, `Disc 1`, `Disk 2`, `CD1 - Bonus`), dal nome del file (`2-05 - Titolo`: disco 2, traccia 5) o dai tag del file (`1/2`). Un album è multidisco se ha almeno due dischi diversi, o se i tag indicano 2 dischi o più. In uscita tutti i dischi stanno nella cartella dell'album, con file `1-05 - Titolo`, `2-01 - Titolo`. Il tag disco contiene solo il numero del disco (`1`, `2`…), senza il totale. Un disco inserito a mano in tabella viene sempre salvato.
- Numero di traccia e titolo letti dal nome del file quando i tag non li hanno. Nomi riconosciuti: `01 - Titolo`, `2-05 - Titolo` (disco 2, traccia 5) e `ARTISTA___01_Titolo_-_altro_128k`, tipico dei file salvati da alcuni downloader. In quest'ultimo caso il titolo è il testo tra il numero e il primo ` - `; il resto (fonte, album, bitrate) viene scartato, mentre artista e album vengono dalle cartelle.
- Il nome della cartella dell'album ha la priorità sul tag album esistente.
- Ricerca MusicBrainz automatica in background. In modalità artista si sceglie una release per album, nell'intestazione dell'album: imposta album, anno e album artist su tutte le tracce, e titolo e artista abbinati per disco e numero di traccia. Nelle playlist il menu **Fonte (MB)** è per traccia. La scelta cambia solo i campi forniti da MusicBrainz: il resto delle modifiche resta.
- Controllo di coerenza, attivo mentre lavori e prima del salvataggio. In modalità artista, per ogni album: Album, Anno, Album Artist e Genere uguali su tutte le tracce, numeri di traccia presenti e non ripetuti, disco su tutte le tracce o su nessuna, titoli non vuoti. Questi problemi sono evidenziati in rosso e bloccano il salvataggio. Avvisi in arancione, che non bloccano: Album Artist diverso tra album, Artista che non contiene l'Album Artist (i featuring vanno bene), due album che finirebbero nella stessa cartella, tracce mancanti nella numerazione. Per le compilation (Album Artist "Various Artists") genere e artista non vengono controllati. L'indicatore nella barra apre l'elenco; un clic su un problema seleziona le tracce coinvolte, così una sola modifica le corregge tutte.
- Selezione multipla con Maiusc o Cmd/Ctrl + clic sul numero di riga. Una modifica in una cella di una riga selezionata vale per tutte le righe selezionate (testo e commento).
- Pulsante **⇩ tutti** nell'intestazione di Album Artist, Album, Genere e Anno: applica il valore della riga attiva a tutte le righe, di tutti gli album.
- Colonne allargabili trascinando il bordo destro dell'intestazione: le altre colonne si spostano a destra senza restringersi. Doppio clic sul bordo per tornare alla larghezza iniziale. Le larghezze vengono ricordate dal browser.
- **Reset** per riga (in modalità artista mantiene la release scelta per l'album) e **Reset tutti**.
- Opzione **Pulisci commenti incorporati**, con conferma prima del salvataggio.
- I file originali non vengono mai modificati: si ottengono copie.

### Salvataggio

- **Scarica ZIP** funziona in tutti i browser. Tutto lo ZIP viene costruito in memoria, quindi per librerie molto grandi (oltre 1-2 GB) conviene lavorare per artista.
- **Salva in cartella** compare solo nei browser che supportano la File System Access API (Chrome, Edge). Scrive direttamente nella cartella scelta, senza passare dalla memoria. Se nella cartella esiste già un file con lo stesso nome, viene sovrascritto.

## Formati e limiti

- **MP3**: lettura e scrittura diretta (ID3v2.3). Vengono conservati titolo, artista, album artist, album, traccia, disco, genere, anno, il primo commento e la copertina. Altri frame (testi, contatori, ecc.) non vengono mantenuti.
- **FLAC, M4A, Ogg, Opus**: lettura e scrittura tramite ffmpeg compilato per il browser (WebAssembly). Il motore pesa circa 30 MB e viene scaricato solo la prima volta che serve. L'audio viene copiato, mai ricodificato, e i tag non modificati (ReplayGain, copertina, ecc.) restano. Il numero totale di tracce ("3/12") viene ridotto a "3". Ogni file passa dalla memoria del browser, quindi file molto grandi (centinaia di MB) possono essere lenti.
- Il browser non permette di impostare l'intestazione `User-Agent` con il tuo indirizzo email per MusicBrainz. Le richieste sono limitate a una al secondo, quindi le cartelle artista grandi richiedono tempo.

## Sviluppo

```
python3 -m http.server 8000     # poi apri http://localhost:8000
node --test tests/core.test.mjs # test della logica
python3 tests/e2e.py            # MP3, test completo in Chrome (playwright, mutagen)
python3 tests/e2e_formats.py    # FLAC, M4A, Ogg, Opus (serve anche ffmpeg)
```

Struttura: `js/core.js` (pulizia e parsing), `js/scan.js` (modalità, righe, dischi, scelte MusicBrainz, piano di salvataggio), `js/validate.js` (controllo di coerenza), `js/tags.js` (lettura e scrittura dei tag, MP3), `js/ffmpeg.js` (FLAC, M4A, Ogg, Opus), `js/musicbrainz.js`, `js/input.js` (drag and drop e selettori), `js/app.js` (interfaccia). Le librerie in `vendor/` sono `browser-id3-writer`, `jsmediatags`, `JSZip` e `ffmpeg.wasm`. Il nucleo di ffmpeg è GPL-2.0-or-later: vedi `vendor/NOTICE.md`.

### Versione

Il numero di versione compare accanto al nome dell'app (definito in `js/version.js`). Se non corrisponde all'ultima versione qui sotto, il browser sta usando file vecchi: ricarica con Cmd+Maiusc+R (Ctrl+Maiusc+R su Windows).

| Versione | Data | Novità |
|---|---|---|
| 1.7.0 | 21/12/2026 | Colonne allargabili |
| 1.6.0 | 21/12/2026 | Numero di versione accanto al nome dell'app |
| 1.5.0 | 21/12/2026 | Lettura dei nomi tipo `ARTISTA___01_Titolo_-_altro_128k` |
| 1.4.0 | 21/12/2026 | Tag disco con il solo numero del disco, senza il totale |
| 1.3.0 | 21/12/2026 | Dischi da sottocartelle, nomi file e tag; controllo di coerenza con popup; MusicBrainz per album |
| 1.2.0 | 21/12/2026 | Icona dell'app |
| 1.1.0 | 21/12/2026 | FLAC, M4A, Ogg, Opus; nuova grafica |
| 1.0.0 | 21/12/2026 | Prima versione web (MP3) |

### Icona e installazione

L'icona è in `icons/` (favicon, logo, icona per l'installazione). Grazie a `manifest.json`, Chrome ed Edge possono installare la pagina come app, e Safari su macOS può aggiungerla al Dock: in entrambi i casi compare questa icona.

### Pubblicazione

Su GitHub: Settings → Pages → Source: Deploy from a branch → `main` / root. L'app non richiede build.
