import { Marked } from 'marked';
import markedFootnote from 'marked-footnote';

// The archive links to its own fragments. Standalone articles link back to /blog.html.
export function createMarkdown(posts, { archive = '', prefixId = 'footnote-' } = {}) {
  const links = {
    name: 'obsidianLink',
    level: 'inline',
    start(src) { return src.indexOf('[['); },
    tokenizer(src) {
      const match = /^\[\[([^\]]+)\]\]/.exec(src);
      if (match) return { type: 'obsidianLink', raw: match[0], text: match[1].trim() };
    },
    renderer(token) {
      const [target, alias] = token.text.split('|').map(part => part.trim());
      const label = alias || target;
      const post = posts.find(p => p.title.toLowerCase() === target.toLowerCase())
        ?? posts.find(p => p.id === target);
      if (!post) return `<span style="color: red;" title="Post not found: ${target}">${label}</span>`;
      return `<a href="${archive}#${post.id}" class="internal-link" data-post-id="${post.id}">${label}</a>`;
    }
  };
  const images = {
    name: 'obsidianImage',
    level: 'inline',
    start(src) { return src.indexOf('![['); },
    tokenizer(src) {
      const match = /^!\[\[([^\]]+)\]\]/.exec(src);
      if (match) return { type: 'obsidianImage', raw: match[0], text: match[1].trim() };
    },
    renderer(token) {
      return `<img src="/blog/assets/${token.text}" alt="${token.text}">`;
    }
  };
  return new Marked({ extensions: [images, links] }, markedFootnote({ prefixId }));
}
