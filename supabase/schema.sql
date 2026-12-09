-- ============================================================================
-- HYDRA VAULT 3 · Esquema de base de datos para Supabase (PostgreSQL 15+)
-- ----------------------------------------------------------------------------
-- Cambio de modelo: SOLO se aceptan enlaces de vídeo MP4 y HLS (.m3u8).
-- No hay torrents, magnets, hashes ni seeders.
--
-- Pégalo completo en el SQL Editor de tu proyecto de Supabase.
-- Es idempotente: puedes ejecutarlo varias veces sin perder datos.
--
-- Tablas
--   public.vault_entries   → cada enlace reproducible (MP4/HLS) de una película,
--                            episodio o capítulo, con su versión técnica.
--   public.vault_catalogs  → catálogos que se publican en Stremio (dinámicos).
-- Vistas
--   public.vault_catalog_items → una fila por título (la versión más reciente).
--   public.vault_formats       → pequeño resumen de cuántos MP4 y HLS hay.
-- ============================================================================

create extension if not exists pg_trgm;

-- ----------------------------------------------------------------------------
-- 1. Entradas (enlaces de vídeo)
-- ----------------------------------------------------------------------------
create table if not exists public.vault_entries (
  id              bigint generated always as identity primary key,

  -- Identificadores multiplataforma. Todas las columnas admiten NULL.
  imdb_id         text,
  tmdb_id         text,
  kitsu_id        text,
  anilist_id      text,
  custom_id       text,

  -- Contenido
  kind            text not null check (kind in ('movie', 'series', 'anime', 'drama')),
  title           text not null check (char_length(title) between 1 and 1000),
  original_title  text,
  year            smallint check (year is null or (year between 1888 and 2100)),
  season          smallint check (season is null or season >= 0),
  episode         smallint check (episode is null or episode >= 1),
  episode_title   text,
  is_pack         boolean not null default false,
  platform        text not null default 'Hydra',
  poster_url      text,
  background_url  text,
  description     text,
  genres          text[] not null default '{}',

  -- Enlace de vídeo: MP4 directo o HLS (.m3u8). Solo http(s).
  url             text not null check (char_length(url) between 10 and 10000),
  format          text not null default 'mp4' check (format in ('mp4', 'hls')),

  -- Detalles técnicos
  quality         text not null default '1080p',
  audio_lang      text not null default 'Multi',
  subtitles       text not null default 'Multi',
  size            text not null default 'N/D',

  -- Trazabilidad
  source          text not null default 'manual',
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  -- Clave que agrupa todos los episodios/versiones de un mismo título en Stremio.
  -- Es un campo generado: no se inserta ni se actualiza a mano.
  group_key text generated always as (
    coalesce(
      nullif(imdb_id, ''),
      case when kitsu_id   is not null and kitsu_id   <> '' then 'kitsu:'   || kitsu_id   end,
      case when tmdb_id    is not null and tmdb_id    <> '' then 'tmdb:'    || tmdb_id    end,
      case when anilist_id is not null and anilist_id <> '' then 'anilist:' || anilist_id end,
      case when custom_id  is not null and custom_id  <> '' then 'hv:'      || custom_id  end,
      'hv:' || id::text
    )
  ) stored,

  -- Solo enlaces web reproducibles.
  constraint vault_entries_url_scheme check (url ~* '^https?://'),

  -- Forma coherente según el tipo:
  --   película            → sin temporada ni episodio
  --   serie / drama       → temporada + episodio, o solo temporada (pack completo)
  --   anime               → capítulo (temporada opcional)
  constraint vault_entries_shape check (
    (kind = 'movie' and season is null and episode is null and is_pack = false)
    or (kind in ('series', 'drama') and (episode is null or season is not null))
    or (kind = 'anime')
  ),

  -- Formato de IDs cuando están presentes.
  constraint vault_entries_imdb_format check (imdb_id is null or imdb_id ~ '^tt[0-9]{4,}$'),
  constraint vault_entries_custom_format check (custom_id is null or custom_id ~ '^[A-Za-z0-9._-]{1,100}$'),
  constraint vault_entries_tmdb_format check (tmdb_id is null or tmdb_id ~ '^[0-9]{1,20}$'),
  constraint vault_entries_kitsu_format check (kitsu_id is null or kitsu_id ~ '^[0-9]{1,20}$'),
  constraint vault_entries_anilist_format check (anilist_id is null or anilist_id ~ '^[0-9]{1,20}$'),

  -- Un enlace HLS debería terminar en .m3u8 (o declararlo explícitamente en `format`).
  constraint vault_entries_hls_hint check (
    format <> 'hls' or url ~* '\.m3u8(\?|#|$)' or url ~* '(\?|&)format=m3u8'
  )
);

