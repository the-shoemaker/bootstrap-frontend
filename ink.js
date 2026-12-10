// Alles, was auf ein <canvas> gezeichnet wird: Punkt-Ziffern, Tagesring, Kursschreiber, Druckraster.
// Die Farben kommen aus `palette`; app.js färbt sie je nach Sonnenstand um.

export const palette = { ground: [238, 237, 232], ink: [20, 20, 20], accent: [225, 37, 27] };
export const rgb = (color, alpha = 1) => `rgb(${color.map(Math.round).join(' ')} / ${alpha})`;

const TAU = Math.PI * 2;
const FONT = 'Archivo, "Helvetica Neue", Helvetica, Arial, sans-serif';
export const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Canvas auf seine CSS-Grösse bringen, scharf auch auf Retina.
function fit(canvas) {
  const ratio = Math.min(devicePixelRatio || 1, 2);
  const box = canvas.getBoundingClientRect();
  const width = Math.round(box.width);
  const height = Math.round(box.height);
  if (canvas.width !== width * ratio || canvas.height !== height * ratio) {
    canvas.width = width * ratio;
    canvas.height = height * ratio;
  }
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { context, width, height };
}

const local = (canvas, event) => {
  const box = canvas.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
};

/* ---------- Punkt-Ziffern ---------- */

// Der Text wird unsichtbar gesetzt und abgetastet; jeder getroffene Rasterpunkt wird ein Teilchen,
// das an einer Feder zu seinem Platz hängt. Wetter und Maus zerren daran.
export class DotType {
  // color: Name einer Farbe in `palette` ('ink' oder 'accent').
  constructor(canvas, { color = 'ink' } = {}) {
    this.canvas = canvas;
    this.color = color;
    this.dots = [];
    this.text = '';
    this.weather = { wind: 0, dir: 0, fall: 0, snow: false, storm: false, fog: false };
    this.pointer = null;
    this.time = 0;
    this.nextJolt = 2;
    canvas.addEventListener('pointermove', event => { this.pointer = local(canvas, event); });
    canvas.addEventListener('pointerleave', () => { this.pointer = null; });
    canvas.addEventListener('pointerdown', event => this.scatter(local(canvas, event), 900));
    new ResizeObserver(() => this.layout()).observe(canvas);
  }

  setText(text) {
    if (text === this.text) return;
    this.text = text;
    this.layout();
  }

