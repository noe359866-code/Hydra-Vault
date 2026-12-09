/**
 * GET /api/admin/stats → contadores para la cabecera del panel y estado de la base.
 */
const config = require('../../src/config');
const db = require('../../src/db');
const { requireAdmin } = require('../../src/http/adminAuth');

const guard = requireAdmin(config);

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-secret');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, OPTIONS');
    return res.status(405).json({ success: false, error: 'Método no permitido.' });
  }
  if (!guard(req, res)) return undefined;

  try {
    const stats = await db.stats();
    return res.json({ success: true, data: { ...stats, mode: db.mode } });
  } catch (error) {
    console.error('admin/stats:', error.message);
    return res.status(500).json({ success: false, error: 'No se pudieron leer las estadísticas.' });
  }
};
