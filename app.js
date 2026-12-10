// Tagesplakat: holt die Daten mit jQuery und setzt sie ins Plakat. Gezeichnet wird in ink.js.
/* global $, L, Highcharts */

import { palette, rgb, DotType, Dial, Plotter, Screen } from './ink.js';

// Fixe Orte aus der Aufgabenstellung: Wetter für Zürich, Ladestationen ab Winterthur.
const LAT = 47.3769;
const LON = 8.5417;
const WINT_LAT = 47.4988;
const WINT_LON = 8.7237;
const STATIONS_URL = 'https://data.geo.admin.ch/ch.bfe.ladestellen-elektromobilitaet/data/ch.bfe.ladestellen-elektromobilitaet.json';
// Test-Endpunkt für das Formular. httpbin schickt die Daten zurück; hier die eigene Webhook-URL eintragen.
const WEBHOOK_URL = 'https://httpbin.org/post';

const format = (value, digits = 0) => new Intl.NumberFormat('de-CH', {
  minimumFractionDigits: digits,
  maximumFractionDigits: digits,
}).format(value);
const degrees = value => `${format(value, 1).replace('-', '−')}°`;
const getJSON = (url, options = {}) => Promise.resolve($.ajax({ url, dataType: 'json', timeout: 35000, ...options }));
const clockOf = iso => iso.slice(11, 16);

// Jeder Button führt seine Funktion aus und zeigt daneben, wenn sie scheitert.
// Gibt die Funktion zurück, damit sie beim Laden der Seite auch von selbst laufen kann.
function connect(selector, action) {
  const $button = $(selector);
  const $status = $('<span class="status" role="status"></span>').insertAfter($button);
  let running = false;
  let again = false;
  const run = async () => {
    if (running) { again = true; return; }
    running = true;
    $button.attr('aria-busy', 'true');
    try {
      await action();
      $status.text('').removeClass('bad');
    } catch (error) {
      $status.text(' Laden fehlgeschlagen. Bitte nochmals versuchen.').addClass('bad');
      console.error(selector, error);
    } finally {
      running = false;
      $button.removeAttr('aria-busy');
      if (again) { again = false; run(); }
    }
  };
  $button.on('click', run);
  return run;
}

/* ---------- Farben nach Sonnenstand ---------- */

// Minuten bis zum nächsten Sonnenauf- oder -untergang (negativ = Sonne unter dem Horizont).
const PHASES = [
  { at: -50, ground: [14, 16, 22], accent: [225, 37, 27] }, // Nacht
  { at: -24, ground: [36, 50, 122], accent: [245, 197, 66] }, // blaue Stunde
  { at: -5, ground: [201, 72, 50], accent: [245, 197, 66] }, // Abendrot
  { at: 12, ground: [242, 182, 50], accent: [225, 37, 27] }, // goldene Stunde
  { at: 50, ground: [238, 237, 232], accent: [225, 37, 27] }, // Tag
];
const PAPER = [239, 238, 233];
const BLACK = [20, 20, 20];
const blend = (a, b, t) => a.map((value, index) => value + (b[index] - value) * t);

function paint(hour, sunrise, sunset) {
  const minutes = Math.min(hour - sunrise, sunset - hour) * 60;
  let next = PHASES.findIndex(phase => minutes < phase.at);
  if (next === -1) next = PHASES.length;
  const from = PHASES[Math.max(0, next - 1)];
  const to = PHASES[Math.min(PHASES.length - 1, next)];
  const t = from === to ? 0 : (minutes - from.at) / (to.at - from.at);
  palette.ground = blend(from.ground, to.ground, t);
  palette.accent = blend(from.accent, to.accent, t);
  const [r, g, b] = palette.ground;
  const dark = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.42;
  palette.ink = dark ? PAPER : BLACK;
  const style = document.documentElement.style;
  style.setProperty('--ground', rgb(palette.ground));
  style.setProperty('--ink', rgb(palette.ink));
  style.setProperty('--accent', rgb(palette.accent));
  // Halbton-Katze: auf dunklem Grund helle Punkte, sonst farbige Punkte auf Papier.
  style.setProperty('--cat-dark', rgb(dark ? palette.ground : palette.accent));
  style.setProperty('--cat-light', rgb(dark ? palette.ink : palette.ground));
  document.documentElement.classList.toggle('dark', dark);
}

/* ---------- Wetter ---------- */

