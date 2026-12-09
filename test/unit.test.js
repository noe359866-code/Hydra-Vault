/**
 * Pruebas unitarias de las utilidades: IDs, episodios, enlaces, validación y REST.
 */
const assert = require('assert');
const { parseStremioId, normalizeExternalId, groupKeyFor } = require('../src/lib/ids');
const { normalizeEpisodeFields, filterRowsForEpisode, formatEpisodeLabel, matchEpisode } = require('../src/lib/episodes');
const { parseLink, base32ToHex, buildMagnet, toStremioStream } = require('../src/lib/links');
const { cleanShowName, stremioType } = require('../src/lib/presentation');
const { validateEntryInput, validateCatalogInput, HttpError } = require('../src/http/validation');
const { RestClient, RestError } = require('../src/lib/rest');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (error) {
    failed++;
    console.error(`  ❌ ${name}\n     ${error.message}`);
  }
}

function throwsHttp(fn, status, pattern) {
  try {
    fn();
  } catch (error) {
    assert(error instanceof HttpError, `se esperaba HttpError, llegó ${error.name}`);
    assert.strictEqual(error.statusCode, status, `status ${error.statusCode} != ${status}`);
    if (pattern) assert.match(error.message, pattern);
    return;
  }
  throw new Error('no lanzó ninguna excepción');
}

console.log('\n🧪 Unitarias · IDs');

test('parseStremioId: IMDb con temporada y episodio', () => {
  const parsed = parseStremioId('tt0944947:2:5');
  assert.deepStrictEqual([parsed.baseId, parsed.season, parsed.episode], ['tt0944947', 2, 5]);
});

test('parseStremioId: kitsu usa episodio absoluto', () => {
  const parsed = parseStremioId('kitsu:46474:12');
  assert.deepStrictEqual([parsed.baseId, parsed.absolute, parsed.episode], ['46474', true, 12]);
});

test('parseStremioId: tmdb con temporada', () => {
  const parsed = parseStremioId('tmdb:1399:1:3');
  assert.deepStrictEqual([parsed.baseId, parsed.season, parsed.episode], ['1399', 1, 3]);
});

test('parseStremioId: ID personalizado (hv:)', () => {
  const parsed = parseStremioId('hv:the-glory:1:3');
  assert.deepStrictEqual([parsed.baseId, parsed.season, parsed.episode], ['the-glory', 1, 3]);
});

test('parseStremioId: película sin episodio', () => {
  const parsed = parseStremioId('tt15239678');
  assert.strictEqual(parsed.episode, null);
  assert.strictEqual(parsed.season, null);
});

test('normalizeExternalId: URLs de ficha', () => {
  assert.strictEqual(normalizeExternalId('imdb_id', 'https://www.imdb.com/title/tt1234567/'), 'tt1234567');
  assert.strictEqual(normalizeExternalId('kitsu_id', 'https://kitsu.app/anime/46474-frieren'), '46474');
  assert.strictEqual(normalizeExternalId('anilist_id', 'https://anilist.co/anime/154587/Frieren'), '154587');
  assert.strictEqual(normalizeExternalId('tmdb_id', 'https://www.themoviedb.org/tv/1234-nombre'), '1234');
  assert.strictEqual(normalizeExternalId('custom_id', 'Mi Serie: 1'), 'Mi-Serie-1');
});

test('normalizeExternalId: rechaza IMDb inválido', () => {
  assert.throws(() => normalizeExternalId('imdb_id', '1234567'), /IMDb/);
});

test('groupKeyFor: prioridad IMDb > kitsu > tmdb > anilist > custom', () => {
  assert.strictEqual(groupKeyFor({ imdb_id: 'tt1', kitsu_id: '2' }), 'tt1');
  assert.strictEqual(groupKeyFor({ kitsu_id: '2', tmdb_id: '3' }), 'kitsu:2');
  assert.strictEqual(groupKeyFor({ tmdb_id: '3', anilist_id: '4' }), 'tmdb:3');
  assert.strictEqual(groupKeyFor({ anilist_id: '4', custom_id: 'x' }), 'anilist:4');
  assert.strictEqual(groupKeyFor({ custom_id: 'x' }), 'hv:x');
  assert.strictEqual(groupKeyFor({ id: 9 }), 'hv:9');
});

console.log('\n🧪 Unitarias · Episodios');

test('normalizeEpisodeFields: película limpia temporada y episodio', () => {
  assert.deepStrictEqual(normalizeEpisodeFields('movie', 1, 2), { season: null, episode: null, isPack: false });
});

