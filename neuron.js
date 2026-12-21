import synapse from './synapse.svg?raw';

const size = 640; // SVG viewBox units

// Bake the scattering and both glow radii once per layer. Keeping the
// original paths as the source ensures the pulse tracks the illustration.
async function glowLayer(svg, selectors) {
  const image = new Image();
  const source = svg.cloneNode(false);
  source.setAttribute('width', size);
  source.setAttribute('height', size);
  source.setAttribute('color', '#fff4c2');
  source.setAttribute('stroke-width', '1.4');
  source.append(svg.querySelector('defs').cloneNode(true));
  for (const shape of svg.querySelectorAll(selectors)) source.append(shape.cloneNode(true));
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(source.outerHTML);
  await image.decode();

  const layer = document.createElement('canvas');
  layer.width = layer.height = size;
  const ctx = layer.getContext('2d');
  ctx.shadowColor = '#ffbb58';
  ctx.shadowBlur = 8;
  ctx.drawImage(image, 0, 0);
  ctx.shadowColor = '#ffac46';
  ctx.shadowBlur = 18;
  ctx.drawImage(layer, 0, 0);
  // Bake in the same text clearance as the static SVG.
  ctx.shadowColor = 'transparent';
  ctx.globalCompositeOperation = 'destination-in';
  ctx.translate(size*.6, size*.52);
  ctx.scale(.54, .32);
  const fade = ctx.createRadialGradient(0, 0, 0, 0, 0, size);
  fade.addColorStop(.57, '#fff3');
  fade.addColorStop(1, '#fff');
  ctx.fillStyle = fade;
  ctx.fillRect(-2*size, -2*size, 4*size, 4*size);
  return layer;
}

export function createNeuron(parent) {
  const container = document.createElement('div');
  container.className = 'synapse';
  container.setAttribute('aria-hidden', 'true');
  container.innerHTML = synapse;
  const svg = container.querySelector('svg');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 480;
  container.append(canvas);
  parent.prepend(container);
  const ctx = canvas.getContext('2d');
  ctx.scale(canvas.width / size, canvas.height / size);
  const soma = ctx.createRadialGradient(99, 268, 0, 99, 268, 46);
  soma.addColorStop(0, '#fff7d9');
  soma.addColorStop(.28, '#fed899aa');
  soma.addColorStop(1, '#fed89900');

  let branches, traces, active = false;
  Promise.all([
    glowLayer(svg, '#dendrites'),
    glowLayer(svg, '#traces, #fork, #terminals'),
  ]).then(layers => {
    [branches, traces] = layers;
  }).catch(error => console.warn('Neuron illumination unavailable', error));

  return function pulse(t) {
    if (!branches) return;
    if (t === 0 || t > 6) {
      if (active) ctx.clearRect(0, 0, size, size);
      active = false;
      return;
    }
    active = true;
    ctx.clearRect(0, 0, size, size);
    const travel = Math.max(0, t - .5);
    const radius = 99 * travel - 13 * Math.sin(4 * travel) - 3 * Math.sin(9 * travel);
    // Reveal the pre-lit branches with a soft travelling annulus.
    const wave = ctx.createRadialGradient(99, 268, Math.max(0, radius - 48), 99, 268, radius + 48);
    wave.addColorStop(0, `rgba(255,255,255,${Math.max(0, 1 - radius / 48)})`);
    wave.addColorStop(.4, '#fff');
    wave.addColorStop(.6, '#fff');
    wave.addColorStop(1, '#fff0');
    ctx.fillStyle = wave;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'source-in';
    ctx.drawImage(branches, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    if (t < 1.3) {
      ctx.fillStyle = soma;
      ctx.globalAlpha = Math.sin(Math.PI * t / 1.3) ** 2;
      ctx.fillRect(53, 222, 92, 92);
      ctx.globalAlpha = 1;
    }
    // The first circuit begins 162 units below the soma.
    const progress = (radius - 162) / 95;
    if (progress > 0 && progress < 2.5) {
      const width = 490 * Math.min(1, progress ** 4);
      ctx.globalAlpha = Math.exp(-4 * Math.max(0, progress - 1));
      ctx.drawImage(traces, 86, 405, width, 210, 86, 405, width, 210);
      ctx.globalAlpha = 1;
    }
  };
}