const WMO = {
  0: 'Klarer Himmel', 1: 'Meist klar', 2: 'Teils bewölkt', 3: 'Bedeckt', 45: 'Nebel', 48: 'Reifnebel',
  51: 'Leichter Niesel', 53: 'Niesel', 55: 'Starker Niesel', 56: 'Gefrierender Niesel', 57: 'Gefrierender Niesel',
  61: 'Leichter Regen', 63: 'Regen', 65: 'Starker Regen', 66: 'Gefrierender Regen', 67: 'Gefrierender Regen',
  71: 'Leichter Schneefall', 73: 'Schneefall', 75: 'Starker Schneefall', 77: 'Schneegriesel',
  80: 'Leichte Schauer', 81: 'Schauer', 82: 'Heftige Schauer', 85: 'Schneeschauer', 86: 'Starke Schneeschauer',
  95: 'Gewitter', 96: 'Gewitter mit Hagel', 99: 'Gewitter mit Hagel',
};
const COMPASS = ['Norden', 'Nordosten', 'Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten'];
const compass = angle => COMPASS[Math.round(angle / 45) % 8];

let place = { lat: LAT, lon: LON, name: 'Zürich' };
try {
  const saved = JSON.parse(localStorage.getItem('place'));
  if (Number.isFinite(saved?.lat) && Number.isFinite(saved?.lon) && typeof saved.name === 'string') place = saved;
} catch { /* Speicher gesperrt oder leer: Zürich bleibt. */ }

let weather = null; // { hours, now, sunrise, sunset, timeZone, day }
let selected = null; // gewählte Stunde auf dem Ring, null = jetzt
let shown = null; // Stunde, die gerade gezeichnet ist (gleitet zur gewählten)
let chart = null;

const numeral = new DotType(document.getElementById('numeral'));
const dial = new Dial(document.getElementById('dial'), hour => {
  selected = hour;
  shown = hour;
  $('#hour-range').val(Math.floor(hour));
});

function currentHour() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: weather?.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const part = type => Number(parts.find(item => item.type === type).value);
  return part('hour') + part('minute') / 60;
}

// Was die Punkte tun sollen: fallen bei Niederschlag, zittern bei Gewitter, atmen im Nebel.
function mood(view) {
  const { code } = view;
  const snow = (code >= 71 && code <= 77) || code === 85 || code === 86;
  const storm = code >= 95;
  const wet = (code >= 51 && code <= 67) || (code >= 80 && code <= 82);
  const heavy = [55, 65, 67, 75, 82, 86].includes(code) ? 0.16 : [51, 61, 71, 80].includes(code) ? 0.035 : 0.08;
  return {
    wind: view.wind,
    dir: view.windDir,
    fall: storm ? 0.22 : wet || snow ? heavy : 0,
    snow,
    storm,
    fog: code === 45 || code === 48,
  };
}

let viewKey = '';
function render() {
  if (!weather) return;
  const live = selected === null;
  const index = Math.min(23, Math.floor(live ? currentHour() : selected));
  const view = live ? weather.now : weather.hours[index];
  const key = `${live}${index}${view.temp}${place.name}`;
  if (key !== viewKey) {
    viewKey = key;
    numeral.setText(degrees(view.temp));
    numeral.weather = mood(view);
    $('#weather-temperature').text(`${degrees(view.temp)} Celsius in ${place.name}`);
    $('#when-label').text(live ? 'Jetzt' : `Heute um ${String(index).padStart(2, '0')}:00`);
    $('#when-now').prop('hidden', live);
    const wind = view.wind < 2 ? 'windstill' : `Wind aus ${compass(view.windDir)} mit ${format(view.wind)} km/h`;
    $('#weather-sentence').text(`${WMO[view.code] || 'Wetter unbekannt'}. Gefühlt ${degrees(view.feels)}, ${wind}, ${format(view.humidity)} % Feuchte.`);
  }
  dial.draw({
    hours: weather.hours,
    now: currentHour(),
    hand: shown,
    sunrise: weather.sunrise,
    sunset: weather.sunset,
    wind: view.wind,
    windDir: view.windDir,
  });
}

const hourNumber = iso => Number(iso.slice(11, 13)) + Number(iso.slice(14, 16)) / 60;

