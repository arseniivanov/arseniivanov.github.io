import { marked } from 'marked';

// Render inline Markdown in article text, including text outside <p> tags.
// Replace text nodes only, preserving HTML elements and interactive figures.
const articleText = document.createTreeWalker(document.querySelector('#article'), NodeFilter.SHOW_TEXT);
const markdownNodes = [];
while (articleText.nextNode()) {
  const node = articleText.currentNode;
  if (node.textContent.trim() && !node.parentElement.closest('a, code, pre, script, style, svg, button, select, textarea, [data-no-markdown]')) {
    markdownNodes.push(node);
  }
}
for (const node of markdownNodes) {
  // Text was already decoded by the HTML parser; escape it before parsing Markdown.
  const source = node.textContent.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const rendered = marked.parseInline(source);
  if (rendered !== source) {
    const template = document.createElement('template');
    template.innerHTML = rendered;
    node.replaceWith(template.content);
  }
}

// Replace the illustrative sampler with benchmark rows shaped as { m, n, k, throughput }.
// Keep plot rendering independent of article content so more figures can be added later.
const shapes = [128, 256, 512, 1024, 2048, 4096, 8192];
const svg = document.querySelector('#gemm-plot');
const slider = document.querySelector('#k-slider');
const metric = document.querySelector('#metric');
let selected = { row: 4, col: 4 };
const fmt = value => value.toLocaleString('en-US');
const ns = 'http://www.w3.org/2000/svg';
function svgNode(tag, attrs, text) {
  const node = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}
