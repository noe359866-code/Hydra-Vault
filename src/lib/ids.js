/**
 * Identificadores: normalización desde IDs o URLs de ficha y lectura de IDs de Stremio.
 *
 * Acepta lo que la gente pega en el panel:
 *   https://www.imdb.com/title/tt1234567/          → tt1234567
 *   https://kitsu.app/anime/46474-frieren          → 46474
 *   https://anilist.co/anime/154587/Frieren        → 154587
 *   https://www.themoviedb.org/tv/1234-nombre      → 1234
 */

const ID_FIELDS = ['imdb_id', 'tmdb_id', 'kitsu_id', 'anilist_id', 'custom_id'];

// Prefijos de Stremio con un único número de episodio: kitsu:ID:EP, anilist:ID:EP, mal:ID:EP
const ABSOLUTE_EPISODE_PREFIXES = new Set(['kitsu', 'anilist', 'mal']);
const NAMESPACED_PREFIXES = new Set(['kitsu', 'anilist', 'mal', 'tmdb', 'hv']);

const EPISODIC_KINDS = new Set(['series', 'drama', 'anime']);
const KINDS = new Set(['movie', 'series', 'anime', 'drama']);

function isEpisodicKind(kind) {
  return EPISODIC_KINDS.has(String(kind || '').toLowerCase());
}

function isKind(kind) {
  return KINDS.has(String(kind || '').toLowerCase());
}

function cleanText(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text === '' ? null : text;
}

/**
 * Devuelve el valor normalizado o lanza un Error con mensaje en español.
 * `field` debe ser uno de ID_FIELDS.
 */
function normalizeExternalId(field, raw) {
  const text = cleanText(raw);
  if (!text) return null;

  if (field === 'imdb_id') {
    const match = text.match(/tt\d{4,}/i);
    if (!match) throw new Error('El IMDb debe tener el formato tt1234567 (o pega la URL de la ficha).');
    return match[0].toLowerCase();
  }

  if (field === 'custom_id') {
    // Se permiten letras, números, puntos, guiones y guiones bajos: no puede contener ":" porque
    // Stremio usa ":" para separar temporada y episodio.
    const cleaned = text.replace(/\s+/g, '-').replace(/[^A-Za-z0-9._-]/g, '');
    if (!cleaned) throw new Error('El ID personalizado no es válido: usa letras, números, puntos o guiones.');
    if (cleaned.length > 100) throw new Error('El ID personalizado no puede superar 100 caracteres.');
    return cleaned;
  }

  // tmdb_id / kitsu_id / anilist_id
  const urlMatch = text.match(/\/(?:anime|manga|tv|movie|series)\/(\d+)/i);
  const digits = urlMatch ? urlMatch[1] : text.replace(/^#/, '');
  if (!/^\d{1,20}$/.test(digits)) {
    throw new Error(`El campo "${field.replace('_id', '').toUpperCase()}" debe ser numérico (o pega la URL de la ficha).`);
  }
  return digits;
}

/**
 * Clave de agrupación. Debe coincidir con la columna generada group_key de la base:
 *   imdb → tt123
 *   kitsu:ID / tmdb:ID / anilist:ID / hv:custom / hv:ID
 */
function groupKeyFor(entry) {
  if (entry.imdb_id) return entry.imdb_id;
  if (entry.kitsu_id) return `kitsu:${entry.kitsu_id}`;
  if (entry.tmdb_id) return `tmdb:${entry.tmdb_id}`;
  if (entry.anilist_id) return `anilist:${entry.anilist_id}`;
  if (entry.custom_id) return `hv:${entry.custom_id}`;
  if (entry.group_key) return entry.group_key;
  return `hv:${entry.id}`;
}

function parseIntOrNull(value) {
  if (value === undefined || value === null || !/^\d+$/.test(String(value))) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * Interpreta un ID de Stremio:
 *   tt123              → { baseId: 'tt123' }
 *   tt123:1:3          → { baseId: 'tt123', season: 1, episode: 3 }
 *   tmdb:55:2:4        → { baseId: '55', season: 2, episode: 4 }
 *   kitsu:46474:12     → { baseId: '46474', episode: 12, absolute: true }
 *   anilist:154587:12  → { baseId: '154587', episode: 12, absolute: true }
 *   hv:mi-id:1:3       → { baseId: 'mi-id', season: 1, episode: 3 }
 *   mi-id:1:3          → { baseId: 'mi-id', season: 1, episode: 3 }
 */
function parseStremioId(id) {
  const rawId = String(id || '').trim();
  const parts = rawId.split(':');
  const prefix = parts[0].toLowerCase();
  const result = {
    rawId,
    prefix: null,
    baseId: rawId,
    season: null,
    episode: null,
    absolute: false,
    numericId: null
  };

  if (ABSOLUTE_EPISODE_PREFIXES.has(prefix)) {
    result.prefix = prefix;
    result.baseId = parts[1] || '';
    result.absolute = true;
    if (parts.length >= 4) {
      result.season = parseIntOrNull(parts[2]);
      result.episode = parseIntOrNull(parts[3]);
      result.absolute = false;
    } else if (parts.length === 3) {
      result.episode = parseIntOrNull(parts[2]);
    }
  } else if (NAMESPACED_PREFIXES.has(prefix)) {
    result.prefix = prefix;
    result.baseId = parts.slice(1, -2).join(':') || parts[1] || '';
    if (parts.length >= 4) {
      result.season = parseIntOrNull(parts[parts.length - 2]);
      result.episode = parseIntOrNull(parts[parts.length - 1]);
    } else if (parts.length === 3) {
      result.episode = parseIntOrNull(parts[2]);
      result.absolute = true;
    }
  } else {
    const seasonPart = parts.length >= 3 ? parseIntOrNull(parts[parts.length - 2]) : null;
    const episodePart = parts.length >= 3 ? parseIntOrNull(parts[parts.length - 1]) : null;
    if (seasonPart !== null && episodePart !== null) {
      result.baseId = parts.slice(0, -2).join(':');
      result.season = seasonPart;
      result.episode = episodePart;
    }
    if (/^tt\d+$/i.test(result.baseId)) result.prefix = 'tt';
  }

  if (/^\d+$/.test(result.baseId)) {
    const numericId = parseIntOrNull(result.baseId);
    if (numericId !== null && numericId <= 2147483647) result.numericId = numericId;
  }
  if (result.episode === null) result.season = null;
  result.baseId = result.baseId.replace(/\/(movie|series)\/?$/, '');
  return result;
}

module.exports = {
  ID_FIELDS,
  KINDS,
  EPISODIC_KINDS,
  isEpisodicKind,
  isKind,
  cleanText,
  normalizeExternalId,
  groupKeyFor,
  parseStremioId
};