const loadWeather = connect('#load-weather', async () => {
  const target = place;
  const data = await getJSON('https://api.open-meteo.com/v1/forecast'
    + `?latitude=${target.lat}&longitude=${target.lon}`
    + '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m'
    + '&hourly=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,precipitation_probability,precipitation,wind_speed_10m,wind_direction_10m'
    + '&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,sunrise,sunset&forecast_days=5&timezone=auto');
  if (!Number.isFinite(data.current?.temperature_2m)) throw new Error('Invalid weather');
  if (target !== place) return; // Ort wurde inzwischen gewechselt.

  const hourAt = index => ({
    temp: data.hourly.temperature_2m[index],
    feels: data.hourly.apparent_temperature[index],
    humidity: data.hourly.relative_humidity_2m[index],
    code: data.hourly.weather_code[index],
    pop: data.hourly.precipitation_probability[index] ?? 0,
    wind: data.hourly.wind_speed_10m[index],
    windDir: data.hourly.wind_direction_10m[index],
  });
  weather = {
    timeZone: data.timezone,
    hours: Array.from({ length: 24 }, (_, index) => hourAt(index)),
    now: {
      temp: data.current.temperature_2m,
      feels: data.current.apparent_temperature,
      humidity: data.current.relative_humidity_2m,
      code: data.current.weather_code,
      wind: data.current.wind_speed_10m,
      windDir: data.current.wind_direction_10m,
    },
    sunrise: hourNumber(data.daily.sunrise[0]),
    sunset: hourNumber(data.daily.sunset[0]),
  };
  viewKey = '';

  // Tageswerte aus der Aufgabe: Tmax, Tmin, Niederschlagssumme.
  $('#weather-day').text(`Heute höchstens ${degrees(data.daily.temperature_2m_max[0])}, mindestens ${degrees(data.daily.temperature_2m_min[0])}, `
    + `${format(data.daily.precipitation_sum[0], 1)} mm Niederschlag. Sonne von ${clockOf(data.daily.sunrise[0])} bis ${clockOf(data.daily.sunset[0])}.`);

  const today = new Date(`${data.current.time.slice(0, 10)}T12:00:00Z`);
  const year = today.getUTCFullYear();
  const dayOfYear = Math.round((today - Date.UTC(year, 0, 0, 12)) / 86400000);
  const daysInYear = new Date(year, 1, 29).getMonth() === 1 ? 366 : 365;
  $('#edition').text(`Tagesplakat Nr. ${dayOfYear} / ${daysInYear}`);
  $('#loc-date').text(today.toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }));

  drawForecast(data);
});

// Fünf Tage als Highcharts-Diagramm. Die Zeiten sind Ortszeit und werden als UTC eingetragen,
// damit Highcharts sie unverändert beschriftet.
function drawForecast(data) {
  if (!window.Highcharts) return;
  Highcharts.setOptions({
    lang: {
      weekdays: ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'],
      shortWeekdays: ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'],
      months: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
    },
  });
  const stamp = iso => Date.parse(`${iso}:00Z`);
  const times = data.hourly.time.map(stamp);
  const nights = [];
  data.daily.sunset.forEach((sunset, index) => {
    const sunrise = data.daily.sunrise[index + 1];
    nights.push({ from: stamp(sunset), to: sunrise ? stamp(sunrise) : times.at(-1), className: 'night' });
  });
  nights.unshift({ from: times[0], to: stamp(data.daily.sunrise[0]), className: 'night' });
  chart = Highcharts.chart('forecast-chart', {
    chart: { backgroundColor: 'transparent', style: { fontFamily: 'inherit' }, spacing: [8, 0, 8, 0] },
    title: { text: null },
    legend: { enabled: false },
    credits: { enabled: false },
    accessibility: { enabled: false },
    xAxis: { type: 'datetime', tickInterval: 86400000, dateTimeLabelFormats: { day: '%a %e.' }, plotBands: nights, crosshair: true },
    yAxis: [
      { title: { text: null }, labels: { format: '{value}°' } },
      { title: { text: null }, labels: { format: '{value} mm' }, opposite: true, min: 0, softMax: 2, gridLineWidth: 0 },
    ],
    tooltip: { shared: true, xDateFormat: '%A, %e. %B, %H:%M' },
    plotOptions: { series: { animation: false, marker: { enabled: false } }, column: { pointPadding: 0, groupPadding: 0, borderWidth: 0 } },
    series: [
      { type: 'column', name: 'Niederschlag', yAxis: 1, data: times.map((time, index) => [time, data.hourly.precipitation[index]]), tooltip: { valueSuffix: ' mm' } },
      { type: 'spline', name: 'Temperatur', lineWidth: 3, data: times.map((time, index) => [time, data.hourly.temperature_2m[index]]), tooltip: { valueSuffix: ' °C' } },
    ],
  });
  inkChart();
}

