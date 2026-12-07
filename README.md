# Story-Rangliste – die besten Videospielgeschichten 2011–2026

Statische Web-App (ohne Backend), gehostet auf GitHub Pages.

Titel mit Status „Bereits gespielt“ oder „Video geschaut“ **und** Wertung verlassen die Rangliste automatisch und landen im Bereich „Erledigt“. Dort lässt sich die Wertung ändern; „Zurück“ holt den Titel ans Listenende (Wertung wird gelöscht).
**Sortierung:** Über das Feld „Sortierung“ lässt sich die Ansicht nach Spielzeit, Jahr oder Titel ordnen. Das ändert nur die Anzeige, die eigene Rangfolge (Nummern) bleibt bestehen. Ziehen ist nur in der eigenen Rangfolge möglich.

**Titel hinzufügen:** „+ Titel hinzufügen“ sucht im Reserve-Pool sowie in entfernten und erledigten Titeln und fügt den gewählten Titel an einer frei wählbaren Position ein. Fehlt ein Spiel ganz, lässt es sich als eigener Titel erfassen (ohne Cover). Eigene Titel liegen nur im Browser (localStorage) bzw. im JSON-Export, nicht in `games.json`. „Zurücksetzen“ löscht sie.

Live: https://mallb-dev.github.io/story-rangliste/ (nach Einrichtung, siehe unten)

| Datei | Zweck |
|---|---|
| `index.html`, `app.js`, `style.css` | App |
| `games.json` | Startliste (`"liste": "start"`) + Reserve-Pool (`"liste": "reserve"`) |
| `pruefliste.md` | Ergebnis des letzten RAWG-Abgleichs (entsteht beim ersten Lauf) |
| `tools/rawg-sync.mjs` | RAWG-Abgleich (Covers, Jahr, Plattformen) |
| `.github/workflows/rawg-sync.yml` | Workflow „RAWG-Abgleich“ (manuell) |
| `.github/workflows/pages.yml` | Deployment auf GitHub Pages (bei Push auf `main`) |

## Einmalige Einrichtung

1. **API-Key hinterlegen:** Settings → Secrets and variables → Actions → *New repository secret*
   Name: `RAWG_API_KEY`, Wert: Key von https://rawg.io/apidocs. Der Key steht nie im Code.
2. **Pages aktivieren:** Settings → Pages → Source: **GitHub Actions**.
3. **Actions mit Schreibrecht:** Settings → Actions → General → Workflow permissions: **Read and write permissions** (damit der RAWG-Workflow committen darf).
4. Actions → „GitHub Pages Deployment“ → *Run workflow* (danach läuft es bei jedem Push auf `main` automatisch).

## Workflow starten (RAWG-Abgleich)

1. Tab **Actions** → **RAWG-Abgleich (Covers & Prüfliste)** → **Run workflow** (Branch `main`).
2. Option *Nur Titel ohne RAWG-ID* aktivieren, wenn nur neue Pool-Titel abgeglichen werden sollen.
3. Das Skript schreibt `rawgId`, `rawgSlug` und `cover` in `games.json`, committet automatisch und startet danach das Deployment.

Angaben in der Liste (Jahr, Plattformen) werden **nie** überschrieben. Abweichungen landen im Feld `pruefen` (Präfix `RAWG:`) und erscheinen in der App als „(prüfen)“.

## Prüfliste ansehen

- Im Workflow-Lauf: **Summary** (Nicht gefunden · Unsichere Zuordnungen · Abweichung Jahr · Abweichung Plattformen · Manuelle Hinweise).
- Oder die Datei [`pruefliste.md`](pruefliste.md) im Repo.

Korrigieren:
- **Falsche Zuordnung** (z. B. Original statt Remake): beim Spiel `"rawgSlugFix": "<slug>"` eintragen (Slug = letzter Teil der RAWG-URL) und Workflow erneut starten.
- **Falsches Jahr/Plattform in der Liste:** in `games.json` korrigieren, Workflow erneut starten (die `RAWG:`-Hinweise werden neu berechnet).
- **Hinweis ist geprüft und in Ordnung** (z. B. RAWG kennt eine spätere Portierung nicht): exakten `RAWG: …`-Text aus `pruefen` in das Feld `"bestaetigt": [ … ]` verschieben – er wird künftig nicht mehr gemeldet.
- Manuelle Hinweise (ohne `RAWG:`-Präfix) bleiben erhalten, bis du sie selbst löschst.

## Pool erweitern

Neuen Eintrag in `games.json` am Ende ergänzen (Reihenfolge der Reserve = Reihenfolge bei „+10 Titel“):

```json
{
  "id": "eindeutige-id",
  "liste": "reserve",
  "title": "Offizieller Titel (englisch, wie bei RAWG)",
  "year": 2024,
  "platforms": ["PC", "PS5", "Xbox Series X|S"],
  "genre": "Action-Adventure",
  "hours": 15,
  "story": "1–2 Sätze ohne Spoiler.",
  "pruefen": [],
  "rawgId": null,
  "rawgSlug": null,
  "cover": null
}
```

Regeln: Jahr 2011–2026 · nur Plattformen `PC`, `Xbox Series X|S`, `Xbox One`, `PS4`, `PS5`, `Nintendo Switch`, `Nintendo Switch 2`, `Meta Quest 3` · kein Horror (Ausnahme: Story-Spiele mit einzelnen Horror-Elementen) · kein Duplikat (Ports/Definitive/GOTY = gleicher Eintrag; Remake/Remaster darf eigener Eintrag sein, dann `"typ": "remake"` bzw. `"remaster"`). Unsichere Angaben als Text in `pruefen` vermerken. Optional: `"hinweis"` (Zusatzinfo in der Detailansicht).

Danach Workflow mit *Nur Titel ohne RAWG-ID* starten. Gespeicherte Nutzerdaten (localStorage) bleiben erhalten; neue Titel erscheinen über „+10 Titel“.

## Lokal testen

```bash
python3 -m http.server 8000   # dann http://localhost:8000
```
(Direktes Öffnen per Doppelklick funktioniert nicht, da `games.json` per fetch geladen wird.)

Datenquelle für Abgleich und Cover: [RAWG](https://rawg.io).
