// Alles, was auf ein <canvas> gezeichnet wird: Punkt-Ziffern, Tagesring, Kursschreiber, Druckraster.
// Die Farben kommen aus `palette`; app.js färbt sie je nach Sonnenstand um.

export const palette = { ground: [8, 8, 12], ink: [239, 238, 233], accent: [255, 42, 109] };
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
const oozes = []; // hängende Tropfen an Bruchstellen der Neonröhren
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

// Leuchtende Flüssigkeit: ein weicher Hof und ein heller Kern. Fallende Tropfen ziehen sich
// in Fallrichtung lang, liegende laufen breit.
function glowShape(context, item, x, y) {
  const [r, g, b] = item.glow;
  const speed = Math.hypot(item.vx, item.vy);
  const stretch = item.rest ? 1 : 1 + Math.min(speed / 260, 2.6);
  const angle = Math.atan2(item.vy, item.vx) - Math.PI / 2;
  const wide = item.rest ? 1.5 : 1;
  const flat = item.rest ? 0.62 : 1;
  context.save();
  context.translate(x, y);
  if (!item.rest) context.rotate(angle);
  // Additiv gezeichnet: wo sich Tropfen überlagern, leuchtet es heller, wie echtes Licht.
  context.globalCompositeOperation = 'lighter';
  context.fillStyle = `rgb(${r} ${g} ${b} / .1)`;
  context.beginPath();
  context.ellipse(0, 0, item.r * 5 * wide, item.r * (5 + (stretch - 1)) * flat, 0, 0, TAU);
  context.fill();
  context.fillStyle = `rgb(${r} ${g} ${b} / .28)`;
  context.beginPath();
  context.ellipse(0, 0, item.r * 2.4 * wide, item.r * (2.4 + (stretch - 1) * 0.6) * flat, 0, 0, TAU);
  context.fill();
  context.globalCompositeOperation = 'source-over';
  context.fillStyle = `rgb(${r} ${g} ${b})`;
  context.beginPath();
  context.ellipse(0, item.rest ? 0 : -item.r * (stretch - 1) * 0.5, item.r * wide, item.r * stretch * flat, 0, 0, TAU);
  context.fill();
  context.fillStyle = 'rgb(255 255 255 / .85)';
  context.beginPath();
  context.ellipse(-item.r * 0.25, -item.r * 0.3, item.r * 0.38 * wide, item.r * 0.45 * flat, 0, 0, TAU);
  context.fill();
  context.restore();
}

