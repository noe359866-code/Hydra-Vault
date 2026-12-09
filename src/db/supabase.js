/**
 * Implementación sobre Supabase (PostgREST) de la capa de datos.
 *
 * Requiere haber ejecutado supabase/schema.sql en el proyecto.
 * La SERVICE ROLE KEY se usa solo en el servidor (nunca en el navegador).
 */

const config = require('../config');
const { RestClient, RestError } = require('../lib/rest');
const { parseStremioId } = require('../lib/ids');
const { detectFormat } = require('../lib/links');
const { filterRowsForEpisode, normalizeEpisodeFields } = require('../lib/episodes');

const ENTRY_COLUMNS = [
  'id', 'group_key', 'imdb_id', 'tmdb_id', 'kitsu_id', 'anilist_id', 'custom_id',
  'kind', 'title', 'original_title', 'year', 'season', 'episode', 'episode_title', 'is_pack',
  'platform', 'poster_url', 'background_url', 'description', 'genres',
  'url', 'format', 'quality', 'audio_lang', 'subtitles', 'size',
  'source', 'notes', 'created_at', 'updated_at'
].join(',');

const DEMO_UNSAFE_MESSAGE = 'La base de datos no está inicializada. Ejecuta supabase/schema.sql en tu proyecto de Supabase.';

/** Formato final: lo que diga la URL manda; si no, el formato declarado; por defecto mp4. */
function resolveFormat(url, declared) {
  const detected = detectFormat(url);
  if (detected) return detected;
  return declared === 'hls' ? 'hls' : 'mp4';
}

