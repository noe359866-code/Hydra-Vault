'use strict';

// ===========================================================================
// Hydra Vault 3 · Panel de administración (solo MP4 y HLS)
// Sin frameworks ni build: DOM directo y fetch contra /api/admin/*.
// ===========================================================================

const SECRET_KEY = 'hydra2_admin_secret';
const PREFS_KEY = 'hydra2_admin_prefs';

const $ = (id) => document.getElementById(id);
const form = $('add-form');
const secretInput = $('admin-secret');

const state = {
  page: 1,
  pages: 1,
  limit: 20,
  total: 0,
  items: [],
  editingCatalog: null
};

const store = {
  get(key) {
    try { return window.localStorage.getItem(key); } catch (_) { return null; }
  },
  set(key, value) {
    try {
      if (value === null || value === '') window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
    } catch (_) { /* modo privado: se ignora */ }
  },
  json(key, fallback) {
    try { return JSON.parse(this.get(key)) ?? fallback; } catch (_) { return fallback; }
  }
};

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
function pad2(value) { return String(value).padStart(2, '0'); }
function valueOf(id) { const el = $(id); return el ? el.value.trim() : ''; }

function flash(el, message, isError = false) {
  el.textContent = message;
  el.dataset.kind = isError ? 'error' : 'ok';
  el.hidden = false;
}

function setBusy(button, busy, label) {
  if (!button) return;
  if (busy) {
    button.dataset.label = button.textContent;
    button.textContent = label || 'Guardando…';
    button.disabled = true;
  } else {
    button.textContent = button.dataset.label || button.textContent;
    button.disabled = false;
  }
}

async function api(path, { method = 'GET', body = null } = {}) {
  const secret = secretInput.value.trim();
  if (!secret) {
    showSecretEditor(true);
    throw new Error('Introduce la clave de administrador (ADMIN_SECRET).');
  }
  const response = await fetch(path, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      'x-admin-secret': secret
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) {
    showSecretEditor(true);
    throw new Error('Clave incorrecta. Revisa ADMIN_SECRET.');
  }
  if (!response.ok || payload.success === false) {
    throw new Error(payload.error || `Error HTTP ${response.status}`);
  }
  return payload;
}

// ---------------------------------------------------------------------------
// Clave de administrador
// ---------------------------------------------------------------------------
function showSecretEditor(editing) {
  const hasSecret = Boolean(secretInput.value.trim());
  $('key-saved').hidden = !hasSecret || editing;
  $('key-edit').hidden = hasSecret && !editing;
}

function initialiseSecret() {
  secretInput.value = store.get(SECRET_KEY) || '';
  showSecretEditor(false);

  $('key-save').addEventListener('click', () => {
    const value = secretInput.value.trim();
    if (!value) {
      flash($('key-status'), 'Escribe la clave antes de guardar.', true);
      return;
    }
    secretInput.value = value;
    store.set(SECRET_KEY, value);
    showSecretEditor(false);
    flash($('key-status'), 'Clave guardada en este navegador.');
    loadData();
    loadCatalogs();
  });
  secretInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); $('key-save').click(); }
  });
  $('key-change').addEventListener('click', () => {
    showSecretEditor(true);
    secretInput.focus();
    secretInput.select();
  });
  $('key-forget').addEventListener('click', () => {
    secretInput.value = '';
    store.set(SECRET_KEY, null);
    showSecretEditor(false);
    secretInput.focus();
  });
}

// ---------------------------------------------------------------------------
// Pestañas
// ---------------------------------------------------------------------------
const TABS = ['add', 'data', 'catalogs', 'status'];

function selectTab(name, { persist = true } = {}) {
  for (const tab of TABS) {
    const button = $(`tab-${tab}`);
    const panel = $(`panel-${tab}`);
    const active = tab === name;
    button.setAttribute('aria-selected', String(active));
    panel.hidden = !active;
  }
  if (persist) store.set(`${PREFS_KEY}_tab`, name);
  if (name === 'data') loadData();
  if (name === 'catalogs') loadCatalogs();
  if (name === 'status') loadStats();
}

TABS.forEach(tab => $(`tab-${tab}`).addEventListener('click', () => selectTab(tab)));