  layout() {
    const { width, height } = fit(this.canvas);
    this.width = width;
    this.height = height;
    if (!width || !height || !this.text) return;
    const step = width < 560 ? 6 : 8;
    this.radius = step * 0.44;

    const plate = document.createElement('canvas');
    plate.width = width;
    plate.height = height;
    const context = plate.getContext('2d', { willReadFrequently: true });
    // Das Canvas ragt per negativem Rand über die Spalte hinaus, damit verschobene Punkte
    // nicht an der Kante abgeschnitten werden. Der Text beginnt erst nach diesem Überstand.
    const bleed = Math.max(0, -parseFloat(getComputedStyle(this.canvas).marginLeft) || 0);
    let size = height * 1.25;
    context.font = `900 ${size}px ${FONT}`;
    size *= Math.min(1, (width - bleed * 2) * 0.98 / context.measureText(this.text).width);
    context.font = `900 ${size}px ${FONT}`;
    const metrics = context.measureText(this.text);
    const top = (height - metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
    context.fillText(this.text, bleed + metrics.actualBoundingBoxLeft, top + metrics.actualBoundingBoxAscent);
    const pixels = context.getImageData(0, 0, width, height).data;

    // Versetzte Reihen, damit die Punkte dicht wie Waben liegen.
    const targets = [];
    for (let row = 0, y = step / 2; y < height; y += step * 0.866, row += 1) {
      for (let x = (row % 2 ? step : step / 2); x < width; x += step) {
        if (pixels[(Math.round(y) * width + Math.round(x)) * 4 + 3] > 128) targets.push({ x, y });
      }
    }
    targets.sort((a, b) => a.x - b.x || a.y - b.y);
    const alive = this.dots.filter(dot => !dot.dying).sort((a, b) => a.tx - b.tx || a.ty - b.ty);
    const fresh = [];
    targets.forEach((target, index) => {
      // Vorhandene Punkte wandern zum neuen Platz, fehlende wachsen aus einem Nachbarn heraus.
      // Beim allerersten Satz fliegen sie von überall her ein.
      const from = alive[index] || alive[Math.floor(Math.random() * alive.length)]
        || { x: target.x + (Math.random() - 0.5) * width * 0.7, y: target.y + (Math.random() - 0.5) * height * 1.6 };
      const dot = alive[index] || { x: from.x, y: from.y, vx: 0, vy: 0, r: 0, seed: Math.random() };
      dot.tx = target.x;
      dot.ty = target.y;
      dot.loose = false;
      fresh.push(dot);
    });
    alive.slice(targets.length).forEach(dot => { dot.dying = true; fresh.push(dot); });
    this.dots = fresh;
    if (still) {
      this.dots = this.dots.filter(dot => !dot.dying);
      this.dots.forEach(dot => { dot.x = dot.tx; dot.y = dot.ty; dot.r = this.radius; });
      this.draw();
    }
  }

  scatter(point, force, radius = 220) {
    for (const dot of this.dots) {
      const dx = dot.x - point.x;
      const dy = dot.y - point.y;
      const distance = Math.hypot(dx, dy) + 1;
      if (distance > radius) continue;
      const push = force * (1 - distance / radius);
      dot.vx += dx / distance * push;
      dot.vy += dy / distance * push;
    }
  }

  // Eine Welle läuft quer durch die Schrift: nach oben bei steigendem Kurs, nach unten bei fallendem.
  ripple(up) {
    if (still) return;
    const lift = up ? -1 : 1;
    for (const dot of this.dots) {
      const delay = dot.tx / Math.max(1, this.width);
      dot.vy += lift * 260 * (1 - delay * 0.6) * (0.7 + dot.seed * 0.6);
    }
  }

  frame(delta) {
    if (still || !this.dots.length) return;
    this.time += delta;
    const { weather, pointer, time, height } = this;
    // Meteorologische Richtung = woher der Wind kommt; die Punkte treiben in die Gegenrichtung.
    const to = (weather.dir + 180) * Math.PI / 180;
    const windX = Math.sin(to);
    const windY = -Math.cos(to);
    const lean = Math.min(weather.wind, 70) * 0.3;

    if (weather.storm && time > this.nextJolt) {
      this.nextJolt = time + 1.5 + Math.random() * 4;
      for (const dot of this.dots) {
        dot.vx += (Math.random() - 0.5) * 500;
        dot.vy += (Math.random() - 0.5) * 500;
      }
    }
    // Niederschlag löst zufällige Punkte, die herunterfallen und oben neu wachsen.
    let drops = this.dots.length * weather.fall * delta;
    while (drops > Math.random()) {
      drops -= 1;
      const dot = this.dots[Math.floor(Math.random() * this.dots.length)];
      if (dot.loose || dot.dying) continue;
      dot.loose = true;
      dot.vy = weather.snow ? 12 : 90;
      dot.vx = 0;
    }

    let box = null;
    for (const dot of this.dots) {
      if (dot.loose) {
        dot.vy += (weather.snow ? 26 : 620) * delta;
        dot.vx += (windX * lean * 6 + (weather.snow ? Math.sin(time * 2 + dot.seed * 40) * 30 : 0) - dot.vx) * delta * 2;
        dot.x += dot.vx * delta;
        dot.y += dot.vy * delta;
        if (dot.y > height - dot.r) {
          // Unten angekommen fällt der Punkt als Tropfen auf der Seite weiter; oben wächst ein neuer nach.
          box ||= this.canvas.getBoundingClientRect();
          drop(box.left + dot.x, box.top + dot.y, dot.vx, dot.vy, dot.r);
          Object.assign(dot, { loose: false, x: dot.tx, y: dot.ty, vx: 0, vy: 0, r: 0 });
        }
        continue;
      }
      const gust = 0.5 + 0.5 * Math.sin(time * 1.3 + dot.tx * 0.012 + dot.ty * 0.02 + dot.seed);
      const homeX = dot.tx + windX * lean * gust * (0.3 + dot.seed);
      const homeY = dot.ty + windY * lean * gust * (0.3 + dot.seed);
      let ax = (homeX - dot.x) * 70 - dot.vx * 9;
      let ay = (homeY - dot.y) * 70 - dot.vy * 9;
      if (pointer) {
        const dx = dot.x - pointer.x;
        const dy = dot.y - pointer.y;
        const distance = Math.hypot(dx, dy) + 0.01;
        if (distance < 90) {
          const push = (1 - distance / 90) ** 2 * 5200;
          ax += dx / distance * push;
          ay += dy / distance * push;
        }
      }
      dot.vx += ax * delta;
      dot.vy += ay * delta;
      dot.x += dot.vx * delta;
      dot.y += dot.vy * delta;
      const full = weather.fog ? this.radius * (0.55 + 0.4 * Math.sin(time * 0.8 + dot.seed * 30)) : this.radius;
      dot.r += ((dot.dying ? 0 : full) - dot.r) * Math.min(1, delta * 7);
    }
    this.dots = this.dots.filter(dot => !dot.dying || dot.r > 0.15);
    this.draw();
  }

  draw() {
    const { context, width, height } = fit(this.canvas);
    context.clearRect(0, 0, width, height);
    context.fillStyle = rgb(palette[this.color]);
    context.beginPath();
    for (const dot of this.dots) {
      if (dot.r < 0.1) continue;
      context.moveTo(dot.x + dot.r, dot.y);
      context.arc(dot.x, dot.y, dot.r, 0, TAU);
    }
    context.fill();
  }
}

/* ---------- Tagesring ---------- */

// 24-Stunden-Zifferblatt: Mitternacht unten, Mittag oben, wie die Sonne am Himmel.
const angleOf = hour => hour / 24 * TAU + Math.PI / 2;

export class Dial {
  // onTurn(Stunde) beim Ziehen, onFling(Stunden pro Sekunde) beim Loslassen mit Schwung,
  // onHover(Stunde oder null, Punkt) wenn die Maus über einem Bogen steht.
  constructor(canvas, { onTurn, onFling, onHover }) {
    this.canvas = canvas;
    this.view = null;
    this.hover = null;
    this.born = 0;
    let turning = false;
    let last = null;
    let speed = 0;
    const read = event => {
      const point = local(canvas, event);
      const angle = Math.atan2(point.y - this.center, point.x - this.center);
      return { point, hour: ((angle - Math.PI / 2) / TAU * 24 + 48) % 24, reach: Math.hypot(point.x - this.center, point.y - this.center) / this.center };
    };
    const turn = event => {
      const { hour } = read(event);
      if (last) {
        const step = ((hour - last.hour + 36) % 24) - 12; // kürzester Weg über Mitternacht
        const seconds = Math.max(0.001, (event.timeStamp - last.time) / 1000);
        speed = speed * 0.6 + step / seconds * 0.4;
      }
      last = { hour, time: event.timeStamp };
      onTurn(hour);
    };
    canvas.addEventListener('pointerdown', event => {
      turning = true;
      last = null;
      speed = 0;
      canvas.setPointerCapture(event.pointerId);
      turn(event);
    });
    canvas.addEventListener('pointermove', event => {
      if (turning) { turn(event); return; }
      const { point, hour, reach } = read(event);
      const over = reach > 0.4 && reach < 0.8 ? Math.floor(hour) : null;
      if (over !== this.hover || over !== null) onHover(over, point);
      this.hover = over;
    });
    canvas.addEventListener('pointerleave', () => { this.hover = null; onHover(null); });
    const stop = event => {
      if (!turning) return;
      turning = false;
      // Wer kurz vor dem Loslassen stehen bleibt, will keinen Schwung.
      if (last && event.timeStamp - last.time < 80 && Math.abs(speed) > 3) onFling(Math.max(-90, Math.min(90, speed)));
    };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  // Solange die Bögen noch aufbauen, muss weitergezeichnet werden.
  get growing() {
    return this.born > 0 && performance.now() - this.born < 1600;
  }

  draw(view = this.view) {
    this.view = view;
    const { context, width } = fit(this.canvas);
    this.center = width / 2;
    context.clearRect(0, 0, width, width);
    if (!view || !width) return;
    if (!this.born) this.born = still ? -1 : performance.now();
    // Aufbau beim ersten Zeichnen: die Bögen wachsen reihum, 0 = noch nichts, 1 = fertig.
    const age = this.born < 0 ? 9 : (performance.now() - this.born) / 1000;
    const grow = index => {
      const t = Math.max(0, Math.min(1, age * 1.6 - index / 24));
      return 1 - (1 - t) ** 3;
    };
    const R = width / 2 * 0.98;
    const ink = rgb(palette.ink);
    context.save();
    context.translate(this.center, this.center);
    context.lineCap = 'butt';

    // Stundenteilung und vier Ziffern.
    context.strokeStyle = ink;
    context.fillStyle = ink;
    for (let hour = 0; hour < 24; hour += 1) {
      const major = hour % 6 === 0;
      const angle = angleOf(hour);
      context.lineWidth = major ? 3 : 1;
      context.beginPath();
      context.moveTo(Math.cos(angle) * R * (major ? 0.93 : 0.96), Math.sin(angle) * R * (major ? 0.93 : 0.96));
      context.lineTo(Math.cos(angle) * R, Math.sin(angle) * R);
      context.stroke();
    }
    context.font = `700 ${Math.max(11, R * 0.062)}px ${FONT}`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    for (const hour of [0, 6, 12, 18]) {
      const angle = angleOf(hour);
      context.fillText(String(hour).padStart(2, '0'), Math.cos(angle) * R * 0.86, Math.sin(angle) * R * 0.86);
    }

    // Temperatur: je wärmer die Stunde, desto dicker ihr Bogen. Vergangene Stunden sind blass.
    const temps = view.hours.map(hour => hour.temp);
    const low = Math.min(...temps);
    const span = Math.max(...temps) - low || 1;
    const gap = 0.012;
    view.hours.forEach((hour, index) => {
      const thick = R * (0.045 + 0.3 * (hour.temp - low) / span) * grow(index);
      if (thick < 0.5) return;
      context.lineWidth = thick;
      context.strokeStyle = index === this.hover ? rgb(palette.accent) : rgb(palette.ink, index + 1 <= view.now ? 0.26 : 1);
      context.beginPath();
      context.arc(0, 0, R * 0.42 + thick / 2, angleOf(index) + gap, angleOf(index + 1) - gap);
      context.stroke();
    });

    // Tageslicht: dicker Bogen von Sonnenaufgang bis -untergang.
    context.strokeStyle = ink;
    context.lineWidth = R * 0.022;
    context.beginPath();
    context.arc(0, 0, R * 0.79, angleOf(view.sunrise), angleOf(view.sunset));
    context.stroke();

    // Regenwahrscheinlichkeit, rot.
    context.strokeStyle = rgb(palette.accent);
    view.hours.forEach((hour, index) => {
      if (hour.pop < 5) return;
      context.lineWidth = R * 0.075 * hour.pop / 100 * grow(index);
      context.beginPath();
      context.arc(0, 0, R * 0.355, angleOf(index) + gap, angleOf(index + 1) - gap);
      context.stroke();
    });

    // Wind: Pfeil zeigt, wohin er weht. Norden ist oben, markiert durch den kleinen Strich.
    context.strokeStyle = ink;
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(0, -R * 0.29);
    context.lineTo(0, -R * 0.25);
    context.stroke();
    const length = R * (0.07 + 0.14 * Math.min(view.wind, 50) / 50);
    context.save();
    context.rotate((view.windDir + 180) * Math.PI / 180);
    context.lineWidth = Math.max(3, R * 0.022);
    context.beginPath();
    context.moveTo(0, length);
    context.lineTo(0, -length * 0.55);
    context.stroke();
    context.beginPath();
    context.moveTo(0, -length - R * 0.03);
    context.lineTo(-R * 0.05, -length * 0.45);
    context.lineTo(R * 0.05, -length * 0.45);
    context.closePath();
    context.fill();
    context.restore();

    // Zeiger mit Griff am Rand.
    const hand = angleOf(view.hand);
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(Math.cos(hand) * R * 0.31, Math.sin(hand) * R * 0.31);
    context.lineTo(Math.cos(hand) * R * 0.97, Math.sin(hand) * R * 0.97);
    context.stroke();
    context.fillStyle = rgb(palette.accent);
    context.strokeStyle = rgb(palette.ground);
    context.lineWidth = 3;
    context.beginPath();
    context.arc(Math.cos(hand) * R * 0.955, Math.sin(hand) * R * 0.955, Math.max(7, R * 0.04), 0, TAU);
    context.fill();
    context.stroke();
    context.restore();
  }
}

/* ---------- Kursschreiber ---------- */

export class Plotter {
  constructor(canvas, describe) {
    this.canvas = canvas;
    this.describe = describe;
    this.points = [];
    this.hover = null;
    canvas.addEventListener('pointermove', event => { this.hover = local(canvas, event).x; this.draw(); });
    canvas.addEventListener('pointerleave', () => { this.hover = null; this.draw(); });
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  draw(points = this.points) {
    this.points = points;
    const { context, width, height } = fit(this.canvas);
    context.clearRect(0, 0, width, height);
    if (points.length < 2) return;
    const pad = { left: 2, right: 74, top: 26, bottom: 26 };
    const values = points.map(point => point.value);
    const low = Math.min(...values);
    const high = Math.max(...values);
    const span = high - low || 1;
    const start = points[0].time;
    const end = points.at(-1).time;
    const x = time => pad.left + (time - start) / (end - start) * (width - pad.left - pad.right);
    const y = value => pad.top + (1 - (value - low) / span) * (height - pad.top - pad.bottom);
    const ink = rgb(palette.ink);
    const accent = rgb(palette.accent);
    context.font = `500 12px ${FONT}`;
    context.textBaseline = 'middle';

    // Zeitachse: volle halbe Stunden.
    context.fillStyle = rgb(palette.ink, 0.6);
    context.strokeStyle = rgb(palette.ink, 0.18);
    context.lineWidth = 1;
    context.textAlign = 'center';
    for (let time = Math.ceil(start / 1800) * 1800; time < end; time += 1800) {
      context.beginPath();
      context.moveTo(x(time), pad.top);
      context.lineTo(x(time), height - pad.bottom);
      context.stroke();
      if (x(time) > 24) context.fillText(this.describe.time(time), x(time), height - 10);
    }

    // Beim ersten Mal schreibt sich die Kurve von links nach rechts.
    if (!this.started) {
      this.started = still ? -1 : performance.now();
      const step = () => { this.draw(); if (performance.now() - this.started < 1300) requestAnimationFrame(step); };
      if (!still) requestAnimationFrame(step);
    }
    const shownPart = this.started < 0 ? 1 : 1 - (1 - Math.min(1, (performance.now() - this.started) / 1200)) ** 3;
    context.save();
    context.beginPath();
    context.rect(0, 0, x(start) + (x(end) - x(start)) * shownPart + 1, height);
    context.clip();
    context.strokeStyle = ink;
    context.lineWidth = 2;
    context.lineJoin = 'round';
    context.beginPath();
    points.forEach((point, index) => context[index ? 'lineTo' : 'moveTo'](x(point.time), y(point.value)));
    context.stroke();
    context.restore();
    if (shownPart < 1) return;

    // Schreibkopf am aktuellen Kurs.
    const last = points.at(-1);
    context.strokeStyle = accent;
    context.fillStyle = accent;
    context.beginPath();
    context.moveTo(x(last.time), y(last.value));
    context.lineTo(width, y(last.value));
    context.stroke();
    context.beginPath();
    context.arc(x(last.time), y(last.value), 5, 0, TAU);
    context.fill();
    context.textAlign = 'right';
    context.font = `700 12px ${FONT}`;
    context.fillText(this.describe.value(last.value), width, y(last.value) - 12);
    context.fillStyle = rgb(palette.ink, 0.6);
    context.font = `500 12px ${FONT}`;
    if (Math.abs(y(high) - y(last.value)) > 30) context.fillText(this.describe.value(high), width, y(high));
    if (Math.abs(y(low) - y(last.value)) > 30) context.fillText(this.describe.value(low), width, y(low));

    // Fadenkreuz unter der Maus.
    if (this.hover !== null && this.hover < width - pad.right) {
      const time = start + (this.hover - pad.left) / (width - pad.left - pad.right) * (end - start);
      const near = points.reduce((best, point) => (Math.abs(point.time - time) < Math.abs(best.time - time) ? point : best));
      context.strokeStyle = ink;
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(x(near.time), pad.top - 6);
      context.lineTo(x(near.time), height - pad.bottom);
      context.stroke();
      context.fillStyle = ink;
      context.beginPath();
      context.arc(x(near.time), y(near.value), 4, 0, TAU);
      context.fill();
      context.font = `700 12px ${FONT}`;
      context.textAlign = x(near.time) > width / 2 ? 'right' : 'left';
      context.fillText(`${this.describe.time(near.time)}  ${this.describe.value(near.value)}`, x(near.time) + (x(near.time) > width / 2 ? -8 : 8), 8);
    }
  }
}

/* ---------- Druckraster ---------- */

// Ein Punktraster im 45°-Winkel über dem Katzenbild. Zusammen mit dem CSS-Kontrastfilter
// wird daraus ein Halbton wie im Zeitungsdruck; unter der Maus sitzt eine Lupe mit grobem Raster.
export class Screen {
  constructor(canvas) {
    this.canvas = canvas;
    this.pointer = null;
    const host = canvas.closest('button') || canvas;
    host.addEventListener('pointermove', event => { this.pointer = local(canvas, event); this.draw(); });
    host.addEventListener('pointerleave', () => { this.pointer = null; this.draw(); });
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  tile(pitch) {
    const size = Math.round(pitch * Math.SQRT2);
    const tile = document.createElement('canvas');
    tile.width = tile.height = size;
    const context = tile.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, size, size);
    // Punkte auf den Ecken und in der Mitte ergeben das gedrehte Raster.
    for (const [cx, cy] of [[0, 0], [size, 0], [0, size], [size, size], [size / 2, size / 2]]) {
      const dot = context.createRadialGradient(cx, cy, 0, cx, cy, size * 0.5);
      dot.addColorStop(0, '#000');
      dot.addColorStop(1, 'rgb(255 255 255 / 0)');
      context.fillStyle = dot;
      context.fillRect(0, 0, size, size);
    }
    return tile;
  }

