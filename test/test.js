/**
 * Pruebas de integración HTTP con el servidor real en modo memoria.
 *
 *   node test/test.js
 *
 * Cubre: manifest, catálogo, meta, stream, panel (auth, alta, listado, borrado)
 * y catálogos dinámicos.
 */
const assert = require('assert');
const path = require('path');

process.env.SUPABASE_URL = '';
process.env.SUPABASE_SERVICE_ROLE_KEY = '';
process.env.ADMIN_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';

const app = require('../src/app');
const { request } = require('./helpers');

const PORT = 7099;
const SECRET = { 'x-admin-secret': 'test-secret' };
const URL_NEW = 'https://cdn.ejemplo.com/nueva-serie/s01e01.mp4';
const HLS_NEW = 'https://cdn.ejemplo.com/nueva-serie/s01e01/index.m3u8';

let server;
let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (error) {
    failed++;
    console.error(`  ❌ ${name}\n     ${error.message}`);
  }
}

async function run() {
  console.log('🧪 Integración HTTP · Hydra Vault 2 (modo memoria)');

  await new Promise((resolve) => { server = app.listen(PORT, '127.0.0.1', resolve); });
  const get = (route, options) => request(PORT, route, options);

  // ------------------------------------------------------------ Stremio
  await test('manifest.json tiene id, recursos y catálogos', async () => {
    const res = await get('/manifest.json');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.id, 'community.hydra.vault3');
    for (const name of ['catalog', 'meta', 'stream']) {
      assert(res.body.resources.some(resource => resource.name === name), `falta el recurso ${name}`);
    }
    assert(res.body.catalogs.length >= 5);
    assert(res.body.catalogs.every(catalog => catalog.id && catalog.type && Array.isArray(catalog.extra)));
    assert.match(res.body.logo, /^http:\/\/127\.0\.0\.1:7099\/favicon\.svg$/);
  });

  await test('catálogo hv_dramas devuelve metas agrupadas', async () => {
    const res = await get('/catalog/series/hv_dramas.json');
    assert.strictEqual(res.status, 200);
    assert(res.body.metas.length > 0);
    const meta = res.body.metas[0];
    assert.strictEqual(meta.type, 'series');
    assert(meta.poster && meta.name);
    const ids = res.body.metas.map(item => item.id);
    assert.strictEqual(new Set(ids).size, ids.length, 'hay IDs repetidos (no está agrupado)');
  });

  await test('catálogo respeta ?skip y el parámetro extra', async () => {
    // hv_movies agrupa las dos versiones de Dune en un único título.
    const plain = await get('/catalog/movie/hv_movies.json');
    assert.strictEqual(plain.body.metas.length, 1);
    const dramas = await get('/catalog/series/hv_dramas.json');
    assert.strictEqual(dramas.body.metas.length, 3);
    const skipped = await get('/catalog/series/hv_dramas.json/skip=2');
    assert.strictEqual(skipped.body.metas.length, 1);
    const queried = await get('/catalog/series/hv_dramas.json?skip=2');
    assert.strictEqual(queried.body.metas.length, 1);
  });

  await test('búsqueda en catálogo filtra por título', async () => {
    const res = await get('/catalog/anime/hv_anime.json/search=Frieren');
    assert(res.body.metas.length >= 1);
    assert(res.body.metas.every(meta => /frieren/i.test(meta.name)));
  });

  await test('meta de una serie lista todos los episodios', async () => {
    const res = await get('/meta/series/tt21344706.json');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.meta.id, 'tt21344706');
    const episodes = res.body.meta.videos.map(video => video.episode);
    assert.deepStrictEqual(episodes, [3, 4]);
    assert.strictEqual(res.body.meta.videos[0].id, 'tt21344706:1:3');
  });

  await test('meta de anime usa IDs absolutos (kitsu)', async () => {
    const res = await get('/meta/anime/kitsu:46474.json');
    assert.strictEqual(res.body.meta.type, 'anime');
    assert.deepStrictEqual(res.body.meta.videos.map(video => video.id), ['kitsu:46474:5']);
  });

  await test('meta con ID personalizado devuelve ese mismo id', async () => {
    const res = await get('/meta/series/hv:breaking-bad.json');
    assert.strictEqual(res.body.meta.id, 'hv:breaking-bad');
    assert.deepStrictEqual(res.body.meta.videos.map(video => video.id), ['hv:breaking-bad:5:14', 'hv:breaking-bad:5:15']);
  });

  await test('meta inexistente devuelve null', async () => {
    const res = await get('/meta/movie/tt0000000.json');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.meta, null);
  });

  await test('stream de película devuelve MP4 y HLS, sin infoHash', async () => {
    const res = await get('/stream/movie/tt15239678.json');
    assert.strictEqual(res.body.streams.length, 2);
    assert(res.body.streams.every(stream => !stream.infoHash && /^https:\/\//.test(stream.url)));
    assert(res.body.streams.some(stream => /\.m3u8/.test(stream.url)));
    assert(res.body.streams.some(stream => /\.mp4/.test(stream.url)));
    assert(res.body.streams.some(stream => /Castellano/.test(stream.title)));
    assert(res.body.streams.every(stream => stream.behaviorHints.videoSize > 0));
    assert(res.body.streams.every(stream => stream.behaviorHints.notWebReady === true));
  });

  await test('stream de un episodio solo trae ese episodio', async () => {
    const res = await get('/stream/series/tt21344706:1:4.json');
    assert.strictEqual(res.body.streams.length, 1);
    assert.match(res.body.streams[0].title, /E04/);
  });

  await test('los streams de HLS llevan proxyHeaders', async () => {
    const res = await get('/stream/series/tt0903747:5:15.json');
    const hls = res.body.streams.find(stream => /\.m3u8/.test(stream.url));
    assert(hls, 'no hay stream HLS');
    assert.match(hls.name, /HLS/);
    assert(hls.behaviorHints.proxyHeaders);
  });

  await test('stream de un episodio incluye también el pack de temporada', async () => {
    const res = await get('/stream/series/tt10850932:1:7.json');
    assert.strictEqual(res.body.streams.length, 1);
    assert.match(res.body.streams[0].title, /Pack|completa/);
  });

  await test('el catálogo hv_hls solo devuelve enlaces HLS', async () => {
    const res = await get('/catalog/movie/hv_hls.json');
    assert(res.body.metas.length >= 1);
    assert(res.body.metas.every(meta => meta.id === 'tt15239678'));
  });

  await test('stream inexistente devuelve lista vacía', async () => {
    const res = await get('/stream/series/hv:no-existe:1:1.json');
    assert.deepStrictEqual(res.body.streams, []);
  });

  // -------------------------------------------------------------- Salud
  await test('/api/health responde sin secretos', async () => {
    const res = await get('/api/health');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.ok, true);
    assert.strictEqual(res.body.database.mode, 'memory');
    assert.strictEqual(res.raw.includes('supabase.co'), false);
    assert.strictEqual(typeof res.body.adminSecretConfigured, 'boolean');
    assert.strictEqual(res.body.database.titles, 5);
    assert.deepStrictEqual(res.body.formats, ['mp4', 'hls']);
    assert.strictEqual(res.raw.includes('test-secret'), false);
  });

  // -------------------------------------------------------------- Panel
  await test('la API del panel exige clave', async () => {
    const res = await get('/api/admin/entries');
    assert.strictEqual(res.status, 401);
    const bad = await get('/api/admin/entries', { headers: { 'x-admin-secret': 'otra' } });
    assert.strictEqual(bad.status, 401);
  });

  await test('GET /api/admin/entries lista y pagina', async () => {
    const res = await get('/api/admin/entries?limit=3&page=1', { headers: SECRET });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.data.items.length, 3);
    assert(res.body.data.total >= 10);
  });

  await test('POST /api/admin/entries valida y guarda', async () => {
    const bad = await get('/api/admin/entries', {
      method: 'POST', headers: SECRET,
      body: { kind: 'series', title: 'x', url: 'no-es-enlace', season: 1, episode: 1 }
    });
    assert.strictEqual(bad.status, 400);

    const magnet = await get('/api/admin/entries', {
      method: 'POST', headers: SECRET,
      body: { kind: 'movie', title: 'Torrent', url: 'magnet:?xt=urn:btih:' + 'a'.repeat(40) }
    });
    assert.strictEqual(magnet.status, 400);
    assert.match(magnet.body.error, /MP4 o HLS/);

    const webm = await get('/api/admin/entries', {
      method: 'POST', headers: SECRET,
      body: { kind: 'movie', title: 'Otra', url: 'https://cdn.ejemplo.com/peli.webm' }
    });
    assert.strictEqual(webm.status, 400);
    assert.match(webm.body.error, /formato/);

    const ok = await get('/api/admin/entries', {
      method: 'POST', headers: SECRET,
      body: {
        kind: 'series', title: 'Nueva Serie S01E01 1080p Latino', url: URL_NEW,
        imdb_id: 'https://www.imdb.com/title/tt5555555/', season: 1, episode: 1,
        quality: '1080p', audio_lang: 'Latino', size: '1 GB', genres: 'Drama, Misterio'
      }
    });
    assert.strictEqual(ok.status, 201);
    assert.strictEqual(ok.body.data.imdb_id, 'tt5555555');
    assert.strictEqual(ok.body.data.group_key, 'tt5555555');
    assert.strictEqual(ok.body.data.format, 'mp4');
    assert.strictEqual(ok.body.data.url, URL_NEW);
    assert.deepStrictEqual(ok.body.data.genres, ['Drama', 'Misterio']);
    assert.strictEqual(ok.body.data.seeders, undefined);
  });

  await test('POST duplicado exacto devuelve 409', async () => {
    const res = await get('/api/admin/entries', {
      method: 'POST', headers: SECRET,
      body: {
        kind: 'series', title: 'Nueva Serie S01E01 1080p Latino', url: URL_NEW,
        imdb_id: 'tt5555555', season: 1, episode: 1, quality: '1080p', audio_lang: 'Latino'
      }
    });
    assert.strictEqual(res.status, 409);
    assert.match(res.body.error, /idéntica/);
  });

  await test('se puede añadir una versión HLS del mismo episodio', async () => {
    const res = await get('/api/admin/entries', {
      method: 'POST', headers: SECRET,
      body: {
        kind: 'series', title: 'Nueva Serie S01E01 1080p Latino (HLS)', url: HLS_NEW,
        imdb_id: 'tt5555555', season: 1, episode: 1, quality: '1080p', audio_lang: 'Castellano'
      }
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.data.format, 'hls');
    const stream = await get('/stream/series/tt5555555:1:1.json');
    assert.strictEqual(stream.body.streams.length, 2);
    assert(stream.body.streams.some(item => /m3u8/.test(item.url)));
  });

  await test('la nueva entrada aparece en stream y meta', async () => {
    const stream = await get('/stream/series/tt5555555:1:1.json');
    assert.strictEqual(stream.body.streams.length, 2);
    const meta = await get('/meta/series/tt5555555.json');
    assert.strictEqual(meta.body.meta.id, 'tt5555555');
    assert.strictEqual(meta.body.meta.videos[0].id, 'tt5555555:1:1');
  });

  await test('PATCH /api/admin/entry actualiza campos', async () => {
    const list = await get('/api/admin/entries?search=tt5555555', { headers: SECRET });
    const id = list.body.data.items[0].id;
    const res = await get(`/api/admin/entry?id=${id}`, {
      method: 'PATCH', headers: SECRET, body: { audio_lang: 'Castellano', quality: '720p' }
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.data.audio_lang, 'Castellano');
    assert.strictEqual(res.body.data.quality, '720p');
  });

  await test('PATCH inválido (episodio sin temporada) devuelve 400', async () => {
    const list = await get('/api/admin/entries?search=tt5555555', { headers: SECRET });
    const id = list.body.data.items[0].id;
    const res = await get(`/api/admin/entry?id=${id}`, {
      method: 'PATCH', headers: SECRET, body: { season: null }
    });
    assert.strictEqual(res.status, 400);
  });

  await test('DELETE /api/admin/entries borra el registro', async () => {
    const list = await get('/api/admin/entries?search=tt5555555', { headers: SECRET });
    const ids = list.body.data.items.map(item => item.id);
    assert(ids.length >= 1);
    const res = await get('/api/admin/entries', { method: 'DELETE', headers: SECRET, body: { ids } });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.deleted, ids.length);
    const after = await get('/api/admin/entries?search=tt5555555', { headers: SECRET });
    assert.strictEqual(after.body.data.total, 0);
  });

  // ---------------------------------------------------------- Catálogos
  await test('POST /api/admin/catalogs crea un catálogo y aparece en el manifiesto', async () => {
    const res = await get('/api/admin/catalogs', {
      method: 'POST', headers: SECRET,
      body: { id: 'hv_pruebas', name: 'Hydra · Pruebas', kind: 'movie', genre_options: 'Latino, 4K', position: 5, filter_format: 'mp4' }
    });
    assert.strictEqual(res.status, 201);

    const manifest = await get('/manifest.json');
    const created = manifest.body.catalogs.find(catalog => catalog.id === 'hv_pruebas');
    assert(created, 'el catálogo nuevo no sale en el manifiesto');
    assert.deepStrictEqual(created.extra[0].options, ['All', 'Latino', '4K']);
    assert.strictEqual(manifest.body.catalogs[0].id, 'hv_pruebas', 'no respeta la posición');
  });

  await test('el catálogo nuevo sirve sus metas y respeta filter_format', async () => {
    const res = await get('/catalog/movie/hv_pruebas.json');
    assert.strictEqual(res.body.metas.length, 1);
    assert.strictEqual(res.body.metas[0].id, 'tt15239678');
    const patched = await get('/api/admin/catalogs?id=hv_pruebas', {
      method: 'PATCH', headers: SECRET, body: { filter_format: 'hls' }
    });
    assert.strictEqual(patched.status, 200);
    assert.strictEqual(patched.body.data.filter_format, 'hls');
    const invalid = await get('/api/admin/catalogs?id=hv_pruebas', {
      method: 'PATCH', headers: SECRET, body: { filter_format: 'mkv' }
    });
    assert.strictEqual(invalid.status, 400);
    await get('/api/admin/catalogs?id=hv_pruebas', { method: 'PATCH', headers: SECRET, body: { filter_format: 'mp4' } });
  });

  await test('PATCH desactiva el catálogo y desaparece del manifiesto', async () => {
    const res = await get('/api/admin/catalogs?id=hv_pruebas', {
      method: 'PATCH', headers: SECRET, body: { enabled: false }
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.data.enabled, false);
    const manifest = await get('/manifest.json');
    assert(!manifest.body.catalogs.some(catalog => catalog.id === 'hv_pruebas'));
    const catalog = await get('/catalog/movie/hv_pruebas.json');
    assert.deepStrictEqual(catalog.body.metas, []);
  });

  await test('DELETE /api/admin/catalogs elimina el catálogo', async () => {
    const res = await get('/api/admin/catalogs?id=hv_pruebas', { method: 'DELETE', headers: SECRET });
    assert.strictEqual(res.status, 200);
    const list = await get('/api/admin/catalogs', { headers: SECRET });
    assert(!list.body.data.items.some(catalog => catalog.id === 'hv_pruebas'));
  });

  await test('duplicar un catálogo existente devuelve 409', async () => {
    const res = await get('/api/admin/catalogs', {
      method: 'POST', headers: SECRET, body: { id: 'hv_movies', name: 'Repetido', kind: 'movie' }
    });
    assert.strictEqual(res.status, 409);
  });

  // ------------------------------------------------------------- Páginas
  await test('las páginas /, /admin y los SVG se sirven', async () => {
    assert.match((await get('/')).raw, /Hydra/);
    assert.match((await get('/admin')).raw, /Administración/);
    assert.strictEqual((await get('/favicon.svg')).status, 200);
    assert.strictEqual((await get('/background.svg')).status, 200);
  });

  await test('ruta desconocida devuelve 404 JSON', async () => {
    const res = await get('/no/existe', { headers: { Accept: 'application/json' } });
    assert.strictEqual(res.status, 404);
    assert.strictEqual(res.body.error, 'Not Found');
  });

  console.log(`\nResultado integración: ${passed} correctas, ${failed} fallidas.`);
  server.close();
  if (failed > 0) process.exitCode = 1;
}

run().catch((error) => {
  console.error('Fallo inesperado:', error);
  if (server) server.close();
  process.exitCode = 1;
});
