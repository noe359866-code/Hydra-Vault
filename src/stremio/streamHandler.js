/**
 * GET /stream/:type/:id.json
 *
 * Solo devuelve lo que hay en la bóveda: el episodio exacto y, detrás, los packs
 * que lo contienen. Nunca hace scraping ni peticiones a terceros.
 */

const db = require('../db');
const { toStremioStream } = require('../lib/links');

const CACHE = 'public, max-age=60, s-maxage=120, stale-while-revalidate=600';

function baseUrlFrom(req) {
  const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.get('host') || '';
  return host ? `${protocol}://${host}` : '';
}

async function handleStreamRequest(req, res) {
  res.setHeader('Cache-Control', CACHE);
  const cleanId = String(req.params.id || '').replace(/\.json$/, '');

  try {
    const { rows } = await db.findEntriesForId(cleanId);
    const baseUrl = baseUrlFrom(req);
    const seen = new Set();
    const streams = [];

    for (const row of rows) {
      if (!row.magnet) continue;
      const stream = toStremioStream(row, baseUrl);
      const key = stream.infoHash || stream.url;
      if (!key || seen.has(key + (row.audio_lang || '') + (row.quality || ''))) continue;
      seen.add(key + (row.audio_lang || '') + (row.quality || ''));
      streams.push(stream);
    }

    return res.json({ streams });
  } catch (error) {
    console.error('Stream:', error.message);
    return res.json({ streams: [] });
  }
}

module.exports = { handleStreamRequest };
