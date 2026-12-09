/**
 * Capa de datos de Hydra Vault 2.
 *
 * Dos implementaciones con la misma API:
 *   - supabase.js → PostgREST (producción)
 *   - memory.js   → datos en memoria (desarrollo sin variables de entorno / pruebas)
 *
 * index.js elige una y expone los métodos de forma explícita (delegación).
 */

const config = require('../config');
const supabaseRepo = require('./supabase');
const memoryRepo = require('./memory');

const repo = config.databaseMode === 'memory' ? memoryRepo() : supabaseRepo();

function delegate(name) {
  return (...args) => repo[name](...args);
}

module.exports = {
  mode: config.databaseMode,
  canWrite: config.canWrite,
  health: delegate('health'),
  // Catálogos
  listCatalogs: delegate('listCatalogs'),
  getCatalog: delegate('getCatalog'),
  createCatalog: delegate('createCatalog'),
  updateCatalog: delegate('updateCatalog'),
  deleteCatalog: delegate('deleteCatalog'),
  // Entradas
  listCatalogItems: delegate('listCatalogItems'),
  listEntries: delegate('listEntries'),
  getEntry: delegate('getEntry'),
  findEntriesForId: delegate('findEntriesForId'),
  listEpisodesForGroup: delegate('listEpisodesForGroup'),
  createEntry: delegate('createEntry'),
  updateEntry: delegate('updateEntry'),
  deleteEntries: delegate('deleteEntries'),
  stats: delegate('stats')
};
