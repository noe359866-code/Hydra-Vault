/**
 * Magnet / URLs: análisis de enlaces, hash BTIH y formato de streams para Stremio.
 */

const { formatEpisodeLabel } = require('./episodes');

const DEFAULT_TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://explodie.org:6969/announce'
];

const MAGNET_RE = /^magnet:\?.*xt=urn:btih:([a-f0-9]{40}|[a-z2-7]{32})/i;
const HASH_RE = /^[a-f0-9]{40}$/i;
const HTTP_RE = /^https?:\/\/\S+$/i;

/** Convierte Base32 (32 caracteres) a hexadecimal (40 caracteres). */
function base32ToHex(base32) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = String(base32 || '').toUpperCase().replace(/=+$/, '');
  if (clean.length !== 32) return null;
  let bits = '';
  for (const char of clean) {
    const value = alphabet.indexOf(char);
    if (value === -1) return null;
    bits += value.toString(2).padStart(5, '0');
  }
  let hex = '';
  for (let i = 0; i + 4 <= 160; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex;
}

function formatBytes(bytes) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num <= 0) return null;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(num) / Math.log(1024)), units.length - 1);
  return `${parseFloat((num / 1024 ** i).toFixed(1))} ${units[i]}`;
}

/**
 * Analiza el enlace pegado en el panel.
 * Devuelve { empty } | { valid: false } | { valid: true, kind, hash, name, size, trackers }
 */
function parseLink(text) {
  const value = String(text || '').trim();
  if (!value) return { empty: true };

  if (HTTP_RE.test(value)) {
    let name = '';
    try {
      name = decodeURIComponent(new URL(value).pathname.split('/').pop() || '').replace(/\.[a-z0-9]{2,4}$/i, '');
    } catch (_) {
      name = '';
    }
    return { valid: true, kind: 'url', name, hash: null, trackers: 0, size: null };
  }

  if (HASH_RE.test(value)) {
    return { valid: true, kind: 'hash', hash: value.toLowerCase(), name: '', size: null, trackers: 0 };
  }

  if (/^magnet:\?/i.test(value)) {
    const params = new URLSearchParams(value.slice(value.indexOf('?') + 1));
    const xt = params.getAll('xt').find(item => /urn:btih:/i.test(item)) || '';
    const match = xt.match(/urn:btih:([a-f0-9]{40}|[a-z2-7]{32})/i);
    const rawHash = match ? match[1] : null;
    return {
      valid: Boolean(rawHash),
      kind: 'magnet',
      hash: rawHash ? (rawHash.length === 32 ? base32ToHex(rawHash) : rawHash.toLowerCase()) : null,
      name: (params.get('dn') || '').replace(/[._+]+/g, ' ').trim(),
      size: formatBytes(params.get('xl')),
      trackers: params.getAll('tr').length
    };
  }

  return { valid: false };
}

function isValidLink(text) {
  const parsed = parseLink(text);
  return Boolean(parsed.valid);
}

/**
 * Construye un magnet legible: se codifican los valores pero se dejan intactos
 * `urn:btih:` y las URLs de los trackers (así los reconoce cualquier cliente).
 */
function buildMagnet(hash, name, trackers = DEFAULT_TRACKERS) {
  const parts = [`xt=urn:btih:${hash.toLowerCase()}`];
  if (name) parts.push(`dn=${encodeURIComponent(name).replace(/%20/g, '+')}`);
  for (const tracker of trackers) parts.push(`tr=${encodeURIComponent(tracker)}`);
  return `magnet:?${parts.join('&')}`;
}

/**
 * Convierte una fila de la base en un objeto Stream de Stremio.
 * Añade behaviorHints.videoSize cuando el tamaño se puede interpretar.
 */
function toStremioStream(row, baseUrl = '') {
  const link = String(row.magnet || '').trim();
  const label = formatEpisodeLabel(row);
  const nameParts = [row.platform || 'Hydra', row.quality || null].filter(Boolean);
  const detailParts = [
    row.audio_lang ? `Audio: ${row.audio_lang}` : null,
    row.subtitles ? `Subs: ${row.subtitles}` : null,
    row.size && row.size !== 'N/D' ? row.size : null,
    Number.isFinite(row.seeders) && row.seeders > 0 ? `${row.seeders} seeds` : null,
    label
  ].filter(Boolean);

  const stream = {
    name: nameParts.join(' · '),
    title: `🧲 ${row.title}\n${detailParts.join(' · ')}`,
    behaviorHints: {
      bingeGroup: `${row.group_key || 'hydra'}-${row.audio_lang || 'multi'}-${row.quality || 'auto'}`
    }
  };

  const isTorrent = MAGNET_RE.test(link) || HASH_RE.test(link);
  if (isTorrent) {
    const hash = (link.match(/urn:btih:([a-f0-9]{40}|[a-z2-7]{32})/i) || [null, link])[1];
    stream.infoHash = hash.length === 32 ? base32ToHex(hash) : hash.toLowerCase();
    const dn = (link.match(/[?&]dn=([^&]+)/i) || [])[1];
    if (dn) stream.title = `🧲 ${decodeURIComponent(dn.replace(/\+/g, ' '))}\n${detailParts.join(' · ')}`;
    const fileIdx = (link.match(/[?&]so=0,(\d+)/i) || [])[1];
    if (fileIdx !== undefined) stream.fileIdx = Number(fileIdx);
  } else {
    stream.url = link;
    stream.behaviorHints.notWebReady = true;
  }

  const sizeMatch = String(row.size || '').match(/([\d.]+)\s*(TB|GB|MB|KB)/i);
  if (sizeMatch) {
    const factors = { TB: 1024 ** 4, GB: 1024 ** 3, MB: 1024 ** 2, KB: 1024 };
    const bytes = Math.round(parseFloat(sizeMatch[1]) * factors[sizeMatch[2].toUpperCase()]);
    if (Number.isFinite(bytes) && bytes > 0) stream.behaviorHints.videoSize = bytes;
  }

  if (baseUrl) stream.behaviorHints.filename = undefined;
  return stream;
}

module.exports = {
  DEFAULT_TRACKERS,
  MAGNET_RE,
  HASH_RE,
  HTTP_RE,
  base32ToHex,
  formatBytes,
  parseLink,
  isValidLink,
  buildMagnet,
  toStremioStream
};
