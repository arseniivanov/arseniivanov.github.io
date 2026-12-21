import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fetchGames as fetchGamesImpl, parseGame, updateGames as updateGamesImpl } from './fetch-games.js';

const quietLogger = { log() {}, warn() {} };
const fetchGames = options => fetchGamesImpl({ logger: quietLogger, ...options });
const updateGames = options => updateGamesImpl({ logger: quietLogger, ...options });
const noWait = async () => {};
const fakeKey = 'test-api-key-not-real';

const json = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });

const sampleEntries = {
  playing: [
    {
      id: 1,
      name: 'Norco',
      slug: 'norco',
      background_image: 'https://media.rawg.io/media/games/norco.jpg',
      released: '2022-03-24',
      user_rating: 0,
      rating: 3.94,
      metacritic: 88,
      genres: [{ name: 'Adventure' }, { name: 'Indie' }],
    },
  ],
  beaten: [
    {
      id: 2,
      name: 'The Drifter',
      slug: 'the-drifter',
      background_image: 'https://media.rawg.io/media/games/drifter.jpg',
      released: '2025-07-17',
      user_rating: 5,
      rating: 4.36,
      metacritic: null,
      genres: [{ name: 'Adventure' }],
    },
  ],
  yet: [
    {
      id: 3,
      name: 'Indika',
      slug: 'indika',
      background_image: 'https://media.rawg.io/media/games/indika.jpg',
      released: '2024-05-02',
      user_rating: 0,
      rating: 3.9,
      metacritic: 80,
      genres: [{ name: 'Adventure' }],
    },
  ],
  dropped: [
    {
      id: 4,
      name: 'Grimshire',
      slug: 'grimshire',
      background_image: 'https://media.rawg.io/media/games/grimshire.jpg',
      released: '2025-07-22',
      user_rating: 3,
      rating: 0,
      metacritic: null,
      genres: [{ name: 'RPG' }],
    },
    {
      id: 5,
      name: "No Man's Sky",
      slug: 'no-mans-sky',
      background_image: 'https://media.rawg.io/media/games/nms.jpg',
      released: '2016-08-09',
      user_rating: 0,
      rating: 3.6,
      metacritic: 71,
      genres: [{ name: 'Action' }],
    },
  ],
};

function savedLibrary(t, contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'games-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const outputPath = path.join(dir, 'games.json');
  if (contents !== null) fs.writeFileSync(outputPath, contents);
  return outputPath;
}

function mockRawgFetch(data = sampleEntries) {
  return async url => {
    const parsed = new URL(url);
    const status = parsed.searchParams.get('statuses');
    return json({ count: data[status].length, next: null, results: data[status] });
  };
}

test('maps RAWG game entries to the games.json schema', () => {
  assert.deepEqual(parseGame(sampleEntries.beaten[0], 'beaten'), {
    id: 2,
    title: 'The Drifter',
    slug: 'the-drifter',
    image: 'https://media.rawg.io/media/games/drifter.jpg',
    released: '2025-07-17',
    user_rating: 5,
    global_rating: 4.36,
    metacritic: null,
    genres: ['Adventure'],
    status: 'beaten',
  });
});

test('rejects malformed games, unsafe slugs, invalid ratings, and non-HTTPS images', () => {
  const base = sampleEntries.beaten[0];
  for (const entry of [
    null,
    { ...base, id: 0 },
    { ...base, slug: '../bad' },
    { ...base, user_rating: 6 },
    { ...base, rating: -1 },
    { ...base, background_image: 'http://media.rawg.io/insecure.jpg' },
  ]) {
    assert.throws(() => parseGame(entry, 'beaten'));
  }
});

test('groups rated dropped games under completed and unrated dropped games under dropped', async () => {
  const library = await fetchGames({ username: 'arseniivanov', apiKey: fakeKey, fetchImpl: mockRawgFetch() });
  assert.deepEqual(library.playing.map(g => g.id), [1]);
  assert.deepEqual(library.completed.map(g => g.id), [2, 4]);
  assert.deepEqual(library.backlog.map(g => g.id), [3]);
  assert.deepEqual(library.dropped.map(g => g.id), [5]);
  assert.ok(!JSON.stringify(library).includes(fakeKey));
});

test('paginates when next is present and attaches optional key without leaking it in logs', async () => {
  const warnings = [];
  let pageCalls = 0;
  const library = await fetchGamesImpl({
    username: 'arseniivanov',
    apiKey: fakeKey,
    wait: noWait,
    logger: { log() {}, warn: msg => warnings.push(msg) },
    fetchImpl: async url => {
      const parsed = new URL(url);
      assert.equal(parsed.searchParams.get('key'), fakeKey);
      const status = parsed.searchParams.get('statuses');
      if (status === 'dropped') {
        const page = parsed.searchParams.get('page');
        pageCalls++;
        if (page === '1') {
          return json({
            count: 2,
            next: 'https://api.rawg.io/api/users/arseniivanov/games?page=2',
            results: [sampleEntries.dropped[0]],
          });
        }
        return json({ count: 2, next: null, results: [sampleEntries.dropped[1]] });
      }
      return json({ count: sampleEntries[status].length, next: null, results: sampleEntries[status] });
    },
  });
  assert.equal(pageCalls, 2);
  assert.equal(library.completed.length, 2);
  assert.equal(library.dropped.length, 1);
  assert.ok(warnings.every(w => !w.includes(fakeKey)));
});

test('retries transient failures without logging the API key', async () => {
  let calls = 0;
  const warnings = [];
  const library = await fetchGamesImpl({
    username: 'arseniivanov',
    apiKey: fakeKey,
    wait: noWait,
    logger: { log() {}, warn: msg => warnings.push(msg) },
    fetchImpl: async url => {
      calls++;
      if (calls === 1) return new Response('', { status: 429 });
      if (calls === 2) return new Response('', { status: 503 });
      return mockRawgFetch()(url);
    },
  });
  assert.equal(warnings.length, 2);
  assert.ok(warnings.every(w => !w.includes(fakeKey)));
  assert.equal(library.playing.length, 1);
});

test('writes atomically and retains saved library on transient failure', async t => {
  const outputPath = savedLibrary(t, null);
  await updateGames({ outputPath, username: 'arseniivanov', fetchImpl: mockRawgFetch() });
  const written = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
  assert.equal(written.completed.length, 2);
  assert.equal(fs.existsSync(outputPath + '.tmp'), false);

  await updateGames({
    outputPath,
    username: 'arseniivanov',
    wait: noWait,
    fetchImpl: async () => new Response('', { status: 503 }),
  });
  assert.deepEqual(JSON.parse(fs.readFileSync(outputPath, 'utf8')), written);
});
