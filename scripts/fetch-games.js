import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const OUTPUT_PATH = fileURLToPath(new URL('../public/games.json', import.meta.url));
const API_BASE = 'https://api.rawg.io/api/users';
const DEFAULT_USERNAME = 'arseniivanov';
const PAGE_SIZE = 40;
const STATUSES = ['playing', 'beaten', 'yet', 'dropped'];

async function requestJson(url, { fetchImpl = fetch, wait = delay, logger = console }) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetchImpl(url, {
        signal: AbortSignal.timeout(20_000),
        headers: {
          'User-Agent': 'ArseniGamesLibrary/1.0 (+https://arseniivanov.github.io/games.html)',
        },
      });
      if (!response.ok) {
        const error = new Error(`RAWG API returned HTTP ${response.status}`);
        error.permanent = response.status < 500 && ![408, 429].includes(response.status);
        throw error;
      }
      return await response.json();
    } catch (error) {
      if (error.permanent || attempt === 3) throw error;
      // Do not log request URLs (which may include an API key) or remote bodies.
      logger.warn(`RAWG request failed (attempt ${attempt}/3). Retrying...`);
      await wait(attempt * 2_000);
    }
  }
}

export function parseGame(entry, status) {
  if (!entry || !Number.isInteger(entry.id) || entry.id <= 0 ||
      typeof entry.name !== 'string' || !entry.name.trim() ||
      typeof entry.slug !== 'string' || !/^[\w-]+$/.test(entry.slug)) {
    throw new Error('RAWG returned an invalid game');
  }
  const userRating = entry.user_rating == null ? 0 : Number(entry.user_rating);
  if (!Number.isFinite(userRating) || userRating < 0 || userRating > 5) {
    throw new Error('RAWG returned an invalid user rating');
  }
  const globalRating = entry.rating == null ? 0 : Number(entry.rating);
  if (!Number.isFinite(globalRating) || globalRating < 0 || globalRating > 5) {
    throw new Error('RAWG returned an invalid global rating');
  }
  let image = null;
  if (entry.background_image) {
    const parsedUrl = new URL(entry.background_image);
    if (parsedUrl.protocol !== 'https:') throw new Error('RAWG returned an invalid image URL');
    image = parsedUrl.href;
  }
  const genres = Array.isArray(entry.genres)
    ? entry.genres.map(g => g?.name?.trim()).filter(Boolean)
    : [];
  return {
    id: entry.id,
    title: entry.name.trim(),
    slug: entry.slug,
    image,
    released: typeof entry.released === 'string' ? entry.released : null,
    user_rating: userRating,
    global_rating: globalRating,
    metacritic: Number.isFinite(entry.metacritic) ? entry.metacritic : null,
    genres,
    status,
  };
}

async function fetchStatus(username, status, { apiKey, ...options }) {
  const games = [];
  const seen = new Set();
  for (let page = 1; page <= 100; page++) {
    const url = new URL(`${API_BASE}/${encodeURIComponent(username)}/games`);
    url.searchParams.set('statuses', status);
    url.searchParams.set('ordering', '-updated');
    url.searchParams.set('page', String(page));
    url.searchParams.set('page_size', String(PAGE_SIZE));
    if (apiKey) url.searchParams.set('key', apiKey);

    const payload = await requestJson(url.href, options);
    if (!Array.isArray(payload?.results)) {
      throw new Error(`RAWG returned an invalid ${status} games response`);
    }
    for (const entry of payload.results) {
      const game = parseGame(entry, status);
      if (!seen.has(game.id)) {
        seen.add(game.id);
        games.push(game);
      }
    }
    if (!payload.next) return games;
  }
  throw new Error(`RAWG ${status} games list exceeded the pagination limit`);
}

export async function fetchGames({
  username = process.env.RAWG_USERNAME || DEFAULT_USERNAME,
  apiKey = process.env.RAWG_API_KEY,
  ...options
} = {}) {
  const cleanUsername = username?.trim();
  if (!cleanUsername || !/^[\w.-]+$/.test(cleanUsername)) {
    const error = new Error('Set a valid RAWG_USERNAME before syncing games');
    error.permanent = true;
    throw error;
  }
  const cleanKey = apiKey?.trim() || undefined;
  const requestOptions = { ...options, apiKey: cleanKey };

  const byStatus = {};
  for (const status of STATUSES) {
    byStatus[status] = await fetchStatus(cleanUsername, status, requestOptions);
  }

  // Keep the existing site grouping: rated dropped games appear under completed,
  // while unrated dropped games stay under dropped.
  const ratedDropped = byStatus.dropped.filter(game => game.user_rating > 0);
  const unratedDropped = byStatus.dropped.filter(game => game.user_rating === 0);

  const completed = [];
  const completedIds = new Set();
  for (const game of [...byStatus.beaten, ...ratedDropped]) {
    if (!completedIds.has(game.id)) {
      completedIds.add(game.id);
      completed.push(game);
    }
  }

  const total = byStatus.playing.length + completed.length + byStatus.yet.length + unratedDropped.length;
  if (!total) throw new Error('RAWG returned no games; keeping the saved library');

  return {
    playing: byStatus.playing,
    completed,
    backlog: byStatus.yet,
    dropped: unratedDropped,
  };
}

function readSavedGames(outputPath) {
  try {
    const data = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
    if (data && typeof data === 'object' &&
        ['playing', 'completed', 'backlog', 'dropped'].every(key => Array.isArray(data[key]))) {
      const total = data.playing.length + data.completed.length + data.backlog.length + data.dropped.length;
      if (total > 0) return { data, total };
    }
  } catch {
    // A successful sync can create or repair the saved library.
  }
  return null;
}

export async function updateGames({ outputPath = OUTPUT_PATH, logger = console, ...options } = {}) {
  let library;
  try {
    logger.log('Fetching games from RAWG...');
    library = await fetchGames({ ...options, logger });
  } catch (error) {
    if (error.permanent) throw error;
    const saved = readSavedGames(outputPath);
    if (!saved) throw error;
    const message = `${error.message}. RAWG update skipped; retained ${saved.total} saved games.`;
    if (process.env.GITHUB_ACTIONS === 'true') {
      const escaped = message.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
      logger.warn(`::warning::${escaped}`);
    } else {
      logger.warn(message);
    }
    return;
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const temporaryPath = `${outputPath}.tmp`;
  fs.writeFileSync(temporaryPath, JSON.stringify(library, null, 2) + '\n');
  fs.renameSync(temporaryPath, outputPath);
  const total = library.playing.length + library.completed.length + library.backlog.length + library.dropped.length;
  logger.log(
    `Successfully saved ${total} RAWG games ` +
    `(playing: ${library.playing.length}, completed: ${library.completed.length}, ` +
    `backlog: ${library.backlog.length}, dropped: ${library.dropped.length}) to ${outputPath}`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  updateGames().catch(error => {
    console.error('Error updating games:', error.message);
    process.exitCode = 1;
  });
}
