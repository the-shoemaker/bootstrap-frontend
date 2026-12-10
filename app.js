// Tagesplakat: holt die Daten mit jQuery und setzt sie ins Plakat. Gezeichnet wird in ink.js.
/* global $, L, Highcharts */

import { palette, rgb, still, spark, drop, shake, NeonSign, DotType, Dial, Plotter, Screen, Atlas } from './ink.js';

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

// Text tauschen, und wenn er sich wirklich ändert, kurz von unten hereingleiten lassen.
function swap(target, text) {
  const $target = $(target);
  if ($target.text() === text) return;
  $target.text(text);
  if (!still && $target[0]) $target[0].animate([{ opacity: 0, translate: '0 .45em' }, { opacity: 1, translate: '0 0' }], { duration: 380, easing: 'cubic-bezier(.2, .8, .2, 1)' });
}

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
  // Immer dunkel, damit die Neonröhren leuchten; der Sonnenstand färbt nur den Grund.
  { at: -50, ground: [3, 3, 6], accent: [255, 42, 109] }, // Nacht
  { at: -24, ground: [8, 10, 32], accent: [5, 217, 232] }, // blaue Stunde
  { at: -5, ground: [34, 6, 18], accent: [255, 170, 40] }, // Abendrot
  { at: 12, ground: [28, 16, 6], accent: [255, 120, 40] }, // goldene Stunde
  { at: 50, ground: [8, 8, 12], accent: [255, 42, 109] }, // Tag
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
  style.setProperty('--cat-light', rgb(dark ? palette.accent : palette.ground)); // auf Dunkel: helle Bildteile leuchten in Neon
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
const compass = angle => ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'][Math.round(angle / 45) % 8];

let place = { lat: LAT, lon: LON, name: 'Zürich' };
let remembered = false;
try {
  const saved = JSON.parse(localStorage.getItem('place'));
  if (Number.isFinite(saved?.lat) && Number.isFinite(saved?.lon) && typeof saved.name === 'string') {
    place = { lat: saved.lat, lon: saved.lon, name: saved.name };
    remembered = true;
  }
} catch { /* Speicher gesperrt oder leer: Zürich bleibt. */ }

let weather = null; // { hours, now, sunrise, sunset, timeZone, day }
let selected = null; // gewählte Stunde auf dem Ring, null = jetzt
let shown = null; // Stunde, die gerade gezeichnet ist (gleitet zur gewählten)
let chart = null;