// Hängende Tropfen: wachsen an der Bruchstelle, schnüren sich ein und reissen ab.
function oozeFrame(context, delta, now) {
  for (let index = oozes.length - 1; index >= 0; index -= 1) {
    const ooze = oozes[index];
    if (now > ooze.until && ooze.r < 0.6) { oozes.splice(index, 1); continue; }
    ooze.r += delta * ooze.rate * (now > ooze.until ? 0 : 1);
    const hang = 2 + ooze.r * 2.2 + Math.sin(now / 140 + ooze.seed) * 0.6;
    const x = ooze.x;
    const y = ooze.y - scrollY;
    const [r, g, b] = ooze.glow;
    // Hals: dünner werdende Brücke zur Röhre.
    context.strokeStyle = `rgb(${r} ${g} ${b})`;
    context.lineCap = 'round';
    context.lineWidth = Math.max(0.8, ooze.r * (0.9 - ooze.r / ooze.max * 0.6));
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(x, y + hang);
    context.stroke();
    glowShape(context, { glow: ooze.glow, r: ooze.r, vx: 0, vy: 0, rest: null }, x, y + hang);
    if (ooze.r >= ooze.max) {
      drop(x, y + hang, (Math.random() - 0.5) * 20, 40, ooze.r, false, false, { glow: ooze.glow });
      ooze.r = 0.4;
      ooze.max = 3 + Math.random() * 2.6;
      ooze.rate = 1.2 + Math.random() * 3;
    }
  }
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
    // Funken: kurz, hell, ohne Aufprall.
    if (drop.spark) {
      drop.life -= delta;
      if (drop.life <= 0) { drops.splice(index, 1); continue; }
      drop.vy += 900 * delta;
      drop.x += drop.vx * delta;
      drop.y += drop.vy * delta;
      context.strokeStyle = `rgb(255 ${180 + Math.random() * 75} 120 / ${Math.min(1, drop.life * 3)})`;
      context.lineWidth = 1.6;
      context.beginPath();
      context.moveTo(drop.x, drop.y - scrollY);
      context.lineTo(drop.x - drop.vx * 0.025, drop.y - scrollY - drop.vy * 0.025);
      context.stroke();
      continue;
    }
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
      if (drop.shard) drop.spin += drop.vr * delta;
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
    if (drop.glow) {
      glowShape(context, drop, drop.x, drop.y - scrollY);
    } else if (drop.shard) {
      // Glassplitter: kleines Dreieck, das sich dreht und aufblitzt.
      context.save();
      context.translate(drop.x, drop.y - scrollY);
      context.rotate(drop.spin);
      context.fillStyle = `rgb(235 245 255 / ${0.35 + 0.5 * Math.abs(Math.sin(drop.spin * 2))})`;
      context.strokeStyle = 'rgb(20 20 20 / .5)';
      context.lineWidth = 0.6;
      context.beginPath();
      context.moveTo(-drop.r, -drop.r * 0.4);
      context.lineTo(drop.r * 0.9, -drop.r * 0.7);
      context.lineTo(drop.r * 0.1, drop.r);
      context.closePath();
      context.fill();
      context.stroke();
      context.restore();
    } else if (!drop.rest && !drop.slow && drop.vy > 250) {
      // Schnell fallend: als Strich, wie Regen auf einem Foto.
      context.strokeStyle = rgb(drop.accent ? palette.accent : palette.ink, 0.7);
      context.lineWidth = drop.r * 1.2;
      context.lineCap = 'round';
      context.beginPath();
      context.moveTo(drop.x, drop.y - scrollY);
      context.lineTo(drop.x - drop.vx * 0.03, drop.y - scrollY - drop.vy * 0.03);
      context.stroke();
    } else {
      context.fillStyle = rgb(drop.accent ? palette.accent : palette.ink);
      context.beginPath();
      context.arc(drop.x, drop.y - scrollY, drop.r, 0, TAU);
      context.fill();
    }
  }
  oozeFrame(context, delta, now);
  if (drops.length || oozes.length) requestAnimationFrame(dropFrame);
  else context.clearRect(0, 0, width, height);
}

function startDrops() {
  if (!dropCanvas) {
    dropCanvas = document.createElement('canvas');
    dropCanvas.className = 'sparks';
    dropCanvas.setAttribute('aria-hidden', 'true');
    document.body.append(dropCanvas);
  }
  if (drops.length + oozes.length === 1) {
    dropTime = performance.now();
    survey(dropTime);
    requestAnimationFrame(dropFrame);
  }
}

// Einen Tropfen an Fensterposition (x, y) loslassen.
// style: { glow: [r, g, b] } für Leuchtflüssigkeit, { spark: true } für Funken, { shard: true } für Glas.
export function drop(x, y, vx = 0, vy = 0, r = 3, accent = false, slow = false, style = {}) {
  if (still || drops.length >= 700) return;
  drops.push({
    x, y: y + scrollY, vx, vy, r, accent, slow, rest: null, skip: null, born: performance.now(),
    glow: style.glow || null,
    spark: Boolean(style.spark),
    life: style.spark ? 0.25 + Math.random() * 0.45 : 0,
    shard: Boolean(style.shard),
    spin: Math.random() * TAU,
    vr: (Math.random() - 0.5) * 30,
  });
  startDrops();
}

// An Fensterposition (x, y) beginnt Flüssigkeit zu tropfen, `seconds` lang.
export function ooze(x, y, glow, seconds = 9) {
  if (still) return;
  oozes.push({ x, y: y + scrollY, glow, r: Math.random() * 1.5, max: 3 + Math.random() * 2.6, rate: 3 + Math.random() * 4, seed: Math.random() * 99, until: performance.now() + seconds * 1000 });
  startDrops();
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
    const top = cy + 60; // unter dem Fadenkreuz, wo zwischen Ziffern und Ring Platz ist
    context.globalAlpha = show;
    context.fillStyle = rgb(palette.accent);
    context.fillRect(left, top, boxWidth, 68);
    context.fillRect(cx - 1, cy + 44, 2, 16);
    context.fillStyle = '#fff';
    context.textBaseline = 'middle';
    context.textAlign = 'left';
    context.fillText(typed, left + 14, top + 23);
    context.font = `600 12px ${FONT}`;
    context.fillText(coords, left + 14, top + 50);
    context.globalAlpha = 1;
  }
}