// Das Diagramm in die aktuellen Plakatfarben tauchen.
function inkChart() {
  if (!chart) return;
  const ink = rgb(palette.ink);
  const soft = rgb(palette.ink, 0.65);
  const axis = { lineColor: ink, tickColor: ink, gridLineColor: rgb(palette.ink, 0.14), labels: { style: { color: soft, fontSize: '12px' } } };
  chart.update({
    xAxis: { ...axis, plotBands: chart.xAxis[0].options.plotBands.map(band => ({ ...band, color: rgb(palette.ink, 0.07) })) },
    yAxis: [axis, axis],
    tooltip: { backgroundColor: rgb(palette.ink), borderWidth: 0, borderRadius: 0, shadow: false, style: { color: rgb(palette.ground) } },
    series: [{ color: rgb(palette.accent) }, { color: ink }],
  }, true, false, false);
}

/* ---------- Ort ---------- */

const inSwitzerland = ({ lat, lon }) => lat > 45.8 && lat < 47.85 && lon > 5.9 && lon < 10.55;

function showPlace() {
  $('#loc-name').text(place.name);
  $('#loc-coords').text(`${format(Math.abs(place.lat), 4)}° ${place.lat >= 0 ? 'N' : 'S'}, ${format(Math.abs(place.lon), 4)}° ${place.lon >= 0 ? 'O' : 'W'}`);
}

function setPlace(next) {
  place = next;
  selected = null;
  try { localStorage.setItem('place', JSON.stringify(place)); } catch { /* egal */ }
  showPlace();
  loadWeather();
  loadMap();
}

const $locStatus = $('#loc-status');
const $locResults = $('#loc-results');

$('#loc-form').on('submit', async event => {
  event.preventDefault();
  const name = $('#loc-input').val().trim().slice(0, 80);
  if (name.length < 2) {
    $locStatus.text('Bitte mindestens zwei Buchstaben eingeben.').addClass('bad');
    return;
  }
  $locStatus.text('Suche …').removeClass('bad');
  try {
    const data = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=5&language=de&format=json`);
    const results = data.results || [];
    $locResults.empty().prop('hidden', !results.length);
    results.forEach(result => {
      const label = [result.name, result.admin1, result.country].filter(Boolean).join(', ');
      $('<button type="button"></button>').text(label).on('click', () => {
        $locResults.prop('hidden', true);
        $('#loc-input').val('');
        setPlace({ lat: result.latitude, lon: result.longitude, name: result.name });
      }).appendTo($('<li></li>').appendTo($locResults));
    });
    $locStatus.text(results.length ? '' : 'Kein Ort gefunden.');
  } catch (error) {
    $locStatus.text('Suche fehlgeschlagen.').addClass('bad');
    console.error('loc-search', error);
  }
});

$(document).on('click', event => {
  if (!$(event.target).closest('#loc-form').length) $locResults.prop('hidden', true);
});

const browserPosition = () => new Promise((resolve, reject) => {
  if (!navigator.geolocation) { reject(new Error('No geolocation')); return; }
  navigator.geolocation.getCurrentPosition(
    position => resolve({ lat: position.coords.latitude, lon: position.coords.longitude }),
    reject,
    { timeout: 8000, maximumAge: 600000 },
  );
});

$('#loc-me').on('click', async () => {
  $locStatus.text('Standort wird ermittelt …').removeClass('bad');
  try {
    let found;
    let note = '';
    try {
      found = await browserPosition();
      const geo = await getJSON(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${found.lat}&longitude=${found.lon}&localityLanguage=de`);
      found.name = geo.city || geo.locality || geo.principalSubdivision || 'Mein Standort';
    } catch (error) {
      // Ohne Freigabe: grober Standort über die IP-Adresse.
      console.warn('geolocation', error);
      const ip = await getJSON('https://ipapi.co/json/');
      if (!Number.isFinite(ip.latitude) || !Number.isFinite(ip.longitude)) throw new Error('No IP location');
      found = { lat: ip.latitude, lon: ip.longitude, name: ip.city || 'Mein Standort' };
      note = 'Ungefährer Standort über die IP-Adresse.';
    }
    $locStatus.text(note);
    setPlace(found);
  } catch (error) {
    $locStatus.text('Standort nicht verfügbar. Bitte Ort suchen.').addClass('bad');
    console.error('loc-me', error);
  }
});

