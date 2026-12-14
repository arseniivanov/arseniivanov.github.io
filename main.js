import { Vector3 } from 'three';
import synapse from './synapse.svg?raw';

const toggle = document.querySelector('#toggle');
const nav = document.querySelector('nav');
function showMenu(open) {
  toggle.setAttribute('aria-expanded', open);
  toggle.textContent = open ? 'Close' : 'Menu';
}
toggle.addEventListener('click', () => showMenu(toggle.getAttribute('aria-expanded') !== 'true'));
document.addEventListener('click', event => {
  if (!toggle.contains(event.target)) showMenu(false);
});
nav.addEventListener('keydown', event => {
  if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
    showMenu(false);
    toggle.focus();
  }
});
nav.addEventListener('focusout', event => {
  if (event.relatedTarget && !nav.contains(event.relatedTarget)) showMenu(false);
});

const canvas = document.querySelector('#bg');
const ctx = canvas.getContext('2d');
const sky = document.createElement('canvas');
const ink = sky.getContext('2d');
const tau = 2 * Math.PI;
const mint = '#a0ffeb';
const amber = '#ffa56b';
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const motion = document.querySelector('#motion');
const chapters = [...document.querySelectorAll('main > [id]')];
const links = [...nav.querySelectorAll('a[href^="#"]')];
let width, height, scale, centerX, centerY, pixelRatio;
let time = 0, lastFrame = 0, frame, paused, chapter;
let bookMix = 0, targetMix = 0;

// Keep the grain and stars fixed across repaints and resizes.
let seed = 1;
function random() {
  seed = seed * 16807 % 2147483647;
  return seed / 2147483647;
}

function glow(c, x, y, radius, color) {
  const light = c.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, color);
  light.addColorStop(.3, color + '50');
  light.addColorStop(1, color + '00');
  c.fillStyle = light;
  c.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function position(c) {
  c.translate(centerX, centerY);
  c.scale(scale, scale);
  c.rotate(-.32);
}

// Project every orbit through the same inclination. Paint the far semicircle
// before the central body and the near semicircle over it.
const inclination = .29;
const core = 162;
const inner = 198;
const outer = 348;
const satellites = [[224, .25, amber], [291, 2.4, mint], [371, 4.1, mint]];
const orbitalSpeed = radius => .46 * (170 / radius) ** 1.5;

function paintDisk(far) {
  const start = far ? Math.PI : 0;
  ink.save();
  for (let i = 0; i < 55000; i++) {
    const radius = inner + random() ** 1.45 * (outer - inner);
    const angle = start + random() * Math.PI;
    const x = radius * Math.cos(angle);
    const spread = (random() - .5) * random() ** 2 * 38;
    const y = radius * Math.sin(angle) * inclination + spread;
    ink.fillStyle = x < -45 + random() * 100 ? amber : mint;
    ink.globalAlpha = random() * .72 * (1 - (radius - inner) / (outer - inner));
    const s = .38 + random() ** 4 * 1.55;
    ink.fillRect(x, y, s * 1.6, s);
  }
  ink.globalAlpha = 1;
  for (let i = 0; i < 76; i++) {
    const r = inner + (i / 76) ** 1.65 * (outer - inner);
    ink.beginPath();
    ink.ellipse(0, 0, r, r * inclination, 0, start, start + Math.PI);
    ink.strokeStyle = i % 3 ? '#91e6d421' : '#ffb58132';
    ink.lineWidth = .5 + .4 * Math.sin(i);
    ink.stroke();
  }
  for (const [radius, , color] of satellites) {
    ink.beginPath();
    ink.ellipse(0, 0, radius, radius * inclination, 0, start, start + Math.PI);
    ink.strokeStyle = color + '95';
    ink.lineWidth = 1;
    ink.stroke();
  }
  ink.restore();
}

