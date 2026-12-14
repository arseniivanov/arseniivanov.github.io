import './library.js';
import { escapeHtml, ratingStars } from './books-format.js';

document.addEventListener('DOMContentLoaded', () => {
  fetch('games.json')
    .then(response => response.json())
    .then(data => {
      initLibrary(data);
    })
    .catch(error => {
      console.error('Error loading games:', error);
      document.getElementById('games-container').innerHTML = 
        '<p>Error loading library. Ensure games.json is present.</p>';
    });
});

let fullLibrary = {};
let currentSort = 'rating'; // recent, rating, released

function initLibrary(data) {
  fullLibrary = data;
  renderLibrary();
  updateStats();
  setupSorting();
}

function getSortedGames(gamesList) {
  return [...gamesList].sort((a, b) => {
    if (currentSort === 'rating') {
      // Sort by user rating first, then global rating
      const ratingA = a.user_rating || 0;
      const ratingB = b.user_rating || 0;
      return ratingB - ratingA;
    } else if (currentSort === 'released') {
      return new Date(b.released) - new Date(a.released);
    } else {
      // Default / Recent (assuming the JSON list order from API is roughly "updated")
      // Since our python script fetched with ordering=-updated, the array index is the sort
      return 0; 
    }
  });
}

function renderLibrary() {
  const container = document.getElementById('games-container');
  container.innerHTML = '';

  for (const game of getSortedGames(fullLibrary.completed)) {
    const card = document.createElement(game.slug ? 'a' : 'div');
    card.className = 'game-card';
    if (game.slug) {
      card.href = 'https://rawg.io/games/' + encodeURIComponent(game.slug);
      card.target = '_blank';
      card.rel = 'noopener noreferrer';
    }
    const title = escapeHtml(game.title);
    const rating = game.user_rating;
    card.innerHTML = `
      <div class="game-cover-container">
        ${game.image ? `<img src="${escapeHtml(game.image)}" alt="" class="game-cover" loading="lazy">` : ''}
      </div>
      <div class="game-meta">${escapeHtml(game.genres?.join(', ') || '')}</div>
      <h3 class="book-title">${title}</h3>
      ${rating > 0
        ? `<div class="book-rating" aria-label="${rating} out of 5 stars">${ratingStars(rating)}</div>`
        : `<div class="game-meta">${escapeHtml(game.released?.slice(0, 4) || '')}</div>`}
    `;
    container.appendChild(card);
  }
}

function updateStats() {
  const statsContainer = document.getElementById('game-stats');
  const countPlaying = fullLibrary.playing ? fullLibrary.playing.length : 0;
  const countBeaten = fullLibrary.completed ? fullLibrary.completed.length : 0;
  const countBacklog = fullLibrary.backlog ? fullLibrary.backlog.length : 0;
  const countDropped = fullLibrary.dropped ? fullLibrary.dropped.length : 0;
  const total = countPlaying + countBeaten + countBacklog + countDropped;

  statsContainer.innerHTML = `
    <p>Played <span>${countBeaten}</span></p>
    <p>Dropped <span>${countDropped}</span></p>
    <p>Total tracked <span>${total}</span></p>
  `;
}

function setupSorting() {
  const buttons = document.querySelectorAll('.sort-btn');
  buttons.forEach(btn => {
    btn.setAttribute('aria-pressed', btn.classList.contains('active'));
    btn.addEventListener('click', (e) => {
      buttons.forEach(button => {
        button.classList.toggle('active', button === btn);
        button.setAttribute('aria-pressed', button === btn);
      });

      // Update sort state
      if (e.target.id === 'sort-rating') currentSort = 'rating';
      else if (e.target.id === 'sort-released') currentSort = 'released';
      else currentSort = 'recent';

      renderLibrary();
    });
  });
}