$('#when-now').on('click', () => { selected = null; });
$('#hour-range').on('input', event => { selected = Number(event.target.value) + 0.5; });

/* ---------- Bitcoin ---------- */

// Preis in USD und CHF von CoinGecko (Aufgabe). Der Kursschreiber daneben läuft mit Coinbase:
// Minutenkerzen der letzten drei Stunden plus Live-Ticks, umgerechnet mit dem CoinGecko-Kurs.
const btc = { usd: null, rate: null, change: null, candles: [], live: false };
const plotter = new Plotter(document.getElementById('plotter'), {
  time: seconds => new Date(seconds * 1000).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' }),
  value: value => format(value),
});

function showBitcoin() {
  if (!btc.usd || !btc.rate) return;
  $('#bitcoin-chf').text(format(btc.usd * btc.rate));
  $('#bitcoin-usd').text(format(btc.usd, 2));
  if (Number.isFinite(btc.change)) {
    $('#bitcoin-change').text(`, ${btc.change >= 0 ? '+' : '−'}${format(Math.abs(btc.change), 2)} % in 24 Stunden`);
  }
  plotter.draw(btc.candles.map(candle => ({ time: candle.time, value: candle.usd * btc.rate })));
}

const loadBitcoin = connect('#load-bitcoin', async () => {
  const data = await getJSON('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd,chf&include_24hr_change=true');
  const { usd, chf } = data.bitcoin || {};
  if (!(usd > 0) || !(chf > 0)) throw new Error('Invalid price');
  btc.rate = chf / usd;
  btc.change = data.bitcoin.usd_24h_change;
  if (!btc.live) btc.usd = usd;
  showBitcoin();
});

async function loadCandles() {
  try {
    const rows = await getJSON('https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60');
    btc.candles = rows.slice(0, 180).reverse().map(row => ({ time: row[0], usd: row[4] }));
    showBitcoin();
  } catch (error) {
    console.error('bitcoin-candles', error);
  }
}

let retry = 1000;
let lastTick = 0;
function openFeed() {
  let socket;
  try {
    socket = new WebSocket('wss://ws-feed.exchange.coinbase.com');
  } catch (error) {
    console.error('bitcoin-feed', error);
    return;
  }
  socket.addEventListener('open', () => {
    socket.send(JSON.stringify({ type: 'subscribe', product_ids: ['BTC-USD'], channels: ['ticker'] }));
  });
  socket.addEventListener('message', event => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    const price = Number(message.price);
    if (message.type !== 'ticker' || !(price > 0)) return;
    retry = 1000;
    btc.live = true;
    btc.usd = price;
    // Ticks derselben Minute überschreiben den letzten Punkt, eine neue Minute hängt einen an.
    const minute = Math.floor(Date.now() / 60000) * 60;
    const last = btc.candles.at(-1);
    if (last && last.time === minute) last.usd = price;
    else if (btc.candles.length) { btc.candles.push({ time: minute, usd: price }); btc.candles.splice(0, btc.candles.length - 180); }
    $('#bitcoin-feed').text('Preis von CoinGecko, Kurve live von Coinbase.');
    if (performance.now() - lastTick > 300) {
      lastTick = performance.now();
      showBitcoin();
    }
  });
  socket.addEventListener('close', () => {
    btc.live = false;
    setTimeout(openFeed, retry);
    retry = Math.min(retry * 2, 60000);
  });
}

/* ---------- Katze ---------- */

const screen = new Screen(document.getElementById('cat-screen'));

const loadCat = connect('#load-cat', async () => {
  const images = await getJSON('https://api.thecatapi.com/v1/images/search');
  const url = new URL(images[0].url);
  if (url.protocol !== 'https:') throw new Error('Invalid image URL');
  // Erst laden, dann tauschen: die alte Katze bleibt, bis die neue da ist.
  await new Promise((resolve, reject) => {
    const probe = new Image();
    const timer = setTimeout(() => reject(new Error('Image timeout')), 20000);
    probe.onload = () => { clearTimeout(timer); resolve(); };
    probe.onerror = () => { clearTimeout(timer); reject(new Error('Image failed')); };
    probe.src = url.href;
  });
  $('#cat-image').attr('src', url.href);
  screen.draw();
});

/* ---------- Karte ---------- */

