/**
 * Utilidades de presentación para los catálogos y las fichas de Stremio.
 */

const TECH_MARKER = /\b(?:2160p|1080p|720p|480p|4k|uhd|remux|web-?dl|web-?rip|bluray|blu-ray|bdrip|hdtv|x26[45]|hevc|completa|complete|multi|dual)\b/i;
const EPISODE_MARKER = /(?:\bS\d{1,2}(?:\s*E\d{1,4})?\b|\b\d{1,2}x\d{1,4}\b|\b(?:temporada|season|cap(?:[ií]tulo)?|ep(?:isodio|isode)?)\.?\s*\d+|\s-\s\d{1,4}(?:v\d)?(?=\s|$|[[(]))/i;

/** "The Glory (La Gloria) S01E03 1080p Viki" → "The Glory (La Gloria)" */
function cleanShowName(title, kind) {
  const original = String(title || '').trim();
  let name = original.replace(/^\s*(?:\[[^\]]*\]\s*)+/, '');

  const cut = (regex) => {
    const match = name.match(regex);
    if (match && match.index > 0) name = name.slice(0, match.index);
  };

  if (kind !== 'movie') cut(EPISODE_MARKER);
  cut(TECH_MARKER);

  name = name.replace(/[\s\-–—|:.,_[(]+$/, '').replace(/[._]/g, ' ').replace(/\s{2,}/g, ' ').trim();
  return name.length >= 2 ? name : original;
}

function escapeXml(unsafe) {
  return String(unsafe).replace(/[<>&'"]/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[char]));
}

const PLATFORM_COLORS = {
  Viki: '#8b5cf6',
  iQiyi: '#10b981',
  Netflix: '#e50914',
  'Prime Video': '#00a8e1',
  Torrent: '#3b82f6'
};

/** Póster SVG ligero (data URI) cuando no hay IMDb ni poster_url. */
function fallbackPoster(title, platform, quality) {
  const cleanTitle = String(title || 'Hydra Vault').slice(0, 30);
  const color = PLATFORM_COLORS[platform] || '#18764c';
  const label = [platform || 'Vault', quality || '1080p'].filter(Boolean).join(' • ');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450" viewBox="0 0 300 450">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="#0b1a14"/><stop offset="1" stop-color="#16302a"/></linearGradient></defs>` +
    `<rect width="300" height="450" rx="14" fill="url(#g)"/>` +
    `<circle cx="150" cy="132" r="54" fill="${color}" fill-opacity=".22"/>` +
    `<text x="150" y="142" font-family="system-ui,sans-serif" font-weight="800" font-size="26" fill="${color}" text-anchor="middle">HYDRA</text>` +
    `<text x="150" y="262" font-family="system-ui,sans-serif" font-weight="700" font-size="17" fill="#f4fbf7" text-anchor="middle">${escapeXml(cleanTitle)}</text>` +
    `<rect x="82" y="300" width="136" height="30" rx="7" fill="${color}"/>` +
    `<text x="150" y="320" font-family="system-ui,sans-serif" font-weight="700" font-size="12" fill="#fff" text-anchor="middle">${escapeXml(label)}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function posterFor(item, name) {
  if (item.poster_url) return item.poster_url;
  if (item.imdb_id && /^tt\d+$/.test(item.imdb_id)) return `https://images.metahub.space/poster/medium/${item.imdb_id}/img`;
  return fallbackPoster(name || item.title, item.platform, item.quality);
}

function backgroundFor(item, name) {
  if (item.background_url) return item.background_url;
  if (item.imdb_id && /^tt\d+$/.test(item.imdb_id)) return `https://images.metahub.space/background/medium/${item.imdb_id}/img`;
  return fallbackPoster(name || item.title, item.platform, item.quality);
}

/** Tipo de Stremio para un `kind` guardado. Los dramas se publican como series. */
function stremioType(kind) {
  const type = String(kind || '').toLowerCase();
  return type === 'drama' ? 'series' : type;
}

module.exports = {
  cleanShowName,
  escapeXml,
  fallbackPoster,
  posterFor,
  backgroundFor,
  stremioType
};
