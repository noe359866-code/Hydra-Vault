/**
 * GET /api/health → estado público del addon (sin secretos).
 * Comprueba la conexión con Supabase y devuelve el modo de datos.
 */
const config = require('../src/config');
const db = require('../src/db');

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, OPTIONS');
    return res.status(405).json({ success: false, error: 'Método no permitido.' });
  }

  const payload = {
    ok: true,
    addon: { id: config.addon.id, version: config.addon.version, name: config.addon.name },
    database: { mode: db.mode, canWrite: db.canWrite },
    formats: ['mp4', 'hls'],
    adminSecretConfigured: Boolean(config.adminSecret),
    now: new Date().toISOString()
  };

  try {
    const health = await db.health();
    payload.database = { ...payload.database, ...health };
  } catch (error) {
    payload.ok = false;
    payload.database.error = error.message;
  }

  // Títulos agrupados: en memoria se calculan aquí; en Supabase el esquema los
  // cuenta con una RPC si está disponible.
  if (db.mode === 'memory') {
    try {
      const stats = await db.stats();
      payload.database.titles = stats.titles;
      payload.database.entries = stats.entries ?? payload.database.entries;
    } catch (_) { /* opcional */ }
  }

  return res.status(payload.ok ? 200 : 503).json(payload);
};
