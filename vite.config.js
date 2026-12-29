import { defineConfig } from 'vite';
import { gpuNotes } from './scripts/gpu-notes.js';

export default defineConfig({
  plugins: [gpuNotes],
  build: {
    rollupOptions: {
      input: {
        index: 'index.html',
        cv: 'cv.html',
        blog: 'blog.html',
        gpuNotes: 'gpu-notes.html',
        benchmarks: 'benchmarks.html',
        books: 'books.html',
        games: 'games.html'
      }
    }
  },
  // Add this section to copy public assets
  publicDir: 'public',
  // Add this section to ensure PDFs are handled
  assetsInclude: ['**/*.pdf']
});
