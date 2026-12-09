/**
 * Implementación en memoria de la capa de datos.
 * Se usa cuando falta SUPABASE_URL o la clave, para poder probar el panel y Stremio
 * sin base de datos. No persiste nada: cada reinicio vuelve a los datos demo.
 */

const { groupKeyFor, parseStremioId } = require('../lib/ids');
const { filterRowsForEpisode, normalizeEpisodeFields } = require('../lib/episodes');
const { DEMO_ENTRIES, DEMO_CATALOGS } = require('./demo');

const COLUMNS = [
  'imdb_id', 'tmdb_id', 'kitsu_id', 'anilist_id', 'custom_id', 'kind', 'title', 'original_title',
  'year', 'season', 'episode', 'episode_title', 'is_pack', 'platform', 'poster_url', 'background_url',
  'description', 'genres', 'url', 'format', 'quality', 'audio_lang', 'subtitles', 'size',
  'source', 'notes'
];

function sleep() {
  return Promise.resolve();
}

function sanitizeText(search) {
  return String(search || '').trim().toLowerCase();
}

function matchesSearch(row, search) {
  if (!search) return true;
  const needle = sanitizeText(search);
  return [row.title, row.original_title, row.episode_title, row.url, row.custom_id, row.imdb_id]
    .some(value => value && String(value).toLowerCase().includes(needle));
}

function matchesGenre(row, genre) {
  if (!genre || genre === 'All') return true;
  const needle = String(genre).toLowerCase();
  return [row.platform, row.audio_lang, row.quality, ...(row.genres || [])]
    .some(value => value && String(value).toLowerCase().includes(needle));
}

class MemoryRepo {
  constructor() {
    this.entries = [];
    this.catalogs = [];
    this.nextId = 1;
    this.reset();
  }

  reset() {
    this.entries = [];
    this.nextId = 1;
    for (const entry of DEMO_ENTRIES) this.entries.push(this.buildRow(entry, { silent: true }));
    this.entries.reverse();
    this.catalogs = DEMO_CATALOGS.map(catalog => ({
      ...catalog,
      genre_options: catalog.genre_options || [],
      position: catalog.position || 100,
      enabled: catalog.enabled !== false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    }));
  }

