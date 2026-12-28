import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createMarkdown } from '../blog-markdown.js';
import { chapterMarkdown, renderNotebook } from './gpu-notes.js';

test('notebook builds a complete article with matching navigation and unique anchors', () => {
  const html = renderNotebook(readFileSync('gpu-notes.html', 'utf8'));
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  const chapters = [...html.matchAll(/<section id="([^"]+)" class="chapter/g)].map(match => match[1]);
  const links = [...html.match(/<nav aria-labelledby="contents-title">([\s\S]*?)<\/nav>/)[1].matchAll(/href="#([^"]+)"/g)];
  assert.match(html, /<header[^>]*>[\s\S]*?href="\/blog.html">Blog<\/a>/);
  assert.deepEqual(links.map(match => match[1]), chapters);
  assert.equal(chapters[0], 'intro');
  assert.equal(chapters[chapters.indexOf('gemm') + 1], 'compiler');
  assert.match(html, /href="#compiler">Compiler<\/a>/);
  assert.match(html, /class="ir-grid"/);
  assert.doesNotMatch(html, /{{gemm-lowering}}/);
  assert.match(html, /<a href="#target">Target<\/a>/);
  assert.match(html, /<h2 class="chapter-heading">Target<\/h2>/);
  assert.doesNotMatch(html, /chapter-number|The objective/);
  const table = html.match(/<table class="grouped-table">[\s\S]*?<\/table>/)[0];
  assert.equal(table.match(/scope="rowgroup"/g).length, 6);
  assert.equal(table.match(/scope="row"/g).length, 25);
  for (const name of ['h100-fp16-distribution', 'h100-roofline', 'muse-glimmer-search', 'b200-fp16-distribution']) {
    const path = `/blog/assets/${name}.png`;
    assert.ok(html.includes(`<a href="${path}"><img src="${path}"`), path);
    assert.ok(readFileSync(`public${path}`).length > 0);
  }
  assert.doesNotMatch(html, /<!-- chapters?(-links)? -->/);
});

test('chapters support archive links, images, local footnotes and math', () => {
  const posts = [{ title: 'Example', id: 'example' }];
  const input = '[[Example|Read]] ![[diagram.png]]';
  assert.match(createMarkdown(posts).parse(input), /href="#example"/);
  const markdown = chapterMarkdown(posts, 'test', new Set());
  const html = markdown.parse(input + ' $x^2$ [^1]\n\n$$y=2$$\n\n[^1]: Note');
  assert.match(html, /href="\/blog.html#example"/);
  assert.match(html, /src="\/blog\/assets\/diagram.png"/);
  assert.match(html, /id="test-footnote-1"/);
  assert.match(html, /<msup>/);
  assert.match(html, /<math [^>]*display="block"/);
});

test('a starred note links both ways and stays separate from numbered footnotes', () => {
  const markdown = chapterMarkdown([], 'intro', new Set());
  const html = markdown.parse('*megakernel[^sidenote] compiler.*\n\n[^sidenote]: A **definition**.\n\nMore[^1]\n\n[^1]: Endnote');
  assert.match(html, /megakernel<sup[^>]*><a [^>]*href="#intro-sidenote"[^>]*>∗/);
  assert.match(html, /<aside [^>]*id="intro-sidenote".*href="#intro-sidenote-ref".*<strong>definition<\/strong>/);
  assert.match(html, /id="intro-footnote-1"/);
});

test('figure markers leave code alone and reject duplicate controls', () => {
  const markdown = chapterMarkdown([], 'test', new Set());
  assert.match(markdown.parse('`{{gemm-explorer}}`'), /<code>{{gemm-explorer}}<\/code>/);
  assert.match(markdown.parse('{{h100-sm}}'), /src="\/blog\/assets\/h100-sm.png"/);
  const figure = markdown.parse('{{gemm-explorer}}');
  assert.match(figure, /id="gemm-plot"/);
  assert.match(figure, /id="k-slider"/);
  assert.throws(() => markdown.parse('{{gemm-explorer}}'), /Duplicate figure/);
});
