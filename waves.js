// Two engraved waves. Only the layer transforms change during playback.
function wave(warm, compact) {
  const layer = document.createElement('canvas');
  layer.width = layer.height = compact ? 720 : 1152;
  const pen = layer.getContext('2d');
  pen.translate(layer.width / 2, layer.height / 2);
  pen.scale(layer.width / 720, layer.height / 720);
  pen.rotate(warm ? -.36 : -.55);
  const color = warm ? '#ffb369' : '#71f4de';
  const fade = pen.createLinearGradient(-340, 0, 340, 0);
  fade.addColorStop(0, color + '00');
  fade.addColorStop(.09, color + '13');
  fade.addColorStop(warm ? .28 : .36, color);
  fade.addColorStop(.51, '#fffada');
  fade.addColorStop(warm ? .62 : .72, color);
  fade.addColorStop(.91, color + '13');
  fade.addColorStop(1, color + '00');
  pen.strokeStyle = fade;
  pen.globalCompositeOperation = 'lighter';
  const count = compact ? (warm ? 17 : 28) : (warm ? 28 : 46);
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    pen.beginPath();
    for (let x = -340; x <= 340; x += 2) {
      const u = x / 340;
      const envelope = Math.cos(u * Math.PI / 2) ** 2;
      const y = warm
        ? 48 + envelope * (107 * Math.sin(4.5 * u - 2.4 * t + 1) - 87 * t)
        : -28 + envelope * (154 * Math.sin(5 * u + 2.6 * t - 1.2) + 116 * (t - .5));
      pen.lineTo(x, y + (t - .5) * 86 * u);
    }
    pen.lineWidth = (i % 9 === 0 ? 1.15 : .7) * (compact ? 1.5 : 1);
    pen.globalAlpha = .17 + .53 * (1 - t) ** 3;
    pen.stroke();
    if (i % 3 === 0) {
      pen.lineWidth = 12;
      pen.globalAlpha = .024;
      pen.stroke();
    }
  }
  return layer;
}

export function createWaves(background, compact) {
  const waves = document.createElement('div');
  waves.className = 'waves';
  waves.setAttribute('aria-hidden', 'true');
  waves.append(wave(false, compact), wave(true, compact));
  background.after(waves);
  return waves;
}