function sample(m, n, k) {
  const fill = (1 - Math.exp(-m / 1100)) * (1 - Math.exp(-n / 1100));
  const reduction = .35 + .65 * (1 - Math.exp(-k / 1700));
  const ripple = .93 + .07 * Math.cos(Math.log2(m / n) * 1.3 + Math.log2(k) * .8);
  const throughput = 25 + 760 * fill * reduction * ripple;
  return { throughput, latency: 5 + (2 * m * n * k) / (throughput * 1e6) };
}
function color(value, maximum) {
  const t = Math.min(1, Math.max(0, value / maximum));
  return `rgb(${Math.round(233 - 169 * t)}, ${Math.round(226 - 192 * t)}, ${Math.round(248 - 144 * t)})`;
}
function selectCell(row, col) {
  selected = { row, col };
  updateSelection();
}
function updateSelection() {
  const k = shapes[Number(slider.value)];
  const m = shapes[selected.row], n = shapes[selected.col];
  const value = sample(m, n, k)[metric.value];
  document.querySelector('#selected-m').textContent = fmt(m);
  document.querySelector('#selected-n').textContent = fmt(n);
  document.querySelector('#selected-k').textContent = fmt(k);
  document.querySelector('#selected-value').textContent = value.toFixed(1);
  document.querySelector('#selected-unit').textContent = metric.value === 'throughput' ? 'TFLOP/s · illustrative' : 'µs · illustrative';
  svg.querySelector('.selection')?.remove();
  svg.append(svgNode('rect', { x: 82 + selected.col * 68 + 2, y: 22 + (6 - selected.row) * 49 + 2, width: 64, height: 45, rx: 4, class: 'selection' }));
  svg.querySelectorAll('.heat-cell').forEach(cell => {
    const active = Number(cell.dataset.row) === selected.row && Number(cell.dataset.col) === selected.col;
    cell.setAttribute('tabindex', active ? '0' : '-1');
    cell.setAttribute('aria-pressed', String(active));
  });
  document.querySelector('#plot-status').textContent = `M ${fmt(m)}, N ${fmt(n)}, K ${fmt(k)}: ${value.toFixed(1)} ${metric.value === 'throughput' ? 'TFLOP/s' : 'microseconds'}, illustrative.`;
}
function render() {
  const k = shapes[Number(slider.value)];
  const type = metric.value;
  const max = type === 'throughput' ? 800 : 1600;
  const unit = type === 'throughput' ? 'TFLOP/s' : 'µs';
  svg.replaceChildren();
  svg.append(svgNode('text', { x: 20, y: 190, transform: 'rotate(-90 20 190)', 'text-anchor': 'middle' }, 'M dimension'));
  svg.append(svgNode('text', { x: 320, y: 422, 'text-anchor': 'middle' }, 'N dimension'));
  for (let row = 0; row < shapes.length; row++) {
    const y = 22 + (6 - row) * 49;
    svg.append(svgNode('text', { x: 70, y: y + 29, 'text-anchor': 'end' }, fmt(shapes[row])));
    for (let col = 0; col < shapes.length; col++) {
      const value = sample(shapes[row], shapes[col], k)[type];
      const cell = svgNode('rect', { x: 82 + col * 68, y, width: 68, height: 49, rx: 4, fill: color(value, max), class: 'heat-cell', role: 'button', 'data-row': row, 'data-col': col, 'aria-label': `M ${fmt(shapes[row])}, N ${fmt(shapes[col])}: ${value.toFixed(1)} ${unit}` });
      cell.append(svgNode('title', {}, `M ${fmt(shapes[row])} × N ${fmt(shapes[col])} · ${value.toFixed(1)} ${unit}`));
      cell.addEventListener('click', () => selectCell(row, col));
      cell.addEventListener('keydown', event => {
        let r = row, c = col;
        if (event.key === 'ArrowUp') r = Math.min(6, r + 1);
        else if (event.key === 'ArrowDown') r = Math.max(0, r - 1);
        else if (event.key === 'ArrowRight') c = Math.min(6, c + 1);
        else if (event.key === 'ArrowLeft') c = Math.max(0, c - 1);
        else if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        selectCell(r, c);
        svg.querySelector('[tabindex="0"]').focus();
      });
      svg.append(cell);
    }
  }
  shapes.forEach((n, col) => svg.append(svgNode('text', { x: 116 + col * 68, y: 388, 'text-anchor': 'middle' }, fmt(n))));
  document.querySelector('#k-output').value = fmt(k);
  slider.setAttribute('aria-valuetext', fmt(k));
  document.querySelector('#legend-min').textContent = `0 ${unit}`;
  document.querySelector('#legend-max').textContent = `${fmt(max)} ${unit}`;
  // A semantic table gives readers an alternative to color and pointer interaction.
  document.querySelector('#slice-table').innerHTML = `<table><caption>${type === 'throughput' ? 'Throughput' : 'Latency'} (${unit}), K = ${fmt(k)} · illustrative</caption><thead><tr><th scope="col">M / N</th>${shapes.map(n => `<th scope="col">${fmt(n)}</th>`).join('')}</tr></thead><tbody>${shapes.map(m => `<tr><th scope="row">${fmt(m)}</th>${shapes.map(n => `<td>${sample(m, n, k)[type].toFixed(1)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  updateSelection();
}
slider.addEventListener('input', render);
metric.addEventListener('change', render);
document.querySelector('#reset-plot').addEventListener('click', () => {
  slider.value = '3'; metric.value = 'throughput'; selected = { row: 4, col: 4 }; render();
});
render();

const themeButton = document.querySelector('#theme-toggle');
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeButton.setAttribute('aria-label', `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`);
}
let savedTheme;
try { savedTheme = localStorage.getItem('theme'); } catch { /* Storage can be disabled. */ }
applyTheme(['light', 'dark'].includes(savedTheme) ? savedTheme : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
themeButton.addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(theme);
  try { localStorage.setItem('theme', theme); } catch { /* Theme still works without persistence. */ }
});
const chapters = [...document.querySelectorAll('.chapter')];
const links = [...document.querySelectorAll('.contents nav a')];
let scrollPending = false;
function updateReading() {
  const available = document.documentElement.scrollHeight - innerHeight;
  document.querySelector('#progress').style.width = `${available > 0 ? Math.min(100, scrollY / available * 100) : 0}%`;
  const active = chapters.reduce((current, chapter) => chapter.getBoundingClientRect().top <= 150 ? chapter : current, chapters[0]);
  links.forEach(link => {
    if (link.hash === `#${active.id}`) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
  scrollPending = false;
}
addEventListener('scroll', () => { if (!scrollPending) { scrollPending = true; requestAnimationFrame(updateReading); } }, { passive: true });
addEventListener('resize', updateReading);
updateReading();