const atlas = new Atlas(document.getElementById('atlas'));
const numeral = new DotType(document.getElementById('numeral'));
let spin = 0; // Schwung des Rings in Stunden pro Sekunde
let dialDirty = false;
const $tip = $('#dial-tip');
const dial = new Dial(document.getElementById('dial'), {
  onTurn(hour) {
    spin = 0;
    selected = hour;
    shown = hour;
    $('#hour-range').val(Math.floor(hour));
    $tip.prop('hidden', true);
  },
  onFling(speed) { spin = speed; },
  onHover(hour, point) {
    dialDirty = true;
    if (hour === null || !weather) { $tip.prop('hidden', true); return; }
    const at = weather.hours[hour];
    $tip.text(`${String(hour).padStart(2, '0')}:00 · ${degrees(at.temp)} · ${format(at.pop)} % Regen`)
      .prop('hidden', false)
      .css('transform', `translate(${point.x > dial.center ? point.x - $tip.outerWidth() - 14 : point.x + 14}px, ${point.y - 34}px)`);
  },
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
    swap('#when-label', live ? 'Jetzt' : `Heute um ${String(index).padStart(2, '0')}:00`);
    $('#when-now').prop('hidden', live);
    swap('#weather-sentence', WMO[view.code] || 'Wetter unbekannt');
    const facts = [
      ['Gefühlt', degrees(view.feels)],
      ['Wind', view.wind < 2 ? 'still' : `${compass(view.windDir)} ${format(view.wind)} km/h`],
      ['Feuchte', `${format(view.humidity)} %`],
      ...weather.day,
    ];
    // Die Zeilen bleiben stehen; nur Werte, die sich ändern, gleiten neu herein.
    const $facts = $('#weather-facts');
    if ($facts.children().length !== facts.length) {
      $facts.empty().append(facts.map(([label]) => $('<div></div>').append($('<dt></dt>').text(label), $('<dd></dd>'))[0]));
    }
    facts.forEach(([, value], row) => swap($facts.find('dd').eq(row), value));
    // Starker Wind legt die Schrift schräg.
    const lean = Math.max(0, Math.min(1, (view.wind - 12) / 40)) * 8 * Math.sign(Math.sin((view.windDir + 180) * Math.PI / 180));
    document.documentElement.style.setProperty('--lean', lean.toFixed(2));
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
    // Tageswerte aus der Aufgabe: Tmax, Tmin, Niederschlagssumme.
    day: [
      ['Max / Min', `${degrees(data.daily.temperature_2m_max[0])} / ${degrees(data.daily.temperature_2m_min[0])}`],
      ['Niederschlag', `${format(data.daily.precipitation_sum[0], 1)} mm`],
      ['Sonne', `${clockOf(data.daily.sunrise[0])} – ${clockOf(data.daily.sunset[0])}`],
    ],
  };
  viewKey = '';


  const today = new Date(`${data.current.time.slice(0, 10)}T12:00:00Z`);
  const year = today.getUTCFullYear();
  const dayOfYear = Math.round((today - Date.UTC(year, 0, 0, 12)) / 86400000);
  const daysInYear = new Date(year, 1, 29).getMonth() === 1 ? 366 : 365;
  $('#edition').text(`Tagesplakat Nr. ${dayOfYear} / ${daysInYear}`);
  $('#loc-date').text(today.toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }));

  drawForecast(data);
  showTicker();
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

// Während die Karte heranzoomt, biegt sich der sichtbare Inhalt zur Seite weg und kommt zurück.
function partWays(duration) {
  if (still || !duration) return;
  const center = { x: innerWidth * (innerWidth > 900 ? 0.56 : 0.5), y: Math.min(innerHeight * 0.5, 460) };
  document.querySelectorAll('.masthead > *, .poster > section > [class*="col-"]').forEach(node => {
    const box = node.getBoundingClientRect();
    if (box.bottom < 0 || box.top > innerHeight) return;
    const dx = box.left + box.width / 2 - center.x;
    const dy = box.top + box.height / 2 - center.y;
    const reach = Math.hypot(dx, dy) || 1;
    const side = dx < 0 ? -1 : 1;
    const away = `translate(${dx / reach * 16}vw, ${dy / reach * 12}vh) perspective(900px) rotateY(${side * -38}deg) rotateX(${dy / reach * 14}deg) skewY(${side * 5}deg) scale(.8)`;
    node.animate([
      { transform: 'none', opacity: 1 },
      { transform: away, opacity: 0.12, offset: 0.2 },
      { transform: away, opacity: 0.12, offset: 0.62 },
      { transform: 'none', opacity: 1 },
    ], { duration: duration + 400, easing: 'cubic-bezier(.65, 0, .25, 1)' });
  });
}

function showPlace() {
  // Jeder Buchstabe ist ein eigenes Element, damit er unter der Maus dünner werden kann.
  const $letters = $('#loc-name').attr('aria-label', place.name).empty()
    .append([...place.name].map(letter => $('<span aria-hidden="true"></span>').text(letter)[0])).children();
  // Der Name würfelt sich zusammen: jeder Buchstabe flackert kurz, von links nach rechts.
  if (!still) {
    const final = [...place.name];
    const began = performance.now();
    const shuffle = () => {
      const age = performance.now() - began;
      let open = false;
      $letters.each((index, letter) => {
        const settled = age > 250 + index * 70;
        letter.textContent = settled || final[index] === ' ' ? final[index] : 'ABCDEFGHIKLMNOPRSTUVWZ'[Math.floor(Math.random() * 22)];
        open ||= !settled;
      });
      if (open) setTimeout(shuffle, 45);
    };
    shuffle();
  }
  partWays(atlas.focus(place.lat, place.lon, place.guessed ? `Du bist in ${place.name}` : place.name));
  $('#loc-coords').text(`${format(Math.abs(place.lat), 4)}° ${place.lat >= 0 ? 'N' : 'S'}, ${format(Math.abs(place.lon), 4)}° ${place.lon >= 0 ? 'O' : 'W'}`);
}

