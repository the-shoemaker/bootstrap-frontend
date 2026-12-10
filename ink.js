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
  constructor(canvas) {
    this.canvas = canvas;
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
    let size = height * 1.25;
    context.font = `900 ${size}px ${FONT}`;
    size *= Math.min(1, width * 0.98 / context.measureText(this.text).width);
    context.font = `900 ${size}px ${FONT}`;
    const metrics = context.measureText(this.text);
    const top = (height - metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
    context.fillText(this.text, -metrics.actualBoundingBoxLeft, top + metrics.actualBoundingBoxAscent);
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
      const from = alive[index] || alive[Math.floor(Math.random() * alive.length)] || { x: target.x, y: target.y };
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

  scatter(point, force) {
    for (const dot of this.dots) {
      const dx = dot.x - point.x;
      const dy = dot.y - point.y;
      const distance = Math.hypot(dx, dy) + 1;
      if (distance > 220) continue;
      const push = force * (1 - distance / 220);
      dot.vx += dx / distance * push;
      dot.vy += dy / distance * push;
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

    for (const dot of this.dots) {
      if (dot.loose) {
        dot.vy += (weather.snow ? 26 : 620) * delta;
        dot.vx += (windX * lean * 6 + (weather.snow ? Math.sin(time * 2 + dot.seed * 40) * 30 : 0) - dot.vx) * delta * 2;
        dot.x += dot.vx * delta;
        dot.y += dot.vy * delta;
        if (dot.y > height + 10) Object.assign(dot, { loose: false, x: dot.tx, y: dot.ty, vx: 0, vy: 0, r: 0 });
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
    context.fillStyle = rgb(palette.ink);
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
  constructor(canvas, onTurn) {
    this.canvas = canvas;
    this.view = null;
    let turning = false;
    const turn = event => {
      const point = local(canvas, event);
      const angle = Math.atan2(point.y - this.center, point.x - this.center);
      onTurn(((angle - Math.PI / 2) / TAU * 24 + 48) % 24);
    };
    canvas.addEventListener('pointerdown', event => {
      turning = true;
      canvas.setPointerCapture(event.pointerId);
      turn(event);
    });
    canvas.addEventListener('pointermove', event => { if (turning) turn(event); });
    const stop = () => { turning = false; };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  draw(view = this.view) {
    this.view = view;
    const { context, width } = fit(this.canvas);
    this.center = width / 2;
    context.clearRect(0, 0, width, width);
    if (!view || !width) return;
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
      const thick = R * (0.045 + 0.3 * (hour.temp - low) / span);
      context.lineWidth = thick;
      context.strokeStyle = rgb(palette.ink, index + 1 <= view.now ? 0.26 : 1);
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
      context.lineWidth = R * 0.075 * hour.pop / 100;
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

    context.strokeStyle = ink;
    context.lineWidth = 2;
    context.lineJoin = 'round';
    context.beginPath();
    points.forEach((point, index) => context[index ? 'lineTo' : 'moveTo'](x(point.time), y(point.value)));
    context.stroke();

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
