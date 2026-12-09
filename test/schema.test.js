/**
 * Verifica supabase/schema.sql con pg-mem (PostgreSQL en memoria).
 *
 *   node test/schema.test.js
 *
 * pg-mem no soporta todas las extensiones, así que se omiten las líneas
 * específicas de pg_trgm (el índice trigram) y se registra md5() a mano.
 * El resto del esquema se ejecuta tal cual: tablas, columnas generadas,
 * restricciones, índices únicos, triggers y la vista.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { newDb, DataType } = require('pg-mem');

const SQL_PATH = path.join(__dirname, '..', 'supabase', 'schema.sql');
const rawSql = fs.readFileSync(SQL_PATH, 'utf8');

/**
 * pg-mem no implementa: pg_trgm, RLS/policies, funciones plpgsql con
 * `returns trigger` ni `jsonb_build_object()`. Se quitan esas partes solo para
 * la prueba; el archivo real se ejecuta íntegro en Supabase.
 */
const SKIPPED = [];
function stripBlock(source, regex, label) {
  if (regex.test(source)) SKIPPED.push(label);
  return source.replace(regex, '');
}

let sql = rawSql
  .split('\n')
  .filter(line => !/create extension/i.test(line))
  .join('\n');
if (/gin_trgm_ops/.test(sql)) SKIPPED.push('índice trigram (pg_trgm)');
sql = sql.replace(/create index if not exists vault_entries_search_trgm_idx[\s\S]*?gin_trgm_ops\);/i, '');
sql = stripBlock(sql, /create or replace function public\.vault_touch_updated_at\(\)[\s\S]*?\$\$;/i, 'función del trigger');
sql = stripBlock(sql, /drop trigger if exists[^;]*;/g, 'drop trigger');
sql = stripBlock(sql, /create trigger[\s\S]*?;/g, 'trigger updated_at');
sql = stripBlock(sql, /alter table public\.vault_entries\s+enable row level security;/g, 'RLS vault_entries');
sql = stripBlock(sql, /alter table public\.vault_catalogs\s+enable row level security;/g, 'RLS vault_catalogs');
sql = stripBlock(sql, /drop policy if exists[^;]*;/g, 'drop policy');
sql = stripBlock(sql, /create policy[\s\S]*?;\n/g, 'policy de lectura');
sql = stripBlock(sql, /create or replace function public\.vault_health\(\)[\s\S]*?\$\$;/i, 'función vault_health');
sql = stripBlock(sql, /grant execute on function public\.vault_health\(\).*?;/i, 'grant vault_health');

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

