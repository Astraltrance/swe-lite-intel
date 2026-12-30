# Swe Lite Intel

Svenska och globala mätvärden på en sida, i tre kolumner: **Föregående**, **Nu** och **Nästa**. Väder, luft, sol och elpris följer den ort du väljer bland Sveriges 290 centralorter.

Ersätter inte officiella varningssystem.

## Så fungerar det

- `collector/` hämtar värdena varje timme i GitHub Actions och skriver kontrollerade datafiler. Bara Pythons standardbibliotek används.
- `site/` är sidan. Den läser bara filer från sin egen adress och har inga beroenden.
- `tests/` innehåller testerna. Playwright används bara där.
- `docs/` innehåller designen.

## Köra testerna

```
python3 -m unittest -b
node --test tests/*.test.mjs
npm ci --ignore-scripts && npx playwright test
```

## Publicering

`publish.yml` testar varje ändring. Den publicerar bara när repots variabel `SWE_LITE_PUBLISH` är `on`.

## Underhåll

Riksbankens beskedsdatum i `site/rate-dates.json` fylls på en gång per år. Testerna varnar när mindre än 60 dagar återstår.

## Licenser

Koden har ingen öppen licens. Den går att läsa, men inte att återanvända utan tillstånd.

Typsnittet Archivo används enligt SIL Open Font License, se `site/fonts/OFL.txt`.
