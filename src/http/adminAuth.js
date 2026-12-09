/**
 * Autenticación del panel: header `x-admin-secret` comparado en tiempo constante.
 * Si ADMIN_SECRET no está configurado, la API responde 503 (nunca se abre sola).
 */

const crypto = require('crypto');

function matchesSecret(candidate, expected) {
  if (typeof candidate !== 'string' || typeof expected !== 'string' || !candidate || !expected) return false;
  const left = Buffer.from(candidate, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * Middleware de Express/servless para /api/admin/*.
 * Uso: router.use(requireAuth) o como handler previo en cada endpoint.
 */
function requireAdmin(config) {
  return function adminGuard(req, res) {
    res.setHeader('Cache-Control', 'no-store');

    if (!config.adminSecret) {
      res.status(503).json({ success: false, error: 'ADMIN_SECRET no está configurado en el servidor.' });
      return false;
    }
    if (!matchesSecret(req.headers['x-admin-secret'], config.adminSecret)) {
      res.status(401).json({ success: false, error: 'Unauthorized: clave de administrador incorrecta o ausente.' });
      return false;
    }
    if (!config.canWrite) {
      res.status(503).json({ success: false, error: 'Falta SUPABASE_SERVICE_ROLE_KEY: la base está en modo solo lectura.' });
      return false;
    }
    return true;
  };
}

module.exports = { matchesSecret, requireAdmin };