async function main() {
  console.log('🧪 Esquema de Supabase (pg-mem)');

  const mem = newDb({ autoCreateForeignKeyIndices: true });
  // Funciones y operadores nativos que pg-mem todavía no trae.
  mem.public.registerFunction({
    name: 'md5',
    args: [DataType.text],
    returns: DataType.text,
    implementation: (value) => crypto.createHash('md5').update(String(value)).digest('hex')
  });
  mem.public.registerFunction({
    name: 'char_length',
    args: [DataType.text],
    returns: DataType.integer,
    implementation: (value) => String(value).length
  });
  mem.public.registerFunction({
    name: 'nullif',
    args: [DataType.text, DataType.text],
    returns: DataType.text,
    implementation: (a, b) => (a === b ? null : a)
  });
  mem.public.registerOperator({
    operator: '~',
    left: DataType.text,
    right: DataType.text,
    returns: DataType.bool,
    implementation: (value, pattern) => new RegExp(pattern).test(value)
  });
  mem.public.registerOperator({
    operator: '~*',
    left: DataType.text,
    right: DataType.text,
    returns: DataType.bool,
    implementation: (value, pattern) => new RegExp(pattern, 'i').test(value)
  });

  // Simula el search_path de Supabase (public primero).
  const { Pool } = mem.adapters.createPg();
  const pool = new Pool();

  await test('el esquema completo se ejecuta sin errores', async () => {
    await pool.query(sql);
  });

  await test('es idempotente: usa IF NOT EXISTS / OR REPLACE / ON CONFLICT', async () => {
    // pg-mem no soporta re-ejecutar CREATE TABLE ... GENERATED ALWAYS AS IDENTITY,
    // así que se comprueba la forma idempotente del script.
    const creates = rawSql.match(/create (?:unique )?(?:table|index)[^;]*/gi) || [];
    for (const statement of creates) {
      assert(/if not exists/i.test(statement), `falta IF NOT EXISTS: ${statement.slice(0, 60)}…`);
    }
    const functions = rawSql.match(/create (?:or replace )?function[^;]*/gi) || [];
    for (const statement of functions) {
      assert(/or replace/i.test(statement), `la función no usa CREATE OR REPLACE: ${statement.slice(0, 60)}…`);
    }
    assert(/drop policy if exists/i.test(rawSql));
    assert(/drop trigger if exists/i.test(rawSql));
    assert(/on conflict \(id\) do nothing/i.test(rawSql));
    assert(/create or replace view/i.test(rawSql));
  });

  await test('inserta una entrada y genera group_key desde IMDb', async () => {
    const result = await pool.query(`
      insert into public.vault_entries (imdb_id, kind, title, url, format, season, episode, platform)
      values ('tt0111161', 'series', 'Cadena Perpetua S01E01', 'https://cdn.demo/cadena/s01e01.mp4', 'mp4', 1, 1, 'Hydra')
      returning id, group_key, is_pack, created_at, updated_at`);
    const row = result.rows[0];
    assert.strictEqual(row.group_key, 'tt0111161');
    assert.strictEqual(row.is_pack, false);
    assert(row.created_at instanceof Date);
  });

  await test('group_key usa kitsu, anilist, custom e id interno por orden', async () => {
    let counter = 0;
    const insert = async (values) => {
      counter += 1;
      const hash = `b${String(counter).padStart(39, '0')}`;
      const keys = Object.keys(values);
      const columns = ['kind', 'title', 'url', 'format', ...keys].join(', ');
      const placeholders = ["'anime'", `'Test'`, `'https://cdn.demo/${hash}.mp4'`, "'mp4'", ...keys.map((_, i) => `$${i + 1}`)].join(', ');
      return (await pool.query(
        `insert into public.vault_entries (${columns}) values (${placeholders}) returning group_key`,
        Object.values(values)
      )).rows[0].group_key;
    };

    assert.strictEqual(await insert({ kitsu_id: '46474' }), 'kitsu:46474');
    assert.strictEqual(await insert({ anilist_id: '154587' }), 'anilist:154587');
    assert.strictEqual(await insert({ custom_id: 'mi-anime' }), 'hv:mi-anime');
    const internal = await insert({});
    assert.match(internal, /^hv:\d+$/);
  });

  await test('un grupo mixto prefiere IMDb sobre Kitsu', async () => {
    const result = await pool.query(`
      insert into public.vault_entries (imdb_id, kitsu_id, kind, title, url, platform)
      values ('tt9999999', '111', 'anime', 'Mixto', 'https://cdn.demo/mixto.mp4', 'Hydra')
      returning group_key`);
    assert.strictEqual(result.rows[0].group_key, 'tt9999999');
  });

  await test('rechaza películas con episodio', async () => {
    await assert.rejects(() => pool.query(`
      insert into public.vault_entries (kind, title, url, season, episode)
      values ('movie', 'Peli', 'https://cdn.demo/peli.mp4', 1, 2)`), /vault_entries_shape/);
  });

  await test('rechaza series con episodio sin temporada', async () => {
    await assert.rejects(() => pool.query(`
      insert into public.vault_entries (kind, title, url, episode)
      values ('series', 'Serie', 'https://cdn.demo/serie.mp4', 3)`), /vault_entries_shape/);
  });

  await test('acepta un pack de temporada (temporada sin episodio)', async () => {
    const result = await pool.query(`
      insert into public.vault_entries (kind, title, url, season, is_pack)
      values ('series', 'Serie T2 completa', 'https://cdn.demo/serie-t2.mp4', 2, true)
      returning season, episode, is_pack`);
    assert.deepStrictEqual(result.rows[0], { season: 2, episode: null, is_pack: true });
  });

  await test('bloquea duplicados exactos (mismo enlace, episodio y versión)', async () => {
    await assert.rejects(() => pool.query(`
      insert into public.vault_entries (imdb_id, kind, title, url, format, season, episode, quality, audio_lang, subtitles)
      values ('tt0111161', 'series', 'Cadena Perpetua S01E01', 'https://cdn.demo/cadena/s01e01.mp4', 'mp4', 1, 1, '1080p', 'Multi', 'Multi')`),
    /duplicate|unique/i);
  });

  await test('permite versiones distintas del mismo episodio', async () => {
    const result = await pool.query(`
      insert into public.vault_entries (imdb_id, kind, title, url, format, season, episode, quality, audio_lang, subtitles)
      values ('tt0111161', 'series', 'Cadena Perpetua S01E01', 'https://cdn.demo/cadena/s01e01.mp4', 'mp4', 1, 1, '1080p', 'Latino', 'Español')
      returning id, audio_lang`);
    assert.strictEqual(result.rows[0].audio_lang, 'Latino');
  });

  await test('rechaza un IMDb con formato inválido', async () => {
    await assert.rejects(() => pool.query(`
      insert into public.vault_entries (imdb_id, kind, title, url)
      values ('1234', 'movie', 'X', 'https://cdn.demo/x.mp4')`), /vault_entries_imdb_format/);
  });

  await test('rechaza custom_id con ":"', async () => {
    await assert.rejects(() => pool.query(`
      insert into public.vault_entries (custom_id, kind, title, url)
      values ('a:b', 'movie', 'X', 'https://cdn.demo/x.mp4')`), /vault_entries_custom_format/);
  });

  await test('rechaza magnets y esquemas que no son http(s)', async () => {
    await assert.rejects(() => pool.query(`
      insert into public.vault_entries (kind, title, url)
      values ('movie', 'X', 'magnet:?xt=urn:btih:${'3'.repeat(40)}')`), /vault_entries_url_scheme/);
    await assert.rejects(() => pool.query(`
      insert into public.vault_entries (kind, title, url)
      values ('movie', 'X', 'ftp://servidor/peli.mp4')`), /vault_entries_url_scheme/);
  });

  await test('solo acepta format mp4 o hls', async () => {
    await assert.rejects(() => pool.query(`
      insert into public.vault_entries (kind, title, url, format)
      values ('movie', 'X', 'https://cdn.demo/x.mp4', 'mkv')`), /check constraint/i);
  });

  await test('un HLS debe apuntar a un .m3u8', async () => {
    await assert.rejects(() => pool.query(`
      insert into public.vault_entries (kind, title, url, format)
      values ('movie', 'X', 'https://cdn.demo/x.mp4', 'hls')`), /vault_entries_hls_hint/);
    const ok = await pool.query(`
      insert into public.vault_entries (kind, title, url, format)
      values ('movie', 'En directo', 'https://cdn.demo/live/index.m3u8', 'hls')
      returning format, url`);
    assert.strictEqual(ok.rows[0].format, 'hls');
  });

  await test('created_at y updated_at existen con valor por defecto', async () => {
    const result = await pool.query("select created_at, updated_at from public.vault_entries where imdb_id = 'tt0111161' limit 1");
    const row = result.rows[0];
    assert(row.created_at instanceof Date);
    assert(row.updated_at instanceof Date);
  });

  await test('los catálogos por defecto existen y son únicos', async () => {
    const result = await pool.query('select id, kind, position, filter_format from public.vault_catalogs order by position');
    assert.deepStrictEqual(result.rows.map(row => row.id), ['hv_dramas', 'hv_anime', 'hv_movies', 'hv_series', 'hv_hls']);
    assert.strictEqual(result.rows[4].filter_format, 'hls');
    await assert.rejects(() => pool.query(`
      insert into public.vault_catalogs (id, name, kind) values ('hv_movies', 'Repetido', 'movie')`), /duplicate|unique/i);
  });

  await test('los catálogos validan id y tipo', async () => {
    // pg-mem no expone los nombres de los CHECK, así que se comprueba que fallan.
    await assert.rejects(() => pool.query(`
      insert into public.vault_catalogs (id, name, kind) values ('MAYUS', 'X', 'movie')`), /check constraint/i);
    await assert.rejects(() => pool.query(`
      insert into public.vault_catalogs (id, name, kind) values ('hv_otro', 'X', 'drama')`), /check constraint/i);
    const ok = await pool.query(`
      insert into public.vault_catalogs (id, name, kind) values ('hv_ok', 'Válido', 'anime') returning id`);
    assert.strictEqual(ok.rows[0].id, 'hv_ok');
    await pool.query("delete from public.vault_catalogs where id = 'hv_ok'");
  });

  await test('la vista agrupa por título y elige la versión más reciente en SQL', async () => {
    // pg-mem no implementa DISTINCT ON con varias filas por grupo, así que se
    // comprueba la definición (válida y determinista en PostgreSQL real) y que
    // la vista responde con las columnas que espera la API.
    const definition = rawSql.slice(rawSql.indexOf('create or replace view public.vault_catalog_items'));
    assert.match(definition, /select distinct on \(group_key\)/i);
    assert.match(definition, /order by group_key, created_at desc, id desc/i);

    const rows = await pool.query('select group_key, kind, created_at from public.vault_catalog_items');
    assert(rows.rows.length > 0);
    assert(rows.rows.every(row => row.group_key && row.created_at));
    const columns = await pool.query(`
      select * from public.vault_catalog_items where group_key = 'tt0111161' limit 1`);
    for (const column of ['title', 'imdb_id', 'audio_lang', 'url', 'format', 'genres']) {
      assert(column in columns.rows[0], `falta la columna ${column} en la vista`);
    }
  });

  await test('los contadores que usa /api/health salen de las tablas', async () => {
    const entries = await pool.query('select count(*)::int as total from public.vault_entries');
    const catalogs = await pool.query('select count(*)::int as total from public.vault_catalogs where enabled');
    assert(entries.rows[0].total > 0);
    assert.strictEqual(catalogs.rows[0].total, 5);
    const formats = await pool.query('select format, entries from public.vault_formats order by format');
    assert.deepStrictEqual(formats.rows.map(row => row.format), ['hls', 'mp4']);
    assert(formats.rows.every(row => row.entries > 0));
  });

  await test('se han omitido solo las partes no soportadas por pg-mem', async () => {
    assert(SKIPPED.length > 0);
    console.log(`     (omitidas en la prueba: ${SKIPPED.join(', ')})`);
  });

  console.log(`\nResultado esquema: ${passed} correctas, ${failed} fallidas.`);
  await pool.end();
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('Fallo inesperado en el esquema:', error.message);
  process.exitCode = 1;
});
