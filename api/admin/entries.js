/**
 * /api/admin/entries
 *
 *   GET    /api/admin/entries?search=&kind=&page=&limit=
 *          Lista paginada de registros.
 *   POST   /api/admin/entries
 *          Crea una versión (magnet/URL) nueva.
 *   DELETE /api/admin/entries?ids=1,2,3  (o body { ids: [...] })
 *          Elimina uno o varios registros.
 *
 * Todas las llamadas requieren la cabecera x-admin-secret.
 */

const config = require('../../src/config');
const db = require('../../src/db');
const { requireAdmin } = require('../../src/http/adminAuth');
const { validateEntryInput, HttpError } = require('../../src/http/validation');

const guard = requireAdmin(config);

function pageParams(query) {
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 20, 1), 100);
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  return { page, limit, skip: (page - 1) * limit };
}

function parseIds(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(',');
  const ids = [...new Set(list
    .map(item => (typeof item === 'number' ? item : parseInt(String(item).trim(), 10)))
    .filter(id => Number.isInteger(id) && id > 0)
    .slice(0, 200))];
  return ids;
}

async function list(req, res) {
  const { page, limit, skip } = pageParams(req.query || {});
  const kind = String(req.query.kind || '').trim().toLowerCase();
  const search = String(req.query.search || '').slice(0, 200);
  const { rows, total } = await db.listEntries({ search, kind: kind || null, skip, limit });

  res.status(200).json({
    success: true,
    data: {
      items: rows,
      total,
      page,
      limit,
      pages: Math.max(Math.ceil(total / limit), 1)
    }
  });
}

async function create(req, res) {
  const input = validateEntryInput(req.body, { requireType: true });
  const row = await db.createEntry(input);
  res.status(201).json({ success: true, message: 'Contenido guardado.', data: row });
}

async function remove(req, res) {
  const ids = parseIds((req.body && req.body.ids) || (req.query && req.query.ids));
  if (!ids.length) throw new HttpError(400, 'Indica al menos un id válido para eliminar.');

  const deleted = await db.deleteEntries(ids);
  res.status(200).json({
    success: true,
    deleted: deleted.length,
    requested: ids.length,
    ids: deleted.map(row => row.id),
    message: deleted.length === 1 ? '1 registro eliminado.' : `${deleted.length} registros eliminados.`
  });
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-secret');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!guard(req, res)) return undefined;

  try {
    if (req.method === 'GET') return await list(req, res);
    if (req.method === 'POST') return await create(req, res);
    if (req.method === 'DELETE') return await remove(req, res);

    res.setHeader('Allow', 'GET, POST, DELETE, OPTIONS');
    return res.status(405).json({ success: false, error: 'Método no permitido.' });
  } catch (error) {
    const status = error.statusCode || error.status || 500;
    if (status >= 500) console.error('admin/entries:', error.message);
    return res.status(status).json({
      success: false,
      error: status >= 500 ? 'No se pudo completar la operación en la base de datos.' : error.message
    });
  }
};