/* ---------- Neonröhren ---------- */

// Macht aus einem Textelement eine Neonschrift. Der Text bleibt im DOM (lesbar, auswählbar),
// wird aber durchsichtig; darüber liegt ein Canvas mit den Röhren. Ein Klick zerschlägt die
// Röhre an der Stelle: Funken, Glassplitter, dann tropft die leuchtende Füllung heraus.
// Nach einer Weile zündet die Röhre flackernd neu.
const NEON = {
  pink: [255, 42, 109],
  cyan: [5, 217, 232],
  violet: [176, 38, 255],
  acid: [214, 255, 46],
};
const signs = new Set();
let neonTime = 0;

function neonFrame(now) {
  const delta = Math.min((now - neonTime) / 1000, 0.05);
  neonTime = now;
  for (const sign of signs) if (sign.visible) sign.frame(now, delta);
  requestAnimationFrame(neonFrame);
}

export class NeonSign {
  constructor(element, tone = 'pink') {
    this.element = element;
    this.glow = NEON[tone] || NEON.pink;
    this.list = [];
    this.level = 1;
    this.stutter = 0;
    this.nextStutter = performance.now() + 2000 + Math.random() * 6000;
    this.visible = true;
    this.seed = Math.random() * 10;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'neon-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    element.classList.add('neon');
    element.append(this.canvas);
    this.back = document.createElement('canvas');
    this.front = document.createElement('canvas');
    this.dirty = true;
    // Text oder Grösse ändern sich: neu zeichnen. Eigene Canvas-Änderungen zählen nicht.
    new MutationObserver(records => {
      if (records.some(record => record.target !== this.canvas && !this.canvas.contains(record.target))) this.dirty = true;
    }).observe(element, { childList: true, subtree: true, characterData: true });
    new ResizeObserver(() => { this.dirty = true; }).observe(element);
    new IntersectionObserver(entries => { this.visible = entries[0].isIntersecting; }, { rootMargin: '100px' }).observe(element);
    element.addEventListener('pointerdown', event => this.smash(event.clientX, event.clientY));
    signs.add(this);
    if (signs.size === 1) { neonTime = performance.now(); requestAnimationFrame(neonFrame); }
  }

  // Jedes Zeichen einzeln vermessen und mit seiner eigenen Schrift merken.
  measure(box, pad) {
    const list = [];
    const walker = document.createTreeWalker(this.element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const probe = this.back.getContext('2d');
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const style = getComputedStyle(node.parentElement);
      const font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const size = parseFloat(style.fontSize);
      probe.font = font;
      for (let index = 0; index < node.length; index += 1) {
        const char = node.data[index];
        if (!char.trim()) continue;
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const rect = range.getClientRects()[0];
        if (!rect) continue;
        const metrics = probe.measureText(char);
        const ascent = metrics.fontBoundingBoxAscent;
        const descent = metrics.fontBoundingBoxDescent;
        const x = pad + rect.left - box.left;
        const y = pad + rect.top - box.top + (rect.height - ascent - descent) / 2 + ascent;
        list.push({
          char, font, size, x, y,
          left: x - metrics.actualBoundingBoxLeft,
          right: x + metrics.actualBoundingBoxRight,
          top: y - metrics.actualBoundingBoxAscent,
          bottom: y + metrics.actualBoundingBoxDescent,
          fill: 1, // Füllstand der Röhre, 0 = leer
          broken: null,
        });
      }
    }
    return list;
  }

