/**
 * /api/admin/catalogs
 *
 *   GET    → lista todos los catálogos (activos e inactivos).
 *   POST   → crea un catálogo nuevo { id, name, kind, ... }.
 *   PATCH  ?id=xxx → actualiza (activar/desactivar, renombrar, filtros…).
 *   DELETE ?id=xxx → elimina el catálogo (no borra las entradas).
 */

const config = require('../../src/config');
const db = require('../../src/db');
const { requireAdmin } = require('../../src/http/adminAuth');
const { validateCatalogInput, HttpError } = require('../../src/http/validation');

const guard = requireAdmin(config);

function catalogId(req) {
  const id = String((req.query && req.query.id) || (req.body && req.body.id) || '').trim();
  if (!/^[a-z0-9_]{3,40}$/.test(id)) throw new HttpError(400, 'Falta un id de catálogo válido.');
  return id;
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-secret');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!guard(req, res)) return undefined;

  try {
    if (req.method === 'GET') {
      const items = await db.listCatalogs({});
      return res.json({ success: true, data: { items } });
    }

    if (req.method === 'POST') {
      const input = validateCatalogInput(req.body, { partial: false });
      const existing = await db.getCatalog(input.id);
      if (existing) throw new HttpError(409, `Ya existe un catálogo con id "${input.id}".`);
      const row = await db.createCatalog(input);
      return res.status(201).json({ success: true, message: 'Catálogo creado.', data: row });
    }

    if (req.method === 'PATCH') {
      const id = catalogId(req);
      const body = { ...(req.body || {}) };
      delete body.id;
      const values = validateCatalogInput(body, { partial: true });
      if (!Object.keys(values).length) throw new HttpError(400, 'No hay cambios que aplicar.');
      const row = await db.updateCatalog(id, values);
      if (!row) return res.status(404).json({ success: false, error: 'Ese catálogo no existe.' });
      return res.json({ success: true, message: 'Catálogo actualizado.', data: row });
    }

    if (req.method === 'DELETE') {
      const id = catalogId(req);
      const removed = await db.deleteCatalog(id);
      if (!removed) return res.status(404).json({ success: false, error: 'Ese catálogo no existe.' });
      return res.json({ success: true, message: 'Catálogo eliminado.' });
    }

    res.setHeader('Allow', 'GET, POST, PATCH, DELETE, OPTIONS');
    return res.status(405).json({ success: false, error: 'Método no permitido.' });
  } catch (error) {
    const status = error.statusCode || error.status || 500;
    if (status >= 500) console.error('admin/catalogs:', error.message);
    return res.status(status).json({
      success: false,
      error: status >= 500 ? 'No se pudo completar la operación en la base de datos.' : error.message
    });
  }
};
