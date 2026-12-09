/**
 * GET /meta/:type/:id.json
 *
 * Devuelve la ficha del título con la lista REAL de temporadas, episodios y
 * capítulos que existen en la bóveda, para que Stremio pinte la serie completa.
 */

const db = require('../db');
const { cleanShowName, posterFor, backgroundFor, stremioType } = require('../lib/presentation');
const { isEpisodicKind } = require('../lib/ids');

const CACHE = 'public, max-age=60, s-maxage=120, stale-while-revalidate=600';

function groupRows(rows) {
  const seen = new Set();
  return rows.filter(row => {
    if (seen.has(row.group_key)) return false;
    seen.add(row.group_key);
    return true;
  });
}

function buildVideos(rows, videoBase, request) {
  const usesAbsolute = request.prefix === 'kitsu' || request.prefix === 'anilist' || request.absolute;
  const seen = new Set();
  const videos = [];

  for (const row of rows) {
    if (row.episode === null || row.episode === undefined) continue;
    const episode = Number(row.episode);
    const season = row.season === null || row.season === undefined ? 1 : Number(row.season);
    if (!Number.isInteger(episode) || episode < 1) continue;

    const videoId = usesAbsolute ? `${videoBase}:${episode}` : `${videoBase}:${season}:${episode}`;
    if (seen.has(videoId)) continue;
    seen.add(videoId);

    const isAnime = row.kind === 'anime';
    videos.push({
      id: videoId,
      title: row.episode_title || (isAnime ? `Capítulo ${episode}` : `Episodio ${episode}`),
      season: usesAbsolute ? 1 : season,
      episode,
      released: new Date(row.created_at || Date.now()).toISOString(),
      thumbnail: row.poster_url || undefined
    });
  }

  videos.sort((a, b) => (a.season - b.season) || (a.episode - b.episode));

  if (!videos.length) {
    // Solo hay packs: un vídeo que devuelve el pack completo.
    const pack = rows.find(row => row.is_pack || (row.season !== null && row.episode === null));
    const season = pack && pack.season !== null ? Number(pack.season) : 1;
    videos.push({
      id: usesAbsolute ? `${videoBase}:1` : `${videoBase}:${season}:1`,
      title: rows[0].title,
      season,
      episode: 1,
      released: new Date(rows[0].created_at || Date.now()).toISOString()
    });
  }

  return videos;
}

async function handleMetaRequest(req, res) {
  res.setHeader('Cache-Control', CACHE);
  const cleanId = String(req.params.id || '').replace(/\.json$/, '');

  try {
    const { request, rows } = await db.findEntriesForId(cleanId);
    if (!rows.length) return res.json({ meta: null });

    const primary = groupRows(rows)[0];
    // Stremio exige que meta.id sea exactamente el id que pidió: así la ficha y
    // los vídeos funcionan tanto con tt…, tmdb:…, kitsu:… como con hv:custom.
    const videoBase = cleanId;
    const title = cleanShowName(primary.title, primary.kind);
    const qualities = [...new Set(rows.map(row => row.quality).filter(Boolean))];
    const audios = [...new Set(rows.map(row => row.audio_lang).filter(Boolean))];
    const subtitles = [...new Set(rows.map(row => row.subtitles).filter(Boolean))];
    const formats = [...new Set(rows.map(row => (row.format === 'hls' ? 'HLS' : 'MP4'))) ];

    const description = [
      primary.description,
      `Plataforma: ${primary.platform || 'Hydra'}`,
      formats.length ? `Formato: ${formats.join(', ')}` : null,
      qualities.length ? `Calidades: ${qualities.join(', ')}` : null,
      audios.length ? `Audio: ${audios.slice(0, 5).join(', ')}` : null,
      subtitles.length ? `Subtítulos: ${subtitles.slice(0, 5).join(', ')}` : null,
      `${rows.length} ${rows.length === 1 ? 'enlace disponible' : 'enlaces disponibles'} en Hydra Vault.`
    ].filter(Boolean).join('\n');

    const meta = {
      id: cleanId,
      type: stremioType(primary.kind),
      name: title,
      poster: posterFor(primary, title),
      posterShape: 'poster',
      background: backgroundFor(primary, title),
      logo: undefined,
      genres: [...new Set([primary.platform, ...(primary.genres || [])].filter(Boolean))].slice(0, 6),
      description,
      releaseInfo: primary.year ? String(primary.year) : undefined
    };

    if (isEpisodicKind(primary.kind)) {
      meta.videos = buildVideos(rows, videoBase, request);
    }

    return res.json({ meta });
  } catch (error) {
    console.error('Meta:', error.message);
    return res.json({ meta: null });
  }
}

module.exports = { handleMetaRequest, buildVideos };