  render() {
    this.dirty = false;
    const box = this.element.getBoundingClientRect();
    const size = parseFloat(getComputedStyle(this.element).fontSize) || 20;
    // Rand fürs Glühen, damit nichts abgeschnitten wird.
    const pad = Math.ceil(size * 0.75);
    const list = this.measure(box, pad);
    // Bruchstellen überleben ein Neuzeichnen, solange das Zeichen an derselben Stelle steht.
    for (const glyph of list) {
      const old = this.list.find(item => item.char === glyph.char && Math.abs(item.x - glyph.x) < 2 && Math.abs(item.y - glyph.y) < 2);
      if (old) Object.assign(glyph, { fill: old.fill, broken: old.broken });
    }
    this.list = list;
    this.pad = pad;
    this.ratio = Math.min(devicePixelRatio || 1, 2);
    const { ratio } = this;
    const width = Math.ceil(box.width + pad * 2);
    const height = Math.ceil(box.height + pad * 2);
    this.width = width;
    this.height = height;
    Object.assign(this.canvas.style, { left: `${-pad}px`, top: `${-pad}px`, width: `${width}px`, height: `${height}px` });
    for (const layer of [this.canvas, this.back, this.front]) {
      layer.width = width * ratio;
      layer.height = height * ratio;
    }
    const tube = Math.max(5, size * 0.1);
    this.tube = tube;
    const [r, g, b] = this.glow;
    const strokeAll = (context, pass) => {
      Object.assign(context, { lineJoin: 'round', lineCap: 'round', ...pass, shadowBlur: (pass.shadowBlur || 0) * ratio });
      for (const glyph of list) {
        context.font = glyph.font;
        context.strokeText(glyph.char, glyph.x + (pass.dx || 0), glyph.y + (pass.dy || 0));
      }
      context.shadowBlur = 0;
      context.shadowColor = 'transparent';
    };
    // Hinten: Schatten an der Wand, dann die Glaswand (Rand hell, Inneres dunkel getönt).
    const back = this.back.getContext('2d');
    back.setTransform(ratio, 0, 0, ratio, 0, 0);
    strokeAll(back, { strokeStyle: 'rgb(0 0 0 / .55)', lineWidth: tube * 1.1, shadowColor: 'rgb(0 0 0 / .8)', shadowBlur: tube * 2.5, dx: tube * 0.9, dy: tube * 1.6 });
    strokeAll(back, { strokeStyle: 'rgb(220 235 255 / .32)', lineWidth: tube });
    strokeAll(back, { strokeStyle: 'rgb(8 10 16 / .85)', lineWidth: tube * 0.78 });
    // Vorne: Glanzlicht oben links und ein schwacher Reflex unten rechts, wie bei einem Glaszylinder.
    const front = this.front.getContext('2d');
    front.setTransform(ratio, 0, 0, ratio, 0, 0);
    strokeAll(front, { strokeStyle: 'rgb(255 255 255 / .55)', lineWidth: tube * 0.14, dx: -tube * 0.24, dy: -tube * 0.24 });
    strokeAll(front, { strokeStyle: `rgb(${r} ${g} ${b} / .35)`, lineWidth: tube * 0.08, dx: tube * 0.28, dy: tube * 0.26 });
    // Pro Zeichen ein Hof, damit ein zerbrochenes Zeichen allein dunkel werden kann.
    for (const glyph of list) {
      const halo = tube * 5;
      const sprite = document.createElement('canvas');
      const w = Math.ceil(glyph.right - glyph.left + halo * 2);
      const h = Math.ceil(glyph.bottom - glyph.top + halo * 2);
      sprite.width = w * ratio;
      sprite.height = h * ratio;
      const context = sprite.getContext('2d');
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      Object.assign(context, { font: glyph.font, lineJoin: 'round', strokeStyle: `rgb(${r} ${g} ${b} / .55)`, lineWidth: tube * 1.6, shadowColor: `rgb(${r} ${g} ${b})`, shadowBlur: tube * 4.5 * ratio });
      context.strokeText(glyph.char, glyph.x - glyph.left + halo, glyph.y - glyph.top + halo);
      glyph.halo = { sprite, x: glyph.left - halo, y: glyph.top - halo, w, h };
    }
  }

