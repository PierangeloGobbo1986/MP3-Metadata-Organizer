# MP3 Metadata Organizer

Web app per pulire, rinominare e correggere i tag di file MP3, FLAC, M4A, Ogg e Opus (download Spoticatch, SpotiSaver, spotdown e simili), con ricerca opzionale su MusicBrainz. Funziona interamente nel browser: i file non vengono caricati su nessun server e solo le ricerche su MusicBrainz escono dal computer. I file originali non vengono mai modificati: si ottengono copie in uno ZIP.

È nata come traduzione in JavaScript dell'app desktop Python, conservata in `legacy/` solo come riferimento e non più mantenuta.

## Uso

1. Apri la pagina pubblicata con GitHub Pages, oppure `index.html` da un server web locale (vedi *Sviluppo*).
2. Trascina nella pagina un file, una cartella playlist o una cartella artista, oppure usa **File audio** e **Cartella**.
3. Correggi la tabella. Se serve, scegli una fonte **MusicBrainz**: una release per album in modalità artista, un candidato per traccia nelle playlist.
4. Risolvi le celle in rosso, controlla gli avvisi in arancione, poi premi **Scarica ZIP**.
5. Premi **⌂ Home** per tornare alla pagina iniziale e trascinare la cartella successiva. Se ci sono modifiche non ancora salvate nello ZIP, viene chiesta conferma (lo stesso vale se trascini nuovi file sulla tabella).

Modalità riconosciute in automatico:

| Input | Modalità | Nome del file in uscita |
|---|---|---|
| un solo file | file singolo | `Artista - Titolo - Anno.mp3` |
| cartella con i brani direttamente dentro | playlist | `Artista - Titolo - Anno.mp3` |
| cartella con sottocartelle album | artista | `Album - Anno/NN - Titolo.mp3` (`D-NN - Titolo` se multidisco) |
| cartella album con sole sottocartelle disco (`Disco 1`, `CD2`) | artista, un album | come sopra |

## Funzioni

### Lettura dei file

- Pulizia dei watermark (`[Spoticatch]`, `(SPOTISAVER)`, `spotdown.org`, underscore) in tutte le modalità.
- Il nome della cartella dell'album ha la priorità sul tag album dei file; l'artista viene dalla cartella dell'artista.
- Numero di traccia e titolo letti dal nome del file quando i tag non li hanno. Nomi riconosciuti: `01 - Titolo`, `2-05 - Titolo` (disco 2, traccia 5) e `ARTISTA___01_Titolo_-_altro_128k`, tipico dei file salvati da alcuni downloader: in quest'ultimo caso il titolo è il testo tra il numero e il primo ` - `, e il resto (fonte, album, bitrate) viene scartato.
- Numero di disco (solo in modalità artista), preso in quest'ordine da una sottocartella dell'album (`Disco 1`, `CD2`, `Disc 1`, `Disk 2`, `CD1 - Bonus`), dal nome del file (`2-05 - Titolo`) o dai tag (`1/2`). Un album è multidisco se ha almeno due dischi diversi, o se i tag indicano 2 dischi o più. In uscita tutti i dischi stanno nella cartella dell'album (`1-05 - Titolo`, `2-01 - Titolo`) e il tag disco contiene solo il numero del disco, senza il totale. Un disco scritto a mano in tabella viene sempre salvato.
- Ordinamento numerico delle tracce (2 prima di 11).

### Modifica