comment on table public.vault_entries is 'Cada fila es una versión reproducible de una película, episodio o capítulo: un enlace MP4 o HLS.';
comment on column public.vault_entries.url is 'URL http(s) del vídeo: archivo .mp4 o manifiesto .m3u8.';
comment on column public.vault_entries.format is 'mp4 (archivo progresivo) o hls (manifiesto .m3u8).';
comment on column public.vault_entries.group_key is 'ID con el que Stremio agrupa el título (IMDb, kitsu:ID, tmdb:ID, hv:custom o hv:ID).';

-- Un mismo enlace puede repetirse solo si cambia la versión técnica (calidad/audio/subs)
-- o el episodio. Evita duplicados exactos por doble clic.
create unique index if not exists vault_entries_unique_version_idx
  on public.vault_entries (
    md5(url),
    (coalesce(season, -1)),
    (coalesce(episode, -1)),
    lower(quality),
    lower(audio_lang),
    lower(subtitles)
  );

create index if not exists vault_entries_imdb_idx      on public.vault_entries (imdb_id);
create index if not exists vault_entries_kitsu_idx     on public.vault_entries (kitsu_id);
create index if not exists vault_entries_anilist_idx   on public.vault_entries (anilist_id);
create index if not exists vault_entries_tmdb_idx      on public.vault_entries (tmdb_id);
create index if not exists vault_entries_custom_idx    on public.vault_entries (custom_id);
create index if not exists vault_entries_group_idx     on public.vault_entries (group_key);
create index if not exists vault_entries_kind_idx      on public.vault_entries (kind);
create index if not exists vault_entries_format_idx    on public.vault_entries (format);
create index if not exists vault_entries_created_idx   on public.vault_entries (created_at desc);
create index if not exists vault_entries_seasons_idx   on public.vault_entries (group_key, season, episode);

-- Búsqueda aproximada por título (tolera errores de tipeo).
create index if not exists vault_entries_search_trgm_idx
  on public.vault_entries
  using gin ((title || ' ' || coalesce(original_title, '') || ' ' || coalesce(episode_title, '')) gin_trgm_ops);

-- updated_at automático
create or replace function public.vault_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists vault_entries_touch on public.vault_entries;
create trigger vault_entries_touch
  before update on public.vault_entries
  for each row execute function public.vault_touch_updated_at();

