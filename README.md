# Jellyfin-Plugin „Bewertungen“

Filme und Serien in Jellyfin 12.4 mit **0.5–5 Sternen** bewerten. Wozu? Wird der Speicher knapp, sieht man sofort,
was schlecht bewertet ist und weg kann. Gut Bewertetes erscheint als **Empfehlung** für die anderen.

## Funktionen

| Funktion | Wo |
|---|---|
| Schnitt, Anzahl und eigene Bewertung auf der Detailseite, Button „Bewerten“ | Web-Clients |
| Popup nach dem Film (ab 90 %) bzw. nach der letzten Folge einer Serie | Web-Clients |
| Reihe „Empfehlungen“ zuoberst auf der Startseite | Web-Clients |
| Kachel „Empfehlungen“ unter My Media; Admins: Tab „Aufräumen“ | Web-Clients |
| Sammlung „Empfehlungen“ (automatisch gepflegt) | **alle** Clients, auch Android TV / Apple TV |
| Aufräum-Liste: alle bewerteten Titel, schlechteste zuerst, mit Grösse | Dashboard → Plugins → Bewertungen |

Bedienung: Klick auf die linke bzw. rechte Sternhälfte, oder ←/→ (0.5er-Schritte), 1–5, Enter.

Web-Clients = Browser, Jellyfin Media Player, Handy-Apps, LG webOS, Samsung Tizen, Xbox.
Native TV-Apps (Android TV, Fire TV, Apple TV) laden keine Plugin-Oberflächen – dort ist nur die Sammlung sichtbar.

## Einstellungen (Dashboard → Plugins → Bewertungen)

- Empfehlung ab einem Schnitt **über** X (Standard 3.5)
- Mindestanzahl Bewertungen (Standard 1)
- Popup nach dem Film an/aus
- Empfehlungsreihe (non-TV), Empfehlungsbibliothek (non-TV), Empfehlungsbibliothek (TV)

## Installation

1. **Dashboard → Plugins → Repositories → +**
   URL: `https://raw.githubusercontent.com/patrikaeberli/jellyfin-plugin-ratings/main/manifest.json`
2. **Katalog → Bewertungen → Installieren**, Jellyfin neu starten, im Browser Ctrl+F5

## Neue Version veröffentlichen

```bash
git pull
git add . && git commit -m "Beschreibung" && git push
git tag -a v1.0.1 -m "Was ist neu" && git push origin v1.0.1
```

## Daten

Bewertungen: `/var/lib/jellyfin/plugins/configurations/Ratings/ratings.json` – bleibt bei Updates/Deinstallation erhalten.

## API

| Methode | Pfad | Wer |
|---|---|---|
| GET | `/Ratings/Items/{id}` | eingeloggt |
| POST | `/Ratings/Items/{id}` `{ "stars": 3.5 }` | eingeloggt |
| DELETE | `/Ratings/Items/{id}` | eingeloggt (eigene) |
| GET | `/Ratings/Recommendations` | eingeloggt |
| GET | `/Ratings/Overview` | Admin |