// ---------------------------------------------------------------------------
// Idiomas: presets + campo libre «Otro…»
// ---------------------------------------------------------------------------
const CUSTOM = '__otro__';
const AUDIO_PRESETS = [
  ['Español', ['Latino', 'Castellano', 'Sub Español', 'Dual Audio', 'VOSE', 'Latino / Castellano']],
  ['Inglés', ['Inglés', 'Inglés / Español']],
  ['Asiáticos', ['Jap/Sub', 'Coreano/Sub', 'Chino/Sub', 'Mandarín', 'Cantonés', 'Tailandés/Sub', 'Filipino/Sub', 'Hindi', 'Tamil', 'Telugu', 'Vietnamita', 'Indonesio']],
  ['Europa y otros', ['Portugués', 'Portugués (Brasil)', 'Francés', 'Italiano', 'Alemán', 'Ruso', 'Polaco', 'Ucraniano', 'Checo', 'Húngaro', 'Rumano', 'Neerlandés', 'Sueco', 'Danés', 'Noruego', 'Finés', 'Griego', 'Turco', 'Árabe', 'Hebreo', 'Persa']],
  ['Otros', ['Multi']]
];
const SUB_PRESETS = [
  ['Español', ['Español', 'Español (Latino)', 'Español forzados']],
  ['Inglés', ['Inglés', 'Inglés forzados']],
  ['Varios', ['Español / Inglés', 'Multi', 'Multi (Esp/Eng)', 'Sin subtítulos']],
  ['Asiáticos', ['Chino', 'Chino tradicional', 'Japonés', 'Coreano', 'Tailandés', 'Vietnamita', 'Indonesio', 'Hindi']],
  ['Europa y otros', ['Portugués', 'Portugués (Brasil)', 'Francés', 'Italiano', 'Alemán', 'Ruso', 'Polaco', 'Ucraniano', 'Checo', 'Húngaro', 'Rumano', 'Neerlandés', 'Sueco', 'Danés', 'Noruego', 'Finés', 'Griego', 'Turco', 'Árabe', 'Hebreo', 'Persa']]
];

function fillSelect(select, groups) {
  for (const [label, values] of groups) {
    const group = document.createElement('optgroup');
    group.label = label;
    for (const value of values) group.append(new Option(value, value));
    select.append(group);
  }
  select.append(new Option('Otro idioma…', CUSTOM));
}

const LANG_FIELDS = { audio_lang: 'audio_lang_custom', subtitles: 'subtitles_custom' };

function syncLangField(id) {
  const select = $(id);
  const custom = $(LANG_FIELDS[id]);
  const isCustom = select.value === CUSTOM;
  custom.hidden = !isCustom;
  if (!isCustom) custom.value = '';
}

function setLangField(id, value) {
  const select = $(id);
  const custom = $(LANG_FIELDS[id]);
  if (!value) return;
  if ([...select.options].some(option => option.value === value)) {
    select.value = value;
    custom.value = '';
  } else {
    select.value = CUSTOM;
    custom.value = value;
  }
  syncLangField(id);
}

function currentLang(id) {
  return $(id).value === CUSTOM ? (valueOf(LANG_FIELDS[id]) || 'Multi') : $(id).value;
}

function initialiseLanguages() {
  fillSelect($('audio_lang'), AUDIO_PRESETS);
  fillSelect($('subtitles'), SUB_PRESETS);
  $('audio_lang').value = 'Latino';
  $('subtitles').value = 'Español';
  Object.keys(LANG_FIELDS).forEach(id => {
    $(id).addEventListener('change', () => {
      syncLangField(id);
      if ($(id).value === CUSTOM) $(LANG_FIELDS[id]).focus();
    });
    syncLangField(id);
  });
}

// ---------------------------------------------------------------------------
// Reglas por tipo
// ---------------------------------------------------------------------------
const KIND_RULES = {
  movie: null,
  series: {
    legend: 'Temporada y episodio',
    seasonLabel: 'Temporada *',
    episodeLabel: 'Episodio *',
    episodeTitleLabel: 'Título del episodio',
    seasonRequired: true,
    help: 'Serie: temporada y episodio (temporada 1, episodio 3 → T1 · E03).'
  },
  drama: {
    legend: 'Temporada y episodio',
    seasonLabel: 'Temporada *',
    episodeLabel: 'Episodio *',
    episodeTitleLabel: 'Título del episodio',
    seasonRequired: true,
    help: 'Drama: temporada y episodio. Si solo tiene una temporada, usa 1.'
  },
  anime: {
    legend: 'Capítulo',
    seasonLabel: 'Temporada (opcional)',
    episodeLabel: 'Capítulo *',
    episodeTitleLabel: 'Título del capítulo',
    seasonRequired: false,
    help: 'Anime: número de capítulo. Deja la temporada vacía si usas numeración absoluta o Kitsu/AniList.'
  }
};

function getKind() {
  const checked = form.querySelector('input[name="kind"]:checked');
  return checked ? checked.value : 'drama';
}

function setKind(kind) {
  const radio = form.querySelector(`input[name="kind"][value="${kind}"]`);
  if (radio && !radio.checked) { radio.checked = true; applyKindRules(); }
}

function episodeLabel(kind, season, episode) {
  if (!episode) return '';
  if (kind === 'anime') return season !== '' && season !== null ? `T${season} · Cap. ${pad2(episode)}` : `Cap. ${pad2(episode)}`;
  return season !== '' && season !== null ? `T${season} · E${pad2(episode)}` : '';
}

function updatePreview() {
  const kind = getKind();
  const rules = KIND_RULES[kind];
  let label = '';
  if (rules) {
    if ($('is_pack').checked && valueOf('season')) label = `T${valueOf('season')} · Pack completo`;
    else label = episodeLabel(kind, valueOf('season'), valueOf('episode'));
  }
  $('episode-preview').hidden = !label;
  $('episode-preview').textContent = label ? `En Stremio: ${label}` : '';
}

