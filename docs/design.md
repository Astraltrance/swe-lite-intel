# Swe Lite Intel – design

2026-12-29. Status: godkänd av användaren 2026-12-29.

## Varför

Swe Lite Intel ger en enkel överblick: siffror, inte textnyheter, samlat på en sida.

## Mål

- En sida med mätvärden i tre kolumner: Föregående, Nu, Nästa.
- Nästa visas bara när värdet är känt eller har en prognos. Annars ett streck.
- Användaren väljer ort. Alla ortsberoende värden följer orten.
- Säkerhet och integritet är krav från första versionen.

## Ingår inte

Nyhetsflöden, Polisens händelser, jordglob, diagram, historikarkiv, export, användarkonton, AI.

Det får inte hända att gamla värden ser aktuella ut, eller att värden från en annan ort än den valda visas.

## Mätvärden

| Grupp | Värden | Följer orten |
|---|---|---|
| Väder | Temperatur, känns som, vind, vindbyar, lufttryck vid havsnivå, nederbörd, regnrisk (även snö), snödjup | Ja |
| Luft | Luftkvalitet, UV-index, pollen (högsta av al, björk, gräs och gråbo) | Ja |
| Solen | Soluppgång och solnedgång (klockslag), riktning för uppgång och nedgång (grader), dagsljus, soltimmar, om dagarna blir ljusare eller mörkare (minuter mot dagen före) | Ja |
| Årstid och måne | Astronomisk årstid, månfas, hur stor del av månen som lyser | Nej |
| El och drivmedel | Elpris nu, dygnets högsta elpris, dygnets billigaste timme (starttid och snittpris) | Ja, via elområde |
| El och drivmedel | Bensin 95, diesel (listpris) | Nej |
| Ekonomi | Euro, dollar, pund, styrränta, inflation (KPIF, årstakt) | Nej |
| Rymd och jord | Kp-index, solvind, jordskalv M4,5+ | Nej |
| Säkerhet | VMA, terrorhotnivå, kända utnyttjade sårbarheter | Nej, nationella eller globala |

Vind och vindbyar anges i m/s. Varje mätvärde har en egen ikon.

Vädret visas per dygn:

- Temperatur, vind, lufttryck och luftkvalitet: gårdagens medel, aktuellt värde, väntat medel i morgon.
- Vindbyar: dygnets högsta i går, i dag och i morgon.
- Nederbörd: total mängd i går, i dag och i morgon.
- Känns som: räknas ut från temperatur och vind med den internationella vindkylaformeln. Över 10 °C eller under 1,3 m/s visas vanlig temperatur.
- Regnrisk: högsta risken under någon timme, för resten av i dag och för i morgon. I går har ingen risk och visas med streck.
- Snödjup, UV-index och pollen: i går, i dag och i morgon. UV och pollen är dygnets högsta. Pollen är noll eller saknas utanför säsongen.
- För vindbyar och nederbörd omfattar i dag även prognosen för resten av dygnet.

För övriga värden är Föregående förra kvarten för elpris, i går för dagsvärden och senaste avvikande pris eller kurs för drivmedel och valuta.

Solens riktning räknas ut från ortens läge och datumet, med 0° norr, 90° öster, 180° söder och 270° väster, och gäller plan horisont. När solen inte går upp eller ned visas ett streck och en förklaring.

Billigaste timmen är de fyra kvartar i rad som har lägst snittpris under dygnet. För morgondagen visas streck tills priserna är publicerade, oftast efter klockan 13.

För styrräntan visas datumet för nästa besked, men aldrig en gissad ränta. Inflationen uppdateras en gång i månaden.

Överst visas datum och tid i svensk tid, i formatet `2026-12-29 17:00:05`. Klocka, årstid och måne räknas ut i webbläsaren och fungerar även offline.

## Utseende

Användaren arbetar vidare med förslag G, Horisonten (`G.dc.html` i prototypen). Mörkt läge är förvalt och ljust läge finns.

- Namnet står på en horisont. Direkt under ligger dygnets solskala 00–24 med ett streck per timme, dagsljus i gult och gryning och skymning i egna fält bredvid. Klockan följer markeringen för nu.
- Linjen på varje rad visar om värdet stiger eller faller från föregående till nästa, inte hur mycket.
- Snabbmenyn är en linje med en ikon per grupp och en knapp till toppen. Samma ikon står framför gruppens rubrik.

### Inställningar

Knappen Inställningar öppnar en meny med läge (mörkt eller ljust) och fyra färgteman. Alla teman har båda lägena.

