import './theme.js';

// Keep the title and link usable when a remote cover is unavailable.
document.addEventListener('error', event => {
  if (event.target instanceof HTMLImageElement) {
    event.target.remove();
  }
}, true);