let map = null;
let tiles = null;
let hereMarker = null;
const stationMarkers = [];
const pin = (label, extra = '') => L.divIcon({ className: '', html: `<span class="pin ${extra}" style="width:26px;height:26px">${label}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] });

function useTiles(center) {
  const swiss = inSwitzerland(center);
  if (tiles?.swiss === swiss) return;
  tiles?.layer.remove();
  // swisstopo deckt nur die Schweiz ab, sonst OpenStreetMap.
  const layer = swiss
    ? L.tileLayer('https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-grau/default/current/3857/{z}/{x}/{y}.jpeg', { maxZoom: 18, attribution: '© swisstopo' })
    : L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
  tiles = { swiss, layer: layer.addTo(map) };
  $('#map-source').text(swiss ? 'Landeskarte von swisstopo.' : 'Karte von OpenStreetMap.');
}

const loadMap = connect('#load-map', async () => {
  if (!window.L) throw new Error('Leaflet missing');
  if (!map) map = L.map('map-result', { scrollWheelZoom: false });
  useTiles(place);
  map.setView([place.lat, place.lon], 13);
  hereMarker?.remove();
  hereMarker = L.marker([place.lat, place.lon], { icon: pin('', 'here'), title: place.name }).addTo(map);
});

function showOnMap(station, index) {
  if (!map) return;
  useTiles(station);
  map.flyTo([station.lat, station.lon], 17, { duration: 1 });
  stationMarkers[index]?.openPopup();
  document.getElementById('map-result').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/* ---------- Ladestationen ---------- */

let origin = { lat: WINT_LAT, lon: WINT_LON, label: 'Winterthur' };
let catalogue = null;

// Die Datei des Bundes listet jeden Ladepunkt einzeln. Punkte am selben Ort werden zu einer Station.
async function allStations() {
  if (catalogue) return catalogue;
  const data = await getJSON(STATIONS_URL, { timeout: 60000 });
  const byPlace = new Map();
  for (const operator of data.EVSEData || []) {
    for (const record of operator.EVSEDataRecord || []) {
      const [lat, lon] = String(record.GeoCoordinates?.Google || '').split(/[\s,]+/).map(Number);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
      let station = byPlace.get(key);
      if (!station) {
        const names = Array.isArray(record.ChargingStationNames) ? record.ChargingStationNames : [];
        const address = record.Address || {};
        station = {
          lat,
          lon,
          name: names.find(name => name.lang === 'de')?.value || names[0]?.value || address.Street || 'Ladestation',
          address: [address.Street, [address.PostalCode, address.City].filter(Boolean).join(' ')].filter(Boolean).join(', '),
          operator: operator.OperatorName || '',
          points: 0,
          power: 0,
        };
        byPlace.set(key, station);
      }
      station.points += 1;
      for (const facility of Array.isArray(record.ChargingFacilities) ? record.ChargingFacilities : []) {
        station.power = Math.max(station.power, Number(facility.power) || 0);
      }
    }
  }
  catalogue = [...byPlace.values()];
  return catalogue;
}

const radians = value => value * Math.PI / 180;
// Haversine-Distanz in Kilometern, Luftlinie.
function distance(from, to) {
  const a = Math.sin(radians(to.lat - from.lat) / 2) ** 2
    + Math.cos(radians(from.lat)) * Math.cos(radians(to.lat)) * Math.sin(radians(to.lon - from.lon) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
// Kompassrichtung von `from` nach `to`, 0 = Norden.
function bearing(from, to) {
  const y = Math.sin(radians(to.lon - from.lon)) * Math.cos(radians(to.lat));
  const x = Math.cos(radians(from.lat)) * Math.sin(radians(to.lat))
    - Math.sin(radians(from.lat)) * Math.cos(radians(to.lat)) * Math.cos(radians(to.lon - from.lon));
  return Math.atan2(y, x);
}

const svg = (name, attributes = {}, text = '') => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
  node.textContent = text;
  return node;
};

const loadStations = connect('#load-stations', async () => {
  const from = origin;
  const stations = (await allStations())
    .map(station => ({ ...station, km: distance(from, station), angle: bearing(from, station) }))
    .sort((a, b) => a.km - b.km);
  if (from !== origin) return;
  const nearest = stations.slice(0, 5);
  $('#stations-origin').text(` bei ${from.label}`);

  // Radar bis 5 km. Die Wurzel-Skala zieht die Mitte auseinander, wo die nächsten Stationen liegen.
  const radar = document.getElementById('radar');
  const reach = km => Math.sqrt(Math.min(km, 5) / 5) * 100;
  const spot = station => {
    const r = reach(station.km);
    return { x: Math.sin(station.angle) * r, y: -Math.cos(station.angle) * r };
  };
  const parts = [svg('text', { x: 0, y: -104, 'text-anchor': 'middle' }, 'N')];
  for (const km of [1, 2.5, 5]) {
    parts.push(svg('circle', { class: 'ring', r: reach(km) }), svg('text', { class: 'scale', x: 0, y: reach(km) - 3, 'text-anchor': 'middle' }, `${format(km, km % 1 ? 1 : 0)} km`));
  }
  for (const station of stations.slice(5)) {
    if (station.km > 5) break;
    parts.push(svg('circle', { class: 'far', r: 1.4, cx: spot(station).x, cy: spot(station).y }));
  }
  parts.push(svg('circle', { class: 'far', r: 3 }));

  const $list = $('#stations-result').empty();
  stationMarkers.splice(0).forEach(marker => marker.remove());
  nearest.forEach((station, index) => {
    const highlight = on => $(`[data-station="${index}"]`).toggleClass('hot', on);
    const detail = [station.address, station.operator, station.power ? `bis ${format(station.power)} kW` : '', `${station.points} ${station.points === 1 ? 'Ladepunkt' : 'Ladepunkte'}`].filter(Boolean).join(' · ');

    const $button = $('<button type="button"></button>').attr('data-station', index)
      .append($('<span class="name"></span>').text(station.name))
      .append($('<span class="away"></span>').text(`${format(station.km, 2)} km`))
      .append($('<span class="detail"></span>').text(detail))
      .on('click', () => showOnMap(station, index))
      .on('pointerenter focus', () => highlight(true))
      .on('pointerleave blur', () => highlight(false));
    $('<li></li>').append($button).appendTo($list);

    const group = svg('g', { class: 'near', 'data-station': index, transform: `translate(${spot(station).x} ${spot(station).y})` });
    group.append(svg('circle', { r: 6.5 }), svg('text', {}, index + 1));
    $(group).on('click', () => showOnMap(station, index)).on('pointerenter', () => highlight(true)).on('pointerleave', () => highlight(false));
    parts.push(group);

    if (map) {
      const popup = $('<div></div>').append($('<strong></strong>').text(station.name)).append($('<div></div>').text(detail))[0];
      stationMarkers[index] = L.marker([station.lat, station.lon], { icon: pin(index + 1), title: station.name }).bindPopup(popup).addTo(map);
    }
  });
  radar.replaceChildren(...parts);
});

// Suche nach Postleitzahl: swisstopo liefert den Mittelpunkt der PLZ.
$('#plz-form').on('submit', async event => {
  event.preventDefault();
  const $status = $('#plz-status');
  const plz = $('#plz-input').val().trim();
  if (!/^[1-9]\d{3}$/.test(plz)) {
    $status.text('Eine Schweizer PLZ hat vier Ziffern, zum Beispiel 8400.').addClass('bad');
    return;
  }
  $status.text('Suche …').removeClass('bad');
  try {
    const data = await getJSON(`https://api3.geo.admin.ch/rest/services/api/SearchServer?searchText=${plz}&type=locations&origins=zipcode&sr=4326&limit=1`);
    const hit = data.results?.[0]?.attrs;
    if (!hit || !Number.isFinite(hit.lat) || !Number.isFinite(hit.lon)) {
      $status.text(`Die PLZ ${plz} gibt es nicht.`).addClass('bad');
      return;
    }
    // Das Label kommt mit <b>-Tags: nur den Text behalten.
    origin = { lat: hit.lat, lon: hit.lon, label: String(hit.label).replace(/<[^>]*>/g, '').replace(' - ', ' ') };
    $status.text('');
    loadStations();
  } catch (error) {
    $status.text('Suche fehlgeschlagen. Bitte nochmals versuchen.').addClass('bad');
    console.error('plz-search', error);
  }
});

