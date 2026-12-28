# My website created using ThreeJS

Includes landing page with info and page with CV.

Website accessible on:

https://arseniivanov.github.io/
## Local development

Run `npm run dev`, then open `/gpu-notes.html` for the interactive GPU notebook
(or follow **Research Internship Worklog** under **Big pieces** in the blog archive).

### Editing the internship notebook

Edit the Markdown chapters in [public/blog/gpu-notes](public/blog/gpu-notes).
Vite renders them into `gpu-notes.html` in development and during `npm run build`.
The article and navigation work without fetching Markdown in the browser.

Files are sorted by name. Use two digits and a stable slug such as
`04-gemm.md`. The number only controls the order and the slug gives the chapter
its link, such as `/gpu-notes.html#gemm`. Keep `00-intro.md` first with the
article's `#` title. Start every other chapter with a `##` heading. The
navigation uses that heading automatically. To insert a chapter between
existing numbers, append a letter as in `04a-compiler.md`.

```md
## GEMM

*An optional introductory sentence.*

Write paragraphs, lists, and links here.

{{gemm-explorer}}

### Reading the results
```

Use blank lines between paragraphs and a trailing backslash for a hard line
break. Add footnotes with `[^1]` and a matching `[^1]: Note text` in the same
chapter. Use `$...$` for inline math and `$$...$$` for display math.

For a starred margin note, put `[^sidenote]` after a word and write
`[^sidenote]: Your explanation` on its own line after the paragraph, separated
by a blank line. Use one per chapter. It appears below the paragraph on
narrow screens.

Link to another chapter with `[GEMM](#gemm)` or to an archive post with
`[[Post Title|label]]`. Place images in `public/blog/assets/` and embed them
with `![[filename.png]]` or `![Description](/blog/assets/filename.png)`.

### Figures

Put a figure marker on its own line with a blank line on each side.
Each marker inserts the matching HTML file in [gpu-figures](gpu-figures)
and can be used once per article. The current markers are `{{muse-glimmer-timeline}}`, `{{gh100-full}}`, `{{h100-sm}}`,
`{{hardware-flow}}`, `{{gemm-lowering}}`, `{{gemm-explorer}}`, and `{{experiment-strip}}`.

The GEMM explorer uses synthetic data. To show measurements, replace
`sample(m, n, k)` in `gpu-notes.js` and update the scales, units and labels.