  smash(clientX, clientY) {
    if (still) return;
    if (this.dirty) this.render();
    const box = this.element.getBoundingClientRect();
    const x = clientX - box.left + this.pad;
    const y = clientY - box.top + this.pad;
    // Getroffen ist das Zeichen, dessen Mitte am nächsten liegt.
    let hit = null;
    let best = Infinity;
    for (const glyph of this.list) {
      const distance = Math.hypot((glyph.left + glyph.right) / 2 - x, (glyph.top + glyph.bottom) / 2 - y);
      if (distance < best) { best = distance; hit = glyph; }
    }
    if (!hit) return;
    const now = performance.now();
    // Risse: ein paar gezackte Linien vom Einschlag weg.
    const cracks = Array.from({ length: 5 }, () => {
      let angle = Math.random() * TAU;
      let px = x;
      let py = y;
      const line = [[px, py]];
      for (let step = 0; step < 4; step += 1) {
        angle += (Math.random() - 0.5) * 1.1;
        const length = this.tube * (0.6 + Math.random() * 1.4);
        px += Math.cos(angle) * length;
        py += Math.sin(angle) * length;
        line.push([px, py]);
      }
      return line;
    });
    hit.broken = { at: now, healAt: now + 20000 + Math.random() * 9000, x, y, cracks };
    this.stutter = now + 1200; // der ganze Schriftzug zuckt nach dem Schlag
    for (let n = 0; n < 30; n += 1) {
      const angle = Math.random() * TAU;
      const speed = 150 + Math.random() * 450;
      drop(clientX, clientY, Math.cos(angle) * speed, Math.sin(angle) * speed - 120, 1, false, false, { spark: true });
    }
    for (let n = 0; n < 10; n += 1) {
      drop(clientX + (Math.random() - 0.5) * this.tube * 3, clientY + (Math.random() - 0.5) * this.tube * 2, (Math.random() - 0.5) * 240, -80 - Math.random() * 180, 2.5 + Math.random() * 4, false, false, { shard: true });
    }
    // Der Druck in der Röhre spritzt einen Schwall Leuchtflüssigkeit heraus.
    for (let n = 0; n < 34; n += 1) {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.6;
      const speed = 120 + Math.random() * 420;
      drop(clientX, clientY, Math.cos(angle) * speed, Math.sin(angle) * speed, 1.8 + Math.random() * 3, false, false, { glow: this.glow });
    }
    // Die Füllung läuft aus dem Riss und aus der tiefsten Stelle des Zeichens.
    ooze(clientX, clientY + this.tube * 0.4, this.glow, 4 + Math.random() * 3);
    ooze(clientX - x + (hit.left + hit.right) / 2 + (Math.random() - 0.5) * this.tube * 2, clientY - y + hit.bottom + this.tube * 0.4, this.glow, 6 + Math.random() * 5);
  }

  // Helligkeit: fast immer an, ein leises Brummen, ab und zu ein Aussetzer wie bei alten Röhren.
  brightness(now) {
    if (now > this.nextStutter) {
      this.stutter = now + 150 + Math.random() * 500;
      this.nextStutter = now + 3000 + Math.random() * 9000;
    }
    if (now < this.stutter) return Math.random() < 0.5 ? 0.15 + Math.random() * 0.3 : 1;
    return 0.92 + Math.random() * 0.08;
  }

