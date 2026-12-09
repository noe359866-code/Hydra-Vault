/**
 * Enlaces de vídeo: solo se aceptan MP4 (archivo progresivo) y HLS (.m3u8).
 *
 * Reglas:
 *   - Debe ser http(s).
 *   - `.mp4` (o `format=mp4`) → format 'mp4'.
 *   - `.m3u8` (o `format=m3u8`) → format 'hls'.
 *   - El campo `format` del formulario puede forzar el tipo cuando la URL no
 *     lleva extensión (CDN con query string, rutas firmadas…).
 */

const { formatEpisodeLabel } = require('./episodes');

const MP4_RE = /\.mp4(\?|#|$)/i;
const HLS_RE = /\.m3u8(\?|#|$)/i;
const MP4_HINT_RE = /[?&](?:format|type|ext)=mp4\b/i;
const HLS_HINT_RE = /[?&](?:format|type|ext)=m3u8\b/i;
const HTTP_RE = /^https?:\/\/\S+$/i;
const UNSUPPORTED_RE = /^(?:magnet:|ftp:|file:|rtmp:|rtsp:|data:|blob:)/i;

const FORMAT_LABELS = {
  mp4: 'MP4',
  hls: 'HLS'
};

/** Limpia espacios y comillas que se cuelan al pegar. */
function normalizeUrl(value) {
  return String(value || '').trim().replace(/^<|>$/g, '').replace(/\s+/g, '');
}

/** Deduce el formato ('mp4' | 'hls') o null si la URL no sirve. */
function detectFormat(url) {
  const value = normalizeUrl(url);
  if (!HTTP_RE.test(value)) return null;
  if (HLS_RE.test(value) || HLS_HINT_RE.test(value)) return 'hls';
  if (MP4_RE.test(value) || MP4_HINT_RE.test(value)) return 'mp4';
  return null;
}

/**
 * Analiza el enlace pegado en el panel.
 * Devuelve:
 *   { empty: true }
 *   { valid: false, reason: 'unsupported' | 'format', format: null }
 *   { valid: true, kind: 'url', format: 'mp4'|'hls', url, name, extension }
 */
function parseLink(text, forcedFormat = null) {
  const value = normalizeUrl(text);
  if (!value) return { empty: true };

  if (UNSUPPORTED_RE.test(value)) {
    return { valid: false, reason: 'unsupported', format: null, url: value };
  }
  if (!HTTP_RE.test(value)) {
    return { valid: false, reason: 'url', format: null, url: value };
  }

  let name = '';
  let extension = '';
  try {
    const parsed = new URL(value);
    const file = decodeURIComponent(parsed.pathname.split('/').pop() || '');
    extension = (file.match(/\.([a-z0-9]{2,5})$/i) || [])[1] || '';
    name = file.replace(/\.[a-z0-9]{2,5}$/i, '') || parsed.hostname;
  } catch (_) {
    name = '';
  }

  const detected = detectFormat(value);
  const wanted = String(forcedFormat || '').toLowerCase();
  const format = detected || (wanted === 'mp4' || wanted === 'hls' ? wanted : null);

  if (!format) {
    return { valid: false, reason: 'format', format: null, url: value, extension };
  }

  return { valid: true, kind: 'url', format, url: value, name, extension };
}

function isValidLink(text, forcedFormat = null) {
  const parsed = parseLink(text, forcedFormat);
  return Boolean(parsed.valid);
}

function formatLabel(format) {
  return FORMAT_LABELS[format] || String(format || '').toUpperCase();
}

/**
 * Convierte una fila de la base en un objeto Stream de Stremio.
 * MP4 y HLS son enlaces directos: se marcan como "no reproducibles en web"
 * para que Stremio use su reproductor nativo (o el externo configurado).
 */
function toStremioStream(row) {
  const label = formatEpisodeLabel(row);
  const format = row.format === 'hls' ? 'hls' : 'mp4';
  const nameParts = [row.platform || 'Hydra', formatLabel(format), row.quality || null].filter(Boolean);
  const detailParts = [
    row.audio_lang ? `Audio: ${row.audio_lang}` : null,
    row.subtitles ? `Subs: ${row.subtitles}` : null,
    row.size && row.size !== 'N/D' ? row.size : null,
    label
  ].filter(Boolean);

  const stream = {
    name: nameParts.join(' · '),
    title: `${detailParts.join(' · ')}\n${row.url}`,
    url: row.url,
    behaviorHints: {
      bingeGroup: `${row.group_key || 'hydra'}-${row.audio_lang || 'multi'}-${row.quality || 'auto'}-${format}`,
      notWebReady: true,
      proxyHeaders: format === 'hls'
        ? { request: { Referer: row.url }, response: {} }
        : undefined
    }
  };

  if (!stream.behaviorHints.proxyHeaders) delete stream.behaviorHints.proxyHeaders;

  const sizeMatch = String(row.size || '').match(/([\d.]+)\s*(TB|GB|MB|KB)/i);
  if (sizeMatch) {
    const factors = { TB: 1024 ** 4, GB: 1024 ** 3, MB: 1024 ** 2, KB: 1024 };
    const bytes = Math.round(parseFloat(sizeMatch[1]) * factors[sizeMatch[2].toUpperCase()]);
    if (Number.isFinite(bytes) && bytes > 0) stream.behaviorHints.videoSize = bytes;
  }

  return stream;
}

module.exports = {
  MP4_RE,
  HLS_RE,
  HTTP_RE,
  FORMAT_LABELS,
  normalizeUrl,
  detectFormat,
  parseLink,
  isValidLink,
  formatLabel,
  toStremioStream
};