-- ----------------------------------------------------------------------------
-- 2. Catálogos dinámicos (se publican en el manifiesto de Stremio)
-- ----------------------------------------------------------------------------
create table if not exists public.vault_catalogs (
  id              text primary key check (id ~ '^[a-z0-9_]{3,40}$'),
  name            text not null check (char_length(name) between 1 and 80),
  kind            text not null check (kind in ('movie', 'series', 'anime')),
  description     text,
  filter_platform text,
  filter_audio    text,
  filter_quality  text,
  filter_format   text check (filter_format is null or filter_format in ('mp4', 'hls')),
  filter_genre    text,
  genre_options   text[] not null default '{}',
  position        smallint not null default 100,
  enabled         boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

comment on table public.vault_catalogs is 'Catálogos que el addon publica en Stremio. Se gestionan desde /admin.';

create index if not exists vault_catalogs_position_idx on public.vault_catalogs (position, id);

drop trigger if exists vault_catalogs_touch on public.vault_catalogs;
create trigger vault_catalogs_touch
  before update on public.vault_catalogs
  for each row execute function public.vault_touch_updated_at();

-- Catálogos por defecto (no sobrescribe los que ya existan).
insert into public.vault_catalogs (id, name, kind, description, genre_options, position)
values
  ('hv_dramas', 'Hydra · Dramas asiáticos', 'series',
   'Dramas de Viki, iQiyi y plataformas asiáticas, en MP4 o HLS.',
   array['Viki', 'iQiyi', 'Latino', 'Castellano', 'Sub Español', 'Chino', 'Coreano', 'Japonés', 'Portugués'], 10),
  ('hv_anime', 'Hydra · Anime', 'anime',
   'Anime con audio latino, japonés subtitulado y doblajes.',
   array['Latino', 'Jap/Sub', 'Multi', 'Inglés', 'Chino'], 20),
  ('hv_movies', 'Hydra · Películas', 'movie',
   'Cine, rarezas y estrenos en MP4 o HLS.',
   array['4K', '1080p', '720p', 'Latino', 'Castellano', 'VOSE', 'Europa', 'América'], 30),
  ('hv_series', 'Hydra · Series', 'series',
   'Series y dramas con varias versiones de audio.',
   array['Viki', 'iQiyi', 'Latino', 'Castellano', 'Inglés', 'Multi'], 40),
  ('hv_hls', 'Hydra · HLS en directo', 'movie',
   'Solo manifiestos .m3u8 (HLS): ideal para enlaces en vivo o por segmentos.',
   array[]::text[], 50)
on conflict (id) do nothing;

-- El catálogo de HLS filtra por formato.
update public.vault_catalogs
   set filter_format = 'hls'
 where id = 'hv_hls'
   and filter_format is null;

-- ----------------------------------------------------------------------------
-- 3. Vistas para Stremio
-- ----------------------------------------------------------------------------
create or replace view public.vault_catalog_items as
select distinct on (group_key)
  id, group_key, imdb_id, tmdb_id, kitsu_id, anilist_id, custom_id,
  kind, title, original_title, year, season, episode, episode_title, is_pack,
  platform, poster_url, background_url, description, genres,
  url, format, quality, audio_lang, subtitles, size, created_at
from public.vault_entries
order by group_key, created_at desc, id desc;

comment on view public.vault_catalog_items is 'Una fila por título, la versión más reciente. La usa /catalog de Stremio.';

create or replace view public.vault_formats as
select
  format,
  count(*)::int as entries,
  count(distinct group_key)::int as titles,
  max(created_at) as last_added
from public.vault_entries
group by format;

comment on view public.vault_formats is 'Resumen de cuántas entradas hay en MP4 y en HLS.';

-- ----------------------------------------------------------------------------
-- 4. Seguridad (RLS)
--    Lectura pública (el addon lee sin autenticar) y escritura solo con
--    la SERVICE ROLE KEY, que se salta RLS. La ANON KEY no puede escribir.
-- ----------------------------------------------------------------------------
alter table public.vault_entries  enable row level security;
alter table public.vault_catalogs enable row level security;

drop policy if exists "vault_entries_public_read" on public.vault_entries;
create policy "vault_entries_public_read"
  on public.vault_entries for select
  using (true);

drop policy if exists "vault_catalogs_public_read" on public.vault_catalogs;
create policy "vault_catalogs_public_read"
  on public.vault_catalogs for select
  using (true);

-- ----------------------------------------------------------------------------
-- 5. Utilidades
-- ----------------------------------------------------------------------------

-- ¿El esquema está instalado y accesible? Devuelve la versión esperada.
create or replace function public.vault_health()
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'schema_version', 3,
    'entries', (select count(*) from public.vault_entries),
    'catalogs', (select count(*) from public.vault_catalogs where enabled),
    'formats', (select coalesce(jsonb_object_agg(format, entries), '{}'::jsonb) from public.vault_formats),
    'now', now()
  );
$$;

grant execute on function public.vault_health() to anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 6. (Opcional) Migración de datos de la versión 2
--    Si ya tenías la tabla con magnets, esto renombra la columna y marca los
--    enlaces válidos. Los magnets se quedan con format NULL y NO se publican.
--    Descomenta solo si vienes de la v2 con la tabla `vault_entries` ya creada.
-- ----------------------------------------------------------------------------
-- alter table public.vault_entries add column if not exists url text;
-- update public.vault_entries
--    set url = magnet
--  where url is null and magnet ~* '^https?://';
-- update public.vault_entries
--    set format = case when url ~* '\.m3u8(\?|#|$)' then 'hls' else 'mp4' end,
--        source = coalesce(source, 'migrado-v2')
--  where format is null and url is not null;
-- alter table public.vault_entries drop column if exists magnet;
-- alter table public.vault_entries drop column if exists seeders;