/** Valor para PostgREST entre comillas dobles: válido dentro de or=(...) y cs.{...}. */
function quoteValue(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Patrón ilike seguro: solo se escapan comas, paréntesis y comillas, que rompen or=(...). */
function ilikePattern(value) {
  return quoteValue(`*${String(value).trim().replace(/[%*]/g, '')}*`);
}

function mapError(error) {
  if (!(error instanceof RestError)) return error;
  const message = `${error.message} ${error.details || ''}`.toLowerCase();

  if (error.code === '23505' || error.status === 409) {
    const duplicate = new Error('Ya existe una versión idéntica (mismo enlace, episodio, calidad, audio y subtítulos). Cambia la calidad, el audio o los subtítulos para guardarla como otra versión.');
    duplicate.statusCode = 409;
    duplicate.code = error.code;
    return duplicate;
  }
  if (error.code === '23514') {
    const invalid = new Error(`Los datos no cumplen las reglas de la base (${error.details || 'restricción'}). Revisa temporada, episodio, año e IDs.`);
    invalid.statusCode = 400;
    return invalid;
  }
  if (error.status === 404 || error.code === '42P01' || /does not exist|schema cache/.test(message)) {
    const missing = new Error(DEMO_UNSAFE_MESSAGE);
    missing.statusCode = 503;
    return missing;
  }
  if (error.status === 401 || error.status === 403) {
    const forbidden = new Error('Supabase rechazó la clave. Revisa SUPABASE_SERVICE_ROLE_KEY y las políticas RLS.');
    forbidden.statusCode = 502;
    return forbidden;
  }
  return error;
}

async function run(promise) {
  try {
    return await promise;
  } catch (error) {
    throw mapError(error);
  }
}

class SupabaseRepo {
  constructor() {
    this.rest = new RestClient({
      url: config.supabaseUrl,
      key: config.supabaseKey,
      timeoutMs: config.dbTimeoutMs
    });
  }

  // -------------------------------------------------------------------------
  // Salud
  // -------------------------------------------------------------------------
  async health() {
    const result = await run(this.rest.rpc('vault_health'));
    const data = result.data || {};
    return {
      mode: config.canWrite ? 'supabase' : 'supabase (solo lectura)',
      schemaVersion: data.schema_version || null,
      entries: data.entries ?? null,
      catalogs: data.catalogs ?? null
    };
  }

  // -------------------------------------------------------------------------
  // Catálogos
  // -------------------------------------------------------------------------
  async listCatalogs({ enabledOnly = false } = {}) {
    const result = await run(this.rest.select('vault_catalogs', {
      filters: enabledOnly ? [['enabled', 'eq.true']] : [],
      order: 'position.asc,id.asc'
    }));
    return result.data || [];
  }

  async getCatalog(id) {
    const result = await run(this.rest.select('vault_catalogs', {
      filters: [['id', `eq.${quoteValue(id)}`]],
      limit: 1
    }));
    return (result.data || [])[0] || null;
  }

  async createCatalog(input) {
    const result = await run(this.rest.insert('vault_catalogs', input));
    return (result.data || [])[0] || null;
  }

  async updateCatalog(id, values) {
    const result = await run(this.rest.update('vault_catalogs', values, [['id', `eq.${quoteValue(id)}`]]));
    return (result.data || [])[0] || null;
  }

  async deleteCatalog(id) {
    const result = await run(this.rest.delete('vault_catalogs', [['id', `eq.${quoteValue(id)}`]]));
    return (result.data || []).length > 0;
  }

  // -------------------------------------------------------------------------
  // Catálogos de Stremio
  // -------------------------------------------------------------------------
  /**
   * Una fila por título (vista vault_catalog_items) ya filtrada por el catálogo,
   * el género pedido por Stremio y la búsqueda.
   */
  async listCatalogItems({ catalog, genre = null, search = null, skip = 0, limit = 24 }) {
    const filters = [];
    const kinds = catalog.kind === 'series' ? ['series', 'drama'] : [catalog.kind];
    filters.push(['kind', `in.(${kinds.join(',')})`]);
    if (catalog.filter_platform) filters.push(['platform', `eq.${quoteValue(catalog.filter_platform)}`]);
    if (catalog.filter_audio) filters.push(['audio_lang', `eq.${quoteValue(catalog.filter_audio)}`]);
    if (catalog.filter_quality) filters.push(['quality', `eq.${quoteValue(catalog.filter_quality)}`]);
    if (catalog.filter_genre) filters.push(['genres', `cs.{${quoteValue(catalog.filter_genre)}}`]);
    if (catalog.filter_format) filters.push(['format', `eq.${catalog.filter_format}`]);

    if (genre && genre !== 'All') {
      const pattern = ilikePattern(genre);
      filters.push(['or', `(platform.ilike.${pattern},audio_lang.ilike.${pattern},quality.ilike.${pattern})`]);
    }
    if (search && search.trim()) {
      const pattern = ilikePattern(search);
      filters.push(['or', `(title.ilike.${pattern},original_title.ilike.${pattern},episode_title.ilike.${pattern})`]);
    }

    const result = await run(this.rest.select('vault_catalog_items', {
      columns: ENTRY_COLUMNS,
      filters,
      order: 'created_at.desc',
      limit,
      offset: skip,
      count: true
    }));
    return { rows: result.data || [], total: result.count ?? (result.data || []).length };
  }

  // -------------------------------------------------------------------------
  // Entradas (panel)
  // -------------------------------------------------------------------------
  async listEntries({ search = null, kind = null, skip = 0, limit = 50 } = {}) {
    const filters = [];
    if (kind) filters.push(['kind', `eq.${kind}`]);
    if (search && String(search).trim()) {
      const pattern = ilikePattern(search);
      const clauses = ['title', 'original_title', 'episode_title', 'custom_id', 'imdb_id', 'url']
        .map(column => `${column}.ilike.${pattern}`);
      filters.push(['or', `(${clauses.join(',')})`]);
    }

    const result = await run(this.rest.select('vault_entries', {
      columns: ENTRY_COLUMNS,
      filters,
      order: 'created_at.desc,id.desc',
      limit,
      offset: skip,
      count: true
    }));
    return { rows: result.data || [], total: result.count ?? (result.data || []).length };
  }

  async getEntry(id) {
    const result = await run(this.rest.select('vault_entries', {
      columns: ENTRY_COLUMNS,
      filters: [['id', `eq.${Number(id)}`]],
      limit: 1
    }));
    return (result.data || [])[0] || null;
  }

  /** Filas de un título, filtradas por episodio. */
  async findEntriesForId(stremioId) {
    const request = parseStremioId(stremioId);
    if (!request.baseId) return { request, rows: [] };

    const keys = [...new Set([request.rawId, request.baseId].filter(Boolean))];
    const clauses = [];
    for (const key of keys) {
      const quoted = quoteValue(key);
      for (const column of ['imdb_id', 'tmdb_id', 'kitsu_id', 'anilist_id', 'custom_id']) {
        clauses.push(`${column}.eq.${quoted}`);
      }
    }
    if (request.numericId !== null) clauses.push(`id.eq.${request.numericId}`);

    const result = await run(this.rest.select('vault_entries', {
      columns: ENTRY_COLUMNS,
      filters: [['or', `(${clauses.join(',')})`]],
      order: 'season.asc.nullsfirst,episode.asc.nullslast,created_at.desc',
      limit: 400
    }));

    const rows = result.data || [];
    if (request.episode === null) return { request, rows };

    const filtered = filterRowsForEpisode(rows, request);
    const isEpisodeRow = row => row.episode !== null && row.episode !== undefined;
    const bySeeders = (a, b) => (b.seeders || 0) - (a.seeders || 0);
    return {
      request,
      rows: [
        ...filtered.filter(isEpisodeRow).sort(bySeeders),
        ...filtered.filter(row => !isEpisodeRow(row)).sort(bySeeders)
      ]
    };
  }

  async listEpisodesForGroup(groupKey) {
    const result = await run(this.rest.select('vault_entries', {
      columns: ENTRY_COLUMNS,
      filters: [['group_key', `eq.${quoteValue(groupKey)}`]],
      order: 'season.asc.nullsfirst,episode.asc.nullslast',
      limit: 2000
    }));
    return result.data || [];
  }

  // -------------------------------------------------------------------------
  // Escritura
  // -------------------------------------------------------------------------
  async createEntry(input) {
    const kind = String(input.kind || 'movie').toLowerCase();
    const { season, episode, isPack } = normalizeEpisodeFields(kind, input.season, input.episode, {
      strict: true,
      isPack: Boolean(input.is_pack)
    });
    const payload = {
      imdb_id: input.imdb_id || null,
      tmdb_id: input.tmdb_id || null,
      kitsu_id: input.kitsu_id || null,
      anilist_id: input.anilist_id || null,
      custom_id: input.custom_id || null,
      kind,
      title: input.title,
      original_title: input.original_title || null,
      year: input.year ?? null,
      season,
      episode,
      episode_title: episode === null ? null : (input.episode_title || null),
      is_pack: isPack,
      platform: input.platform || 'Hydra',
      poster_url: input.poster_url || null,
      background_url: input.background_url || null,
      description: input.description || null,
      genres: Array.isArray(input.genres) ? input.genres : [],
      url: input.url,
      format: resolveFormat(input.url, input.format),
      quality: input.quality || '1080p',
      audio_lang: input.audio_lang || 'Multi',
      subtitles: input.subtitles || 'Multi',
      size: input.size || 'N/D',
      source: input.source || 'manual',
      notes: input.notes || null
    };
    const result = await run(this.rest.insert('vault_entries', payload, { onConflict: 'url' }));
    return (result.data || [])[0] || null;
  }

  async updateEntry(id, values) {
    const current = await this.getEntry(id);
    if (!current) return null;
    const merged = { ...current, ...values };
    const { season, episode, isPack } = normalizeEpisodeFields(merged.kind, merged.season, merged.episode, {
      strict: true,
      isPack: Boolean(merged.is_pack)
    });
    const payload = { ...values, season, episode, is_pack: isPack };
    delete payload.id;
    delete payload.group_key;
    delete payload.created_at;
    delete payload.updated_at;
    if (episode === null) payload.episode_title = null;
    const result = await run(this.rest.update('vault_entries', payload, [['id', `eq.${Number(id)}`]]));
    return (result.data || [])[0] || null;
  }

  async deleteEntries(ids) {
    const numeric = [...new Set(ids.map(Number).filter(id => Number.isInteger(id) && id > 0))];
    if (!numeric.length) return [];
    const result = await run(this.rest.delete('vault_entries', [['id', `in.(${numeric.join(',')})`]]));
    return result.data || [];
  }

  async stats() {
    const countFor = async (filters = []) => {
      try {
        const result = await this.rest.select('vault_entries', {
          columns: 'id',
          filters,
          limit: 1,
          count: true,
          head: true
        });
        return result.count ?? 0;
      } catch (_) {
        return 0;
      }
    };
    const [entries, movies, series, anime, dramas, catalogs] = await Promise.all([
      countFor(),
      countFor([['kind', 'eq.movie']]),
      countFor([['kind', 'eq.series']]),
      countFor([['kind', 'eq.anime']]),
      countFor([['kind', 'eq.drama']]),
      this.listCatalogs({ enabledOnly: true }).then(list => list.length).catch(() => 0)
    ]);
    const [mp4, hls] = await Promise.all([countFor([['format', 'eq.mp4']]), countFor([['format', 'eq.hls']])]);
    return {
      entries,
      titles: null,
      byKind: { movie: movies, series, anime, drama: dramas },
      byFormat: { mp4, hls },
      catalogs
    };
  }
}

module.exports = function createSupabaseRepo() {
  return new SupabaseRepo();
};