- **Selezione**: clic sul numero di riga per una traccia, Maiusc+clic per un intervallo, Cmd+clic (Ctrl+clic su Windows) per aggiungere o togliere una traccia. Clic sul nome di un album (nella sua intestazione) per tutte le sue tracce, Cmd+A fuori dalle celle per tutte le tracce.
- **Modifica multipla**: un valore scritto in una cella di una traccia selezionata vale per tutte le tracce selezionate.
- **⇩ selezionate** (intestazioni di Album Artist, Album, Genere, Anno): copia il valore della riga attiva, quella col numero in grassetto, nelle sole tracce selezionate.
- **Annulla**: Cmd+Z (Ctrl+Z su Windows) o il pulsante **↶ Annulla** tornano indietro di un passo: modifiche, ⇩ selezionate, scelte MusicBrainz, Reset, Reset tutti, avvisi segnati come risolti. Mentre stai ancora scrivendo in una cella, Cmd+Z annulla prima la digitazione.
- **Reset** per riga (in modalità artista mantiene la release scelta per l'album) e **Reset tutti**.
- **Colonne allargabili**: trascina il bordo destro di un'intestazione; le altre colonne si spostano a destra senza restringersi. Doppio clic sul bordo per la larghezza iniziale. Le larghezze vengono ricordate dal browser.

### MusicBrainz

Ricerca automatica in background, una richiesta al secondo. In modalità artista si sceglie una release per album, nella sua intestazione: imposta album, anno e album artist su tutte le tracce, e titolo e artista di ogni traccia abbinati per disco e numero. Nelle playlist il menu **Fonte (MB)** è per traccia. In entrambi i casi la scelta cambia solo i campi forniti da MusicBrainz.

### Controllo di coerenza

Attivo mentre lavori e prima del salvataggio. L'indicatore nella barra (`Tutto coerente`, oppure il numero di problemi e avvisi) apre l'elenco; un clic su una voce seleziona le tracce coinvolte, così una sola modifica le corregge tutte.

- **Problemi** (rosso, bloccano il salvataggio), per ogni album in modalità artista: Album, Anno, Album Artist o Genere diversi tra le tracce; numero di traccia mancante o ripetuto sullo stesso disco; disco presente solo su alcune tracce; titolo vuoto.
- **Avvisi** (arancione, non bloccano): Album Artist diverso tra album dello stesso artista, Artista che non contiene l'Album Artist (i featuring vanno bene), due album che finirebbero nella stessa cartella, tracce mancanti nella numerazione, nomi di file ripetuti nelle playlist. Ogni avviso ha il pulsante **Risolto**, che lo nasconde una volta controllato (Cmd+Z per ripristinarlo); se la situazione cambia, l'avviso torna.
- Per le compilation (Album Artist "Various Artists") genere e artista non vengono controllati.

### Salvataggio

**Scarica ZIP** crea un file ZIP con le copie rinominate e i tag corretti, già nelle cartelle degli album, e lo scarica nella cartella Download. Con **Pulisci commenti incorporati** attivo, i commenti dei file vengono tolti (con conferma). Lo ZIP viene costruito in memoria: per librerie molto grandi (oltre 1-2 GB) conviene lavorare un artista alla volta.

## Formati e limiti

- **MP3**: lettura e scrittura diretta (ID3v2.3). Vengono conservati titolo, artista, album artist, album, traccia, disco, genere, anno, il primo commento e la copertina. Altri frame (testi, contatori, ecc.) non vengono mantenuti.
- **FLAC, M4A, Ogg, Opus**: lettura e scrittura tramite ffmpeg compilato per il browser (WebAssembly). Il motore pesa circa 30 MB e viene scaricato solo la prima volta che serve. L'audio viene copiato, mai ricodificato, e i tag non toccati dalla tabella (ReplayGain, copertina, ecc.) restano. Il numero totale di tracce ("3/12") viene ridotto a "3". Ogni file passa dalla memoria del browser, quindi file molto grandi (centinaia di MB) possono essere lenti.
- MusicBrainz: il browser non permette di inviare un `User-Agent` personalizzato, e le richieste sono limitate a una al secondo, quindi le cartelle artista grandi richiedono tempo.

## Versione

Il numero di versione compare accanto al nome dell'app (definito in `js/version.js`). Se non corrisponde all'ultima versione qui sotto, il browser sta usando file vecchi: ricarica con Cmd+Maiusc+R (Ctrl+Maiusc+R su Windows).

| Versione | Data | Novità |
|---|---|---|
| 1.9.0 | 21/12/2026 | Pulsante Home al posto di File audio e Cartella, con conferma se ci sono modifiche non salvate |
| 1.8.0 | 21/12/2026 | ⇩ solo sulle tracce selezionate; selezione di album e di tutte le tracce; Annulla (Cmd+Z); Risolto sugli avvisi; tolto Salva in cartella; codice riorganizzato in moduli |
| 1.7.0 | 21/12/2026 | Colonne allargabili |
| 1.6.0 | 21/12/2026 | Numero di versione accanto al nome dell'app |
| 1.5.0 | 21/12/2026 | Lettura dei nomi tipo `ARTISTA___01_Titolo_-_altro_128k` |
| 1.4.0 | 21/12/2026 | Tag disco con il solo numero del disco, senza il totale |
| 1.3.0 | 21/12/2026 | Dischi da sottocartelle, nomi file e tag; controllo di coerenza con popup; MusicBrainz per album |
| 1.2.0 | 21/12/2026 | Icona dell'app |
| 1.1.0 | 21/12/2026 | FLAC, M4A, Ogg, Opus; nuova grafica |
| 1.0.0 | 21/12/2026 | Prima versione web (MP3) |

## Sviluppo

```
python3 -m http.server 8000     # poi apri http://localhost:8000
node --test tests/core.test.mjs # test della logica (Node 20 o più recente)
python3 tests/e2e.py            # MP3: prova completa in Chrome (playwright, mutagen)
python3 tests/e2e_formats.py    # FLAC, M4A, Ogg, Opus (serve anche ffmpeg)
```

L'app non richiede build: sono file statici. Ad ogni modifica pubblicata si aggiornano `js/version.js` e la tabella *Versione*.

### Struttura

| File | Compito |
|---|---|
| `index.html`, `css/style.css` | Pagina e stile |
| `js/app.js` | Avvio: caricamento dei file, Home, ricerche MusicBrainz, pulsanti, tastiera, drag and drop |
| `js/state.js` | Stato condiviso della pagina e piccole funzioni di supporto |
| `js/table.js` | Tabella: disegno, selezione, modifiche, ⇩ selezionate, larghezza colonne, evidenziazioni |
| `js/issues.js` | Controllo di coerenza a schermo: indicatore, finestra, Risolto, conferma prima di salvare |
| `js/history.js` | Annulla: ogni modifica passa da qui e può essere annullata |
| `js/save.js` | Creazione e scaricamento dello ZIP |
| `js/scan.js` | Logica: modalità, righe, dischi, scelte MusicBrainz, nomi e cartelle di uscita |
| `js/validate.js` | Logica: regole del controllo di coerenza |
| `js/core.js` | Logica: pulizia dei nomi, lettura di traccia, disco, titolo, cartelle |
| `js/tags.js`, `js/ffmpeg.js` | Lettura e scrittura dei tag (MP3; FLAC, M4A, Ogg, Opus) |
| `js/musicbrainz.js` | Ricerche su MusicBrainz, una al secondo |
| `js/input.js` | File e cartelle da selettori e drag and drop |
| `js/version.js` | Numero di versione |

I moduli di logica (`core.js`, `scan.js`, `validate.js`, `history.js`) non usano il browser e sono coperti dai test Node. Le librerie in `vendor/` sono `browser-id3-writer`, `jsmediatags`, `JSZip` e `ffmpeg.wasm`; il nucleo di ffmpeg è GPL-2.0-or-later: vedi `vendor/NOTICE.md`.

### Icona e installazione

L'icona è in `icons/` (favicon, logo, icona per l'installazione). Grazie a `manifest.json`, Chrome ed Edge possono installare la pagina come app, e Safari su macOS può aggiungerla al Dock: in entrambi i casi compare questa icona.

### Pubblicazione

Su GitHub: Settings → Pages → Source: Deploy from a branch → `main` / root.