function setPlace(next) {
  place = next;
  selected = null;
  try { localStorage.setItem('place', JSON.stringify(place)); } catch { /* egal */ }
  scrollTo({ top: 0, behavior: 'smooth' });
  showPlace();
  loadWeather();
  loadMap();
}

// Neonschrift für die grossen Zeilen. Klick zerschlägt die Röhre.
if (!still) {
  new NeonSign(document.getElementById('loc-name'), 'pink');
  new NeonSign(document.getElementById('weather-sentence'), 'cyan');
  const tones = ['violet', 'acid', 'cyan', 'pink'];
  document.querySelectorAll('.lede').forEach((node, index) => new NeonSign(node, tones[index % tones.length]));
}

// Laufband mit den wichtigsten Werten in grosser Umrissschrift.
function showTicker() {
  const items = [place.name];
  if (weather) items.push(degrees(weather.now.temp), WMO[weather.now.code] || '', `Wind ${format(weather.now.wind)} km/h`);
  if (btc.usd && btc.rate) items.push(`Bitcoin ${format(btc.usd * btc.rate)} CHF`);
  const text = items.filter(Boolean).join(' ● ') + ' ● ';
  if ($('#ticker').data('text') === text) return;
  $('#ticker').data('text', text).children().text(text.repeat(2));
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
    $locStatus.text(`Standort gefunden: ${found.name}. ${note}`);
    setPlace(found);
  } catch (error) {
    $locStatus.text('Standort nicht verfügbar. Bitte Ort suchen.').addClass('bad');
    console.error('loc-me', error);
  }
});

$('#when-now').on('click', () => { selected = null; spin = 0; });
$('#hour-range').on('input', event => { selected = Number(event.target.value) + 0.5; });

/* ---------- Bitcoin ---------- */

// Preis in USD und CHF von CoinGecko (Aufgabe), bei Ausfall von Coinbase. Der Kursschreiber daneben läuft mit Coinbase:
// Minutenkerzen der letzten drei Stunden plus Live-Ticks, umgerechnet mit dem CoinGecko-Kurs.
const btc = { usd: null, rate: null, change: null, candles: [], live: false };
const plotter = new Plotter(document.getElementById('plotter'), {
  time: seconds => new Date(seconds * 1000).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' }),
  value: value => format(value),
});

// Der Preis in Franken ist eine zweite Punktschrift, rot. Jeder Kurssprung schickt eine Welle hindurch.
const priceType = new DotType(document.getElementById('price'), { color: 'accent' });
let lastShown = null;

function showBitcoin() {
  if (!btc.usd || !btc.rate) return;
  const chf = btc.usd * btc.rate;
  const text = format(chf);
  priceType.setText(text);
  $('#bitcoin-chf').text(`${text} Franken`);
  if (lastShown !== null && text !== lastShown) priceType.ripple(chf > btc.lastChf);
  lastShown = text;
  btc.lastChf = chf;
  showTicker();
  const facts = [['USD', format(btc.usd, 2)]];
  if (Number.isFinite(btc.change)) facts.push(['24 h', `${btc.change >= 0 ? '+' : '−'}${format(Math.abs(btc.change), 2)} %`]);
  const $facts = $('#bitcoin-facts');
  if ($facts.children().length !== facts.length) {
    $facts.empty().append(facts.map(([label]) => $('<div></div>').append($('<dt></dt>').text(label), $('<dd></dd>'))[0]));
  }
  facts.forEach(([, value], row) => swap($facts.find('dd').eq(row), value));
  plotter.draw(btc.candles.map(candle => ({ time: candle.time, value: candle.usd * btc.rate })));
}

