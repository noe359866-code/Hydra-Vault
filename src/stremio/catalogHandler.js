/**
 * GET /catalog/:type/:id.json y /catalog/:type/:id/:extra.json
 *
 * Cada elemento del catálogo es un TÍTULO (no una versión): Stremio agrupa así
 * todos los episodios y versiones bajo una sola ficha.
 */

const db = require('../db');
const { cleanShowName, posterFor, backgroundFor, stremioType } = require('../lib/presentation');

const CACHE = 'public, max-age=60, s-maxage=120, stale-while-revalidate=600';

/** Lee genre/search/skip tanto de la query como del segmento `extra`. */
function parseExtra(req) {
  const params = new URLSearchParams();
  if (req.params.extra) {
    const raw = req.params.extra.replace(/\.json$/, '');
    for (const pair of raw.split('&')) {
      const [key, value] = pair.split('=');
      if (key) params.set(decodeURIComponent(key), decodeURIComponent(value || ''));
    }
  }
  for (const [key, value] of Object.entries(req.query || {})) {
    if (typeof value === 'string' && !params.has(key)) params.set(key, value);
  }
  return {
    genre: params.get('genre') || null,
    search: params.get('search') || null,
    skip: Math.max(parseInt(params.get('skip') || '0', 10) || 0, 0)
  };
}

function genreList(row) {
  const values = [
    row.platform,
    row.format === 'hls' ? 'HLS' : 'MP4',
    row.audio_lang,
    row.quality,
    ...(row.genres || [])
  ].filter(Boolean);
  return [...new Set(values)].slice(0, 7);
}

function toMeta(row) {
  const title = cleanShowName(row.title, row.kind);
  const parts = [
    row.platform ? `Plataforma: ${row.platform}` : null,
    row.format ? `Formato: ${row.format === 'hls' ? 'HLS (.m3u8)' : 'MP4'}` : null,
    row.year ? `Año: ${row.year}` : null,
    row.quality ? `Calidad: ${row.quality}` : null,
    row.audio_lang ? `Audio: ${row.audio_lang}` : null,
    row.subtitles ? `Subtítulos: ${row.subtitles}` : null
  ].filter(Boolean);

  return {
    id: row.group_key,
    type: stremioType(row.kind),
    name: title,
    poster: posterFor(row, title),
    posterShape: 'poster',
    background: backgroundFor(row, title),
    genres: genreList(row),
    description: row.description || parts.join(' · '),
    releaseInfo: row.year ? String(row.year) : undefined
  };
}

/** GET /catalog/:type/:id/:extra */
async function handleCatalogRequest(req, res) {
  res.setHeader('Cache-Control', CACHE);
  const catalogId = String(req.params.id || '').replace(/\.json$/, '');
  const { genre, search, skip } = parseExtra(req);

  try {
    const catalog = await db.getCatalog(catalogId);
    if (!catalog || catalog.enabled === false) {
      return res.json({ metas: [] });
    }

    const { rows } = await db.listCatalogItems({
      catalog,
      genre,
      search: search && search.trim() ? search.trim() : null,
      skip,
      limit: 40
    });

    // El ID publicado es el group_key real de la base (tt…, kitsu:…, tmdb:…, hv:…),
    // y /meta responde a ese mismo ID.
    return res.json({ metas: rows.map(toMeta) });
  } catch (error) {
    console.error('Catálogo:', error.message);
    return res.json({ metas: [] });
  }
}

module.exports = { handleCatalogRequest, parseExtra, toMeta };