- Blå timmen (visas första gången, i mörkt läge), Varsel, Tunnelbana (en färg per grupp) och Månsken.
- Ett tema ändrar bara färger, aldrig innehåll eller placering. Text har minst 4,5:1 i kontrast. Ikoner, linjer och knappkanter har minst 3:1, även vid hovring och fokus.
- Valet sparas bara i användarens webbläsare. Ett okänt sparat värde ignoreras och Blå timmen visas.

## Hitta snabbt

- Varje grupp går att fälla ihop genom att trycka på rubriken. En knapp fäller ihop eller visar alla.
- En rad med snabbknappar, en per grupp, följer med när man rullar. Knappen öppnar gruppen om den är hopfälld och hoppar dit.
- Vilka grupper som är hopfällda sparas bara i användarens webbläsare.

## Val av ort

- Sökbar lista med centralorten i Sveriges 290 kommuner. Startort: Stockholm.
- Valet sparas bara i användarens webbläsare och skickas aldrig någonstans.
- Elområdet föreslås utifrån orten och kan ändras, eftersom gränserna inte alltid följer kommunerna.
- Vid byte av ort byts alla ortsberoende värden samtidigt. Saknas data för orten visas det tydligt. En annan orts värden visas aldrig i stället.

## Tillvägagångssätt

1. **Egen liten insamling (valt av användaren).** Ingen data samlas i repots historik.
2. Läsa en annan apps publicerade data. Mindre att bygga, men beroende av den appen.

För orterna övervägdes två lösningar:

1. **Insamling för 290 orter (valt av användaren).** Webbläsaren kontaktar bara appens egen sida.
2. Fri sökning på alla platser. Webbläsaren skulle då skicka vald plats och IP-adress till Open-Meteo.

## Så fungerar det

- Ett schemalagt GitHub Actions-jobb hämtar källorna varje timme och publicerar till GitHub Pages. Datafiler sparas aldrig som commits.
- Väder och elpris hämtas som tidsserier för minst två dygn. Appen väljer rätt timme eller kvart, så en utebliven körning ger inte genast luckor.
- Föregående värde för priser och kurser läses från källans egen historik eller från den senast publicerade filen.
- Väder för alla orter hämtas i samlade anrop, så glest att Open-Meteos gratisgräns hålls. Gränsen och villkoren kontrolleras före bygget.
- **Öppen risk:** den 29 december svarade Open-Meteo att dagsgränsen var nådd efter bara ett fåtal egna anrop. Den troliga orsaken är att gränsen räknas per IP-adress och att molnservrar delar adress. Samma sak kan hända i GitHub Actions. Hämtningen testas där först, och en reservkälla (SMHI eller MET Norway) väljs innan resten byggs.
- Appen laddar bara den valda ortens fil och de gemensamma värdena.
- Den går att lägga till på startskärmen och visar senast hämtade värden offline, märkta med ålder.

## Säkerhetskrav

- Inga nycklar eller personuppgifter. Hemlighetsskanning och push-skydd slås på.
- Insamlingen har bara läsrätt. Bara publiceringsjobbet får publicera till Pages.
- Ett separat veckojobb håller schemat igång, eftersom GitHub stänger av scheman i publika repon efter 60 dagar utan aktivitet. Det får bara rättigheten `actions: write`.
- Åtgärder i GitHub Actions låses till exakta versioner. Inga tredjepartsskript i webbläsaren.
- Strikt innehållspolicy: webbläsaren får bara kontakta appens egen adress.
- Varje källa valideras: https, storleksgräns, tidsgräns, tillåtna fält och rimliga talgränser. NaN och oändliga tal stoppas.
- All extern text visas som text, aldrig som HTML.
- Fel i en källa påverkar inte de andra.
- Egna namn för lokal lagring och offlinecache, så att appen inte krockar med andra appar på samma webbadress.
- Tester och säkerhetskontroller måste vara godkända före publicering. Schemalagda körningar hoppar över testerna om exakt samma version redan har klarat dem.
- Integritetspolicy från första versionen.

## Klart när

- Alla 290 orter ger värden för rätt ort och rätt elområde.
- Test visar att tomt svar, fel format, avbrott och gamla data hanteras synligt.
- Sidan fungerar vid 320, 360, 768 och 1280 px, med tangentbord och offline.
- Webbläsaren gör inga anrop till andra adresser.

## Överlåts till bygget

Filindelning, exakta talgränser, gruppering av anrop och testverktyg. Befintlig insamlingskod återanvänds där den passar.
