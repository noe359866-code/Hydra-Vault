/**
 * Pruebas unitarias de las utilidades: IDs, episodios, enlaces, validación y REST.
 */
const assert = require('assert');
const { parseStremioId, normalizeExternalId, groupKeyFor } = require('../src/lib/ids');
const { normalizeEpisodeFields, filterRowsForEpisode, formatEpisodeLabel, matchEpisode } = require('../src/lib/episodes');
const { parseLink, detectFormat, toStremioStream, formatLabel } = require('../src/lib/links');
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

console.log('\n🧪 Unitarias · Enlaces MP4 y HLS');

test('parseLink: MP4 con query string', () => {
  const link = parseLink('https://cdn.ejemplo.com/pelis/Dune.2024.1080p.mp4?token=abc');
  assert.strictEqual(link.valid, true);
  assert.strictEqual(link.format, 'mp4');
  assert.strictEqual(link.name, 'Dune.2024.1080p');
});

test('parseLink: HLS .m3u8', () => {
  const link = parseLink('https://cdn.ejemplo.com/live/canal/index.m3u8');
  assert.strictEqual(link.format, 'hls');
});

test('parseLink: URL sin extensión usa el formato indicado', () => {
  assert.strictEqual(parseLink('https://cdn.ejemplo.com/play/12345', 'hls').format, 'hls');
  assert.strictEqual(parseLink('https://cdn.ejemplo.com/play/12345', 'mp4').format, 'mp4');
  assert.strictEqual(parseLink('https://cdn.ejemplo.com/play/12345').valid, false);
});

test('parseLink: pistas en la query (?format=m3u8)', () => {
  assert.strictEqual(detectFormat('https://cdn.ejemplo.com/v?id=9&format=m3u8'), 'hls');
  assert.strictEqual(detectFormat('https://cdn.ejemplo.com/v?id=9&ext=mp4'), 'mp4');
});

test('parseLink: rechaza magnets, torrents y otros esquemas', () => {
  for (const value of [
    'magnet:?xt=urn:btih:' + 'a'.repeat(40),
    'ftp://servidor/peli.mp4',
    'file:///home/peli.mp4',
    'rtmp://servidor/live'
  ]) {
    const parsed = parseLink(value);
    assert.strictEqual(parsed.valid, false, value);
    assert.strictEqual(parsed.reason, 'unsupported', value);
  }
});

test('parseLink: rechaza enlaces que no son MP4 ni HLS', () => {
  const parsed = parseLink('https://ejemplo.com/pagina.html');
  assert.strictEqual(parsed.valid, false);
  assert.strictEqual(parsed.reason, 'format');
  assert.strictEqual(parseLink('ejemplo.com/peli.mp4').valid, false);
  assert.strictEqual(parseLink('').empty, true);
});

test('formatLabel', () => {
  assert.strictEqual(formatLabel('mp4'), 'MP4');
  assert.strictEqual(formatLabel('hls'), 'HLS');
});

test('toStremioStream: MP4 usa url directa y videoSize', () => {
  const stream = toStremioStream({
    url: 'https://cdn.ejemplo.com/peli.mp4', format: 'mp4',
    title: 'Peli 1080p Latino', platform: 'Hydra', quality: '1080p',
    audio_lang: 'Latino', subtitles: 'Español', size: '2 GB',
    kind: 'movie', season: null, episode: null, group_key: 'tt1'
  });
  assert.strictEqual(stream.url, 'https://cdn.ejemplo.com/peli.mp4');
  assert.strictEqual(stream.infoHash, undefined);
  assert.strictEqual(stream.behaviorHints.videoSize, 2 * 1024 ** 3);
  assert.strictEqual(stream.behaviorHints.notWebReady, true);
  assert.strictEqual(stream.behaviorHints.proxyHeaders, undefined);
  assert.match(stream.name, /Hydra · MP4 · 1080p/);
});

