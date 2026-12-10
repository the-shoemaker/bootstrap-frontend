# Tagesplakat

Ein Dashboard als Plakat im Schweizer Stil: Wetter, Bitcoin, Katze, Ladestationen, Karte und ein Formular. `index.html` über einen lokalen Webserver öffnen, z. B. `python3 -m http.server`. Kein Build, keine API-Schlüssel.

Bibliotheken via CDN: Bootstrap 5.3.8 (Raster), jQuery 3.7.1 (DOM und Ajax, alles in `app.js`), Highcharts 11 (Fünf-Tage-Diagramm), Leaflet 1.9.4 (Karte), Schrift Archivo von Google Fonts. `ink.js` zeichnet die `<canvas>`-Elemente.

Jede Funktion hängt an einem Button und läuft beim Öffnen einmal von selbst.

- **Katzenbild**: The Cat API, `/v1/images/search`. Das Bild wird per CSS-Filter und einem Canvas-Punktraster als Halbton gedruckt; unter der Maus sitzt eine Lupe.
- **Bitcoin**: Preis in USD und CHF von CoinGecko (`/simple/price`). Die Kurve daneben zeigt drei Stunden Minutenkurse von Coinbase und läuft per WebSocket live weiter, umgerechnet in Franken.
- **Wetter**: Open-Meteo. Ausgegeben werden die aktuellen Werte sowie Tmax, Tmin und Niederschlagssumme des Tages. Start ist Zürich (`LAT`/`LON`). Das Highcharts-Diagramm zeigt Temperatur und Niederschlag der nächsten fünf Tage.
- **Ladestationen**: Datei des Bundesamts für Energie (`ch.bfe.ladestellen-elektromobilitaet.json`). Gezeigt werden die fünf nächsten ab Winterthur (`WINT_LAT`/`WINT_LON`) oder ab einer eingegebenen PLZ (Mittelpunkt von api3.geo.admin.ch). Ladepunkte am selben Ort zählen als eine Station. Das Radar zeigt alle Stationen bis 5 km mit echter Richtung und Distanz.
- **Karte**: Leaflet mit der grauen Landeskarte von swisstopo, ausserhalb der Schweiz OpenStreetMap. Die Ortssuche oben zentriert die Karte (und holt das Wetter für den Ort). Ein Klick auf eine Ladestation zentriert die Karte auf sie.
- **Formular**: schickt eine Wettermeldung als JSON an `WEBHOOK_URL` in `app.js`. Voreingestellt ist httpbin.org, das die Daten zurückschickt; für einen eigenen Webhook die URL dort ersetzen. Eingaben werden geprüft (Pflichtfelder, E-Mail, PLZ, erlaubte Auswahl), bereinigt (Steuerzeichen und spitze Klammern entfernt, Länge begrenzt) und nur als Text ins DOM gesetzt.

## Weitere Features

- **Tagesring**: ein 24-Stunden-Zifferblatt auf Canvas. Die Bögen sind die Temperatur jeder Stunde, der rote Ring die Regenwahrscheinlichkeit, der Pfeil der Wind. Am Ring drehen wählt eine Stunde; Text, Ziffern und Ring zeigen dann diese Stunde.
- **Farbe nach Sonnenstand**: Grund, Schrift und Akzent des ganzen Plakats folgen der gewählten Uhrzeit, von Nacht über blaue Stunde und Abendrot bis Tag, berechnet aus Sonnenauf- und -untergang des Orts.
- **Punkt-Ziffern**: die Temperatur besteht aus einigen tausend Punkten mit Federphysik. Wind verschiebt sie in Windrichtung, Regen und Schnee lassen Punkte fallen, bei Gewitter zucken sie, im Nebel pulsieren sie. Die Maus drückt sie weg, ein Klick sprengt sie.
- «Mein Standort» nutzt die Standortfreigabe des Browsers und BigDataCloud für den Ortsnamen, ohne Freigabe grob die IP-Adresse (ipapi.co). Der gewählte Ort bleibt im `localStorage`.

Bei `prefers-reduced-motion` stehen die Punkte still. Öffentliche Dienste können Anfragen begrenzen; bei Fehlern den jeweiligen Button nochmals drücken. Der ursprüngliche Strukturentwurf liegt in `wireframe.svg`.
