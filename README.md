# My website created using ThreeJS

Includes landing page with info and page with CV.

Website accessible on:

https://arseniivanov.github.io/
## Local development

Run `npm run dev`, then open `/gpu-notes.html` for the interactive GPU notebook
(or follow **GPU field notes** from the blog archive).

The long-form draft lives in `gpu-notes.html`, with responsive styles in
`gpu-notes.css` and interactive figures in `gpu-notes.js`. Add chapters and figures
inside the article; update the chapter navigation when adding a top-level section.
The GEMM explorer currently uses explicitly labeled synthetic data. Replace
`sample(m, n, k)` with benchmark data to show real measurements; update metric scales
and units alongside it. SVG keeps the plot sharp at different screen sizes, and a
semantic table provides an alternative to the interactive heatmap.

`npm run build` includes the notebook in the static site output.

### Links in the notebook

Inline Markdown works automatically throughout the article, including links,
bold, italics, and inline code. No `data-markdown` attribute is needed. Existing
HTML line breaks, links, and interactive figures still work:

```html
<p>
  Try [hill-climbing](https://en.wikipedia.org/wiki/Hill_climbing).
  Jump to [GEMM](#gemm), or read [Grouped GEMM](/blog.html#grouped-gemm).
</p>
```

These paragraphs support standard Markdown links. The archive's `[[Post Title]]`
helper is specific to `blog.js`; use `/blog.html#post-id` links here instead.
Code blocks and existing links retain their literal text. Add `data-no-markdown`
to an element to keep Markdown syntax literal in that element and its children.
The page still uses HTML for its layout; block Markdown such as headings and lists
is not converted by this inline renderer.