// Cache the fine dust separately so only the bright moving particles need
// to be projected each frame.
function paintSky() {
  seed = 71;
  ink.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ink.fillStyle = '#080f11';
  ink.fillRect(0, 0, width, height);
  for (let i = 0; i < width * height / 610; i++) {
    const x = random() * width, y = random() * height;
    const s = .45 + random() ** 5 * 1.5;
    ink.fillStyle = random() < .15 ? amber : '#d8fff9';
    ink.globalAlpha = random() * (x < width * .44 ? .24 : .68);
    ink.fillRect(x, y, s, s);
  }
  ink.globalAlpha = 1;
  ink.save();
  position(ink);
  ink.globalCompositeOperation = 'lighter';
  ink.globalAlpha = .48;
  glow(ink, 0, -40, 500, '#126f70');
  glow(ink, -145, 24, 245, '#ad5632');
  ink.globalAlpha = 1;
  paintDisk(true);

  // Luminous rim with a sparse, uneven corona.
  for (let i = 0; i < 78000; i++) {
    const a = random() * tau;
    const r = core + random() ** 3 * (26 + random() ** 2 * 128);
    const x = Math.cos(a), y = Math.sin(a);
    ink.fillStyle = x < -.72 + random() * .4 && y > -.62 ? amber : mint;
    ink.globalAlpha = (.12 + random() * .65) * (1 - (r - core) / 158) * (.64 - .36 * y);
    const size = .42 + random() ** 3 * 1.65;
    ink.fillRect(x * r, y * r, size, size);
  }
  ink.globalAlpha = 1;
  ink.globalCompositeOperation = 'source-over';
  ink.fillStyle = '#04090c';
  ink.beginPath();
  ink.arc(0, 0, core, 0, tau);
  ink.fill();
  ink.strokeStyle = '#ddfff6';
  ink.lineWidth = 1.4;
  ink.stroke();
  ink.globalCompositeOperation = 'lighter';
  paintDisk(false);
  glow(ink, -inner, 0, 50, '#ff9955');
  glow(ink, inner, 0, 50, '#59fce2');
  ink.restore();
}

const particles = Array.from({length: 720}, (_, i) => ({
  radius: inner + random() ** 2 * (outer - inner),
  angle: random() * tau,
  size: .5 + random() * 1.5,
  offset: (random() - .5) * 19,
  u: (i % 2 ? -1 : 1) * random() * 202,
  v: random() * 266 - 133
}));

// Both the wireframe and particles follow the same curved pages.
const vertex = new Vector3();
const vertical = new Vector3(0, 1, 0);
function pagePoint(u, v, layer, turn) {
  const arch = Math.sin(Math.abs(u) / 90);
  vertex.set(u, v, 69 * arch + layer * Math.abs(u) / 202);
  vertex.applyAxisAngle(vertical, turn);
  const perspective = 900 / (900 - vertex.z);
  vertex.x *= perspective;
  vertex.y = (vertex.y - vertex.z * .72) * perspective;
  return vertex;
}