  draw() {
    const { context, width, height } = fit(this.canvas);
    if (!width) return;
    context.fillStyle = context.createPattern(this.tile(5), 'repeat');
    context.fillRect(0, 0, width, height);
    if (!this.pointer) return;
    context.save();
    context.beginPath();
    context.arc(this.pointer.x, this.pointer.y, Math.min(width, height) * 0.22, 0, TAU);
    context.clip();
    context.fillStyle = context.createPattern(this.tile(13), 'repeat');
    context.fillRect(0, 0, width, height);
    context.restore();
  }
}

/* ---------- Tropfen über der ganzen Seite ---------- */

// Ein Canvas liegt über dem Plakat. Tropfen fallen darin durch die Seite, landen auf Textzeilen,
// Knöpfen und den Strichen der Eingabefelder, türmen sich dort und tropfen später weiter.
// Die Positionen sind Seitenkoordinaten, damit liegende Tropfen mitscrollen.
const SOLIDS = '.place, .sentence, .facts dd, .lede, .caption, .when, .meta, .solid, .price, .station-list button, input:not(.visually-hidden), select, textarea';
const drops = [];
let dropCanvas = null;
let dropTime = 0;
let ledges = new Map();
let surveyed = 0;

// Kanten neu vermessen. Unveränderte Kanten behalten ihren Haufen; verschwundene lassen ihre Tropfen los.
function survey(now) {
  surveyed = now;
  const next = new Map();
  const add = (node, left, right, y, field) => {
    const key = `${Math.round(left)},${Math.round(right)},${Math.round(y)}`;
    next.set(key, ledges.get(key) || { node, left, right, y, field, pile: new Map() });
  };
  document.querySelectorAll(SOLIDS).forEach(node => {
    const box = node.getBoundingClientRect();
    if (!box.width || box.bottom < -300 || box.top > innerHeight + 900) return;
    if (node.matches('input, select, textarea')) {
      add(node, box.left, box.right, box.bottom - 4 + scrollY, true); // der Strich unter dem Feld
    } else if (node.matches('.solid, .station-list button')) {
      add(node, box.left, box.right, box.top + scrollY, false);
    } else {
      // Bei Text zählt jede Zeile einzeln, und nur so breit, wie sie wirklich ist.
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        if (line.width > 12) add(node, line.left, line.right, line.top + line.height * 0.17 + scrollY, false);
      }
    }
  });
  const kept = new Set(next.values());
  for (const drop of drops) if (drop.rest && !kept.has(drop.rest)) { drop.rest = null; drop.vy = 30; }
  ledges = next;
}

function letGo(drop) {
  const { pile } = drop.rest;
  pile.set(drop.bin, Math.max(0, (pile.get(drop.bin) || 1) - 1));
  drop.skip = drop.rest;
  drop.rest = null;
  drop.vy = 40;
}

function dropFrame(now) {
  const delta = Math.min((now - dropTime) / 1000, 0.04);
  dropTime = now;
  if (now - surveyed > 900) survey(now);
  const { context, width, height } = fit(dropCanvas);
  context.clearRect(0, 0, width, height);
  const floor = scrollY + height + 60;
  for (let index = drops.length - 1; index >= 0; index -= 1) {
    const drop = drops[index];
    if (drop.rest) {
      if (now > drop.until) letGo(drop);
    } else {
      const before = drop.y;
      // Schnee (slow) sinkt langsam und pendelt, alles andere fällt.
      if (drop.slow) {
        drop.vy = Math.min(drop.vy + 60 * delta, 75);
        drop.x += Math.sin(now / 600 + drop.born) * 22 * delta;
      } else {
        drop.vy += 1500 * delta;
      }
      drop.x += drop.vx * delta;
      drop.y += drop.vy * delta;
      drop.vx *= 1 - delta * 1.5;
      if (drop.vy > 0) {
        for (const ledge of ledges.values()) {
          if (ledge === drop.skip || before + drop.r > ledge.y || drop.y + drop.r < ledge.y || drop.x < ledge.left || drop.x > ledge.right) continue;
          const bin = Math.round((drop.x - ledge.left) / (drop.r * 1.9));
          const stacked = ledge.pile.get(bin) || 0;
          if (stacked >= (ledge.field ? 2 : drop.slow ? 6 : 3)) continue; // Haufen voll: der Tropfen rutscht durch
          ledge.pile.set(bin, stacked + 1);
          Object.assign(drop, {
            rest: ledge,
            bin,
            x: ledge.left + bin * drop.r * 1.9 + (stacked % 2 ? drop.r * 0.6 : 0),
            y: ledge.y - drop.r - stacked * drop.r * 1.6,
            vx: 0,
            vy: 0,
            until: now + (ledge.field ? 14000 : drop.slow ? 9000 + Math.random() * 9000 : 2500 + Math.random() * 5500),
          });
          break;
        }
      }
      if (drop.y > floor || now - drop.born > 30000) { drops.splice(index, 1); continue; }
    }
    context.fillStyle = rgb(drop.accent ? palette.accent : palette.ink);
    context.beginPath();
    context.arc(drop.x, drop.y - scrollY, drop.r, 0, TAU);
    context.fill();
  }
  if (drops.length) requestAnimationFrame(dropFrame);
  else context.clearRect(0, 0, width, height);
}

// Einen Tropfen an Fensterposition (x, y) loslassen.
export function drop(x, y, vx = 0, vy = 0, r = 3, accent = false, slow = false) {
  if (still || drops.length >= 520) return;
  if (!dropCanvas) {
    dropCanvas = document.createElement('canvas');
    dropCanvas.className = 'sparks';
    dropCanvas.setAttribute('aria-hidden', 'true');
    document.body.append(dropCanvas);
  }
  drops.push({ x, y: y + scrollY, vx, vy, r, accent, slow, rest: null, skip: null, born: performance.now() });
  if (drops.length === 1) {
    dropTime = performance.now();
    survey(dropTime);
    requestAnimationFrame(dropFrame);
  }
}

// Ein Schwall nach oben, z. B. wenn das Formular abgeschickt ist.
export function spark(x, y, count = 4, force = 160) {
  for (let index = 0; index < count; index += 1) {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
    const speed = force * (0.4 + Math.random());
    drop(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed, 1.8 + Math.random() * 2.4, Math.random() < 0.35);
  }
}

// Alles, was auf einem Element liegt, tropft weiter (z. B. wenn ein Feld den Fokus verliert).
export function shake(node) {
  for (const item of drops) if (item.rest && item.rest.node === node) { item.until = performance.now() + Math.random() * 500; }
}

/* ---------- Atlas im Hintergrund ---------- */

// Die Erde als Strichzeichnung: Gradnetz, Ländergrenzen und, ganz nah, Höhenlinien.
// Bei jedem neuen Ort zoomt die Ansicht von der ganzen Kugel bis in die Region.
// Danach steht das Bild still und wird nur bei einem Farbwechsel neu eingefärbt.
const ATLAS_URL = 'https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json';
const RELIEF_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const RAD = Math.PI / 180;
const EARTH_KM = 6371;
const ZOOM_SECONDS = 3.8;
const onSphere = (lon, lat) => [Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD), Math.cos(lat * RAD) * Math.cos(lon * RAD)];

export class Atlas {
  constructor(canvas) {
    this.canvas = canvas;
    this.raw = { grid: [], borders: [], minor: [], major: [] };
    this.turned = null;
    this.cache = null;
    this.started = 0;
    this.place = null;
    this.label = '';
    this.eye = null; // wohin die Kugel gerade gedreht ist
    this.flight = null; // laufender Flug: von wo, mit welchem Massstab
    this.scale = 0;
    // Gradnetz alle 10°, jede Linie in 2°-Schritten.
    const line = points => Float32Array.from(points.flat());
    for (let lon = -180; lon < 180; lon += 10) {
      this.raw.grid.push(line(Array.from({ length: 81 }, (_, i) => onSphere(lon, i * 2 - 80))));
    }
    for (let lat = -80; lat <= 80; lat += 10) {
      this.raw.grid.push(line(Array.from({ length: 181 }, (_, i) => onSphere(i * 2 - 180, lat))));
    }
    addEventListener('resize', () => this.draw());
    this.load();
  }