// CoinGecko begrenzt anonyme Abfragen stark. Scheitert es, liefert Coinbase dieselben zwei Preise.
async function spotPrices() {
  try {
    const data = await getJSON('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd,chf&include_24hr_change=true', { timeout: 8000 });
    return { usd: data.bitcoin?.usd, chf: data.bitcoin?.chf, change: data.bitcoin?.usd_24h_change };
  } catch (error) {
    console.warn('coingecko', error);
    const [usd, chf] = await Promise.all(['USD', 'CHF'].map(currency => getJSON(`https://api.coinbase.com/v2/prices/BTC-${currency}/spot`)));
    return { usd: Number(usd.data?.amount), chf: Number(chf.data?.amount) };
  }
}

const loadBitcoin = connect('#load-bitcoin', async () => {
  const { usd, chf, change } = await spotPrices();
  if (!(usd > 0) || !(chf > 0)) throw new Error('Invalid price');
  btc.rate = chf / usd;
  if (Number.isFinite(change)) btc.change = change;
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
    if (!btc.live) swap('#bitcoin-feed', '● live');
    btc.live = true;
    btc.usd = price;
    // Ohne CoinGecko kommt die 24-Stunden-Änderung aus dem Feed.
    const open = Number(message.open_24h);
    if (!Number.isFinite(btc.change) && open > 0) btc.change = (price / open - 1) * 100;
    // Ticks derselben Minute überschreiben den letzten Punkt, eine neue Minute hängt einen an.
    const minute = Math.floor(Date.now() / 60000) * 60;
    const last = btc.candles.at(-1);
    if (last && last.time === minute) last.usd = price;
    else if (btc.candles.length) { btc.candles.push({ time: minute, usd: price }); btc.candles.splice(0, btc.candles.length - 180); }
    if (performance.now() - lastTick > 300) {
      lastTick = performance.now();
      showBitcoin();
    }
  });
  socket.addEventListener('close', () => {
    btc.live = false;
    swap('#bitcoin-feed', '');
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
  // Die neue Katze schiebt sich wie ein frischer Druck von oben ins Bild.
  if (!still) document.getElementById('load-cat').animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0)' }], { duration: 700, easing: 'cubic-bezier(.2, .8, .2, 1)' });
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
  swap('#stations-origin', ` bei ${from.label}`);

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
  // Suchstrahl, der wie auf einem Radarschirm kreist.
  parts.unshift(svg('path', { class: 'sweep', d: 'M0 0 L0 -100 A100 100 0 0 1 64.3 -76.6 Z' }));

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
    $('<li></li>').css('--i', index).append($button).appendTo($list);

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
    const $field = $input.closest('.field').toggleClass('ok', !problem && report[field] !== '');
    if (problem) {
      // Falsche Felder schütteln kurz den Kopf.
      $field.removeClass('shake');
      void $field[0].offsetWidth;
      $field.addClass('shake');
    }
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
    $form.find('.field').removeClass('ok');
    const box = $submit[0].getBoundingClientRect();
    spark(box.left + box.width / 2, box.top, 40, 420);
  } catch (error) {
    $status.text('Senden fehlgeschlagen. Die Eingaben sind noch da, bitte nochmals versuchen.').addClass('bad');
    console.error('report', error);
  } finally {
    $submit.prop('disabled', false);
  }
});