test('normalizeEpisodeFields: serie exige temporada y episodio juntos', () => {
  assert.throws(() => normalizeEpisodeFields('series', 1, null, { strict: true }), /temporada y episodio/);
  assert.deepStrictEqual(normalizeEpisodeFields('series', '2', '4'), { season: 2, episode: 4, isPack: false });
});

test('normalizeEpisodeFields: anime sin temporada es válido', () => {
  assert.deepStrictEqual(normalizeEpisodeFields('anime', '', 12), { season: null, episode: 12, isPack: false });
});

test('normalizeEpisodeFields: pack de temporada', () => {
  assert.deepStrictEqual(normalizeEpisodeFields('series', 3, null, { isPack: true }), { season: 3, episode: null, isPack: true });
});

test('matchEpisode: episodio exacto, pack y otra temporada', () => {
  const request = { season: 2, episode: 5, absolute: false };
  assert.strictEqual(matchEpisode({ season: 2, episode: 5 }, request), 'exact');
  assert.strictEqual(matchEpisode({ season: 2, episode: null }, request), 'pack');
  assert.strictEqual(matchEpisode({ season: 1, episode: null }, request), null);
  assert.strictEqual(matchEpisode({ season: 2, episode: 6 }, request), null);
});

test('matchEpisode: kitsu absoluto ignora temporada', () => {
  assert.strictEqual(matchEpisode({ season: 3, episode: 7 }, { season: null, episode: 7, absolute: true }), 'exact');
});

test('filterRowsForEpisode: exactos primero y packs detrás', () => {
  const rows = [
    { id: 1, season: 1, episode: null },
    { id: 2, season: 1, episode: 3 },
    { id: 3, season: 1, episode: 4 }
  ];
  const filtered = filterRowsForEpisode(rows, { season: 1, episode: 3, absolute: false });
  assert.deepStrictEqual(filtered.map(row => row.id), [2, 1]);
});

test('formatEpisodeLabel', () => {
  assert.strictEqual(formatEpisodeLabel({ kind: 'series', season: 1, episode: 3 }), 'T1 · E03');
  assert.strictEqual(formatEpisodeLabel({ kind: 'anime', season: null, episode: 12 }), 'Cap. 12');
  assert.strictEqual(formatEpisodeLabel({ kind: 'series', season: 2, episode: null, is_pack: true }), 'T2 · Pack completo');
  assert.strictEqual(formatEpisodeLabel({ kind: 'movie' }), null);
});

console.log('\n🧪 Unitarias · Enlaces');

test('parseLink: magnet con nombre, tamaño y trackers', () => {
  const link = 'magnet:?xt=urn:btih:' + 'a'.repeat(40) + '&dn=Dune+Parte+Dos&xl=4294967296&tr=udp://x:1';
  const parsed = parseLink(link);
  assert.strictEqual(parsed.valid, true);
  assert.strictEqual(parsed.name, 'Dune Parte Dos');
  assert.strictEqual(parsed.size, '4 GB');
  assert.strictEqual(parsed.trackers, 1);
});

test('parseLink: hash, URL y basura', () => {
  assert.strictEqual(parseLink('b'.repeat(40)).kind, 'hash');
  assert.strictEqual(parseLink('https://ejemplo.com/peli.mkv').kind, 'url');
  assert.strictEqual(parseLink('ftp://nada').valid, false);
  assert.strictEqual(parseLink('').empty, true);
});

test('base32ToHex y buildMagnet', () => {
  const hex = base32ToHex('MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U');
  assert.match(hex, /^[a-f0-9]{40}$/);
  const magnet = buildMagnet('c'.repeat(40), 'Peli 2024', ['udp://t:1']);
  assert.match(magnet, /urn:btih:cccc/);
  assert.match(magnet, /dn=Peli\+2024/);
});

test('toStremioStream: magnet con infoHash y videoSize', () => {
  const stream = toStremioStream({
    magnet: 'magnet:?xt=urn:btih:' + 'd'.repeat(40) + '&dn=Peli',
    title: 'Peli 1080p Latino', platform: 'Torrent', quality: '1080p',
    audio_lang: 'Latino', subtitles: 'Español', size: '2 GB', seeders: 12,
    kind: 'movie', season: null, episode: null, group_key: 'tt1'
  });
  assert.strictEqual(stream.infoHash, 'd'.repeat(40));
  assert.strictEqual(stream.behaviorHints.videoSize, 2 * 1024 ** 3);
  assert.match(stream.name, /Torrent · 1080p/);
});

test('toStremioStream: URL directa usa url + notWebReady', () => {
  const stream = toStremioStream({ url: 'https://x/y.mp4', magnet: 'https://x/y.mp4', title: 't', kind: 'movie', group_key: 'hv:1' });
  assert.strictEqual(stream.url, 'https://x/y.mp4');
  assert.strictEqual(stream.behaviorHints.notWebReady, true);
});

