# 🐉 Hydra Vault 3 — Addon de Stremio (MP4 + HLS) con Supabase

Addon comunitario de Stremio con **bóveda propia de enlaces de vídeo**: guardas una URL **MP4** o **HLS (.m3u8)** de una película, episodio o capítulo desde el panel y aparece al instante en Stremio, con todas sus versiones (audio, subtítulos, calidad) agrupadas bajo una sola ficha. Los datos viven en **Supabase (PostgreSQL)** y los catálogos se gestionan desde el propio panel.

> **Desde la versión 3 solo se aceptan MP4 y HLS.** No hay magnets, torrents, hashes ni seeders: el esquema, la API y el panel rechazan cualquier otro enlace.

---

## Índice

- [Qué cambia respecto a la versión anterior](#qué-cambia-respecto-a-la-versión-anterior)
- [Arquitectura](#arquitectura)
- [Puesta en marcha (5 minutos)](#puesta-en-marcha-5-minutos)
- [Base de datos](#base-de-datos)
- [Variables de entorno](#variables-de-entorno)
- [El panel (`/admin`)](#el-panel-admin)
- [Catálogos dinámicos](#catálogos-dinámicos)
- [Cómo resuelve Stremio cada petición](#cómo-resuelve-stremio-cada-petición)
- [API](#api)
- [Despliegue](#despliegue)
- [Pruebas](#pruebas)
- [Migrar datos de la versión anterior](#migrar-datos-de-la-versión-anterior)
- [Solución de problemas](#solución-de-problemas)

---

## Qué cambia respecto a la versión anterior

| Antes | Ahora (Hydra Vault 3) |
| --- | --- |
| **Magnets y torrents** (`magnet`, `infoHash`, seeders) | **Solo MP4 y HLS**: columna `url` + `format` (`mp4` \| `hls`), con `CHECK` de esquema y de `.m3u8` |
| PostgreSQL en Layerbase con cliente `pg` | **Supabase** vía PostgREST (`fetch`), RLS y esquema versionado |
| Tabla plana `hydra_vault` | `vault_entries` + `vault_catalogs` + vistas `vault_catalog_items` y `vault_formats` |
| Catálogos fijos en el manifiesto | **Catálogos en la base**, con filtro de formato incluido |
| Seis scrapers de webs torrent | Sin scraping: solo lo que hay en tu bóveda |
| API `/api/admin/add`, `/list`, `/delete`, `/import` | `/api/admin/entries`, `/api/admin/entry`, `/api/admin/catalogs`, `/api/admin/stats` |
| Panel con secciones duplicadas | Panel con pestañas: **Añadir · Datos · Catálogos · Estado** |

---

## Arquitectura

```
src/
  app.js                 Express: estáticos, API y protocolo de Stremio
  config.js              Configuración y modo de datos (memory / read-only / read-write)
  db/
    index.js             Elige implementación y expone una API única
    supabase.js          Capa de datos sobre PostgREST
    memory.js            Implementación en memoria (desarrollo y pruebas)
    demo.js              Datos de ejemplo (hashes ficticios)
  lib/
    rest.js              Cliente PostgREST con timeouts y traducción de errores
    ids.js               IDs de IMDb/TMDb/Kitsu/AniList/custom y parseo de IDs de Stremio
    episodes.js          Reglas de temporada/episodio/pack y emparejamiento
    links.js             MP4/HLS: detección de formato, validación y Stream
    presentation.js      Nombres limpios, pósteres y tipos de Stremio
  http/
    adminAuth.js         x-admin-secret en tiempo constante
    validation.js        Validación del formulario y de los catálogos
  stremio/
    manifest.js          Manifiesto dinámico desde vault_catalogs
    catalogHandler.js    /catalog/:type/:id.json
    metaHandler.js       /meta/:type/:id.json (episodios reales)
    streamHandler.js     /stream/:type/:id.json
  routes/stremio.js      Rutas de Stremio
api/                     Entradas serverless para Vercel + API del panel
public/                  Landing y panel (HTML/CSS/JS sin build)
supabase/schema.sql      Esquema completo, idempotente
scripts/                 check-config y migración desde Layerbase
test/                    Unitarias, integración HTTP, esquema y capa Supabase
```

- **Runtime:** Node 18+ · Express 4 · sin frameworks en el navegador.
- **Base de datos:** Supabase (PostgREST). El servidor usa la **service_role key**; el navegador nunca la ve.
- **Vídeo:** enlaces http(s) `.mp4` (progresivo) o `.m3u8` (HLS).

---

## Puesta en marcha (5 minutos)

### 1. Crea el proyecto en Supabase

1. Entra en [supabase.com](https://supabase.com) → **New project**.
2. Copia en **Project Settings → API**:
   - `Project URL` → `SUPABASE_URL`
   - `service_role` (secreta) → `SUPABASE_SERVICE_ROLE_KEY`
3. Abre **SQL Editor**, pega el contenido de [`supabase/schema.sql`](supabase/schema.sql) y pulsa **Run**. Es idempotente: puedes repetirlo.

### 2. Configura y arranca

```bash
git clone https://github.com/noe359866-code/Hydra-Vault.git
cd Hydra-Vault
npm install
cp .env.example .env      # rellena SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY y ADMIN_SECRET
npm run check             # comprueba variables + esquema
npm start                 # http://localhost:7000
```

Rutas locales:

| Ruta | Qué es |
| --- | --- |
| `/` | Landing con el enlace de instalación |
| `/manifest.json` | Manifiesto de Stremio |
| `/admin` | Panel de administración |
| `/api/health` | Estado de la base y del addon |

### 3. Instala en Stremio

Abre la landing, pulsa **Instalar en Stremio** o copia `https://tu-dominio/manifest.json` y pégalo en Stremio → Addons → *Install from URL*.

Sin variables de entorno el servidor arranca en **modo memoria** con datos de ejemplo (URLs de prueba) para poder probar el panel sin base de datos.

---

## Base de datos

### `vault_entries` — cada versión reproducible

| Columna | Tipo | Notas |
| --- | --- | --- |
| `id` | `bigint identity` | PK |
| `imdb_id`, `tmdb_id`, `kitsu_id`, `anilist_id`, `custom_id` | `text` | Con `CHECK` de formato; todos opcionales |
| `kind` | `text` | `movie` · `series` · `anime` · `drama` |
| `title` | `text` | Nombre del release tal como lo pegues |
| `original_title`, `year`, `genres[]`, `description` | | Metadatos opcionales |
| `season`, `episode`, `episode_title`, `is_pack` | | Ver reglas abajo |
| `platform`, `poster_url`, `background_url` | | Viki, iQiyi, Netflix, Hydra… |
| `url` | `text` | **Obligatoria**, solo `http(s)` |
| `format` | `text` | `mp4` \| `hls` (se deduce de la URL si no se indica) |
| `quality`, `audio_lang`, `subtitles`, `size` | | Se muestran en el stream |
| `source`, `notes` | | Trazabilidad |
| `created_at`, `updated_at` | `timestamptz` | `updated_at` lo mantiene un trigger |
| `group_key` | **generada** | `imdb` → `kitsu:ID` → `tmdb:ID` → `anilist:ID` → `hv:custom` → `hv:ID` |

Reglas que impone la base (y valida también la API):

- **Solo MP4 y HLS**: `url ~* '^https?://'`, `format in ('mp4','hls')` y, si es HLS, la URL debe terminar en `.m3u8` (o llevar `?format=m3u8`). Los magnets se rechazan.
- **Película**: sin temporada ni episodio.
- **Serie / drama**: temporada + episodio, o solo temporada marcando **pack**.
- **Anime**: capítulo obligatorio; temporada opcional (numeración absoluta o por temporada).
- **Duplicados exactos** (misma URL + episodio + calidad + audio + subtítulos) → bloqueados por índice único. El mismo episodio **sí** puede repetirse con otra calidad, audio o subtítulos: son *versiones*. También puedes guardar la misma película una vez en MP4 y otra en HLS.

### `vault_catalogs` — lo que ve Stremio

`id`, `name`, `kind`, filtros opcionales (`filter_platform`, `filter_audio`, `filter_quality`, **`filter_format`** (`mp4`/`hls`), `filter_genre`), `genre_options[]`, `position`, `enabled`.

El SQL crea cinco catálogos: dramas, anime, películas, series y **`hv_hls`** (solo manifiestos `.m3u8`).

### Vistas

- `vault_catalog_items`: una fila **por título** (la versión más reciente de cada `group_key`).
- `vault_formats`: cuántas entradas hay en MP4 y en HLS, y cuándo se añadió la última.

### Seguridad

RLS activo: lectura pública (el addon lee sin autenticar) y escritura solo con la `service_role` key, que se salta RLS. La `anon key` no puede escribir.

---

## Variables de entorno

| Variable | Obligatoria | Descripción |
| --- | --- | --- |
| `SUPABASE_URL` | sí (producción) | URL del proyecto |
| `SUPABASE_SERVICE_ROLE_KEY` | sí para escribir | Clave secreta de servidor |
| `SUPABASE_KEY` | no | Clave anon si no usas service_role (solo lectura) |
| `ADMIN_SECRET` | sí en producción | Clave del panel (`x-admin-secret`) |
| `PORT` | no | Puerto en modo Express (7000) |
| `SUPABASE_TIMEOUT_MS` | no | Timeout por consulta (8000) |
| `NODE_ENV` | no | `production` exige `ADMIN_SECRET` |

**Modos de datos** (visibles en `/api/health`):

| Modo | Cuándo | Escritura |
| --- | --- | --- |
| `read-write` | `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` | sí |
| `read-only` | solo `SUPABASE_URL` + `SUPABASE_KEY` | no (la API responde 503) |
| `memory` | sin variables | sí, en memoria y sin persistencia |

---

## El panel (`/admin`)

1. **Clave**: pega `ADMIN_SECRET` una vez; se guarda en `localStorage`.
2. **Añadir**: pega el enlace MP4 o HLS.
   - Se detecta el **formato** por la extensión (`.mp4` → MP4, `.m3u8` → HLS); si el CDN no lleva extensión, elige el formato en el desplegable. Los magnets y torrents se rechazan con un aviso.
   - Se rellenan solos el título (a partir del nombre del archivo), la calidad, el audio, los subtítulos, la plataforma y la temporada/episodio (`S01E03`, `1x03`, `Capítulo 12`, `Nombre - 05`).
   - Tipo con botones: **Drama · Anime · Serie · Película**. En serie/drama la temporada y el episodio son obligatorios; en anime solo el capítulo. El check **pack de temporada** sirve para temporadas completas.
   - IDs: pega el ID o la URL de ficha de IMDb, TMDb, Kitsu y AniList, o inventa un **ID personalizado** (se agrupa como `hv:tu-id`).
   - `Ctrl + Enter` guarda. Tras guardar, el formulario avanza al episodio siguiente conservando tipo, temporada e IDs.
3. **Datos**: buscador, filtro por tipo, selección múltiple y borrado (individual o en lote).
4. **Catálogos**: crear, renombrar, reordenar, ocultar o eliminar catálogos. El manifiesto se actualiza en la siguiente carga de Stremio.
5. **Estado**: contadores por tipo, modo de datos y un atajo para abrir un catálogo en JSON.

Errores habituales del panel:

| HTTP | Significado |
| --- | --- |
| `401` | `x-admin-secret` incorrecto o ausente |
| `409` | Ya existe una versión idéntica de ese episodio |
| `400` | Datos incoherentes (episodio sin temporada, enlace inválido, año fuera de rango…) |
| `503` | Falta `ADMIN_SECRET` o falta la `service_role` key |

---

## Catálogos dinámicos

El manifiesto se construye en cada petición desde `vault_catalogs`:

```json
{
  "id": "hv_dramas",
  "type": "series",
  "name": "Hydra · Dramas asiáticos",
  "extra": [
    { "name": "genre", "isRequired": false, "options": ["All", "Viki", "iQiyi", "Latino"] },
    { "name": "search", "isRequired": false },
    { "name": "skip", "isRequired": false }
  ]
}
```

- Un catálogo `kind = series` sirve series **y dramas**.
- `genre_options` alimenta el filtro de Stremio; `filter_*` limita el propio catálogo (por ejemplo, un catálogo solo con `platform = Viki`).
- Ocultar un catálogo (`enabled = false`) lo quita del manifiesto y devuelve `{"metas":[]}` si alguien pide su URL.

---

## Cómo resuelve Stremio cada petición

| Petición | Comportamiento |
| --- | --- |
| `/catalog/series/hv_dramas.json` | Metas agrupadas por título desde la vista |
| `/catalog/movie/hv_movies.json/search=dune&skip=40` | Filtra por título y pagina |
| `/catalog/movie/hv_hls.json` | Solo lo que tiene versión HLS (`filter_format = 'hls'`) |
| `/meta/series/tt0944947.json` | Todos los episodios reales guardados (`videos[]`) |
| `/meta/anime/kitsu:46474.json` | Capítulos con ID `kitsu:46474:5` |
| `/stream/movie/tt15239678.json` | Todas las versiones (4K, 1080p, audios…) |
| `/stream/series/tt0944947:5:14.json` | Ese episodio primero y, detrás, los packs de la temporada |

Cada stream es un enlace directo (`url`), sin `infoHash`:

- nombre `Plataforma · MP4|HLS · Calidad`;
- título con audio, subtítulos, tamaño y episodio;
- `behaviorHints.notWebReady: true` (para que Stremio use su reproductor nativo);
- en HLS se añade `proxyHeaders` con el `Referer`;
- `bingeGroup` (incluye el formato) y `videoSize` cuando el tamaño se puede interpretar.

---

## API

Todas las rutas `/api/admin/*` requieren `x-admin-secret`.

| Método y ruta | Descripción |
| --- | --- |
| `GET /api/admin/entries?search=&kind=&page=&limit=` | Listado paginado |
| `POST /api/admin/entries` | Crea una versión (ver campos abajo) |
| `DELETE /api/admin/entries` · `{ "ids": [1,2] }` | Borra en lote |
| `GET /api/admin/entry?id=1` | Detalle |
| `PATCH /api/admin/entry?id=1` | Actualización parcial revalidada |
| `DELETE /api/admin/entry?id=1` | Borra un registro |
| `GET /api/admin/catalogs` | Todos los catálogos |
| `POST /api/admin/catalogs` | Crea catálogo |
| `PATCH /api/admin/catalogs?id=hv_series` | Activa, oculta, renombra, reordena |
| `DELETE /api/admin/catalogs?id=hv_series` | Elimina el catálogo (no las entradas) |
| `GET /api/admin/stats` | Contadores |
| `GET /api/health` | Estado público |

Cuerpo mínimo de `POST /api/admin/entries`:

```json
{
  "kind": "series",
  "title": "The Glory S01E03 1080p Viki Dual Latino",
  "url": "https://cdn.ejemplo.com/the-glory/s01e03.mp4",
  "format": "mp4",
  "imdb_id": "tt21344706",
  "season": 1,
  "episode": 3,
  "quality": "1080p",
  "audio_lang": "Latino",
  "subtitles": "Español",
  "size": "1.6 GB"
}
```

`format` es opcional: se deduce de la URL. Para HLS usa una URL `.m3u8`.

Errores al guardar (400): enlace que no es http(s), magnet/torrent, formato no reconocido (`mkv`, `webm`, página HTML…), episodio sin temporada o formato distinto de `mp4`/`hls`.

---

## Despliegue

### Vercel

1. Importa el repositorio en Vercel.
2. Añade `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` y `ADMIN_SECRET` en **Environment Variables**.
3. Deploy. `vercel.json` enruta estáticos, API y el resto al Express serverless (`api/index.js`).

> Al cambiar variables de entorno hay que **redesplegar** para que producción las tome.

### VPS / Docker / Railway

```bash
npm install --omit=dev
NODE_ENV=production npm start
```

El servidor escucha en `0.0.0.0:$PORT`.

---

## Pruebas

```bash
npm test                # integración HTTP en modo memoria (31 pruebas)
node test/unit.test.js  # unitarias de IDs, episodios, enlaces MP4/HLS y validación (33)
node test/repo.test.js  # capa Supabase con PostgREST simulado (20)
npm run test:sql        # esquema real ejecutado con pg-mem (21)
```

El test de esquema comprueba el rechazo de magnets, esquemas no http(s), formatos distintos de `mp4`/`hls`, HLS sin `.m3u8`, la unicidad de versiones y la vista `vault_formats`. `pg-mem` no implementa `pg_trgm`, RLS, triggers plpgsql ni `jsonb_build_object()`; esas partes se omiten (se listan al final) y el resto se ejecuta tal cual.

---

## Migrar datos de la versión anterior

`scripts/migrate-layerbase.js` copia `hydra_vault` (Layerbase) a `vault_entries` mapeando `type → kind`, `source_platform → platform` y detectando packs. **Solo importa las filas cuyo enlace sea `.mp4` o `.m3u8`**; los magnets se cuentan y se omiten:

```bash
npm install                    # incluye pg (devDependency)
LAYERBASE_DATABASE_URL=postgres://… \
SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
node scripts/migrate-layerbase.js --dry-run   # ver qué se importaría

# cuando el resumen te cuadre:
node scripts/migrate-layerbase.js
```

El resumen final indica importadas, duplicadas, sin título, **no MP4/HLS** y fallidas. Si vienes de la v2 con la tabla ya creada, el propio `schema.sql` incluye al final un bloque comentado para renombrar `magnet → url` y marcar los enlaces válidos.

---

## Solución de problemas

| Síntoma | Causa probable | Solución |
| --- | --- | --- |
| `/api/health` dice `memory` | Faltan variables | Revisa `.env` y reinicia; en Vercel, redeploy |
| El panel dice «clave incorrecta» | `ADMIN_SECRET` distinto | Borra la clave en el panel y vuelve a guardarla |
| `503` al guardar | Falta `SUPABASE_SERVICE_ROLE_KEY` | Añádela al servidor (no al navegador) |
| «La base no está inicializada» | Falta el esquema | Ejecuta `supabase/schema.sql` |
| «Solo se aceptan MP4 o HLS» | Pegaste un magnet, un `.mkv` o una página | Usa la URL directa del `.mp4` o del `.m3u8` |
| Un título aparece dos veces | Tiene IDs distintos | Usa siempre el mismo ID (o un custom) por título |
| Los episodios no salen en Stremio | Faltan temporada/episodio | Corrige el registro en **Datos** |
| Cambio un catálogo y no se ve | Caché de Stremio | Recarga el addon / reinicia Stremio |

---

## Licencia

MIT — ver [LICENSE](LICENSE).