// Schon beim Verlassen eines Felds zeigen, ob es stimmt.
$('#report-form').on('blur', 'input, select, textarea', event => {
  const field = event.target.name;
  const value = tidy(event.target.value, LIMITS[field]);
  if (!value && field !== 'sky') return; // leere Felder erst beim Senden bemängeln
  const problem = RULES[field](value);
  $(event.target).attr('aria-invalid', problem ? 'true' : null).closest('.field').toggleClass('ok', !problem && value !== '');
  $(`#report-${field}-error`).text(problem);
});

/* ---------- Kleine Effekte ---------- */

// Tippen spritzt Farbe: die Punkte fliegen dort weg, wo der Text gerade endet.
const ruler = document.createElement('canvas').getContext('2d');
$(document).on('input', 'input:not([type="range"]), textarea', event => {
  const input = event.target;
  const box = input.getBoundingClientRect();
  const style = getComputedStyle(input);
  ruler.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const line = input.value.split('\n').at(-1);
  const x = box.left + parseFloat(style.paddingLeft) + Math.min(ruler.measureText(line).width % Math.max(1, box.width), box.width - 8);
  // Jeder Anschlag lässt Tropfen fallen, die sich auf dem Strich des Felds sammeln.
  for (let n = 0; n < 2; n += 1) drop(x + (Math.random() - 0.5) * 12, box.bottom - 18 - Math.random() * 8, (Math.random() - 0.5) * 50, -30 * Math.random(), 1.5 + Math.random() * 1.1, n === 0);
}).on('focusout', 'input, select, textarea', event => shake(event.target));

// Eigener Mauszeiger: ein Punkt, der über Bedienelementen zum Ring wird. Nur mit echter Maus.
if (!still && matchMedia('(hover: hover) and (pointer: fine)').matches) {
  const $cursor = $('<div class="cursor" aria-hidden="true"></div>').appendTo('body');
  const spot = { x: -100, y: -100, tx: -100, ty: -100, moving: false };
  const follow = () => {
    spot.x += (spot.tx - spot.x) * 0.35;
    spot.y += (spot.ty - spot.y) * 0.35;
    $cursor[0].style.transform = `translate(${spot.x}px, ${spot.y}px)`;
    spot.moving = Math.abs(spot.tx - spot.x) + Math.abs(spot.ty - spot.y) > 0.2;
    if (spot.moving) requestAnimationFrame(follow);
  };
  $(document).on('pointermove', event => {
    spot.tx = event.clientX;
    spot.ty = event.clientY;
    $cursor.toggleClass('big', Boolean(event.target.closest('button, a, input, select, textarea, canvas, .leaflet-container, .radar .near, .neon')));
    if (!spot.moving) { spot.moving = true; requestAnimationFrame(follow); }
  }).on('pointerleave', () => $cursor.addClass('gone')).on('pointerenter', () => $cursor.removeClass('gone'));
}

// Abschnitte schieben sich beim ersten Erscheinen ins Bild. Ohne JavaScript bleiben sie einfach sichtbar.
if (!still) {
  document.documentElement.classList.add('motion');
  const seen = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('in');
      seen.unobserve(entry.target);
    });
  }, { rootMargin: '0px 0px -8% 0px' });
  document.querySelectorAll('.poster > section > [class*="col-"], .masthead > *, .colophon').forEach((node, index) => {
    node.classList.add('reveal');
    node.style.transitionDelay = `${(index % 2) * 90}ms`;
    seen.observe(node);
  });
}

/* ---------- Bildschleife ---------- */

let previous = performance.now();
let painted = '';
let recolour = 0;
let numeralVisible = true;
let rainDebt = 0;
let nextFlash = 0;
new IntersectionObserver(entries => { numeralVisible = entries[0].isIntersecting; }).observe(numeral.canvas);
let priceVisible = false;
new IntersectionObserver(entries => { priceVisible = entries[0].isIntersecting; }).observe(priceType.canvas);

