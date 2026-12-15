const { sin, cos, PI } = Math;
const tau = 2 * PI;

// Both layouts sample the same Clifford attractor. Cache the static paths.
const paths = [];
let a = .1, b = .4;
for (let i = 0; i < 148; i++) {
  [a, b] = [sin(-1.4*b) + .95*cos(-1.4*a), sin(1.6*a) + .7*cos(1.6*b)];
  paths.push({
    v: a / 2, q: b / 2,
    color: a / 2 < -.42 ? '#ffb879' : b / 2 < .04 ? '#72e8ce' : '#c6d6ff',
    highlight: i % 13 === 0
  });
}

const dust = Array.from({length: 2400}, (_, i) => {
  const spread = (i % 17) ** 2 * .14;
  return {
    path: paths[i % paths.length],
    phase: i * 137.558 / 408 % 1,
    speed: (5 + i % 8) / 408,
    size: i % 31 ? 1.15 : 2.65,
    x: spread * sin(i), y: spread * cos(i)
  };
});

function makeFrames(count) {
  return Array.from({length: count}, (_, i) => {
    const u = i * tau / count;
    return {
      u, c: cos(2*u), s: sin(2*u),
      x: 0, y: 0, z: 0, dx: 0, dy: 0, qx: 0, qy: 0
    };
  });
}
const detail = makeFrames(192);
const compact = makeFrames(128);

export default function manifold(ctx, t, pulse, low = false) {
  const frames = low ? compact : detail;
  const twist = t * .21;
  const turn = .26 + .48 * sin(.21*t);
  const ca = cos(turn), sa = sin(turn);
  const bend = .27 + .22 * sin(.36*t);
  ctx.rotate(-.37 + .16*sin(t*.28));

  // Factor the surface into a centerline and two offsets. All the strands
  // share these calculations, including the interference between waves.
  for (const f of frames) {
    const { u, c, s } = f;
    const radius = 158 + 67*cos(3*u + twist);
    const z = 99*sin(3*u + twist);
    const fold = 4*u + twist*2 + sin(3*u-t*.43);
    const w = 70 + 14*sin(5*u+t*.5) + pulse*17;
    const dx = w*cos(fold);
    const dz = w*sin(fold);
    const ripple = 10*sin(7*u-t*.62) + 5*cos(13*u+t*.53);
    const beat = .12*(cos(11*u-t) + sin(9*u+t*.52));
    f.x = radius*c*ca + z*sa;
    f.y = radius*s + z*bend;
    f.z = z*ca - radius*c*sa;
    f.dx = dx*c*ca + dz*sa;
    f.dy = dx*s + dz*bend;
    f.qx = f.dx*beat + ripple;
    f.qy = f.dy*beat - ripple;
  }

  // Sharp reversals at a fold should never grow long miter spikes.
  ctx.lineJoin = 'bevel';
  const stride = low ? 4 : 2;
  for (let i = 0; i < paths.length; i += stride) {
    const { v, q, color, highlight } = paths[i];
    ctx.beginPath();
    for (const f of frames) {
      ctx.lineTo(f.x + f.dx*v + f.qx*q, f.y + f.dy*v + f.qy*q);
    }
    ctx.closePath();
    ctx.strokeStyle = color;
    ctx.lineWidth = highlight ? 1.3 : low ? 1 : .75;
    ctx.globalAlpha = highlight ? .55 : low ? .29 : .21;
    ctx.stroke();
  }

  const count = low ? 900 : dust.length;
  for (let i = 0; i < count; i++) {
    const p = dust[i];
    const { v, q } = p.path;
    // Interpolate between samples to avoid stepping along the coarser mesh.
    const at = (p.phase + t*p.speed) % 1 * frames.length;
    const index = Math.floor(at);
    const f = frames[index], g = frames[(index+1) % frames.length];
    const x = f.x + f.dx*v + f.qx*q;
    const y = f.y + f.dy*v + f.qy*q;
    ctx.fillStyle = v < -.42 ? '#ffc789' : '#a6f6ec';
    ctx.globalAlpha = .5 + f.z * .0015;
    ctx.fillRect(x + (at-index)*(g.x + g.dx*v + g.qx*q - x) + p.x,
                 y + (at-index)*(g.y + g.dy*v + g.qy*q - y) + p.y, p.size, p.size);
  }
}