  frame(now, delta) {
    // jQuery .text() ersetzt alle Kinder, auch das Canvas: dann wieder einhängen.
    if (this.canvas.parentNode !== this.element) { this.element.append(this.canvas); this.dirty = true; }
    if (this.dirty) this.render();
    const { ratio, tube, list } = this;
    const context = this.canvas.getContext('2d');
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.level += (this.brightness(now) - this.level) * 0.6;
    const time = now / 1000 + this.seed;
    const [r, g, b] = this.glow;

    // Füllstand: zerbrochen läuft das Zeichen leer, nach der Reparatur füllt es sich wieder.
    let box = null;
    for (const glyph of list) {
      const broken = glyph.broken;
      if (broken && now > broken.healAt) {
        glyph.fill = Math.min(1, glyph.fill + delta * 0.8);
        if (glyph.fill >= 1) glyph.broken = null;
      } else if (broken) {
        glyph.fill = Math.max(0, glyph.fill - delta * 0.4);
        // Solange noch etwas drin ist, schiesst ein Strahl aus dem Riss, der mit dem Füllstand schwächer wird.
        if (glyph.fill > 0.02) {
          box ||= this.element.getBoundingClientRect();
          const cx = box.left - this.pad + broken.x;
          const cy = box.top - this.pad + broken.y;
          const out = Math.atan2(broken.y - (glyph.top + glyph.bottom) / 2, broken.x - (glyph.left + glyph.right) / 2);
          broken.debt = (broken.debt || 0) + delta * 70 * glyph.fill;
          while (broken.debt > 1) {
            broken.debt -= 1;
            const angle = out + (Math.random() - 0.5) * 0.7;
            const speed = (90 + Math.random() * 160) * (0.4 + glyph.fill);
            drop(cx, cy, Math.cos(angle) * speed, Math.sin(angle) * speed - 40, 1.6 + Math.random() * 2.2, false, false, { glow: this.glow });
          }
        }
      }
    }

    // 1. Hof
    for (const glyph of list) {
      const lit = glyph.fill * (glyph.broken && now > glyph.broken.healAt && Math.random() < 0.4 ? 0.2 : 1);
      if (lit <= 0.01) continue;
      context.globalAlpha = this.level * lit;
      const { sprite, x, y, w, h } = glyph.halo;
      context.drawImage(sprite, x, y, w, h);
    }
    context.globalAlpha = 1;
    // 2. Glas hinten
    context.drawImage(this.back, 0, 0, this.width, this.height);
    // 3. Leuchtflüssigkeit, die in den Röhren strömt: Grundfarbe, helle Pulse, Bläschen.
    context.lineJoin = 'round';
    context.lineCap = 'round';
    const core = `rgb(${255 - (255 - r) * 0.3} ${255 - (255 - g) * 0.3} ${255 - (255 - b) * 0.3}`;
    list.forEach((glyph, index) => {
      if (glyph.fill <= 0.01) return;
      context.save();
      if (glyph.fill < 1) {
        // Nur der gefüllte untere Teil leuchtet, mit leicht schwappender Oberfläche.
        const surface = glyph.bottom - (glyph.bottom - glyph.top + tube) * glyph.fill;
        context.beginPath();
        context.moveTo(glyph.left - tube, glyph.bottom + tube);
        for (let step = 0; step <= 8; step += 1) {
          const px = glyph.left - tube + (glyph.right - glyph.left + tube * 2) * step / 8;
          context.lineTo(px, surface + Math.sin(time * 9 + step * 1.3) * tube * 0.25);
        }
        context.lineTo(glyph.right + tube, glyph.bottom + tube);
        context.clip();
      }
      context.font = glyph.font;
      context.setLineDash([]);
      context.strokeStyle = `rgb(${r} ${g} ${b} / ${0.75 + 0.25 * this.level})`;
      context.lineWidth = tube * 0.62;
      context.strokeText(glyph.char, glyph.x, glyph.y);
      context.globalAlpha = this.level;
      context.strokeStyle = `${core} / .95)`;
      context.lineWidth = tube * 0.3;
      context.setLineDash([glyph.size * 0.5, glyph.size * 0.7]);
      context.lineDashOffset = -(time * glyph.size * 0.9 + index * 37);
      context.strokeText(glyph.char, glyph.x, glyph.y);
      context.strokeStyle = 'rgb(255 255 255 / .9)';
      context.lineWidth = tube * 0.18;
      context.setLineDash([0.01, glyph.size * 0.31]);
      context.lineDashOffset = -(time * glyph.size * 0.45 + index * 11);
      context.strokeText(glyph.char, glyph.x, glyph.y);
      context.restore();
    });
    context.setLineDash([]);
    context.globalAlpha = 1;
    // 4. Glas vorne
    context.drawImage(this.front, 0, 0, this.width, this.height);
    // 5. Risse im Glas, solange das Zeichen kaputt ist.
    context.strokeStyle = 'rgb(255 255 255 / .7)';
    context.lineWidth = 1;
    for (const glyph of list) {
      if (!glyph.broken || now > glyph.broken.healAt) continue;
      for (const line of glyph.broken.cracks) {
        context.beginPath();
        line.forEach(([x, y], index) => context[index ? 'lineTo' : 'moveTo'](x, y));
        context.stroke();
      }
      // Kurz nach dem Schlag glimmt am Einschlag noch Gas.
      const age = (now - glyph.broken.at) / 1000;
      if (age < 1.5) {
        const spot = context.createRadialGradient(glyph.broken.x, glyph.broken.y, 0, glyph.broken.x, glyph.broken.y, tube * 4);
        spot.addColorStop(0, `rgb(255 255 255 / ${(1 - age / 1.5) * Math.random()})`);
        spot.addColorStop(1, `rgb(${r} ${g} ${b} / 0)`);
        context.fillStyle = spot;
        context.fillRect(glyph.broken.x - tube * 4, glyph.broken.y - tube * 4, tube * 8, tube * 8);
      }
    }
  }
}
