#!/usr/bin/env node
/**
 * Comprobación rápida de configuración: variables de entorno + conexión Supabase.
 *   node scripts/check-config.js
 */
require('dotenv').config();

const config = require('../src/config');
const db = require('../src/db');

const checks = [];

function check(label, ok, detail = '', soft = false) {
  checks.push({ label, ok: ok || soft, detail });
  const icon = ok ? '✅' : (soft ? '⚠️ ' : '❌');
  console.log(`${icon} ${label}${detail ? ` — ${detail}` : ''}`);
}

async function main() {
  console.log('\nHydra Vault 3 (MP4 + HLS) · comprobación de configuración\n');

  if (db.mode === 'memory') {
    check('SUPABASE_URL', Boolean(config.supabaseUrl), config.supabaseUrl || 'sin definir (modo memoria)', true);
    check('SUPABASE_SERVICE_ROLE_KEY (escritura)', Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
      process.env.SUPABASE_SERVICE_ROLE_KEY ? 'configurada' : 'sin definir (modo memoria)', true);
  } else {
    check('SUPABASE_URL', Boolean(config.supabaseUrl), config.supabaseUrl || 'sin definir');
    check('SUPABASE_SERVICE_ROLE_KEY (escritura)', config.canWrite,
      config.canWrite ? 'configurada' : 'solo lectura: falta la service_role key');
  }
  check('ADMIN_SECRET', Boolean(config.adminSecret),
    config.adminSecret
      ? (config.hasCustomSecret ? 'configurado' : 'valor de desarrollo (no usar en producción)')
      : 'NO CONFIGURADO');
  check('Modo de datos', true, db.mode);

  if (db.mode === 'memory') {
    console.log('\n⚠️  Modo memoria: el addon funciona con datos demo y no persiste nada.');
    console.log('   Define SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY y ejecuta supabase/schema.sql.');
    report();
    return;
  }

  try {
    const health = await db.health();
    check('Esquema vault_entries / vault_catalogs', true,
      `${health.entries} entradas, ${health.catalogs} catálogos (esquema v${health.schemaVersion})`);
  } catch (error) {
    check('Esquema vault_entries / vault_catalogs', false, error.message);
    console.log('\n💡 Ejecuta supabase/schema.sql en el SQL Editor de tu proyecto de Supabase.');
  }

  try {
    const catalogs = await db.listCatalogs({ enabledOnly: true });
    check('Catálogos activos', catalogs.length > 0, catalogs.map(catalog => catalog.id).join(', ') || 'ninguno');
  } catch (error) {
    check('Catálogos activos', false, error.message);
  }

  report();
}

function report() {
  const failures = checks.filter(item => !item.ok).length;
  console.log(`\n${failures === 0 ? '✅ Todo listo.' : `⚠️  ${failures} comprobación(es) con problemas.`}\n`);
  if (failures > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('Fallo inesperado:', error.message);
  process.exitCode = 1;
});