  buildRow(input, { silent = false } = {}) {
    const id = this.nextId++;
    const now = new Date().toISOString();
    const kind = String(input.kind || 'movie').toLowerCase();
    const { season, episode, isPack } = normalizeEpisodeFields(kind, input.season, input.episode, {
      strict: false,
      isPack: Boolean(input.is_pack)
    });

    const row = { id, created_at: now, updated_at: now };
    for (const column of COLUMNS) row[column] = input[column] ?? null;
    row.kind = kind;
    row.season = season;
    row.episode = episode;
    row.is_pack = isPack;
    row.title = String(input.title || '').trim();
    row.url = String(input.url || input.magnet || '').trim();
    row.format = input.format === 'hls' || /\.m3u8(\?|#|$)/i.test(row.url) ? 'hls' : 'mp4';
    row.platform = input.platform || 'Hydra';
    row.quality = input.quality || '1080p';
    row.audio_lang = input.audio_lang || 'Multi';
    row.subtitles = input.subtitles || 'Multi';
    row.size = input.size || 'N/D';
    row.genres = Array.isArray(input.genres) ? input.genres : [];
    row.source = input.source || 'manual';
    row.group_key = groupKeyFor(row);

    if (!silent && this.findDuplicate(row)) {
      const error = new Error('Ya existe una versión idéntica (mismo enlace, episodio, calidad, audio y subtítulos).');
      error.statusCode = 409;
      throw error;
    }
    return row;
  }

  findDuplicate(candidate) {
    return this.entries.find(row =>
      row.url === candidate.url &&
      (row.season ?? null) === (candidate.season ?? null) &&
      (row.episode ?? null) === (candidate.episode ?? null) &&
      String(row.quality).toLowerCase() === String(candidate.quality).toLowerCase() &&
      String(row.audio_lang).toLowerCase() === String(candidate.audio_lang).toLowerCase() &&
      String(row.subtitles).toLowerCase() === String(candidate.subtitles).toLowerCase()
    ) || null;
  }

  async health() {
    return { mode: 'memory', schemaVersion: 2, entries: this.entries.length, catalogs: this.catalogs.length };
  }

  async listCatalogs({ enabledOnly = false } = {}) {
    await sleep();
    return this.catalogs
      .filter(catalog => !enabledOnly || catalog.enabled)
      .sort((a, b) => (a.position - b.position) || a.id.localeCompare(b.id));
  }

  async getCatalog(id) {
    await sleep();
    return this.catalogs.find(catalog => catalog.id === id) || null;
  }

  async createCatalog(input) {
    await sleep();
    if (this.catalogs.some(catalog => catalog.id === input.id)) {
      const error = new Error(`Ya existe un catálogo con id "${input.id}".`);
      error.statusCode = 409;
      throw error;
    }
    const now = new Date().toISOString();
    const catalog = {
      description: null,
      filter_platform: null,
      filter_audio: null,
      filter_quality: null,
      filter_genre: null,
      genre_options: [],
      position: 100,
      enabled: true,
      ...input,
      created_at: now,
      updated_at: now
    };
    this.catalogs.push(catalog);
    return catalog;
  }

  async updateCatalog(id, values) {
    await sleep();
    const catalog = this.catalogs.find(item => item.id === id);
    if (!catalog) return null;
    Object.assign(catalog, values, { updated_at: new Date().toISOString() });
    return catalog;
  }

  async deleteCatalog(id) {
    await sleep();
    const index = this.catalogs.findIndex(catalog => catalog.id === id);
    if (index === -1) return false;
    this.catalogs.splice(index, 1);
    return true;
  }

  /** Filas que pertenecen a un catálogo (ya filtradas por tipo y extras). */
  filterByCatalog(catalog, { genre = null, search = null } = {}) {
    const kinds = catalog.kind === 'series' ? ['series', 'drama'] : [catalog.kind];
    return this.entries.filter(row => {
      if (!kinds.includes(row.kind)) return false;
      if (catalog.filter_platform && row.platform !== catalog.filter_platform) return false;
      if (catalog.filter_audio && row.audio_lang !== catalog.filter_audio) return false;
      if (catalog.filter_quality && row.quality !== catalog.filter_quality) return false;
      if (catalog.filter_format && row.format !== catalog.filter_format) return false;
      if (catalog.filter_genre && !(row.genres || []).includes(catalog.filter_genre)) return false;
      const selectedGenre = genre && genre !== 'All' ? genre : null;
      if (selectedGenre && !matchesGenre(row, selectedGenre)) return false;
      if (search && !matchesSearch(row, search)) return false;
      return true;
    });
  }

  /** Catálogo agrupado: una fila por título, la versión más reciente. */
  async listCatalogItems({ catalog, genre = null, search = null, skip = 0, limit = 24 }) {
    await sleep();
    const rows = this.filterByCatalog(catalog, { genre, search })
      .slice()
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    const seen = new Set();
    const grouped = [];
    for (const row of rows) {
      if (seen.has(row.group_key)) continue;
      seen.add(row.group_key);
      grouped.push(row);
    }
    return { rows: grouped.slice(skip, skip + limit), total: grouped.length };
  }

  async listEntries({ search = null, kind = null, skip = 0, limit = 50 } = {}) {
    await sleep();
    const rows = this.entries
      .filter(row => (!kind || row.kind === kind) && matchesSearch(row, search))
      .sort((a, b) => (new Date(b.created_at) - new Date(a.created_at)) || (b.id - a.id));
    return { rows: rows.slice(skip, skip + limit), total: rows.length };
  }

  async getEntry(id) {
    await sleep();
    return this.entries.find(row => row.id === Number(id)) || null;
  }

  async findEntriesForId(stremioId) {
    await sleep();
    const request = parseStremioId(stremioId);
    if (!request.baseId) return { request, rows: [] };
    const keys = [request.rawId, request.baseId];
    const rows = this.entries.filter(row =>
      keys.includes(row.imdb_id) || keys.includes(row.tmdb_id) || keys.includes(row.kitsu_id) ||
      keys.includes(row.anilist_id) || keys.includes(row.custom_id) ||
      (request.numericId !== null && row.id === request.numericId)
    );
    const filtered = request.episode === null ? rows : filterRowsForEpisode(rows, request);
    const isEpisodeRow = row => row.episode !== null && row.episode !== undefined;
    const byDate = (a, b) => new Date(b.created_at) - new Date(a.created_at);
    return {
      request,
      rows: [
        ...filtered.filter(isEpisodeRow).sort(byDate),
        ...filtered.filter(row => !isEpisodeRow(row)).sort(byDate)
      ]
    };
  }

  async listEpisodesForGroup(groupKey) {
    await sleep();
    return this.entries
      .filter(row => row.group_key === groupKey)
      .sort((a, b) => ((a.season ?? 1) - (b.season ?? 1)) || ((a.episode ?? 0) - (b.episode ?? 0)));
  }

  async createEntry(input) {
    await sleep();
    const row = this.buildRow(input);
    this.entries.unshift(row);
    return row;
  }

  async updateEntry(id, values) {
    await sleep();
    const current = this.entries.find(row => row.id === Number(id));
    if (!current) return null;
    const next = { ...current, ...values, id: current.id, created_at: current.created_at };
    const { season, episode, isPack } = normalizeEpisodeFields(next.kind, next.season, next.episode, {
      strict: true,
      isPack: Boolean(next.is_pack)
    });
    next.season = season;
    next.episode = episode;
    next.is_pack = isPack;
    next.group_key = groupKeyFor(next);
    next.updated_at = new Date().toISOString();
    Object.assign(current, next);
    return current;
  }

  async deleteEntries(ids) {
    await sleep();
    const wanted = new Set(ids.map(Number));
    const deleted = this.entries.filter(row => wanted.has(row.id));
    this.entries = this.entries.filter(row => !wanted.has(row.id));
    return deleted;
  }

  async stats() {
    await sleep();
    const byKind = {};
    const byFormat = { mp4: 0, hls: 0 };
    for (const row of this.entries) {
      byKind[row.kind] = (byKind[row.kind] || 0) + 1;
      byFormat[row.format === 'hls' ? 'hls' : 'mp4'] += 1;
    }
    const groups = new Set(this.entries.map(row => row.group_key));
    return { entries: this.entries.length, titles: groups.size, byKind, byFormat, catalogs: this.catalogs.length };
  }
}

module.exports = function createMemoryRepo() {
  return new MemoryRepo();
};