function drawBook(turn) {
  ctx.save();
  ctx.globalAlpha = bookMix;
  for (const side of [-1, 1]) {
    for (let layer = -18; layer <= 18; layer += 6) {
      ctx.beginPath();
      for (const edge of [-1, 1]) {
        for (let i = 0; i <= 48; i++) {
          const u = side * 202 * (edge < 0 ? i : 48 - i) / 48;
          const point = pagePoint(u, edge * 133, layer, turn);
          ctx.lineTo(point.x, point.y);
        }
      }
      ctx.closePath();
      ctx.strokeStyle = layer === 18 ? mint : '#83dec665';
      ctx.lineWidth = layer === 18 ? 1.4 : .85;
      ctx.stroke();
    }
    ctx.strokeStyle = '#b7fff657';
    for (let row = 0; row < 19; row++) {
      ctx.beginPath();
      const end = row % 6 === 5 ? 112 : 178;
      for (let u = 22; u < end; u += 4) {
        const point = pagePoint(side * u, row * 11 - 99, 18, turn);
        ctx.lineTo(point.x, point.y);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

// Layer slow and quick variations so the halos shimmer out of sync.
function haloScale(phase) {
  return 1 + .18 * Math.sin(time * 3.1 + phase)
           + .09 * Math.sin(time * 7.3 + phase * 3)
           + .05 * Math.sin(time * 12.7 + phase * 5);
}

function animateDisk() {
  ctx.save();
  position(ctx);
  ctx.globalCompositeOperation = 'lighter';
  const turn = Math.sin(time * .34) * .45;
  if (bookMix > .01) drawBook(turn);
  for (const p of particles) {
    const a = p.angle + time * orbitalSpeed(p.radius);
    const x = Math.cos(a) * p.radius;
    const y = Math.sin(a) * p.radius * inclination + p.offset;
    const hidden = y < 0 && x * x + y * y < core * core;
    if (hidden && bookMix < .01) continue;
    let px = x, py = y;
    if (bookMix > .01) {
      const page = pagePoint(p.u, p.v, 18, turn);
      px += (page.x - x) * bookMix;
      py += (page.y - y) * bookMix;
    }
    ctx.fillStyle = x < -20 ? amber : mint;
    ctx.globalAlpha = (.57 + .42 * Math.sin(a * 7)) * (hidden ? bookMix : 1);
    ctx.fillRect(px, py, p.size, p.size);
    if (p.size > 1.91 && bookMix < .99) {
      ctx.globalAlpha *= 1 - bookMix;
      glow(ctx, px, py, 7 * haloScale(p.angle), x < -20 ? amber : mint);
    }
  }
  ctx.globalAlpha = 1 - bookMix;
  for (const [radius, phase, color] of satellites) {
    const a = time * orbitalSpeed(radius) + phase;
    const x = radius * Math.cos(a), y = radius * Math.sin(a) * inclination;
    if (y < 0 && x * x + y * y < core * core) continue;
    glow(ctx, x, y, 21 * haloScale(phase), color);
    ctx.fillStyle = '#fffbe7';
    ctx.beginPath();
    ctx.arc(x, y, 3.2, 0, tau);
    ctx.fill();
  }
  ctx.restore();
}

// Use the same clock as the orbit so pause and reduced motion apply to both.
document.querySelector('#home > div').insertAdjacentHTML('afterbegin', synapse);
const signal = document.querySelector('#signal');
const soma = signal.querySelector('#soma');
const fronts = document.querySelectorAll('#wave-front circle');
const transmission = signal.querySelector('#transmission');
const lanes = signal.querySelector('#lanes');
const spur = signal.querySelector('#spur');
const ends = signal.querySelector('#ends');

function pulseNeuron() {
  const t = time % 8;
  if (t === 0 || t > 6 || chapter?.id !== 'home') {
    signal.setAttribute('visibility', 'hidden');
    return;
  }
  signal.setAttribute('visibility', 'visible');
  soma.setAttribute('opacity', Math.sin(Math.PI * Math.min(1, t / 1.3)) ** 2);

  // A varying but always positive wave speed along the dendrites.
  const travel = Math.max(0, t - .5);
  const radius = 99 * travel - 13 * Math.sin(4 * travel) - 3 * Math.sin(9 * travel);
  for (const circle of fronts) circle.setAttribute('r', radius);

  // The first trace starts 162 SVG units below the soma. Accelerate from
  // there, then light every contact at once and let the charge decay.
  const progress = Math.max(0, (radius - 162) / 95);
  const distance = Math.min(1, progress ** 4);
  lanes.setAttribute('stroke-dashoffset', 1 - distance);
  spur.setAttribute('stroke-dashoffset', Math.min(1, (1 - distance) * 2.5));
  ends.setAttribute('opacity', distance === 1 ? 1 : 0);
  transmission.setAttribute('opacity', progress === 0 ? 0 : Math.exp(-4 * Math.max(0, progress - 1)));
}

function draw() {
  pulseNeuron();
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.fillStyle = '#080f11';
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.translate(width * .05 * bookMix, 0);
  ctx.globalAlpha = 1 - .985 * bookMix;
  ctx.drawImage(sky, 0, 0, width, height);
  ctx.globalAlpha = 1;
  animateDisk();
  ctx.restore();
}

function step(now) {
  if (now - lastFrame < 1000 / 45) {
    frame = requestAnimationFrame(step);
    return;
  }
  const dt = Math.min((now - lastFrame) / 1000, .06);
  lastFrame = now;
  time += dt;
  bookMix += (targetMix - bookMix) * dt * 4;
  draw();
  frame = requestAnimationFrame(step);
}

function setPaused(value) {
  paused = value;
  motion.classList.toggle('paused', value);
  motion.setAttribute('aria-label', value ? 'Play animation' : 'Pause animation');
  cancelAnimationFrame(frame);
  if (!paused) frame = requestAnimationFrame(step);
}

function onScroll() {
  const current = chapters.findLast(item => item.getBoundingClientRect().top <= height * .45) ?? chapters[0];
  if (current === chapter) return;
  chapter = current;
  for (const link of links) {
    if (link.hash === '#' + current.id) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
  targetMix = current.id === 'publications' ? 1 : 0;
  document.body.classList.toggle('reading', current.id !== 'home');
  if (paused || reduced.matches) {
    bookMix = targetMix;
    draw();
  }
}

function resize() {
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  pixelRatio = Math.min(devicePixelRatio, 2);
  canvas.width = sky.width = width * pixelRatio;
  canvas.height = sky.height = height * pixelRatio;
  const mobile = width <= 700;
  scale = mobile ? Math.min(width / 750, height / 1170) : Math.min(width / 1300, height / 785);
  centerX = width * (mobile ? .5 : .71);
  centerY = mobile ? Math.max(161, height * .29) : height * .51;
  paintSky();
  chapter = null;
  onScroll();
  draw();
}

motion.addEventListener('click', () => setPaused(!paused));
reduced.addEventListener('change', () => setPaused(reduced.matches));
let resizeFrame;
window.addEventListener('resize', () => {
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(resize);
});
window.addEventListener('scroll', onScroll, {passive: true});
setPaused(reduced.matches);
resize();
