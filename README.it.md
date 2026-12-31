# Scudo

Uno userscript che blocca popup, pubblicità e altri fastidi del web, senza raccogliere dati.

[Read in English](README.md)

## Cosa fa

- **Popup:** blocca popup, popunder, livelli invisibili che rubano il click e le trappole dei player di streaming. Un piccolo avviso ti permette di aprire comunque la pagina o di consentire il sito.
- **Pubblicità e tracker:** nasconde le pubblicità comuni e ferma le chiamate ai domini di pubblicità e tracciamento più noti. I [filtri del Pi-hole](#usarlo-con-pi-hole) aggiungono circa 100.000 domini.
- **Fastidi:** rifiuta i cookie banner (o li nasconde), dice no alle richieste di notifiche e nasconde popup delle newsletter, video che ti seguono e piccoli video che partono da soli.
- **Link puliti:** toglie `utm_`, `fbclid`, `gclid` e codici di tracciamento simili.
- **YouTube:** toglie le pubblicità nei video e i riquadri sponsorizzati. Una modalità concentrazione, facoltativa, mostra solo gli argomenti che scegli.

Dal menu di Tampermonkey puoi spegnere una per una le funzioni per tracker, YouTube e fastidi, consentire i popup su un sito o spegnere Scudo su un sito. Il menu è in italiano o in inglese, secondo la lingua del browser.

## Installare

1. Installa [Tampermonkey](https://www.tampermonkey.net/).
2. In Chrome apri i dettagli dell'estensione Tampermonkey e attiva **Consenti script utente**.
3. Apri [scudo.user.js](https://raw.githubusercontent.com/MindfulLearner/scudo/main/scudo.user.js) e premi **Installa**.

## Usarlo con Pi-hole

Scudo funziona da solo, ma sta bene insieme a [Pi-hole](https://pi-hole.net/). Pi-hole blocca interi domini per tutti i dispositivi di casa. Scudo si occupa di quello che il DNS non vede: popup, livelli sopra la pagina e pubblicità servite dal sito stesso.

Pi-hole può anche ospitare i filtri EasyList per Scudo. Sul Pi-hole:

```sh
curl -O https://raw.githubusercontent.com/MindfulLearner/scudo/main/pihole/build_filters.py
sudo python3 build_filters.py /var/www/html/scudo
```

Poi, nel browser:

1. Apri il menu di Tampermonkey e scegli **Filtri dal tuo Pi-hole**.
2. Scrivi `http://pi.hole/scudo`, oppure usa l'indirizzo IP del tuo Pi-hole.
3. Quando Tampermonkey lo chiede, consenti la connessione al tuo Pi-hole.

Rilancia il secondo comando quando vuoi filtri freschi, per esempio una volta a settimana con cron. Scudo controlla se c'è una versione nuova ogni 12 ore.

- Servono Python 3 e circa 120 MB di memoria libera. Se il Pi-hole è piccolo, lancialo su un altro computer e copia la cartella.
- Non serve la password del Pi-hole: sono semplici file statici, e qualsiasi server web può ospitarli.

## Privacy

- Di base Scudo non si collega a niente. Se imposti l'indirizzo dei filtri, scarica file solo da lì.
- Tampermonkey controlla in questo repository se c'è una versione nuova dello script. Si può spegnere nelle sue impostazioni.
- Le impostazioni e le statistiche facoltative restano in Tampermonkey, nel tuo browser.

## Limiti

- I popup verso altri siti sono bloccati anche quando clicchi tu: per alcune finestre «Accedi con...» serve premere una volta **Consenti su questo sito**.
- YouTube cambia spesso, e il blocco delle pubblicità può smettere di funzionare finché lo script non viene aggiornato.
- Uno userscript non può bloccare tutte le richieste di rete. Per quello usa anche Pi-hole o un adblock completo.

## Sviluppo, crediti e licenza

Le istruzioni per le prove e i crediti sono nel [README in inglese](README.md#development). Licenza: [GPL-3.0-or-later](LICENSE).