function applyKindRules() {
  const kind = getKind();
  const rules = KIND_RULES[kind];
  $('episode-box').hidden = !rules;
  if (rules) {
    $('episode-legend').textContent = rules.legend;
    $('season-label').textContent = rules.seasonLabel;
    $('episode-label').textContent = rules.episodeLabel;
    $('episode-title-label').textContent = rules.episodeTitleLabel;
    $('episode-help').textContent = rules.help;
    $('season').required = rules.seasonRequired;
    $('episode').required = true;
  } else {
    $('season').required = false;
    $('episode').required = false;
    $('is_pack').checked = false;
  }
  updatePreview();
  updateIdsHint();
}

form.querySelectorAll('input[name="kind"]').forEach(radio => radio.addEventListener('change', () => {
  applyKindRules();
  if (KIND_RULES[getKind()]) detectEpisode($('title').value, false, false);
}));

['season', 'episode'].forEach(id => $(id).addEventListener('input', updatePreview));
$('is_pack').addEventListener('change', () => {
  const checked = $('is_pack').checked;
  $('episode').disabled = checked;
  if (checked) { $('episode').value = ''; $('episode_title').value = ''; }
  updatePreview();
});

form.querySelectorAll('[data-step]').forEach(button => button.addEventListener('click', () => {
  const input = $(button.dataset.step);
  const min = Number(input.min || 0);
  const current = input.value === '' ? 0 : Number(input.value);
  input.value = Math.max(min, current + Number(button.dataset.delta));
  input.removeAttribute('aria-invalid');
  updatePreview();
}));

// ---------------------------------------------------------------------------
// Detección automática desde el enlace y el título
// ---------------------------------------------------------------------------
function formatBytes(bytes) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(num) / Math.log(1024)), units.length - 1);
  return `${parseFloat((num / 1024 ** i).toFixed(1))} ${units[i]}`;
}

