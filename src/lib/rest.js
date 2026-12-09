/**
 * Cliente mínimo de PostgREST para Supabase, basado en fetch.
 *
 * No usamos @supabase/supabase-js en el servidor porque solo necesitamos
 * `select`, `insert`, `update`, `delete` y `rpc`: fetch es más ligero de cargar
 * en cada función serverless y deja a la vista las consultas exactas.
 *
 * Los filtros se expresan ya en sintaxis PostgREST:
 *   ['imdb_id', 'eq.tt123']           → imdb_id=eq.tt123
 *   ['group_key', 'in.(tt1,tt2)']     → group_key=in.(tt1,tt2)
 *   ['or', '(title.ilike.*dune*,...)']→ or=(...)
 */

class RestError extends Error {
  constructor(message, { status = 0, code = '', details = '', hint = '' } = {}) {
    super(message);
    this.name = 'RestError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.hint = hint;
  }
}

function encodeValue(value) {
  return String(value);
}

class RestClient {
  constructor({ url, key, timeoutMs = 8000 }) {
    this.url = String(url || '').replace(/\/+$/, '');
    this.key = key || '';
    this.timeoutMs = timeoutMs;
  }

  get configured() {
    return Boolean(this.url && this.key);
  }

  async request(path, { method = 'GET', query = null, body = undefined, prefer = null, timeoutMs = null } = {}) {
    if (!this.configured) {
      throw new RestError('Supabase no está configurado (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).', { status: 503 });
    }

    let url = `${this.url}/rest/v1/${path}`;
    if (query && query.length) {
      const params = new URLSearchParams();
      for (const [key, value] of query) params.append(key, encodeValue(value));
      url += `?${params.toString()}`;
    }

    const headers = {
      apikey: this.key,
      Authorization: `Bearer ${this.key}`,
      Accept: 'application/json'
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (prefer) headers.Prefer = prefer;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs || this.timeoutMs);

    let response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
        cache: 'no-store'
      });
    } catch (error) {
      if (error.name === 'AbortError') {
        throw new RestError(`La base de datos no respondió en ${timeoutMs || this.timeoutMs} ms.`, { status: 504 });
      }
      throw new RestError(`No se pudo conectar con Supabase: ${error.message}`, { status: 502 });
    } finally {
      clearTimeout(timer);
    }

    const text = await response.text();
    let payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch (_) {
        payload = text;
      }
    }

    if (!response.ok) {
      const message = payload && typeof payload === 'object'
        ? (payload.message || payload.error_description || payload.error || response.statusText)
        : (response.statusText || 'Error de Supabase');
      throw new RestError(message, {
        status: response.status,
        code: payload && payload.code ? String(payload.code) : '',
        details: payload && payload.details ? String(payload.details) : '',
        hint: payload && payload.hint ? String(payload.hint) : ''
      });
    }

    const count = response.headers.get('content-range');
    return {
      data: payload,
      count: count && count.includes('/') ? Number(count.split('/')[1]) : null,
      status: response.status
    };
  }

  /** SELECT. `filters` es un array de pares [columna, expresión]. */
  select(table, { columns = '*', filters = [], order = null, limit = null, offset = null, count = false, head = false } = {}) {
    const query = [['select', columns], ...filters];
    if (order) query.push(['order', order]);
    if (limit !== null) query.push(['limit', String(limit)]);
    if (offset) query.push(['offset', String(offset)]);
    return this.request(table, {
      query,
      method: head ? 'HEAD' : 'GET',
      prefer: count ? 'count=exact' : null
    });
  }

  /** INSERT (una fila u objeto, o un array). Devuelve las filas creadas. */
  insert(table, rows, { onConflict = null, ignoreDuplicates = false } = {}) {
    const query = onConflict ? [['on_conflict', onConflict]] : [];
    const prefer = ignoreDuplicates
      ? 'return=representation,resolution=ignore-duplicates'
      : 'return=representation';
    return this.request(table, { method: 'POST', query, body: rows, prefer });
  }

  /** UPDATE con filtros. Devuelve las filas actualizadas. */
  update(table, values, filters) {
    return this.request(table, {
      method: 'PATCH',
      query: filters,
      body: values,
      prefer: 'return=representation'
    });
  }

  /** DELETE con filtros. Devuelve las filas eliminadas. */
  delete(table, filters) {
    return this.request(table, {
      method: 'DELETE',
      query: filters,
      prefer: 'return=representation'
    });
  }

  /** Llama a una función RPC de Postgres. */
  rpc(fn, args = {}) {
    return this.request(`rpc/${fn}`, { method: 'POST', body: args });
  }
}

module.exports = { RestClient, RestError };