  async load() {
    try {
      const topo = await (await fetch(ATLAS_URL)).json();
      const [sx, sy] = topo.transform.scale;
      const [tx, ty] = topo.transform.translate;
      // TopoJSON speichert jede Grenzlinie einmal, als Kette von Differenzen.
      this.raw.borders = topo.arcs.map(arc => {
        let x = 0;
        let y = 0;
        const line = new Float32Array(arc.length * 3);
        arc.forEach(([dx, dy], index) => {
          x += dx;
          y += dy;
          line.set(onSphere(x * sx + tx, y * sy + ty), index * 3);
        });
        return line;
      });
      this.turn(true);
    } catch (error) {
      console.error('atlas', error);
    }
  }

  // Höhenlinien aus neun Höhenkacheln rund um den Ort (Terrarium-Format: Höhe steckt in RGB).
  async relief(place) {
    const zoom = 9;
    const tiles = 2 ** zoom;
    const x0 = Math.floor((place.lon + 180) / 360 * tiles) - 1;
    const y0 = Math.floor((1 - Math.asinh(Math.tan(place.lat * RAD)) / Math.PI) / 2 * tiles) - 1;
    const sheet = document.createElement('canvas');
    sheet.width = sheet.height = 768;
    const context = sheet.getContext('2d', { willReadFrequently: true });
    try {
      await Promise.all(Array.from({ length: 9 }, (_, index) => new Promise((resolve, reject) => {
        const image = new Image();
        image.crossOrigin = 'anonymous';
        image.onload = () => { context.drawImage(image, (index % 3) * 256, Math.floor(index / 3) * 256); resolve(); };
        image.onerror = reject;
        image.src = `${RELIEF_URL}/${zoom}/${(x0 + index % 3 + tiles) % tiles}/${y0 + Math.floor(index / 3)}.png`;
      })));
    } catch {
      return; // ohne Kacheln bleibt es bei Grenzen und Gradnetz
    }
    if (place !== this.place) return;

    // Auf ein 256er-Gitter mitteln; das glättet zugleich. Meer zählt als Höhe 0.
    const size = 256;
    const pixels = context.getImageData(0, 0, 768, 768).data;
    const height = new Float32Array(size * size);
    let low = Infinity;
    let high = -Infinity;
    for (let j = 0; j < size; j += 1) {
      for (let i = 0; i < size; i += 1) {
        let sum = 0;
        for (let v = 0; v < 3; v += 1) {
          for (let u = 0; u < 3; u += 1) {
            const p = ((j * 3 + v) * 768 + i * 3 + u) * 4;
            sum += Math.max(0, pixels[p] * 256 + pixels[p + 1] + pixels[p + 2] / 256 - 32768);
          }
        }
        const value = sum / 9;
        height[j * size + i] = value;
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
    }
    // Rund 16 Linien über den Höhenbereich, auf eine runde Äquidistanz gelegt.
    const rough = Math.max(10, (high - low) / 16);
    const magnitude = 10 ** Math.floor(Math.log10(rough));
    const interval = [1, 2, 5, 10].map(factor => factor * magnitude).find(step => step >= rough);

    const spot = (x, y) => {
      const lon = (x0 + x / size * 3) / tiles * 360 - 180;
      const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y0 + y / size * 3) / tiles))) / RAD;
      return onSphere(lon, lat);
    };
    const minor = [];
    const major = [];
    // Marching Squares: in jeder Zelle die Kanten suchen, die eine Höhenstufe schneidet.
    for (let j = 0; j < size - 1; j += 1) {
      for (let i = 0; i < size - 1; i += 1) {
        const a = height[j * size + i];
        const b = height[j * size + i + 1];
        const c = height[(j + 1) * size + i + 1];
        const d = height[(j + 1) * size + i];
        const top = Math.max(a, b, c, d);
        for (let level = (Math.floor(Math.min(a, b, c, d) / interval) + 1) * interval; level < top; level += interval) {
          const cuts = [];
          if ((a < level) !== (b < level)) cuts.push(spot(i + (level - a) / (b - a), j));
          if ((b < level) !== (c < level)) cuts.push(spot(i + 1, j + (level - b) / (c - b)));
          if ((d < level) !== (c < level)) cuts.push(spot(i + (level - d) / (c - d), j + 1));
          if ((a < level) !== (d < level)) cuts.push(spot(i, j + (level - a) / (d - a)));
          const list = Math.round(level / interval) % 5 === 0 ? major : minor;
          for (let k = 0; k + 1 < cuts.length; k += 2) list.push(...cuts[k], ...cuts[k + 1]);
        }
      }
    }
    this.raw.minor = [Float32Array.from(minor)];
    this.raw.major = [Float32Array.from(major)];
    this.turn(true);
  }

  // Kugel so drehen, dass `eye` in der Mitte liegt.
  turn(redraw = false) {
    if (!this.eye) return;
    const { lat, lon } = this.eye;
    const cosL = Math.cos(lon * RAD);
    const sinL = Math.sin(lon * RAD);
    const cosP = Math.cos(lat * RAD);
    const sinP = Math.sin(lat * RAD);
    const turn = line => {
      const out = new Float32Array(line.length);
      for (let i = 0; i < line.length; i += 3) {
        const x = line[i] * cosL - line[i + 2] * sinL;
        const z = line[i] * sinL + line[i + 2] * cosL;
        out[i] = x;
        out[i + 1] = line[i + 1] * cosP - z * sinP;
        out[i + 2] = line[i + 1] * sinP + z * cosP;
      }
      return out;
    };
    this.turned = Object.fromEntries(Object.entries(this.raw).map(([name, lines]) => [name, lines.map(turn)]));
    this.cache = null;
    if (redraw) this.draw();
  }

  // Wartezustand: die ganze Kugel dreht sich langsam, bis focus() einen Ort nennt.
  idle(lat, lon) {
    this.eye = { lat, lon };
    this.waiting = !still;
    this.turn(true);
    let last = performance.now();
    const spin = now => {
      if (!this.waiting) return;
      this.eye = { lat, lon: this.eye.lon + (now - last) / 1000 * 9 };
      last = now;
      this.turn(true);
      requestAnimationFrame(spin);
    };
    requestAnimationFrame(spin);
  }

  // Zum Ort fliegen. Beim ersten Mal von der ganzen Kugel hinein; danach erst hinaus
  // zur Kugel, hinüberdrehen und wieder hinein, ohne Sprung. Gibt die Dauer in ms zurück.
  focus(lat, lon, label = '') {
    const first = !this.eye;
    this.waiting = false;
    this.flight = first ? null : { lat: this.eye.lat, lon: this.eye.lon, scale: this.scale };
    this.place = { lat, lon };
    this.label = label;
    this.seconds = first ? ZOOM_SECONDS : ZOOM_SECONDS + 1.6;
    if (first) { this.eye = { lat, lon }; this.turn(); }
    this.relief(this.place);
    this.started = still ? -1 : performance.now();
    if (still) { this.eye = { lat, lon }; this.turn(true); return 0; }
    const step = () => { this.draw(); if (this.zooming) requestAnimationFrame(step); };
    requestAnimationFrame(step);
    return this.seconds * 1000;
  }

  // Läuft noch etwas über das Ende hinaus, solange das Namensschild steht.
  get zooming() {
    return this.started > 0 && performance.now() - this.started < this.seconds * 1000 + 4600;
  }

  draw() {
    const { context, width, height } = fit(this.canvas);
    context.clearRect(0, 0, width, height);
    if (!this.turned) return;
    this.seconds ||= ZOOM_SECONDS;
    const elapsed = this.started < 0 ? 1e6 : this.started ? performance.now() - this.started : 0;
    const t = Math.min(1, elapsed / (this.seconds * 1000));
    const ease = x => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
    const part = (start, end) => ease(Math.max(0, Math.min(1, (t - start) / (end - start))));
    const mix = (a, b, x) => Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * x);
    // Von der ganzen Kugel bis auf rund 110 km Bildbreite, gleichmässig im Logarithmus.
    const perKm = Math.max(width, 700) * EARTH_KM;
    const globe = Math.min(width, height) * 0.42;
    const to = perKm / 110;
    let scale;
    let eased;
    if (this.flight) {
      // Hinaus (0–35 %), hinüberdrehen (20–65 %), hinein (50–100 %).
      scale = t < 0.5 ? mix(this.flight.scale || globe, globe, part(0, 0.35)) : mix(globe, to, part(0.5, 1));
      eased = part(0.5, 1);
      const swing = part(0.2, 0.65);
      const span = ((this.place.lon - this.flight.lon + 540) % 360) - 180; // kurzer Weg um die Erde
      const eye = { lat: this.flight.lat + (this.place.lat - this.flight.lat) * swing, lon: this.flight.lon + span * swing };
      if (eye.lat !== this.eye.lat || eye.lon !== this.eye.lon) { this.eye = eye; this.turn(); }
    } else {
      eased = ease(t);
      scale = mix(globe, to, eased);
    }
    this.scale = scale;
    const cx = width * (width > 900 ? 0.56 : 0.5);
    const cy = Math.min(height * 0.5, 460);
    this.center = { x: cx, y: cy };

    const inside = (x, y) => x > -150 && x < width + 150 && y > -150 && y < height + 150;
    // Linienzüge (Grenzen, Gradnetz) und lose Strecken (Höhenlinien) als fertige Pfade.
    const chains = lines => {
      const path = new Path2D();
      for (const line of lines) {
        let pen = false;
        for (let i = 0; i < line.length; i += 3) {
          const x = cx + line[i] * scale;
          const y = cy - line[i + 1] * scale;
          if (line[i + 2] <= 0.02 || !inside(x, y)) { pen = false; continue; }
          if (pen) path.lineTo(x, y);
          else path.moveTo(x, y);
          pen = true;
        }
      }
      return path;
    };
    const strokes = lines => {
      const path = new Path2D();
      for (const line of lines) {
        for (let i = 0; i < line.length; i += 6) {
          const x = cx + line[i] * scale;
          const y = cy - line[i + 1] * scale;
          if (!inside(x, y)) continue;
          path.moveTo(x, y);
          path.lineTo(cx + line[i + 3] * scale, cy - line[i + 4] * scale);
        }
      }
      return path;
    };
    // Höhenlinien blenden ein, sobald das Bild schmaler als etwa 900 km wird.
    const fade = Math.max(0, Math.min(1, Math.log(scale / (perKm / 900)) / Math.log(900 / 220)));
    const key = `${width}x${height}`;
    let paths = t >= 1 && this.cache?.key === key ? this.cache : null;
    if (!paths) {
      paths = {
        key,
        grid: chains(this.turned.grid),
        borders: chains(this.turned.borders),
        minor: fade > 0 ? strokes(this.turned.minor) : null,
        major: fade > 0 ? strokes(this.turned.major) : null,
      };
      if (t >= 1) this.cache = paths;
    }
    context.lineWidth = 1;
    context.strokeStyle = rgb(palette.ink, 0.09);
    context.stroke(paths.grid);
    if (paths.minor) {
      context.strokeStyle = rgb(palette.ink, 0.11 * fade);
      context.stroke(paths.minor);
      context.strokeStyle = rgb(palette.ink, 0.24 * fade);
      context.stroke(paths.major);
    }
    context.lineWidth = 1 + fade * 0.8;
    context.strokeStyle = rgb(palette.ink, 0.2 + fade * 0.12);
    context.stroke(paths.borders);
    if (scale < Math.hypot(width, height)) {
      context.beginPath();
      context.arc(cx, cy, scale, 0, TAU);
      context.stroke();
    }
    // Der Ort: Fadenkreuz und Namensschild. Erscheinen beim Hineinzoomen, bleiben kurz
    // stehen und verblassen dann, damit sie keinen Text stören.
    const after = (elapsed - this.seconds * 1000) / 1000;
    const show = Math.min(1, eased * 3) * Math.max(0, Math.min(1, 4.2 - after));
    if (show <= 0) return;
    const pulse = 1 + 0.5 * (1 - eased);
    context.strokeStyle = rgb(palette.accent, show);
    context.lineWidth = 2;
    context.beginPath();
    for (const r of [10 * pulse, 26 * pulse]) { context.moveTo(cx + r, cy); context.arc(cx, cy, r, 0, TAU); }
    context.moveTo(cx - 44, cy); context.lineTo(cx + 44, cy);
    context.moveTo(cx, cy - 44); context.lineTo(cx, cy + 44);
    context.stroke();
    if (!this.label) return;
    // Der Name tippt sich Buchstabe für Buchstabe ins Schild.
    const letters = [...this.label];
    const typed = letters.slice(0, Math.ceil(letters.length * Math.max(0, Math.min(1, (eased - 0.25) / 0.5)))).join('');
    if (!typed) return;
    context.font = `800 22px ${FONT}`;
    const coords = `${Math.abs(this.place.lat).toFixed(4)}° ${this.place.lat >= 0 ? 'N' : 'S'}  ${Math.abs(this.place.lon).toFixed(4)}° ${this.place.lon >= 0 ? 'O' : 'W'}`;
    // Das Schild sitzt über dem Fadenkreuz, damit es weder Ziffern noch Ring verdeckt.
    const boxWidth = Math.max(context.measureText(this.label).width, 150) + 28;
    const left = Math.max(8, Math.min(width - boxWidth - 8, cx - boxWidth / 2));
    const top = cy - 128;
    context.globalAlpha = show;
    context.fillStyle = rgb(palette.accent);
    context.fillRect(left, top, boxWidth, 68);
    context.fillRect(cx - 1, top + 68, 2, 60 - 26 * pulse);
    context.fillStyle = '#fff';
    context.textBaseline = 'middle';
    context.textAlign = 'left';
    context.fillText(typed, left + 14, top + 23);
    context.font = `600 12px ${FONT}`;
    context.fillText(coords, left + 14, top + 50);
    context.globalAlpha = 1;
  }
}
