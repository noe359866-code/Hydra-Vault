#!/usr/bin/env node
/**
 * Migración: tabla antigua `hydra_vault` (Layerbase/Postgres) → Supabase (vault_entries).
 *
 * Uso:
 *   LAYERBASE_DATABASE_URL=postgres://... \
 *   SUPABASE_URL=https://xxx.supabase.co \
 *   SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migrate-layerbase.js [--dry-run] [--limit=500]
 *
 * Requisitos: haber ejecutado supabase/schema.sql y tener instalado `pg`
 * (npm install). El script es idempotente: los duplicados exactos (mismo enlace,
 * episodio, calidad, audio y subtítulos) se saltan.
 */
const { Client } = require('pg');

process.env.NODE_ENV = process.env.NODE_ENV || 'production';

const DRY_RUN = process.argv.includes('--dry-run');
const LIMIT = Number((process.argv.find(arg => arg.startsWith('--limit=')) || '').split('=')[1]) || 0;

const OLD_COLUMNS = {
  imdb_id: 'imdb_id',
  tmdb_id: 'tmdb_id',
  kitsu_id: 'kitsu_id',
  anilist_id: 'anilist_id',
  custom_id: 'custom_id',
  type: 'kind',
  title: 'title',
  magnet: 'magnet',
  quality: 'quality',
  audio_lang: 'audio_lang',
  subtitles: 'subtitles',
  size: 'size',
  seeders: 'seeders',
  season: 'season',
  episode: 'episode',
  episode_title: 'episode_title',
  source_platform: 'platform',
  created_at: 'created_at'
};

function mapRow(row) {
  const kind = String(row.type || 'movie').toLowerCase();
  const entry = { kind, source: 'layerbase' };
  for (const [oldKey, newKey] of Object.entries(OLD_COLUMNS)) {
    const value = row[oldKey];
    entry[newKey] = value === undefined ? null : value;
  }
  entry.kind = kind;
  entry.platform = row.source_platform || 'Torrent';
  entry.seeders = Number.isFinite(Number(row.seeders)) ? Number(row.seeders) : 0;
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
    const total = countResult.rows[0].total;
    console.log(`Filas en hydra_vault: ${total}`);

    const limitSql = LIMIT > 0 ? ` LIMIT ${LIMIT}` : '';
    const { rows } = await client.query(`SELECT * FROM hydra_vault ORDER BY id ASC${limitSql}`);

    let imported = 0;
    let skipped = 0;
    let failed = 0;

    for (const row of rows) {
      const entry = mapRow(row);
      if (!entry.title || !entry.magnet) {
        skipped++;
        continue;
      }
      if (DRY_RUN) {
        console.log(`  → ${entry.kind} · ${entry.title}`);
        continue;
      }
      try {
        await db.createEntry(entry);
        imported++;
        if (imported % 25 === 0) console.log(`  … ${imported} importadas`);
      } catch (error) {
        if (error.statusCode === 409) {
          skipped++;
        } else {
          failed++;
          console.warn(`  ✗ ${entry.title}: ${error.message}`);
        }
      }
    }

    console.log('\nResumen');
    console.log(`  importadas: ${DRY_RUN ? rows.length : imported}`);
    console.log(`  omitidas:   ${skipped}`);
    console.log(`  fallidas:   ${failed}`);
    if (DRY_RUN) console.log('  (simulación: no se escribió nada)');
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('✗ Migración interrumpida:', error.message);
  process.exit(1);
});