console.log('\n🧪 Unitarias · Presentación y validación');

test('cleanShowName', () => {
  assert.strictEqual(cleanShowName('The Glory S01E03 1080p Viki', 'drama'), 'The Glory');
  assert.strictEqual(cleanShowName('[SubsPlease] Frieren - 05 (1080p)', 'anime'), 'Frieren');
  assert.strictEqual(cleanShowName('Dune: Parte Dos 2024 4K Remux', 'movie'), 'Dune: Parte Dos 2024');
});

test('stremioType: drama → series', () => {
  assert.strictEqual(stremioType('drama'), 'series');
  assert.strictEqual(stremioType('anime'), 'anime');
});

test('validateEntryInput: entrada válida completa', () => {
  const input = validateEntryInput({
    kind: 'series', title: 'Serie S01E02', magnet: 'magnet:?xt=urn:btih:' + 'e'.repeat(40),
    imdb_id: 'tt1234567', season: 1, episode: 2, genres: 'Drama, Romance', seeders: '5', year: 2020
  });
  assert.strictEqual(input.kind, 'series');
  assert.strictEqual(input.imdb_id, 'tt1234567');
  assert.deepStrictEqual(input.genres, ['Drama', 'Romance']);
  assert.strictEqual(input.seeders, 5);
  assert.strictEqual(input.is_pack, false);
});

test('validateEntryInput: errores 400 con mensajes claros', () => {
  throwsHttp(() => validateEntryInput(null), 400, /objeto JSON/);
  throwsHttp(() => validateEntryInput({ kind: 'peli', title: 'x', magnet: 'https://x' }), 400, /kind/);
  throwsHttp(() => validateEntryInput({ kind: 'movie', magnet: 'https://x' }), 400, /title/);
  throwsHttp(() => validateEntryInput({ kind: 'movie', title: 'x', magnet: 'nada' }), 400, /magnet/);
  throwsHttp(() => validateEntryInput({ kind: 'series', title: 'x', magnet: 'https://x', season: 1 }), 400, /temporada y episodio/);
  throwsHttp(() => validateEntryInput({ kind: 'movie', title: 'x', magnet: 'https://x', year: 1500 }), 400, /año/i);
});

test('validateCatalogInput: crea y actualiza parcial', () => {
  const full = validateCatalogInput({ id: 'hv_test', name: 'Test', kind: 'movie', genre_options: 'a, b' });
  assert.deepStrictEqual(full.genre_options, ['a', 'b']);
  const partial = validateCatalogInput({ enabled: false }, { partial: true });
  assert.deepStrictEqual(partial, { enabled: false });
  throwsHttp(() => validateCatalogInput({ id: 'MAL ID', name: 'x', kind: 'movie' }), 400, /id del catálogo/);
});

console.log('\n🧪 Unitarias · Cliente REST');

test('RestClient construye la URL y las cabeceras', async () => {
  const calls = [];
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify([{ id: 1 }]),
      headers: { get: () => '0-0/1' }
    };
  };
  try {
    const client = new RestClient({ url: 'https://demo.supabase.co/', key: 'secret', timeoutMs: 1000 });
    const result = await client.select('vault_entries', {
      filters: [['kind', 'eq.movie'], ['or', '(title.ilike."*dune*")']],
      order: 'created_at.desc',
      limit: 10,
      count: true
    });
    assert.deepStrictEqual(result.data, [{ id: 1 }]);
    assert.strictEqual(result.count, 1);
    assert.match(calls[0].url, /^https:\/\/demo\.supabase\.co\/rest\/v1\/vault_entries\?/);
    assert.match(calls[0].url, /kind=eq\.movie/);
    assert.match(calls[0].url, /or=%28title\.ilike\.%22\*dune\*%22%29/);
    assert.strictEqual(calls[0].options.headers.apikey, 'secret');
  } finally {
    global.fetch = originalFetch;
  }
});

test('RestClient convierte errores de PostgREST en RestError', async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: false,
    status: 404,
    statusText: 'Not Found',
    text: async () => JSON.stringify({ message: 'relation does not exist', code: '42P01' })
  });
  try {
    const client = new RestClient({ url: 'https://demo.supabase.co', key: 'k' });
    await assert.rejects(() => client.select('nope'), (error) => {
      assert(error instanceof RestError);
      assert.strictEqual(error.code, '42P01');
      return true;
    });
  } finally {
    global.fetch = originalFetch;
  }
});

(async () => {
  // Las pruebas async del cliente REST terminan aquí.
  console.log(`\nResultado unitarias: ${passed} correctas, ${failed} fallidas.`);
  if (failed > 0) process.exitCode = 1;
})();
