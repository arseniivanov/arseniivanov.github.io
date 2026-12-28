import { Vector3 } from 'three';
import { createWaves } from './waves.js';
import { createNeuron } from './neuron.js';

// Alternative studies are only included by the development server.
const study = import.meta.env.DEV && new URLSearchParams(location.search).get('study');
let renderStudy, waves;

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
const ctx = canvas.getContext('2d', { alpha: false });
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
  ink.restore();
}

const particles = Array.from({length: 720}, (_, i) => ({
  size: .5 + random() * 1.5,
  phase: random() * tau,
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

function animateBook() {
  ctx.save();
  position(ctx);
  ctx.globalCompositeOperation = 'lighter';
  const turn = Math.sin(time * .34) * .45;
  drawBook(turn);
  for (const p of particles) {
    const page = pagePoint(p.u, p.v, 18, turn);
    ctx.fillStyle = p.u < 0 ? amber : mint;
    ctx.globalAlpha = bookMix * (.57 + .42 * Math.sin(time + p.phase));
    ctx.fillRect(page.x, page.y, p.size, p.size);
  }
  ctx.restore();
}

const pulseNeuron = createNeuron(document.querySelector('#home > div'));

// Keep the strand and particle counts fixed for the lifetime of this page.
const compact = canvas.clientWidth <= 700;

function draw(force = false) {
  pulseNeuron(chapter?.id === 'home' ? time % 8 : 0);
  if (waves) {
    if (!force && bookMix === 0) return;
    if (force) waves.style.opacity = 1 - bookMix;
  }
  ctx.resetTransform();
  ctx.drawImage(sky, 0, 0);
  ctx.scale(pixelRatio, pixelRatio);
  if (renderStudy && bookMix < .995) {
    ctx.save();
    ctx.translate(centerX, centerY);
    ctx.scale(scale, scale);
    renderStudy(ctx, study, time);
    ctx.restore();
  }
  if (bookMix > .005) {
    ctx.fillStyle = '#080f11';
    ctx.globalAlpha = bookMix;
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.translate(width * .05 * bookMix, 0);
    animateBook();
    ctx.restore();
  }
}

// Avoid skipping a refresh when timestamps jitter around the 60 Hz deadline.
const frameInterval = 1000 / 60;
let nextFrame = 0;
function step(now) {
  if (now < nextFrame - 2) {
    frame = requestAnimationFrame(step);
    return;
  }
  nextFrame = Math.max(nextFrame + frameInterval, now + frameInterval / 2);
  const dt = Math.min((now - lastFrame) / 1000, .06);
  lastFrame = now;
  time += dt;
  const previousMix = bookMix;
  bookMix += (targetMix - bookMix) * dt * 4;
  if (Math.abs(targetMix - bookMix) < .005) bookMix = targetMix;
  draw(previousMix !== bookMix);
  frame = requestAnimationFrame(step);
}

function setPaused(value) {
  paused = value;
  motion.classList.toggle('paused', value);
  motion.setAttribute('aria-label', value ? 'Play animation' : 'Pause animation');
  updatePlayback();
}

function updatePlayback() {
  if (waves) waves.classList.toggle('paused', paused || document.hidden);
  cancelAnimationFrame(frame);
  nextFrame = lastFrame = performance.now();
  if (!paused && !document.hidden) frame = requestAnimationFrame(step);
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
    draw(true);
  }
}

function resize() {
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  const mobile = width <= 700;
  const maxDensity = compact ? 1.5 : 1.75;
  pixelRatio = Math.min(devicePixelRatio, maxDensity, Math.sqrt(2400000 / (width * height)));
  canvas.width = sky.width = width * pixelRatio;
  canvas.height = sky.height = height * pixelRatio;
  scale = mobile ? Math.min(width / 750, height / 1170) : Math.min(width / 1300, height / 785);
  centerX = width * (mobile ? .5 : .71);
  centerY = mobile ? Math.max(161, height * .29) : height * .51;
  if (waves) {
    waves.style.width = 720 * scale + 'px';
    waves.style.left = centerX + 'px';
    waves.style.top = centerY + 'px';
  }
  paintSky();
  chapter = null;
  onScroll();
  draw(true);
}

document.addEventListener('visibilitychange', updatePlayback);
motion.addEventListener('click', () => setPaused(!paused));
reduced.addEventListener('change', () => setPaused(reduced.matches));
let resizeFrame;
window.addEventListener('resize', () => {
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(resize);
});
window.addEventListener('scroll', onScroll, {passive: true});
function start() {
  if (!renderStudy) waves = createWaves(canvas, compact);
  setPaused(reduced.matches);
  resize();
}

if (study) {
  const studiesPath = './drafts/studies.js';
  import(/* @vite-ignore */ studiesPath).then(module => {
    if (Object.hasOwn(module.studies, study)) {
      renderStudy = module.render;
      document.title = 'Arseni Ivanov · ' + study;
    }
  }).finally(start);
} else {
  start();
}
