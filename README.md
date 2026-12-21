# MP3 Metadata Organizer

Web app per pulire, rinominare e correggere i tag dei file MP3 (download Spoticatch, SpotiSaver, spotdown e simili), con ricerca opzionale su MusicBrainz. Funziona interamente nel browser: i file non vengono caricati su nessun server. Solo le ricerche su MusicBrainz escono dal computer.

È la traduzione in JavaScript dell'app desktop Python, conservata in `legacy/` come riferimento.

## Uso

1. Apri `index.html` da un server web (vedi sotto) oppure la pagina pubblicata con GitHub Pages.
2. Trascina nella pagina un file, una cartella playlist o una cartella artista, oppure usa **File audio** e **Cartella**.
3. Modifica la tabella, scegli se serve una fonte **MusicBrainz** per ogni riga, poi salva.

Modalità riconosciute in automatico:

| Input | Modalità | Nome del file in uscita |
|---|---|---|
| un solo file | file singolo | `Artista - Titolo - Anno.mp3` |
| cartella con MP3 direttamente dentro | playlist | `Artista - Titolo - Anno.mp3` |
| cartella con sottocartelle album (anche `CD1`, `Disc 2`) | artista | `Album - Anno/NN - Titolo.mp3` (`D-NN` se multi disco) |

### Funzioni

- Pulizia dei watermark (`[Spoticatch]`, `(SPOTISAVER)`, `spotdown.org`, underscore) in tutte le modalità.
- Numero di traccia e disco ricavati dal nome file, solo in modalità artista. Ordinamento numerico.
- Il nome della cartella dell'album ha la priorità sul tag album esistente.
- Ricerca MusicBrainz automatica in background. Menu **Fonte (MB)** per riga: `Originale` o `MusicBrainz n/N`. Se scegli un candidato con un album diverso, la traccia finisce nella cartella di quell'album.
- Selezione multipla con Maiusc o Cmd/Ctrl + clic sul numero di riga. Una modifica in una cella di una riga selezionata vale per tutte le righe selezionate (testo e commento).
- Pulsante **⇩ tutti** nell'intestazione di Album Artist, Album, Genere e Anno: applica il valore della riga attiva a tutte le righe.
- **Reset** per riga e **Reset tutti**.
- Opzione **Pulisci commenti incorporati**, con conferma prima del salvataggio.
- I file originali non vengono mai modificati: si ottengono copie.

### Salvataggio

- **Scarica ZIP** funziona in tutti i browser. Tutto lo ZIP viene costruito in memoria, quindi per librerie molto grandi (oltre 1-2 GB) conviene lavorare per artista.
- **Salva in cartella** compare solo nei browser che supportano la File System Access API (Chrome, Edge). Scrive direttamente nella cartella scelta, senza passare dalla memoria.

## Limiti attuali

- Solo MP3. FLAC, Ogg, Opus e M4A sono presenti nella versione Python e si possono aggiungere.
- I tag vengono riscritti come ID3v2.3. Vengono conservati titolo, artista, album artist, album, traccia, disco, genere, anno, il primo commento e la copertina. Altri frame (testi, contatori, ecc.) non vengono mantenuti.
- Il browser non permette di impostare l'intestazione `User-Agent` con il tuo indirizzo email per MusicBrainz. Le richieste sono limitate a una al secondo, quindi le cartelle artista grandi richiedono tempo.

## Sviluppo

```
python3 -m http.server 8000     # poi apri http://localhost:8000
node --test tests/core.test.mjs # test della logica
python3 tests/e2e.py            # test completo in Chrome (playwright, mutagen)
```

Struttura: `js/core.js` (pulizia e parsing), `js/scan.js` (modalità, righe, piano di salvataggio), `js/tags.js` (lettura e scrittura ID3), `js/musicbrainz.js`, `js/input.js` (drag and drop e selettori), `js/app.js` (interfaccia). Le librerie in `vendor/` sono `browser-id3-writer`, `jsmediatags` e `JSZip`, con le rispettive licenze.

### Pubblicazione

Su GitHub: Settings → Pages → Source: Deploy from a branch → `main` / root. L'app non richiede build.