/* ---------- Formular ---------- */

// Never trust user input: erst prüfen, dann bereinigen, und beim Anzeigen nur als Text einsetzen.
const SKIES = ['Sonne', 'Wolken', 'Regen', 'Schnee', 'Nebel', 'Gewitter'];
const tidy = (value, max) => String(value).normalize('NFC')
  .replace(/[\u0000-\u001F\u007F]/g, ' ') // Steuerzeichen
  .replace(/[<>]/g, '') // keine Tags
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, max);

const RULES = {
  name: value => (value.length < 2 ? 'Bitte den Namen angeben (mindestens zwei Zeichen).' : ''),
  email: value => (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value) ? '' : 'Das sieht nicht nach einer E-Mail-Adresse aus, zum Beispiel name@beispiel.ch.'),
  plz: value => (/^[1-9]\d{3}$/.test(value) ? '' : 'Die PLZ braucht vier Ziffern.'),
  sky: value => (SKIES.includes(value) ? '' : 'Bitte auswählen, was am Himmel zu sehen ist.'),
  note: () => '',
};
const LIMITS = { name: 60, email: 120, plz: 4, sky: 20, note: 400 };

$('#report-form').on('submit', async event => {
  event.preventDefault();
  const $form = $(event.currentTarget);
  const $status = $('#report-status');
  const report = {};
  let firstBad = null;
  Object.keys(RULES).forEach(field => {
    const $input = $form.find(`[name="${field}"]`);
    report[field] = tidy($input.val(), LIMITS[field]);
    const problem = RULES[field](report[field]);
    $input.attr('aria-invalid', problem ? 'true' : null).attr('aria-describedby', `report-${field}-error`);
    $(`#report-${field}-error`).text(problem);
    if (problem && !firstBad) firstBad = $input;
  });
  if (firstBad) {
    firstBad.trigger('focus');
    $status.text('');
    return;
  }

  const $submit = $form.find('[type="submit"]').prop('disabled', true);
  $status.text('Wird gesendet …').removeClass('bad');
  try {
    const answer = await getJSON(WEBHOOK_URL, {
      method: 'POST',
      contentType: 'application/json',
      data: JSON.stringify({ ...report, ort: place.name, gesendet: new Date().toISOString() }),
      timeout: 15000,
    });
    // httpbin schickt das Empfangene unter `json` zurück; andere Endpunkte antworten anders.
    const received = answer && typeof answer.json === 'object' && answer.json ? answer.json : report;
    const labels = { name: 'Name', email: 'E-Mail', plz: 'PLZ', sky: 'Am Himmel', note: 'Bemerkung', ort: 'Plakat-Ort', gesendet: 'Gesendet' };
    const $receipt = $('#report-receipt').empty().prop('hidden', false);
    Object.entries(labels).forEach(([field, label]) => {
      if (!received[field]) return;
      $receipt.append($('<dt></dt>').text(label), $('<dd></dd>').text(String(received[field])));
    });
    $status.text('Gesendet. Das ist beim Server angekommen:');
    $form[0].reset();
  } catch (error) {
    $status.text('Senden fehlgeschlagen. Die Eingaben sind noch da, bitte nochmals versuchen.').addClass('bad');
    console.error('report', error);
  } finally {
    $submit.prop('disabled', false);
  }
});

