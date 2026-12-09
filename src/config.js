require('dotenv').config();

const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production' || process.env.VERCEL === '1';

function int(value, fallback) {
  const parsed = parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Quita la barra final de la URL del proyecto Supabase. */
function trimUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

const config = {
  port: int(process.env.PORT, 7000),
  nodeEnv,
  isProduction,

  /** URL del proyecto Supabase: https://xxxxx.supabase.co */
  supabaseUrl: trimUrl(process.env.SUPABASE_URL),

  /** service_role key (servidor) o, si falta, la anon/publishable key (solo lectura). */
  supabaseKey: String(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || '').trim(),

  /** Tiempo máximo por petición a PostgREST (ms). */
  dbTimeoutMs: int(process.env.SUPABASE_TIMEOUT_MS, 8000),

  adminSecret: process.env.ADMIN_SECRET || (isProduction ? '' : 'hydra-dev-secret-2026'),
  hasCustomSecret: Boolean(process.env.ADMIN_SECRET),

  /** Tamaño máximo de página del panel y de los catálogos. */
  pageSize: Math.min(Math.max(int(process.env.PAGE_SIZE, 24), 1), 100),

  addon: {
    id: process.env.ADDON_ID || 'community.hydra.vault2',
    version: '2.0.0',
    name: process.env.ADDON_NAME || 'Hydra Vault 2',
    description:
      'Tu bóveda compartida para Stremio: dramas asiáticos, anime, series y películas con varias versiones ' +
      '(audio, subtítulos y calidad) servidas desde Supabase. Incluye buscador propio y panel de administración.',
    contactEmail: process.env.ADDON_CONTACT || 'contact@hydratorrents.com',
    logo: '/favicon.svg'
  }
};

config.databaseMode = config.supabaseUrl && config.supabaseKey
  ? (process.env.SUPABASE_SERVICE_ROLE_KEY ? 'read-write' : 'read-only')
  : 'memory';

/**
 * true cuando el servidor puede escribir: con service_role en Supabase
 * o en modo memoria (datos demo de desarrollo).
 */
config.canWrite = config.databaseMode !== 'read-only';

module.exports = config;
