/**
 * /api/admin/entry?id=123
 *
 *   GET    → detalle de un registro.
 *   PATCH  → actualización parcial (se revalidan temporada/episodio e IDs).
 *   DELETE → borra ese registro.
 */

const config = require('../../src/config');
const db = require('../../src/db');
const { requireAdmin } = require('../../src/http/adminAuth');
const { validateEntryInput, validateCatalogInput, HttpError } = require('../../src/http/validation');

const guard = requireAdmin(config);

function entryId(req) {
  const id = parseInt((req.query && req.query.id) || (req.body && req.body.id), 10);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Falta un id válido (?id=123).');
  return id;
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-secret');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!guard(req, res)) return undefined;

  try {
    const id = entryId(req);

    if (req.method === 'GET') {
      const row = await db.getEntry(id);
      if (!row) return res.status(404).json({ success: false, error: 'Ese registro no existe.' });
      return res.json({ success: true, data: row });
    }

    if (req.method === 'PATCH') {
      const body = { ...(req.body || {}) };
      delete body.id;
      // Se valida el objeto completo contra el registro actual para no dejar
      // combinaciones incoherentes (p. ej. película con episodio).
      const current = await db.getEntry(id);
      if (!current) return res.status(404).json({ success: false, error: 'Ese registro no existe.' });
      const validated = validateEntryInput({ ...current, ...body }, { requireType: false });
      const row = await db.updateEntry(id, validated);
      if (!row) return res.status(404).json({ success: false, error: 'Ese registro no existe.' });
      return res.json({ success: true, message: 'Registro actualizado.', data: row });
    }

    if (req.method === 'DELETE') {
      const deleted = await db.deleteEntries([id]);
      if (!deleted.length) return res.status(404).json({ success: false, error: 'Ese registro no existe.' });
      return res.json({ success: true, message: 'Registro eliminado.', ids: deleted.map(row => row.id) });
    }

    res.setHeader('Allow', 'GET, PATCH, DELETE, OPTIONS');
    return res.status(405).json({ success: false, error: 'Método no permitido.' });
  } catch (error) {
    const status = error.statusCode || error.status || 500;
    if (status >= 500) console.error('admin/entry:', error.message);
    return res.status(status).json({
      success: false,
      error: status >= 500 ? 'No se pudo completar la operación en la base de datos.' : error.message
    });
  }
};