function frame(now) {
  requestAnimationFrame(frame);
  const delta = Math.min((now - previous) / 1000, 0.05);
  previous = now;
  if (weather) {
    // Mit Schwung losgelassen dreht der Ring weiter und läuft aus.
    if (spin) {
      selected = (selected + spin * delta + 24) % 24;
      shown = selected;
      spin *= Math.exp(-delta * 1.7);
      if (Math.abs(spin) < 0.4) spin = 0;
    }
    if (dial.growing || dialDirty) { painted = ''; dialDirty = false; }
    const goal = selected ?? currentHour();
    shown = shown === null ? goal : shown + (goal - shown) * Math.min(1, delta * 6);
    if (Math.abs(goal - shown) < 0.005) shown = goal;
    const key = `${shown.toFixed(3)}|${viewKey}|${selected === null}`;
    if (key !== painted) {
      painted = key;
      paint(shown, weather.sunrise, weather.sunset);
      render();
      plotter.draw();
      if (!atlas.zooming) atlas.draw();
      // Highcharts neu einzufärben ist teuer: erst, wenn die Farbe zur Ruhe kommt.
      clearTimeout(recolour);
      recolour = setTimeout(inkChart, 250);
    }
  }
  if (numeralVisible) numeral.frame(delta);
  if (priceVisible) priceType.frame(delta);

  // Das Wetter greift auf die ganze Seite über: Regen und Schnee fallen durchs Fenster,
  // landen auf Text und Feldern; bei Gewitter blitzt das Plakat ins Negativ.
  const sky = numeral.weather;
  if (!still && !document.hidden && sky.fall > 0) {
    const to = (sky.dir + 180) * Math.PI / 180;
    rainDebt += delta * (sky.snow ? 14 : 4 + sky.fall * 120);
    while (rainDebt > 1) {
      rainDebt -= 1;
      drop(Math.random() * innerWidth, -8, Math.sin(to) * sky.wind * 6, sky.snow ? 30 : 520 + Math.random() * 300, sky.snow ? 2 + Math.random() * 1.6 : 1 + Math.random() * 0.8, false, sky.snow);
    }
    if (sky.storm && now > nextFlash) {
      nextFlash = now + 5000 + Math.random() * 7000;
      const root = document.documentElement;
      root.classList.add('flash');
      setTimeout(() => root.classList.remove('flash'), 70);
      setTimeout(() => root.classList.add('flash'), 190);
      setTimeout(() => root.classList.remove('flash'), 240);
    }
  }
}

/* ---------- Start ---------- */

// Erster Besuch: die Kugel dreht sich, bis der ungefähre Standort über die IP-Adresse da ist.
// Klappt das nicht, bleibt es bei Zürich.
async function begin() {
  if (!remembered) {
    atlas.idle(25, place.lon);
    try {
      const ip = await getJSON('https://ipapi.co/json/', { timeout: 2500 });
      if (Number.isFinite(ip.latitude) && Number.isFinite(ip.longitude) && ip.city) {
        place = { lat: ip.latitude, lon: ip.longitude, name: String(ip.city).slice(0, 60), guessed: true };
        $locStatus.text('Geschätzt über deine IP-Adresse.');
      }
    } catch { /* Zürich */ }
  }
  showPlace();
  loadMap().then(loadStations);
  // Open-Meteo antwortet selten nicht: dann zweimal nachfassen.
  for (let attempt = 0; attempt < 3 && !weather; attempt += 1) {
    if (attempt) await new Promise(resolve => { setTimeout(resolve, 3000 * attempt); });
    await loadWeather();
  }
}

document.fonts.load('900 100px Archivo').catch(() => {}).finally(() => { numeral.layout(); priceType.layout(); });
begin();
loadBitcoin();
loadCandles();
openFeed();
loadCat();
setInterval(() => { if (!document.hidden) loadWeather(); }, 5 * 60 * 1000);
setInterval(() => { if (!document.hidden) loadBitcoin(); }, 60 * 1000);
setInterval(() => { viewKey = ''; painted = ''; }, 60 * 1000); // Uhrzeit und «Jetzt» nachführen
requestAnimationFrame(frame);
