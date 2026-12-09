# Punktezettel

Doppelkopf-Punktezettel als WebApp (und PWA) für 3 bis 6 Spieler — läuft nach dem ersten Laden komplett offline, ohne Konto und ohne Server. Alle Daten bleiben im Browser.

## Features

- Spieler in Sitzreihenfolge anlegen und festlegen, wer zuerst gibt
- Geben reihum; bei 5 Spielern setzt der Geber aus, bei 6 der Geber und wer ihm gegenübersitzt (pro Runde änderbar)
- Runden erfassen: Spielwert N und Gewinner antippen, die Punkte ergeben sich
  - 2 gegen 2: ±N, Solo (1 gegen 3): ±3N für den Solisten, ∓N für die anderen; mit 3 Spielern ±2N / ∓N
- Bockrunden: „+ Bockrunde“ verdoppelt die nächsten Hände (eine pro Spieler); pro Runde abwählbar
- Runden nachträglich bearbeiten oder löschen, „Rückgängig“ für jede Änderung
- Tabelle, Verlauf (Grafik) und Statistik
- Hell-/Dunkel-Design, Installation als App möglich

N ist der Spielwert ohne Bock: Re/Kontra und Sonderpunkte vorher einrechnen, Bock wird in der App gewählt.

## Entwicklung

Keine Abhängigkeiten, kein Build. Node ≥ 20 nur für die Tests.

```sh
python3 -m http.server 8080      # statischer Server auf http://localhost:8080
node --test test/*.test.js       # Logik, Speicherung und App-Abläufe (node:test)
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node test/ui-check.js
                                 # Browser-Check: bedient die App in Headless-Chrome (Node ≥ 22),
                                 # SCREENSHOTS=ordner speichert Bildschirmfotos
```

## Deployment

Beliebiger statischer Host. Für Offline-Nutzung (Service Worker) ist HTTPS nötig (localhost ausgenommen). Nach Änderungen an ausgelieferten Dateien `CACHE` in `sw.js` hochzählen, sonst bleiben installierte Apps auf dem alten Stand.

Gespeicherte Spiele aus älteren Versionen werden beim Start gelöscht.

## AI Disclosure
Komplett KI-Slop - kein Human in the loop. Veröffentlicht falls es noch jemand braucht.
