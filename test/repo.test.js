/**
 * Pruebas de la capa Supabase (PostgREST) sin red: se intercepta fetch y se
 * revisan las consultas que genera cada método y la traducción de errores.
 *
 *   node test/repo.test.js
 */
const assert = require('assert');

process.env.SUPABASE_URL = 'https://proyecto.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-de-prueba';
process.env.ADMIN_SECRET = 'test-secret';

const db = require('../src/db');

let passed = 0;
let failed = 0;
let calls = [];

async function test(name, fn) {
  calls = [];
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (error) {
    failed++;
    console.error(`  ❌ ${name}\n     ${error.message}`);
  }
}

const originalFetch = global.fetch;
function mockFetch(handler) {
  global.fetch = async (url, options) => {
    const parsed = new URL(url);
    calls.push({ url: parsed, options, query: parsed.searchParams });
    return handler(parsed, options);
  };
}

function jsonResponse(payload, { status = 200, count = null } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: 'OK',
    text: async () => JSON.stringify(payload),
    headers: { get: name => (name.toLowerCase() === 'content-range' ? count : null) }
  };
}

async function run() {
  console.log('🧪 Capa Supabase (PostgREST simulado)');

  assert.strictEqual(db.mode, 'read-write');
  assert.strictEqual(db.canWrite, true);

  await test('listCatalogItems: filtra por tipo, género y búsqueda con sintaxis PostgREST', async () => {
    mockFetch(() => jsonResponse([{ id: 1, group_key: 'tt1' }], { count: '0-0/37' }));
    const result = await db.listCatalogItems({
      catalog: { id: 'hv_dramas', kind: 'series', genre_options: [] },
      genre: 'Viki',
      search: 'the glory',
      skip: 20,
      limit: 20
    });
    assert.strictEqual(result.total, 37);
    const { url, query, options } = calls[0];
    assert.strictEqual(url.pathname, '/rest/v1/vault_catalog_items');
    assert.strictEqual(query.get('kind'), 'in.(series,drama)');
    assert.strictEqual(query.get('limit'), '20');
    assert.strictEqual(query.get('offset'), '20');
    assert.strictEqual(query.get('order'), 'created_at.desc');
    assert.strictEqual(options.headers.Prefer, 'count=exact');
    const orFilters = query.getAll('or');
    assert(orFilters.includes('(platform.ilike."*Viki*",audio_lang.ilike."*Viki*",quality.ilike."*Viki*")'), orFilters.join(' | '));
    assert(orFilters.some(value => value.includes('title.ilike."*the glory*"')), orFilters.join(' | '));
  });

  await test('listCatalogItems: aplica los filtros fijos del catálogo', async () => {
    mockFetch(() => jsonResponse([], { count: '0-0/0' }));
    await db.listCatalogItems({
      catalog: {
        id: 'hv_custom', kind: 'movie',
        filter_platform: 'Viki', filter_audio: 'Latino', filter_quality: '4K', filter_genre: 'Drama'
      },
      genre: null,
      search: null,
      skip: 0,
      limit: 20
    });
    const { query } = calls[0];
    assert.strictEqual(query.get('kind'), 'in.(movie)');
    assert.strictEqual(query.get('platform'), 'eq."Viki"');
    assert.strictEqual(query.get('audio_lang'), 'eq."Latino"');
    assert.strictEqual(query.get('quality'), 'eq."4K"');
    assert.strictEqual(query.get('genres'), 'cs.{"Drama"}');
  });

  await test('findEntriesForId: busca por todos los identificadores', async () => {
    mockFetch(() => jsonResponse([]));
    await db.findEntriesForId('tt0944947:2:5');
    const or = calls[0].query.get('or');
    for (const column of ['imdb_id', 'tmdb_id', 'kitsu_id', 'anilist_id', 'custom_id']) {
      assert(or.includes(`${column}.eq."tt0944947"`), `falta ${column} en ${or}`);
    }
    assert.strictEqual(calls[0].query.get('order'), 'season.asc.nullsfirst,episode.asc.nullslast,created_at.desc');
  });

  await test('findEntriesForId: filtra el episodio exacto y conserva el pack detrás', async () => {
    const rows = [
      { id: 1, group_key: 'tt1', kind: 'series', season: 2, episode: null },
      { id: 2, group_key: 'tt1', kind: 'series', season: 2, episode: 5 },
      { id: 3, group_key: 'tt1', kind: 'series', season: 2, episode: 6 },
      { id: 4, group_key: 'tt1', kind: 'series', season: 1, episode: null }
    ];
    mockFetch(() => jsonResponse(rows));
    const { rows: filtered } = await db.findEntriesForId('tt1:2:5');
    assert.deepStrictEqual(filtered.map(row => row.id), [2, 1]);
  });

  await test('findEntriesForId: kitsu pide el capítulo sin temporada', async () => {
    mockFetch(() => jsonResponse([]));
    const { request } = await db.findEntriesForId('kitsu:46474:12');
    assert.strictEqual(request.baseId, '46474');
    assert.strictEqual(request.episode, 12);
    assert.strictEqual(request.absolute, true);
  });

  await test('listEntries: pagina y cuenta', async () => {
    mockFetch(() => jsonResponse([{ id: 3 }], { count: '0-0/81' }));
    const result = await db.listEntries({ search: 'dune', kind: 'movie', skip: 40, limit: 20 });
    assert.strictEqual(result.total, 81);
    const { query } = calls[0];
    assert.strictEqual(query.get('kind'), 'eq.movie');
    assert.strictEqual(query.get('offset'), '40');
    assert.strictEqual(query.get('order'), 'created_at.desc,id.desc');
    assert(query.get('or').includes('title.ilike."*dune*"'));
  });

  await test('createEntry: normaliza episodios y envía on_conflict', async () => {
    mockFetch(() => jsonResponse([{ id: 10, group_key: 'tt9' }], { status: 201 }));
    const row = await db.createEntry({
      kind: 'series', title: 'Serie S02E03', url: 'https://cdn.demo/serie/s02e03.mp4',
      imdb_id: 'tt9', season: 2, episode: 3, genres: ['Drama']
    });
    assert.strictEqual(row.id, 10);
    const body = JSON.parse(calls[0].options.body);
    assert.strictEqual(body.season, 2);
    assert.strictEqual(body.episode, 3);
    assert.strictEqual(body.is_pack, false);
    assert.strictEqual(body.format, 'mp4');
    assert.strictEqual(body.magnet, undefined);
    assert.strictEqual(body.seeders, undefined);
    assert.deepStrictEqual(body.genres, ['Drama']);
    assert.strictEqual(calls[0].options.method, 'POST');
    assert.strictEqual(calls[0].query.get('on_conflict'), 'url');
    assert(calls[0].options.headers.Prefer.includes('return=representation'));
  });

  await test('createEntry: película descarta temporada/episodio', async () => {
    mockFetch(() => jsonResponse([{ id: 11 }], { status: 201 }));
    await db.createEntry({ kind: 'movie', title: 'Peli', url: 'https://x/y.mp4', season: 3, episode: 4 });
    const body = JSON.parse(calls[0].options.body);
    assert.strictEqual(body.season, null);
    assert.strictEqual(body.episode, null);
    assert.strictEqual(body.episode_title, null);
    assert.strictEqual(body.format, 'mp4');
  });

  await test('createEntry: detecta HLS y lo guarda en `format`', async () => {
    mockFetch(() => jsonResponse([{ id: 12 }], { status: 201 }));
    await db.createEntry({ kind: 'movie', title: 'Live', url: 'https://x.tv/live/index.m3u8' });
    assert.strictEqual(JSON.parse(calls[0].options.body).format, 'hls');
  });

  await test('createEntry: anime sin temporada es válido', async () => {
    mockFetch(() => jsonResponse([{ id: 12 }], { status: 201 }));
    await db.createEntry({ kind: 'anime', title: 'Cap 5', url: 'https://x/5.mp4', episode: 5 });
    const body = JSON.parse(calls[0].options.body);
    assert.strictEqual(body.season, null);
    assert.strictEqual(body.episode, 5);
  });

  await test('createEntry: temporada sin episodio se marca como pack', async () => {
    mockFetch(() => jsonResponse([{ id: 13 }], { status: 201 }));
    await db.createEntry({ kind: 'series', title: 'T2 completa', url: 'https://x/t2.mp4', season: 2, is_pack: true });
    const body = JSON.parse(calls[0].options.body);
    assert.strictEqual(body.season, 2);
    assert.strictEqual(body.episode, null);
    assert.strictEqual(body.is_pack, true);
  });

  await test('createEntry: el código 23505 (duplicado) se convierte en 409', async () => {
    mockFetch(() => jsonResponse({ message: 'duplicate key value', code: '23505' }, { status: 409 }));
    await assert.rejects(
      () => db.createEntry({ kind: 'movie', title: 'Peli', url: 'https://x/y.mp4' }),
      (error) => {
        assert.strictEqual(error.statusCode, 409);
        assert.match(error.message, /idéntica/);
        return true;
      }
    );
  });

  await test('createEntry: CHECK 23514 se convierte en 400', async () => {
    mockFetch(() => jsonResponse({ message: 'violates check constraint', code: '23514', details: 'vault_entries_shape' }, { status: 400 }));
    await assert.rejects(
      () => db.createEntry({ kind: 'movie', title: 'Peli', url: 'https://x/y.mp4' }),
      (error) => {
        assert.strictEqual(error.statusCode, 400);
        assert.match(error.message, /reglas de la base/);
        return true;
      }
    );
  });

  await test('tabla inexistente (42P01) sugiere ejecutar schema.sql', async () => {
    mockFetch(() => jsonResponse({ message: 'relation "vault_entries" does not exist', code: '42P01' }, { status: 404 }));
    await assert.rejects(
      () => db.listEntries({}),
      (error) => {
        assert.strictEqual(error.statusCode, 503);
        assert.match(error.message, /schema\.sql/);
        return true;
      }
    );
  });

  await test('clave rechazada (401/403) se convierte en 502 explicativo', async () => {
    mockFetch(() => jsonResponse({ message: 'Invalid API key' }, { status: 401 }));
    await assert.rejects(
      () => db.listCatalogs({}),
      (error) => {
        assert.strictEqual(error.statusCode, 502);
        assert.match(error.message, /SERVICE_ROLE_KEY/);
        return true;
      }
    );
  });

  await test('updateEntry: parte del registro actual y quita columnas generadas', async () => {
    const current = {
      id: 5, group_key: 'tt5', kind: 'series', title: 'T', season: 1, episode: 2,
      is_pack: false, url: 'https://x/a.mp4', format: 'mp4',
      created_at: '2026-01-01', updated_at: '2026-01-01'
    };
    mockFetch((parsed, options) => {
      if (options.method === 'GET') return jsonResponse([current]);
      return jsonResponse([{ ...current, quality: '720p' }]);
    });
    const row = await db.updateEntry(5, { quality: '720p' });
    assert.strictEqual(row.quality, '720p');
    const patch = calls.find(call => call.options.method === 'PATCH');
    const body = JSON.parse(patch.options.body);
    assert.strictEqual(body.group_key, undefined);
    assert.strictEqual(body.created_at, undefined);
    assert.strictEqual(body.updated_at, undefined);
    assert.strictEqual(body.quality, '720p');
  });

  await test('updateEntry: no permite dejar la serie sin temporada', async () => {
    mockFetch(() => jsonResponse([{ id: 5, kind: 'series', season: 1, episode: 2, url: 'https://x/a.mp4' }]));
    await assert.rejects(() => db.updateEntry(5, { season: null }), /temporada y episodio/);
  });

  await test('deleteEntries: usa in.(...) y devuelve las filas borradas', async () => {
    mockFetch(() => jsonResponse([{ id: 2 }, { id: 4 }]));
    const deleted = await db.deleteEntries([2, 4, 4, 'x']);
    assert.deepStrictEqual(deleted.map(row => row.id), [2, 4]);
    const { query, options } = calls[0];
    assert.strictEqual(options.method, 'DELETE');
    assert.strictEqual(query.get('id'), 'in.(2,4)');
  });

  await test('catálogos: CRUD con filtros por id entrecomillado', async () => {
    mockFetch((parsed) => {
      if (parsed.pathname.endsWith('/rpc/vault_health')) return jsonResponse({ schema_version: 2, entries: 12, catalogs: 3 });
      if (parsed.searchParams.get('id')) return jsonResponse([{ id: 'hv_movies', enabled: true }]);
      return jsonResponse([{ id: 'hv_movies' }]);
    });
    const catalog = await db.getCatalog('hv_movies');
    assert.strictEqual(catalog.id, 'hv_movies');
    assert.strictEqual(calls[0].query.get('id'), 'eq."hv_movies"');

    calls = [];
    await db.createCatalog({ id: 'hv_nuevo', name: 'Nuevo', kind: 'movie' });
    assert.strictEqual(JSON.parse(calls[0].options.body).id, 'hv_nuevo');

    calls = [];
    await db.updateCatalog('hv_nuevo', { enabled: false });
    assert.strictEqual(calls[0].options.method, 'PATCH');
    assert.strictEqual(calls[0].query.get('id'), 'eq."hv_nuevo"');

    calls = [];
    await db.deleteCatalog('hv_nuevo');
    assert.strictEqual(calls[0].options.method, 'DELETE');

    calls = [];
    const health = await db.health();
    assert.strictEqual(health.schemaVersion, 2);
    assert.strictEqual(health.entries, 12);
    assert.strictEqual(calls[0].url.pathname, '/rest/v1/rpc/vault_health');
  });

  await test('todas las peticiones llevan apikey y Authorization', async () => {
    mockFetch(() => jsonResponse([]));
    await db.listEntries({});
    const { options } = calls[0];
    assert.strictEqual(options.headers.apikey, 'service-role-de-prueba');
    assert.strictEqual(options.headers.Authorization, 'Bearer service-role-de-prueba');
    assert.strictEqual(options.headers['Content-Type'], undefined, 'un GET no debe enviar Content-Type');
  });

  global.fetch = originalFetch;
  console.log(`\nResultado Supabase: ${passed} correctas, ${failed} fallidas.`);
  if (failed > 0) process.exitCode = 1;
}

run().catch((error) => {
  global.fetch = originalFetch;
  console.error('Fallo inesperado:', error);
  process.exitCode = 1;
});
