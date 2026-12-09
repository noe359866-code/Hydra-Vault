#!/usr/bin/env node
/**
 * Migración: tabla antigua `hydra_vault` (Layerbase/Postgres) → Supabase (vault_entries).
 *
 * El addon solo acepta MP4 y HLS, así que de la tabla antigua solo se importan
 * las filas cuyo enlace sea una URL http(s) de vídeo:
 *   - .mp4  → format 'mp4'
 *   - .m3u8 → format 'hls'
 * El resto (magnets, torrents, enlaces web) se omite y se informa.
 *
 * Uso:
 *   LAYERBASE_DATABASE_URL=postgres://... \
 *   SUPABASE_URL=https://xxx.supabase.co \
 *   SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migrate-layerbase.js [--dry-run] [--limit=500]
 *
 * Requisitos: haber ejecutado supabase/schema.sql y tener instalado `pg`.
 */
const { Client } = require('pg');

process.env.NODE_ENV = process.env.NODE_ENV || 'production';

const { parseLink } = require('../src/lib/links');

const DRY_RUN = process.argv.includes('--dry-run');
const LIMIT = Number((process.argv.find(arg => arg.startsWith('--limit=')) || '').split('=')[1]) || 0;

/** Convierte una fila antigua en entrada nueva, o null si el enlace no es MP4/HLS. */
function mapRow(row) {
  const link = parseLink(row.magnet);
  if (!link.valid) return null;

  const kind = String(row.type || 'movie').toLowerCase();
  const entry = {
    imdb_id: row.imdb_id || null,
    tmdb_id: row.tmdb_id || null,
    kitsu_id: row.kitsu_id || null,
    anilist_id: row.anilist_id || null,
    custom_id: row.custom_id || null,
    kind,
    title: row.title,
    url: link.url,
    format: link.format,
    quality: row.quality || '1080p',
    audio_lang: row.audio_lang || 'Multi',
    subtitles: row.subtitles || 'Multi',
    size: row.size || 'N/D',
    platform: row.source_platform || 'Hydra',
    season: row.season ?? null,
    episode: row.episode ?? null,
    episode_title: row.episode_title || null,
    genres: [],
    source: 'layerbase'
  };
  entry.is_pack = entry.episode === null && entry.season !== null && kind !== 'movie';
  if (kind === 'movie') {
    entry.season = null;
    entry.episode = null;
    entry.is_pack = false;
  }
  return entry;
}

async function main() {
  if (!process.env.LAYERBASE_DATABASE_URL) {
    console.error('✗ Falta LAYERBASE_DATABASE_URL.');
    process.exit(1);
  }
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.error('✗ Faltan SUPABASE_URL y/o SUPABASE_SERVICE_ROLE_KEY.');
    process.exit(1);
  }

  const db = require('../src/db');
  if (db.mode !== 'read-write') {
    console.error('✗ La capa de datos no está en modo escritura. Revisa las variables de Supabase.');
    process.exit(1);
  }

  const client = new Client({
    connectionString: process.env.LAYERBASE_DATABASE_URL,
    ssl: /localhost|127\.0\.0\.1/.test(process.env.LAYERBASE_DATABASE_URL) ? false : { rejectUnauthorized: false }
  });

  console.log(`Conectando a Layerbase…${DRY_RUN ? ' (simulación)' : ''}`);
  await client.connect();

  try {
    const countResult = await client.query('SELECT COUNT(*)::int AS total FROM hydra_vault');
    console.log(`Filas en hydra_vault: ${countResult.rows[0].total}`);

    const limitSql = LIMIT > 0 ? ` LIMIT ${LIMIT}` : '';
    const { rows } = await client.query(`SELECT * FROM hydra_vault ORDER BY id ASC${limitSql}`);

    let imported = 0;
    let skipped = 0;
    let duplicates = 0;
    let failed = 0;
    let torrents = 0;

    for (const row of rows) {
      const entry = mapRow(row);
      if (!entry) {
        torrents++;
        continue;
      }
      if (!entry.title) {
        skipped++;
        continue;
      }
      if (DRY_RUN) {
        console.log(`  → [${entry.format}] ${entry.kind} · ${entry.title}`);
        continue;
      }
      try {
        await db.createEntry(entry);
        imported++;
        if (imported % 25 === 0) console.log(`  … ${imported} importadas`);
      } catch (error) {
        if (error.statusCode === 409) duplicates++;
        else {
          failed++;
          console.warn(`  ✗ ${entry.title}: ${error.message}`);
        }
      }
    }

    console.log('\nResumen');
    console.log(`  importadas:            ${DRY_RUN ? rows.length - torrents - skipped : imported}`);
    console.log(`  duplicadas (omitidas): ${duplicates}`);
    console.log(`  sin título (omitidas): ${skipped}`);
    console.log(`  no MP4/HLS (omitidas): ${torrents}`);
    console.log(`  fallidas:              ${failed}`);
    if (DRY_RUN) console.log('  (simulación: no se escribió nada)');
    if (torrents > 0) {
      console.log('\nℹ️  Los magnets y enlaces que no son .mp4/.m3u8 no se importan:');
      console.log('   el nuevo esquema solo publica enlaces de vídeo MP4 y HLS.');
    }
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('✗ Migración interrumpida:', error.message);
  process.exit(1);
});
