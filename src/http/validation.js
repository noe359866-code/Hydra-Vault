/**
 * Validación y normalización del cuerpo de POST /api/admin/add
 * (y reutilizado por PUT /api/admin/entry/:id).
 */

const { ID_FIELDS, KINDS, normalizeExternalId, cleanText } = require('../lib/ids');
const { normalizeEpisodeFields } = require('../lib/episodes');
const { isValidLink } = require('../lib/links');

function optionalText(value, field, maxLength, { required = false } = {}) {
  const text = cleanText(value);
  if (!text) {
    if (required) throw new HttpError(400, `El campo "${field}" es obligatorio.`);
    return null;
  }
  if (text.length > maxLength) throw new HttpError(400, `El campo "${field}" no puede superar ${maxLength} caracteres.`);
  return text;
}

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function parseGenres(value) {
  if (Array.isArray(value)) {
    return [...new Set(value.map(item => cleanText(item)).filter(Boolean))].slice(0, 12);
  }
  if (typeof value === 'string') {
    return [...new Set(value.split(',').map(item => item.trim()).filter(Boolean))].slice(0, 12);
  }
  return [];
}

function parseYear(value) {
  if (value === undefined || value === null || value === '') return null;
  const year = Number(value);
  if (!Number.isInteger(year) || year < 1888 || year > 2100) {
    throw new HttpError(400, 'El año debe ser un entero entre 1888 y 2100.');
  }
  return year;
}

function parseSeeders(value) {
  if (value === undefined || value === null || value === '') return 0;
  const seeders = Number(value);
  if (!Number.isInteger(seeders) || seeders < 0 || seeders > 2147483647) {
    throw new HttpError(400, 'Los seeders deben ser un entero mayor o igual a cero.');
  }
  return seeders;
}

/**
 * Convierte el cuerpo del panel en una entrada válida para la base.
 * Lanza HttpError(400) con mensaje en español si algo no cuadra.
 */
function validateEntryInput(body, { requireType = true } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'El cuerpo debe ser un objeto JSON.');
  }

  const kind = cleanText(body.kind || body.type);
  if (kind && !KINDS.has(kind.toLowerCase())) {
    throw new HttpError(400, 'kind debe ser movie, series, anime o drama.');
  }
  if (requireType && !kind) throw new HttpError(400, 'El campo "kind" es obligatorio.');

  const title = optionalText(body.title, 'title', 1000, { required: true });
  const magnet = optionalText(body.magnet, 'magnet', 10000, { required: true });
  if (!isValidLink(magnet)) {
    throw new HttpError(400, 'El enlace debe ser un magnet (urn:btih), un hash de 40 caracteres o una URL http(s).');
  }

  const type = kind ? kind.toLowerCase() : 'movie';
  let episodes;
  try {
    episodes = normalizeEpisodeFields(type, body.season, body.episode, {
      strict: true,
      isPack: Boolean(body.is_pack)
    });
  } catch (error) {
    throw new HttpError(400, error.message);
  }

  const ids = {};
  for (const field of ID_FIELDS) {
    try {
      ids[field] = normalizeExternalId(field, body[field]);
    } catch (error) {
      throw new HttpError(400, error.message);
    }
  }

  if (!ids.imdb_id && !ids.tmdb_id && !ids.kitsu_id && !ids.anilist_id && !ids.custom_id && body.require_id === true) {
    throw new HttpError(400, 'Añade al menos un ID (IMDb, TMDb, Kitsu, AniList o personalizado) para que Stremio encuentre el título.');
  }

  return {
    ...ids,
    kind: type,
    title,
    original_title: optionalText(body.original_title, 'original_title', 500),
    year: parseYear(body.year),
    season: episodes.season,
    episode: episodes.episode,
    episode_title: episodes.episode === null ? null : optionalText(body.episode_title, 'episode_title', 300),
    is_pack: episodes.isPack,
    platform: optionalText(body.platform, 'platform', 50) || 'Torrent',
    poster_url: optionalText(body.poster_url, 'poster_url', 1000),
    background_url: optionalText(body.background_url, 'background_url', 1000),
    description: optionalText(body.description, 'description', 4000),
    genres: parseGenres(body.genres),
    magnet,
    quality: optionalText(body.quality, 'quality', 20) || '1080p',
    audio_lang: optionalText(body.audio_lang, 'audio_lang', 50) || 'Multi',
    subtitles: optionalText(body.subtitles, 'subtitles', 50) || 'Multi',
    size: optionalText(body.size, 'size', 20) || 'N/D',
    seeders: parseSeeders(body.seeders),
    filename: optionalText(body.filename, 'filename', 500),
    source: optionalText(body.source, 'source', 40) || 'manual',
    notes: optionalText(body.notes, 'notes', 2000)
  };
}

/** Valida el cuerpo de un catálogo (POST/PUT /api/admin/catalogs). */
function validateCatalogInput(body, { partial = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'El cuerpo debe ser un objeto JSON.');
  }

  const out = {};
  const has = key => body[key] !== undefined;

  if (has('id') || !partial) {
    const id = cleanText(body.id);
    if (!id || !/^[a-z0-9_]{3,40}$/.test(id)) {
      throw new HttpError(400, 'El id del catálogo debe tener entre 3 y 40 caracteres: minúsculas, números y guion bajo.');
    }
    out.id = id;
  }
  if (has('name') || !partial) {
    out.name = optionalText(body.name, 'name', 80, { required: true });
  }
  if (has('kind') || !partial) {
    const kind = cleanText(body.kind);
    if (!['movie', 'series', 'anime'].includes(kind)) {
      throw new HttpError(400, 'El tipo del catálogo debe ser movie, series o anime.');
    }
    out.kind = kind;
  }
  if (has('description')) out.description = optionalText(body.description, 'description', 500);
  if (has('filter_platform')) out.filter_platform = optionalText(body.filter_platform, 'filter_platform', 50);
  if (has('filter_audio')) out.filter_audio = optionalText(body.filter_audio, 'filter_audio', 50);
  if (has('filter_quality')) out.filter_quality = optionalText(body.filter_quality, 'filter_quality', 20);
  if (has('filter_genre')) out.filter_genre = optionalText(body.filter_genre, 'filter_genre', 50);
  if (has('genre_options')) out.genre_options = parseGenres(body.genre_options);
  if (has('position')) {
    const position = Number(body.position);
    if (!Number.isInteger(position) || position < 0 || position > 9999) {
      throw new HttpError(400, 'La posición debe ser un entero entre 0 y 9999.');
    }
    out.position = position;
  }
  if (has('enabled')) out.enabled = Boolean(body.enabled);

  return out;
}

module.exports = {
  HttpError,
  validateEntryInput,
  validateCatalogInput,
  parseGenres,
  parseSeeders,
  optionalText
};
