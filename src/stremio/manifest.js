/**
 * Manifiesto de Stremio. Los catálogos se leen de la tabla vault_catalogs:
 * añadir o desactivar un catálogo en /admin cambia el manifiesto al instante.
 */

const config = require('../config');
const db = require('../db');

const TYPES = ['movie', 'series', 'anime'];
const ID_PREFIXES = ['tt', 'kitsu', 'anilist', 'tmdb', 'hv'];

const FALLBACK_CATALOGS = [
  { id: 'hv_dramas', name: 'Hydra · Dramas asiáticos', kind: 'series', genre_options: ['Viki', 'iQiyi'] },
  { id: 'hv_anime', name: 'Hydra · Anime', kind: 'anime', genre_options: [] },
  { id: 'hv_movies', name: 'Hydra · Películas', kind: 'movie', genre_options: [] },
  { id: 'hv_series', name: 'Hydra · Series', kind: 'series', genre_options: [] }
];

function catalogExtra(catalog) {
  const extra = [{ name: 'search', isRequired: false }, { name: 'skip', isRequired: false }];
  const options = (catalog.genre_options || []).filter(Boolean);
  if (options.length) {
    extra.unshift({ name: 'genre', isRequired: false, options: ['All', ...options] });
  }
  return extra;
}

function toManifestCatalog(catalog) {
  return {
    id: catalog.id,
    type: catalog.kind === 'series' ? 'series' : catalog.kind,
    name: catalog.name,
    extra: catalogExtra(catalog)
  };
}

async function getManifest(baseUrl = '') {
  const logo = baseUrl ? `${baseUrl}${config.addon.logo}` : config.addon.logo;

  let catalogs = [];
  try {
    const rows = await db.listCatalogs({ enabledOnly: true });
    catalogs = rows.map(toManifestCatalog);
  } catch (error) {
    console.warn('Manifiesto sin catálogos de la base:', error.message);
  }
  if (!catalogs.length) catalogs = FALLBACK_CATALOGS.map(toManifestCatalog);

  return {
    id: config.addon.id,
    version: config.addon.version,
    name: config.addon.name,
    description: config.addon.description,
    logo,
    background: baseUrl ? `${baseUrl}/background.svg` : '/background.svg',
    types: TYPES,
    idPrefixes: ID_PREFIXES,
    resources: [
      { name: 'catalog', types: TYPES, idPrefixes: ID_PREFIXES },
      { name: 'meta', types: TYPES, idPrefixes: ID_PREFIXES },
      { name: 'stream', types: TYPES, idPrefixes: ID_PREFIXES }
    ],
    catalogs,
    behaviorHints: {
      configurable: false,
      configurationRequired: false,
      adult: false
    }
  };
}

module.exports = { getManifest, toManifestCatalog, catalogExtra, TYPES, ID_PREFIXES };