const HTTP_RE = /^https?:\/\/\S+$/i;
const HLS_RE = /\.m3u8(\?|#|$)/i;
const MP4_RE = /\.mp4(\?|#|$)/i;
const HLS_HINT_RE = /[?&](?:format|type|ext)=m3u8\b/i;
const MP4_HINT_RE = /[?&](?:format|type|ext)=mp4\b/i;
const UNSUPPORTED_RE = /^(?:magnet:|ftp:|file:|rtmp:|rtsp:|data:|blob:)/i;

function normaliseUrl(value) {
  return String(value || '').trim().replace(/^<|>$/g, '').replace(/\s+/g, '');
}

/**
 * Analiza el enlace pegado: solo MP4 y HLS.
 * Devuelve { empty } | { valid:false, reason } | { valid:true, format, url, name }
 */
function analyseUrl(text, forcedFormat = null) {
  const value = normaliseUrl(text);
  if (!value) return { empty: true };

  if (UNSUPPORTED_RE.test(value)) return { valid: false, reason: 'unsupported', url: value };
  if (!HTTP_RE.test(value)) return { valid: false, reason: 'url', url: value };

  let name = '';
  try {
    const parsed = new URL(value);
    const file = decodeURIComponent(parsed.pathname.split('/').pop() || '');
    name = file.replace(/\.[a-z0-9]{2,5}$/i, '') || parsed.hostname;
  } catch (_) { /* URL con caracteres raros: se ignora el nombre */ }

  let format = null;
  if (HLS_RE.test(value) || HLS_HINT_RE.test(value)) format = 'hls';
  else if (MP4_RE.test(value) || MP4_HINT_RE.test(value)) format = 'mp4';
  else if (forcedFormat === 'mp4' || forcedFormat === 'hls') format = forcedFormat;

  if (!format) return { valid: false, reason: 'format', url: value, name };
  return { valid: true, format, url: value, name };
}

function linkStatusMessage(info) {
  if (info.reason === 'unsupported') {
    return '✗ Solo se aceptan enlaces MP4 o HLS. Los magnets y torrents ya no están soportados.';
  }
  if (info.reason === 'format') {
    return '✗ No se reconoce el formato: usa una URL .mp4 o .m3u8, o elige el formato a la derecha.';
  }
  return '✗ La URL debe empezar por http:// o https://.';
}

function detectEpisode(text, overwrite, allowSwitch = true) {
  if (!text) return;
  let season = null;
  let episode = null;

  const sxe = text.match(/\bS(\d{1,2})\s*[-._ ]?\s*E(\d{1,4})\b/i) || text.match(/\b(\d{1,2})x(\d{1,4})\b/);
  if (sxe) {
    season = Number(sxe[1]);
    episode = Number(sxe[2]);
  } else {
    const seasonMatch = text.match(/\b(?:temporada|season|S)\s*(\d{1,2})\b/i);
    const episodeMatch = text.match(/\b(?:cap(?:[ií]tulo)?|ep(?:isodio|isode)?|E)\.?\s*(\d{1,4})\b/i);
    const animeMatch = text.match(/\s-\s(\d{1,4})(?:v\d)?\s*(?:[[(]|$)/);
    if (seasonMatch) season = Number(seasonMatch[1]);
    if (episodeMatch) episode = Number(episodeMatch[1]);
    else if (animeMatch) episode = Number(animeMatch[1]);
  }

  if (allowSwitch && episode !== null && getKind() === 'movie') {
    setKind(/^\s*\[[^\]]+\]/.test(text) ? 'anime' : 'series');
  }
  if (!KIND_RULES[getKind()]) return;

  if (season !== null && (overwrite || !valueOf('season'))) $('season').value = season;
  if (episode !== null && episode > 0 && (overwrite || !valueOf('episode'))) $('episode').value = episode;
  if (episode !== null && getKind() !== 'anime' && !valueOf('season')) $('season').value = 1;
  updatePreview();
}

function setSelect(id, value) {
  const select = $(id);
  if (value && [...select.options].some(option => option.value === value)) select.value = value;
}

function detectDetails(text) {
  const t = text.toLowerCase();
  if (/2160p|\b4k\b|\buhd\b/.test(t)) setSelect('quality', '4K');
  else if (/remux/.test(t)) setSelect('quality', 'Remux');
  else if (/1080p/.test(t)) setSelect('quality', '1080p');
  else if (/720p/.test(t)) setSelect('quality', '720p');
  else if (/480p/.test(t)) setSelect('quality', '480p');

  const audioText = t
    .replace(/\bsubs?\s*\([^)]*\)/g, ' ')
    .replace(/\bsubs?\s*[a-z]{2,4}\b/g, ' ')
    .replace(/\b[a-z]{2,3}\s*subs?\b/g, ' ')
    .replace(/\bsubs?\b/g, ' ');

  if (/dual/.test(t)) setLangField('audio_lang', 'Dual Audio');
  else if (/latino|\blat\b/.test(t)) setLangField('audio_lang', 'Latino');
  else if (/castellano|\bcast\b/.test(t)) setLangField('audio_lang', 'Castellano');
  else if (/sub\s*esp|vose|spanish\s*sub/.test(t)) setLangField('audio_lang', 'Sub Español');
  else if (/multi/.test(audioText)) setLangField('audio_lang', 'Multi');
  else if (/jap|japanese|japon/.test(audioText)) setLangField('audio_lang', 'Jap/Sub');
  else if (/korean|coreano/.test(audioText)) setLangField('audio_lang', 'Coreano/Sub');
  else if (/chinese|mandarin|mandar[ií]n|canton[eé]s|cantonese|\bchs\b|\bcht\b|\bchn\b/.test(audioText)) setLangField('audio_lang', 'Chino/Sub');
  else if (/english|\bingl[eé]s\b|\beng\b/.test(audioText)) setLangField('audio_lang', 'Inglés');
  else if (/portugu[eê]s|portuguese|dublado/.test(audioText)) setLangField('audio_lang', 'Portugués');

  if (/sub\s*esp|vose|spanish\s*sub/.test(t)) setLangField('subtitles', 'Español');
  else if (/\b(eng|english)\s*subs?\b|\bsubs?\s*(eng|english)\b/.test(t)) setLangField('subtitles', 'Inglés');
  else if (/\b(chs|cht|chinese)\s*subs?\b|\bsubs?\s*(chs|cht|chinese)\b/.test(t)) setLangField('subtitles', 'Chino');

  if (/\bviki\b/.test(t)) $('platform').value = 'Viki';
  else if (/iqiyi/.test(t)) $('platform').value = 'iQiyi';
  else if (/netflix/.test(t)) $('platform').value = 'Netflix';
  else if (!valueOf('platform')) $('platform').value = 'Hydra';
}

function handleLinkInput() {
  const forced = $('format').value || null;
  const info = analyseUrl($('url').value, forced);
  const status = $('link-status');
  $('url').removeAttribute('aria-invalid');

  if (info.empty) {
    status.textContent = '';
    delete status.dataset.kind;
    return;
  }
  if (!info.valid) {
    status.textContent = linkStatusMessage(info);
    status.dataset.kind = 'error';
    return;
  }

  const label = info.format === 'hls' ? 'HLS (.m3u8)' : 'MP4';
  status.textContent = `✓ Enlace ${label} válido${info.name ? ` · ${info.name}` : ''}`;
  status.dataset.kind = 'ok';

  // Refleja el formato detectado en el selector.
  if (!$('format').value) $('format').dataset.auto = info.format;
  if (info.name && (!valueOf('title') || $('title').dataset.auto === '1')) {
    $('title').value = info.name.replace(/[-_.+]+/g, ' ');
    $('title').dataset.auto = '1';
  }
  detectDetails(info.name || valueOf('title'));
  detectEpisode(info.name || valueOf('title'), true);
}

$('url').addEventListener('input', handleLinkInput);
$('format').addEventListener('change', handleLinkInput);
$('title').addEventListener('input', () => {
  $('title').dataset.auto = '0';
  $('title').removeAttribute('aria-invalid');
});
$('title').addEventListener('change', () => {
  detectDetails($('title').value);
  detectEpisode($('title').value, true);
});
$('size').addEventListener('input', () => { $('size').dataset.auto = '0'; });

// ---------------------------------------------------------------------------
// IDs: acepta ID o URL de la ficha
// ---------------------------------------------------------------------------
const ID_FIELDS = ['imdb_id', 'tmdb_id', 'kitsu_id', 'anilist_id', 'custom_id'];

function normalizeId(field, raw) {
  const text = raw.trim();
  if (!text) return '';
  if (field === 'imdb_id') {
    const match = text.match(/tt\d{4,}/i);
    return match ? match[0].toLowerCase() : text;
  }
  if (field === 'custom_id') return text.replace(/:/g, '-').replace(/\s+/g, '-');
  const urlMatch = text.match(/\/(?:anime|manga|tv|movie|series)\/(\d+)/i);
  return urlMatch ? urlMatch[1] : text;
}

function updateIdsHint() {
  const hint = $('ids-hint');
  const hasId = ID_FIELDS.some(field => valueOf(field));
  if (!hasId) {
    hint.textContent = 'Sin ningún ID el título solo aparecerá en los catálogos de Hydra, usando un ID interno.';
    hint.dataset.kind = 'warn';
  } else if (getKind() === 'anime' && !valueOf('kitsu_id') && !valueOf('anilist_id')) {
    hint.textContent = 'Consejo para anime: añade Kitsu o AniList; los addons de anime piden los capítulos con ese ID.';
    delete hint.dataset.kind;
  } else {
    hint.textContent = 'Listo: aparecerá en la ficha de Stremio de ese título.';
    delete hint.dataset.kind;
  }
}

ID_FIELDS.forEach(field => {
  const input = $(field);
  input.addEventListener('input', updateIdsHint);
  input.addEventListener('blur', () => {
    input.value = normalizeId(field, input.value);
    updateIdsHint();
  });
  input.addEventListener('paste', () => setTimeout(() => {
    input.value = normalizeId(field, input.value);
    updateIdsHint();
  }, 0));
});

// ---------------------------------------------------------------------------
// Preferencias del formulario
// ---------------------------------------------------------------------------
function loadPrefs() {
  const prefs = store.json(PREFS_KEY, {});
  if (prefs.kind) {
    const radio = form.querySelector(`input[name="kind"][value="${prefs.kind}"]`);
    if (radio) radio.checked = true;
  }
  if (prefs.quality) setSelect('quality', prefs.quality);
  if (prefs.audio) setLangField('audio_lang', prefs.audio);
  if (prefs.subtitles) setLangField('subtitles', prefs.subtitles);
  $('platform').value = prefs.platform || 'Hydra';
}

function savePrefs(payload) {
  store.set(PREFS_KEY, JSON.stringify({
    kind: payload.kind,
    quality: payload.quality,
    audio: payload.audio_lang,
    subtitles: payload.subtitles,
    platform: payload.platform
  }));
}

// ---------------------------------------------------------------------------
// Guardar versión
// ---------------------------------------------------------------------------
function invalid(input, message) {
  input.setAttribute('aria-invalid', 'true');
  input.focus();
  flash($('form-status'), message, true);
}

form.addEventListener('input', (event) => {
  if (event.target.hasAttribute && event.target.hasAttribute('aria-invalid')) event.target.removeAttribute('aria-invalid');
});

function buildPayload() {
  const kind = getKind();
  const rules = KIND_RULES[kind];
  const isPack = $('is_pack').checked;

  return {
    imdb_id: valueOf('imdb_id') || null,
    tmdb_id: valueOf('tmdb_id') || null,
    kitsu_id: valueOf('kitsu_id') || null,
    anilist_id: valueOf('anilist_id') || null,
    custom_id: valueOf('custom_id') || null,
    kind,
    title: valueOf('title'),
    year: valueOf('year') ? Number(valueOf('year')) : null,
    season: rules && !isPack ? (valueOf('season') === '' ? null : Number(valueOf('season'))) : (valueOf('season') === '' ? null : Number(valueOf('season'))),
    episode: rules && !isPack && valueOf('episode') !== '' ? Number(valueOf('episode')) : null,
    episode_title: rules && !isPack ? (valueOf('episode_title') || null) : null,
    is_pack: Boolean(rules && isPack),
    platform: valueOf('platform') || 'Hydra',
    poster_url: valueOf('poster_url') || null,
    description: valueOf('description') || null,
    genres: valueOf('genres'),
    url: valueOf('url'),
    format: $('format').value || undefined,
    quality: valueOf('quality'),
    audio_lang: currentLang('audio_lang'),
    subtitles: currentLang('subtitles'),
    size: valueOf('size') || 'N/D',
    source: 'panel'
  };
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  $('form-status').hidden = true;

  if (!secretInput.value.trim()) return invalid(secretInput, 'Introduce ADMIN_SECRET para guardar.');
  const link = analyseUrl($('url').value, $('format').value || null);
  if (link.empty) return invalid($('url'), 'Pega el enlace de vídeo (MP4 o HLS).');
  if (!link.valid) return invalid($('url'), linkStatusMessage(link).replace('✗ ', ''));
  if (!valueOf('title')) return invalid($('title'), 'Escribe un título.');

  if (valueOf('audio_lang') === CUSTOM && !valueOf('audio_lang_custom')) {
    return invalid($('audio_lang_custom'), 'Escribe el idioma de audio o elige una opción.');
  }
  if (valueOf('subtitles') === CUSTOM && !valueOf('subtitles_custom')) {
    return invalid($('subtitles_custom'), 'Escribe los subtítulos o elige una opción.');
  }

  const kind = getKind();
  const rules = KIND_RULES[kind];
  const isPack = $('is_pack').checked;
  if (rules && !isPack && valueOf('episode') === '') {
    return invalid($('episode'), kind === 'anime' ? 'Para anime indica el número de capítulo.' : 'Para series y dramas indica el número de episodio.');
  }
  if (rules && !isPack && rules.seasonRequired && valueOf('season') === '') {
    return invalid($('season'), 'Indica la temporada (usa 1 si solo hay una).');
  }
  if (rules && isPack && valueOf('season') === '') {
    return invalid($('season'), 'Un pack necesita la temporada.');
  }

  ID_FIELDS.forEach(field => { $(field).value = normalizeId(field, $(field).value); });
  const payload = buildPayload();
  const button = $('submit-button');
  setBusy(button, true);

  try {
    const result = await api('/api/admin/entries', { method: 'POST', body: payload });
    const saved = result.data || payload;
    savePrefs(payload);

    // Preparado para el siguiente episodio: se limpian enlace y título, no los IDs.
    $('title').value = '';
    $('title').dataset.auto = '1';
    $('url').value = '';
    $('episode_title').value = '';
    $('size').value = '';
    $('link-status').textContent = '';
    delete $('link-status').dataset.kind;

    let message = '✓ Guardado.';
    if (rules && !isPack && saved.episode) {
      const next = Number(saved.episode) + 1;
      $('episode').value = next;
      message += kind === 'anime'
        ? ` Siguiente: capítulo ${next}.`
        : ` Siguiente: T${valueOf('season') || 1} · E${pad2(next)}.`;
    }
    if (isPack) message += ' Pack de temporada guardado.';
    updatePreview();
    flash($('form-status'), message);
    $('url').focus();
  } catch (error) {
    flash($('form-status'), error.message, true);
  } finally {
    setBusy(button, false);
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    if (!$('submit-button').disabled && !$('panel-add').hidden) form.requestSubmit();
  }
});

// ---------------------------------------------------------------------------
// Pestaña DATOS
// ---------------------------------------------------------------------------
const dataList = $('data-list');

function rowLabel(item) {
  if (item.episode !== null && item.episode !== undefined) {
    return item.kind === 'anime'
      ? (item.season ? `T${item.season} · Cap. ${pad2(item.episode)}` : `Cap. ${pad2(item.episode)}`)
      : `T${item.season ?? 1} · E${pad2(item.episode)}`;
  }
  if (item.is_pack) return item.season ? `T${item.season} · Pack` : 'Pack';
  return item.kind === 'movie' ? 'Película' : '';
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('es');
}

function updateSelection() {
  const boxes = [...dataList.querySelectorAll('input[data-id]')];
  const checked = boxes.filter(box => box.checked);
  $('data-select-all').checked = boxes.length > 0 && checked.length === boxes.length;
  $('data-select-all').indeterminate = checked.length > 0 && checked.length < boxes.length;
  const button = $('data-delete-selected');
  button.disabled = checked.length === 0;
  button.textContent = checked.length ? `Eliminar seleccionados (${checked.length})` : 'Eliminar seleccionados';
  $('data-count').textContent = state.total
    ? `${state.total} registro${state.total === 1 ? '' : 's'} · ${checked.length} seleccionado${checked.length === 1 ? '' : 's'}`
    : '';
}

function renderData() {
  dataList.replaceChildren(...state.items.map(item => {
    const li = document.createElement('li');
    li.className = 'row';

    const check = document.createElement('input');
    check.type = 'checkbox';
    check.dataset.id = String(item.id);
    check.setAttribute('aria-label', `Seleccionar ${item.title}`);
    check.addEventListener('change', updateSelection);

    const body = document.createElement('div');
    body.className = 'row-body';
    const title = document.createElement('span');
    title.className = 'row-title';
    title.textContent = item.title;
    title.title = item.title;
    const meta = document.createElement('span');
    meta.className = 'row-meta';
    meta.textContent = [
      rowLabel(item), item.platform, (item.format || 'mp4').toUpperCase(), item.quality,
      item.audio_lang, item.subtitles, item.size, formatDate(item.created_at)
    ].filter(Boolean).join(' · ');
    body.append(title, meta);

    const tag = document.createElement('span');
    tag.className = 'row-tag';
    tag.textContent = item.kind;

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'linkbtn danger';
    remove.textContent = 'Eliminar';
    remove.addEventListener('click', () => deleteRows([item.id]));

    li.append(check, body, tag, remove);
    return li;
  }));
  $('data-empty').hidden = state.items.length > 0;
  updateSelection();
}

async function loadData() {
  if (!secretInput.value.trim()) {
    secretInput.focus();
    return;
  }
  $('data-status').hidden = true;
  const params = new URLSearchParams({
    search: valueOf('data-search'),
    kind: valueOf('data-kind'),
    page: String(state.page),
    limit: String(state.limit)
  });
  dataList.setAttribute('aria-busy', 'true');
  try {
    const result = await api(`/api/admin/entries?${params.toString()}`);
    state.items = result.data.items;
    state.total = result.data.total;
    state.page = result.data.page;
    state.pages = result.data.pages;
    renderData();
    $('data-pager').hidden = state.pages <= 1;
    $('data-page-info').textContent = `Página ${state.page} de ${state.pages}`;
    $('data-prev').disabled = state.page <= 1;
    $('data-next').disabled = state.page >= state.pages;
  } catch (error) {
    flash($('data-status'), error.message, true);
  } finally {
    dataList.removeAttribute('aria-busy');
  }
}

async function deleteRows(ids) {
  if (!ids.length) return;
  const question = ids.length === 1
    ? '¿Eliminar este registro? No se puede deshacer.'
    : `¿Eliminar los ${ids.length} registros seleccionados? No se puede deshacer.`;
  if (!window.confirm(question)) return;

  try {
    const result = await api('/api/admin/entries', { method: 'DELETE', body: { ids } });
    flash($('data-status'), `✓ ${result.deleted} registro${result.deleted === 1 ? '' : 's'} eliminado${result.deleted === 1 ? '' : 's'}.`);
    if (state.items.length <= ids.length && state.page > 1) state.page -= 1;
    await loadData();
  } catch (error) {
    flash($('data-status'), error.message, true);
  }
}

$('data-filters').addEventListener('submit', (event) => {
  event.preventDefault();
  state.page = 1;
  loadData();
});
$('data-reload').addEventListener('click', () => loadData());
$('data-select-all').addEventListener('change', () => {
  dataList.querySelectorAll('input[data-id]').forEach(box => { box.checked = $('data-select-all').checked; });
  updateSelection();
});
$('data-delete-selected').addEventListener('click', () => {
  const ids = [...dataList.querySelectorAll('input[data-id]:checked')].map(box => Number(box.dataset.id));
  deleteRows(ids);
});
$('data-prev').addEventListener('click', () => { if (state.page > 1) { state.page -= 1; loadData(); } });
$('data-next').addEventListener('click', () => { if (state.page < state.pages) { state.page += 1; loadData(); } });

// ---------------------------------------------------------------------------
// Pestaña CATÁLOGOS
// ---------------------------------------------------------------------------
const catalogList = $('catalog-list');

function catalogFieldValues(catalog) {
  $('cat-id').value = catalog.id || '';
  $('cat-name').value = catalog.name || '';
  $('cat-kind').value = catalog.kind || 'movie';
  $('cat-position').value = catalog.position ?? 100;
  $('cat-genres').value = (catalog.genre_options || []).join(', ');
  $('cat-enabled').value = String(catalog.enabled !== false);
  $('cat-platform').value = catalog.filter_platform || '';
  $('cat-audio').value = catalog.filter_audio || '';
  $('cat-quality').value = catalog.filter_quality || '';
  $('cat-format').value = catalog.filter_format || '';
  $('cat-description').value = catalog.description || '';
}

function resetCatalogForm() {
  state.editingCatalog = null;
  $('catalog-form').reset();
  $('cat-id').disabled = false;
  $('cat-position').value = 100;
  $('catalog-form-title').textContent = 'Nuevo catálogo';
  $('cat-submit').textContent = 'Crear catálogo';
  $('cat-cancel').hidden = true;
  $('cat-form-status').hidden = true;
}

function startCatalogEdit(catalog) {
  state.editingCatalog = catalog.id;
  catalogFieldValues(catalog);
  $('cat-id').disabled = true;
  $('catalog-form-title').textContent = `Editar «${catalog.id}»`;
  $('cat-submit').textContent = 'Guardar cambios';
  $('cat-cancel').hidden = false;
  $('catalog-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderCatalogs(catalogs) {
  if (!catalogs.length) {
    catalogList.replaceChildren(Object.assign(document.createElement('p'), {
      className: 'empty', textContent: 'No hay catálogos: crea el primero abajo.'
    }));
    return;
  }
  catalogList.replaceChildren(...catalogs.map(catalog => {
    const item = document.createElement('div');
    item.className = `cat-item${catalog.enabled ? '' : ' disabled'}`;

    const info = document.createElement('div');
    const title = document.createElement('h3');
    title.textContent = catalog.name;
    const small = document.createElement('small');
    small.textContent = [
      catalog.id, catalog.kind, `posición ${catalog.position}`,
      catalog.filter_platform ? `plataforma: ${catalog.filter_platform}` : '',
      catalog.filter_audio ? `audio: ${catalog.filter_audio}` : '',
      catalog.filter_quality ? `calidad: ${catalog.filter_quality}` : '',
      catalog.filter_format ? `formato: ${catalog.filter_format.toUpperCase()}` : ''
    ].filter(Boolean).join(' · ');
    info.append(title, small);

    const actions = document.createElement('div');
    actions.className = 'cat-actions';

    const tag = document.createElement('span');
    tag.className = `tag${catalog.enabled ? '' : ' off'}`;
    tag.textContent = catalog.enabled ? 'visible' : 'oculto';
    actions.append(tag);

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'linkbtn';
    toggle.textContent = catalog.enabled ? 'Ocultar' : 'Mostrar';
    toggle.addEventListener('click', () => patchCatalog(catalog.id, { enabled: !catalog.enabled }, 'Estado actualizado.'));
    actions.append(toggle);

    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'linkbtn';
    edit.textContent = 'Editar';
    edit.addEventListener('click', () => startCatalogEdit(catalog));
    actions.append(edit);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'linkbtn danger';
    remove.textContent = 'Eliminar';
    remove.addEventListener('click', async () => {
      if (!window.confirm(`¿Eliminar el catálogo «${catalog.name}»? Los registros no se borran.`)) return;
      try {
        await api(`/api/admin/catalogs?id=${encodeURIComponent(catalog.id)}`, { method: 'DELETE' });
        flash($('catalog-status'), `Catálogo «${catalog.id}» eliminado.`);
        resetCatalogForm();
        loadCatalogs();
      } catch (error) {
        flash($('catalog-status'), error.message, true);
      }
    });
    actions.append(remove);

    item.append(info, actions);
    return item;
  }));
}

async function loadCatalogs() {
  if (!secretInput.value.trim()) return;
  $('catalog-list').setAttribute('aria-busy', 'true');
  try {
    const result = await api('/api/admin/catalogs');
    renderCatalogs(result.data.items || []);
  } catch (error) {
    flash($('catalog-status'), error.message, true);
  } finally {
    $('catalog-list').removeAttribute('aria-busy');
  }
}

async function patchCatalog(id, values, message) {
  try {
    await api(`/api/admin/catalogs?id=${encodeURIComponent(id)}`, { method: 'PATCH', body: values });
    flash($('catalog-status'), message || 'Catálogo actualizado.');
    loadCatalogs();
  } catch (error) {
    flash($('catalog-status'), error.message, true);
  }
}

$('catalog-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const payload = {
    id: valueOf('cat-id'),
    name: valueOf('cat-name'),
    kind: $('cat-kind').value,
    position: valueOf('cat-position') === '' ? 100 : Number(valueOf('cat-position')),
    genre_options: valueOf('cat-genres'),
    enabled: $('cat-enabled').value === 'true',
    filter_platform: valueOf('cat-platform') || null,
    filter_audio: valueOf('cat-audio') || null,
    filter_quality: valueOf('cat-quality') || null,
    filter_format: $('cat-format').value || null,
    description: valueOf('cat-description') || null
  };

  if (!payload.id || !payload.name) {
    flash($('cat-form-status'), 'El ID y el nombre son obligatorios.', true);
    return;
  }

  const button = $('cat-submit');
  setBusy(button, true, 'Guardando…');
  try {
    if (state.editingCatalog) {
      const { id, ...changes } = payload;
      await api(`/api/admin/catalogs?id=${encodeURIComponent(id)}`, { method: 'PATCH', body: changes });
      flash($('catalog-status'), 'Catálogo actualizado.');
    } else {
      await api('/api/admin/catalogs', { method: 'POST', body: payload });
      flash($('catalog-status'), 'Catálogo creado. Ya aparece en el manifiesto.');
    }
    resetCatalogForm();
    loadCatalogs();
  } catch (error) {
    flash($('cat-form-status'), error.message, true);
  } finally {
    setBusy(button, false);
  }
});