/* ---------- Bildschleife ---------- */

let previous = performance.now();
let painted = '';
let recolour = 0;
let numeralVisible = true;
new IntersectionObserver(entries => { numeralVisible = entries[0].isIntersecting; }).observe(numeral.canvas);

function frame(now) {
  requestAnimationFrame(frame);
  const delta = Math.min((now - previous) / 1000, 0.05);
  previous = now;
  if (weather) {
    const goal = selected ?? currentHour();
    shown = shown === null ? goal : shown + (goal - shown) * Math.min(1, delta * 6);
    if (Math.abs(goal - shown) < 0.005) shown = goal;
    const key = `${shown.toFixed(3)}|${viewKey}|${selected === null}`;
    if (key !== painted) {
      painted = key;
      paint(shown, weather.sunrise, weather.sunset);
      render();
      plotter.draw();
      // Highcharts neu einzufärben ist teuer: erst, wenn die Farbe zur Ruhe kommt.
      clearTimeout(recolour);
      recolour = setTimeout(inkChart, 250);
    }
  }
  if (numeralVisible) numeral.frame(delta);
}

/* ---------- Start ---------- */

showPlace();
document.fonts.load('900 100px Archivo').catch(() => {}).finally(() => numeral.layout());
loadWeather();
loadBitcoin();
loadCandles();
openFeed();
loadCat();
loadMap().then(loadStations);
setInterval(() => { if (!document.hidden) loadWeather(); }, 5 * 60 * 1000);
setInterval(() => { if (!document.hidden) loadBitcoin(); }, 60 * 1000);
setInterval(() => { viewKey = ''; painted = ''; }, 60 * 1000); // Uhrzeit und «Jetzt» nachführen
requestAnimationFrame(frame);
