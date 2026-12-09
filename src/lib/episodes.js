/**
 * Reglas de temporadas, episodios y capítulos.
 *
 * - movie:          sin temporada ni episodio.
 * - series / drama: temporada + episodio (S01E03). Un pack es "temporada sin episodio".
 * - anime:          capítulo obligatorio (numeración absoluta o de la temporada); temporada opcional.
 */

const { isEpisodicKind } = require('./ids');

function toOptionalInt(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : NaN;
}

/**
 * Normaliza y valida temporada/episodio según el tipo.
 * strict = true exige los campos (formulario de administración).
 * Devuelve { season, episode, isPack } o lanza Error con mensaje en español.
 */
function normalizeEpisodeFields(kind, rawSeason, rawEpisode, { strict = false, isPack = false } = {}) {
  const type = String(kind || '').toLowerCase();

  if (!isEpisodicKind(type)) return { season: null, episode: null, isPack: false };

  const season = toOptionalInt(rawSeason);
  const episode = toOptionalInt(rawEpisode);

  if (season !== null && (!Number.isInteger(season) || season < 0)) {
    throw new Error('La temporada debe ser un entero mayor o igual a cero.');
  }
  if (episode !== null && (!Number.isInteger(episode) || episode < 1)) {
    throw new Error(type === 'anime'
      ? 'El capítulo debe ser un entero mayor o igual a uno.'
      : 'El episodio debe ser un entero mayor o igual a uno.');
  }

  if (isPack && episode === null && season === null) {
    throw new Error('Un pack necesita al menos la temporada.');
  }

  if (type === 'anime') {
    if (episode === null && !isPack) {
      throw new Error('Para anime indica el número de capítulo.');
    }
    return { season, episode, isPack: isPack && episode === null };
  }

  // series / drama
  if (!isPack && ((season === null) !== (episode === null))) {
    throw new Error('Para series y dramas indica temporada y episodio juntos, o marca «Pack de temporada».');
  }
  if (strict && !isPack && season === null) {
    throw new Error('Para series y dramas indica temporada y episodio.');
  }
  return { season, episode, isPack: isPack && episode === null };
}

/**
 * ¿Coincide la fila guardada con el episodio pedido por Stremio?
 * Devuelve 'exact' | 'pack' | null.
 */
function matchEpisode(row, request) {
  const rowSeason = row.season === null || row.season === undefined ? null : Number(row.season);
  const rowEpisode = row.episode === null || row.episode === undefined ? null : Number(row.episode);

  if (rowEpisode === null) {
    if (rowSeason !== null && request.season !== null && !request.absolute && rowSeason !== request.season) return null;
    return 'pack';
  }

  if (rowEpisode !== request.episode) return null;

  // Kitsu/AniList: cada temporada es su propio ID, solo cuenta el capítulo.
  if (request.absolute || request.season === null) return 'exact';

  const effectiveSeason = rowSeason === null ? 1 : rowSeason;
  return effectiveSeason === request.season ? 'exact' : null;
}

/** Primero los episodios exactos, después los packs que lo contienen. */
function filterRowsForEpisode(rows, request) {
  if (request.episode === null) return rows;
  const exact = [];
  const packs = [];
  for (const row of rows) {
    const match = matchEpisode(row, request);
    if (match === 'exact') exact.push(row);
    else if (match === 'pack') packs.push(row);
  }
  return [...exact, ...packs];
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** "T1 · E03" para series/dramas, "Cap. 12" (o "T2 · Cap. 12") para anime. */
function formatEpisodeLabel(row) {
  const episode = row.episode === null || row.episode === undefined ? null : Number(row.episode);
  const season = row.season === null || row.season === undefined ? null : Number(row.season);
  const kind = String(row.kind || row.type || '').toLowerCase();

  if (episode === null) {
    if (row.is_pack && season !== null) return `T${season} · Pack completo`;
    if (season !== null && isEpisodicKind(kind)) return `Temporada ${season} completa`;
    return null;
  }
  if (kind === 'anime') {
    return season !== null ? `T${season} · Cap. ${pad2(episode)}` : `Cap. ${pad2(episode)}`;
  }
  return `T${season ?? 1} · E${pad2(episode)}`;
}

module.exports = {
  isEpisodicKind,
  normalizeEpisodeFields,
  matchEpisode,
  filterRowsForEpisode,
  formatEpisodeLabel,
  pad2
};