$('cat-cancel').addEventListener('click', resetCatalogForm);

// ---------------------------------------------------------------------------
// Pestaña ESTADO
// ---------------------------------------------------------------------------
async function loadStats() {
  if (!secretInput.value.trim()) return;
  $('status-flash').hidden = true;
  try {
    const result = await api('/api/admin/stats');
    const stats = result.data;
    const grid = $('stats-grid');
    const formats = stats.byFormat || {};
    const cards = [
      ['Enlaces', stats.entries],
      ['MP4', formats.mp4 || 0],
      ['HLS', formats.hls || 0],
      ['Películas', stats.byKind.movie || 0],
      ['Series', stats.byKind.series || 0],
      ['Dramas', stats.byKind.drama || 0],
      ['Anime', stats.byKind.anime || 0],
      ['Catálogos', stats.catalogs || 0]
    ];
    grid.replaceChildren(...cards.map(([label, value]) => {
      const box = document.createElement('div');
      box.className = 'stat';
      const strong = document.createElement('strong');
      strong.textContent = Number(value).toLocaleString('es');
      const span = document.createElement('span');
      span.textContent = label;
      box.append(strong, span);
      return box;
    }));
    $('status-mode').textContent = `Modo de datos: ${stats.mode}`;
  } catch (error) {
    flash($('status-flash'), error.message, true);
  }
}

$('status-refresh').addEventListener('click', loadStats);
$('open-catalog-test').addEventListener('click', async () => {
  try {
    const result = await api('/api/admin/catalogs');
    const first = (result.data.items || []).find(catalog => catalog.enabled);
    const url = first
      ? `${window.location.origin}/catalog/${first.kind}/${first.id}.json`
      : `${window.location.origin}/manifest.json`;
    $('test-url').textContent = url;
    window.open(url, '_blank', 'noopener');
  } catch (error) {
    flash($('status-flash'), error.message, true);
  }
});

// ---------------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------------
initialiseSecret();
initialiseLanguages();
loadPrefs();
applyKindRules();
selectTab(store.get(`${PREFS_KEY}_tab`) || 'add', { persist: false });
if (secretInput.value.trim()) {
  loadData();
  loadCatalogs();
} else {
  showSecretEditor(true);
}
