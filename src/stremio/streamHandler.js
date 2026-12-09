/**
 * GET /stream/:type/:id.json
 *
 * Solo devuelve lo que hay en la bóveda: el episodio exacto y, detrás, los packs
 * que lo contienen. Todos los streams son enlaces de vídeo MP4 o HLS.
 */

const db = require('../db');
const { toStremioStream } = require('../lib/links');

const CACHE = 'public, max-age=60, s-maxage=120, stale-while-revalidate=600';

async function handleStreamRequest(req, res) {
  res.setHeader('Cache-Control', CACHE);
  const cleanId = String(req.params.id || '').replace(/\.json$/, '');

  try {
    const { rows } = await db.findEntriesForId(cleanId);
    const seen = new Set();
    const streams = [];

    for (const row of rows) {
      if (!row.url) continue;
      const stream = toStremioStream(row);
      const key = `${stream.url}|${row.audio_lang || ''}|${row.quality || ''}|${row.format || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      streams.push(stream);
    }

    return res.json({ streams });
  } catch (error) {
    console.error('Stream:', error.message);
    return res.json({ streams: [] });
  }
}

module.exports = { handleStreamRequest };
