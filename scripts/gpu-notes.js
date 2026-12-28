import { readFileSync, readdirSync } from 'node:fs';
import katex from 'katex';
import { createMarkdown } from '../blog-markdown.js';

const directory = 'public/blog/gpu-notes';

function equation(displayMode) {
  const name = displayMode ? 'displayMath' : 'inlineMath';
  const pattern = displayMode ? /^\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/ : /^\$(?!\s)([^$\n]+?)\$(?!\d)/;
  return {
    name,
    level: displayMode ? 'block' : 'inline',
    start(src) { return src.indexOf(displayMode ? '$$' : '$'); },
    tokenizer(src) {
      const match = pattern.exec(src);
      if (match) return { type: name, raw: match[0], text: match[1] };
    },
    renderer(token) {
      return katex.renderToString(token.text, { displayMode, output: 'mathml' });
    }
  };
}

// A starred note stays beside its paragraph. Other footnotes go to the chapter end.
function sideNote(id) {
  const note = `${id}-sidenote`;
  return [
    {
      name: 'sideNoteRef',
      level: 'inline',
      tokenizer(src) {
        if (src.startsWith('[^sidenote]')) return { type: 'sideNoteRef', raw: '[^sidenote]' };
      },
      renderer() {
        return `<sup class="sidenote-ref"><a id="${note}-ref" href="#${note}" aria-label="Read margin note">∗</a></sup>`;
      }
    },
    {
      name: 'sideNote',
      level: 'block',
      tokenizer(src) {
        const match = /^\[\^sidenote\]:[ \t]+(.+)(?:\n|$)/.exec(src);
        if (match) return { type: 'sideNote', raw: match[0], tokens: this.lexer.inlineTokens(match[1]) };
      },
      renderer(token) {
        return `<aside class="sidenote" id="${note}"><div><a href="#${note}-ref" aria-label="Back to text">∗</a> ${this.parser.parseInline(token.tokens)}</div></aside>`;
      }
    }
  ];
}

export function chapterMarkdown(posts, id, figures) {
  const markdown = createMarkdown(posts, { archive: '/blog.html', prefixId: `${id}-footnote-` });
  markdown.use({
    extensions: [equation(true), equation(false), ...sideNote(id)],
    renderer: {
      // A bold label with an empty second cell starts a group in a two-column table.
      table({ header, rows }) {
        const isGroup = ([label, value]) => !value.text && label.tokens.length === 1 && label.tokens[0].type === 'strong';
        if (header.length !== 2 || !rows.length || !isGroup(rows[0])) return false;
        const inline = cell => this.parser.parseInline(cell.tokens);
        const columns = header.map(cell => `<th scope="col">${inline(cell)}</th>`).join('');
        const groups = [];
        for (const row of rows) {
          const [label, value] = row;
          if (isGroup(row)) {
            groups.push(`<tr><th scope="rowgroup" colspan="2">${inline(label)}</th></tr>`);
          } else {
            groups[groups.length - 1] += `<tr><th scope="row">${inline(label)}</th><td>${inline(value)}</td></tr>`;
          }
        }
        return `<table class="grouped-table"><thead><tr>${columns}</tr></thead><tbody>${groups.join('</tbody><tbody>')}</tbody></table>\n`;
      },
      paragraph(token) {
        const marker = /^\{\{([a-z0-9-]+)\}\}$/.exec(token.text);
        if (!marker) return false;
        const name = marker[1];
        if (figures.has(name)) throw new Error(`Duplicate figure ${name} in ${id}`);
        figures.add(name);
        return readFileSync(`gpu-figures/${name}.html`, 'utf8');
      }
    }
  });
  return markdown;
}

export function renderNotebook(html) {
  const posts = JSON.parse(readFileSync('public/blog/posts.json', 'utf8'));
  const files = readdirSync(directory).filter(file => file.endsWith('.md')).sort();
  const links = [];
  const sections = [];
  const figures = new Set();
  const ids = new Set();

  for (const file of files) {
    const source = readFileSync(`${directory}/${file}`, 'utf8').replaceAll('\r\n', '\n');
    const filename = /^\d+[a-z]?-([a-z0-9-]+)\.md$/.exec(file);
    const heading = /^(#{1,2}) +([^\n]+)\n/.exec(source);
    if (!filename || !heading) throw new Error(`Expected NN-slug.md and a chapter heading in ${file}`);
    const [, id] = filename;
    const [, level, title] = heading;
    const intro = id === 'intro';
    if (ids.has(id) || intro !== (sections.length === 0) || level !== (intro ? '#' : '##')) {
      throw new Error(`Check chapter order, slug and heading level in ${file}`);
    }
    ids.add(id);
    const markdown = chapterMarkdown(posts, id, figures);
    const text = markdown.parseInline(title);
    const header = intro ? `<h1>${text}</h1>` : `<h2 class="chapter-heading">${text}</h2>`;
    links.push(`<a href="#${id}"${intro ? ' aria-current="location"' : ''}>${intro ? 'Intro' : text}</a>`);
    sections.push(`<section id="${id}" class="chapter${intro ? ' intro' : ''}">
      ${header}
      ${markdown.parse(source.slice(heading[0].length))}
    </section>`);
  }

  if (!sections.length) throw new Error('Missing GPU notebook chapters');
  return html.replace('<!-- chapter-links -->', () => links.join('\n'))
    .replace('<!-- chapters -->', () => sections.join('\n'));
}

export const gpuNotes = {
  name: 'gpu-notes',
  transformIndexHtml: {
    order: 'pre',
    handler(html, ctx) {
      if (ctx.path === '/gpu-notes.html') return renderNotebook(html);
    }
  },
  handleHotUpdate({ file, server }) {
    if (file.includes('/gpu-figures/') || file.includes('/blog/gpu-notes/')) {
      server.ws.send({ type: 'full-reload', path: '/gpu-notes.html' });
      return [];
    }
  }
};