test('toStremioStream: HLS añade proxyHeaders y su etiqueta', () => {
  const stream = toStremioStream({
    url: 'https://cdn.ejemplo.com/live/index.m3u8', format: 'hls',
    title: 'Canal', kind: 'series', season: 1, episode: 2, group_key: 'hv:x'
  });
  assert.match(stream.name, /HLS/);
  assert.strictEqual(stream.behaviorHints.proxyHeaders.request.Referer, 'https://cdn.ejemplo.com/live/index.m3u8');
  assert.match(stream.behaviorHints.bingeGroup, /hls/);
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
    kind: 'series', title: 'Serie S01E02', url: 'https://cdn.ejemplo.com/serie/s01e02.mp4',
    imdb_id: 'tt1234567', season: 1, episode: 2, genres: 'Drama, Romance', year: 2020
  });
  assert.strictEqual(input.kind, 'series');
  assert.strictEqual(input.imdb_id, 'tt1234567');
  assert.strictEqual(input.format, 'mp4');
  assert.deepStrictEqual(input.genres, ['Drama', 'Romance']);
  assert.strictEqual(input.is_pack, false);
  assert.strictEqual(input.platform, 'Hydra');
});

test('validateEntryInput: HLS y formato forzado', () => {
  const hls = validateEntryInput({ kind: 'movie', title: 'Live', url: 'https://x.tv/live/index.m3u8' });
  assert.strictEqual(hls.format, 'hls');
  const forced = validateEntryInput({ kind: 'movie', title: 'Ruta firmada', url: 'https://x.tv/v/123', format: 'hls' });
  assert.strictEqual(forced.format, 'hls');
});

test('validateEntryInput: errores 400 con mensajes claros', () => {
  throwsHttp(() => validateEntryInput(null), 400, /objeto JSON/);
  throwsHttp(() => validateEntryInput({ kind: 'peli', title: 'x', url: 'https://x/a.mp4' }), 400, /kind/);
  throwsHttp(() => validateEntryInput({ kind: 'movie', url: 'https://x/a.mp4' }), 400, /title/);
  throwsHttp(() => validateEntryInput({ kind: 'movie', title: 'x' }), 400, /url/);
  throwsHttp(() => validateEntryInput({ kind: 'movie', title: 'x', url: 'nada' }), 400, /http/);
  throwsHttp(() => validateEntryInput({ kind: 'movie', title: 'x', url: 'https://x/a.html' }), 400, /formato/);
  throwsHttp(() => validateEntryInput({ kind: 'movie', title: 'x', url: 'magnet:?xt=urn:btih:' + 'a'.repeat(40) }), 400, /MP4 o HLS/);
  throwsHttp(() => validateEntryInput({ kind: 'movie', title: 'x', url: 'https://x/a.mp4', format: 'mkv' }), 400, /MP4 o HLS/);
  throwsHttp(() => validateEntryInput({ kind: 'series', title: 'x', url: 'https://x/a.mp4', season: 1 }), 400, /temporada y episodio/);
  throwsHttp(() => validateEntryInput({ kind: 'movie', title: 'x', url: 'https://x/a.mp4', year: 1500 }), 400, /año/i);
});

test('validateCatalogInput: crea y actualiza parcial', () => {
  const full = validateCatalogInput({ id: 'hv_test', name: 'Test', kind: 'movie', genre_options: 'a, b', filter_format: 'hls' });
  assert.deepStrictEqual(full.genre_options, ['a', 'b']);
  assert.strictEqual(full.filter_format, 'hls');
  const partial = validateCatalogInput({ enabled: false }, { partial: true });
  assert.deepStrictEqual(partial, { enabled: false });
  throwsHttp(() => validateCatalogInput({ id: 'MAL ID', name: 'x', kind: 'movie' }), 400, /id del catálogo/);
  throwsHttp(() => validateCatalogInput({ filter_format: 'mkv' }, { partial: true }), 400, /filter_format/);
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
