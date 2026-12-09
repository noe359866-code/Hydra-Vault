/**
 * Datos demo del modo memoria.
 *
 * ⚠️ Los hashes se generan con SHA-1 del título: son válidos de formato pero NO
 * corresponden a torrents reales. Solo sirven para probar el panel y Stremio.
 */

const crypto = require('crypto');
const { buildMagnet } = require('../lib/links');

function demoMagnet(seed, name) {
  const hash = crypto.createHash('sha1').update(`hydra-demo:${seed}`).digest('hex');
  return { magnet: buildMagnet(hash, name), hash };
}

function entry(input) {
  return { ...demoMagnet(input.title + (input.episode || ''), input.title), ...input, source: 'demo' };
}

const DEMO_ENTRIES = [
  entry({
    imdb_id: 'tt21344706', tmdb_id: '136283', custom_id: 'the-glory',
    kind: 'drama', title: 'The Glory (La Gloria) S01E03 1080p Viki Dual Latino',
    season: 1, episode: 3, episode_title: 'Episodio 3',
    platform: 'Viki', quality: '1080p', audio_lang: 'Latino / Coreano', subtitles: 'Español',
    size: '1.6 GB', seeders: 85, genres: ['Drama', 'Venganza']
  }),
  entry({
    imdb_id: 'tt21344706', tmdb_id: '136283', custom_id: 'the-glory',
    kind: 'drama', title: 'The Glory (La Gloria) S01E03 1080p Viki VOSE',
    season: 1, episode: 3, episode_title: 'Episodio 3',
    platform: 'Viki', quality: '1080p', audio_lang: 'Coreano', subtitles: 'Español',
    size: '1.5 GB', seeders: 42, genres: ['Drama', 'Venganza']
  }),
  entry({
    imdb_id: 'tt21344706', tmdb_id: '136283', custom_id: 'the-glory',
    kind: 'drama', title: 'The Glory (La Gloria) S01E04 1080p Viki Dual Latino',
    season: 1, episode: 4, episode_title: 'Episodio 4',
    platform: 'Viki', quality: '1080p', audio_lang: 'Latino / Coreano', subtitles: 'Español',
    size: '1.6 GB', seeders: 78, genres: ['Drama', 'Venganza']
  }),
  entry({
    imdb_id: 'tt10850932', tmdb_id: '94796', custom_id: 'crash-landing-on-you',
    kind: 'drama', title: 'Crash Landing on You 1080p Viki Sub Español (temporada completa)',
    season: 1, episode: null, is_pack: true,
    platform: 'Viki', quality: '1080p', audio_lang: 'Sub Español', subtitles: 'Español',
    size: '18.5 GB', seeders: 64, genres: ['Romance', 'Comedia']
  }),
  entry({
    kitsu_id: '46474', anilist_id: '154587', custom_id: 'frieren',
    kind: 'anime', title: '[SubsPlease] Frieren - 05 (1080p) [Jap/Sub]',
    episode: 5,
    platform: 'Torrent', quality: '1080p', audio_lang: 'Jap/Sub', subtitles: 'Español',
    size: '1.3 GB', seeders: 120, genres: ['Fantasía', 'Aventura']
  }),
  entry({
    kitsu_id: '46474', anilist_id: '154587', custom_id: 'frieren',
    kind: 'anime', title: 'Frieren Cap. 05 1080p Latino',
    episode: 5,
    platform: 'Torrent', quality: '1080p', audio_lang: 'Latino', subtitles: 'Español',
    size: '1.1 GB', seeders: 95, genres: ['Fantasía', 'Aventura']
  }),
  entry({
    imdb_id: 'tt15239678', tmdb_id: '693134',
    kind: 'movie', title: 'Dune: Parte Dos 2024 4K Remux Dual Latino',
    year: 2024,
    platform: 'Torrent', quality: '4K', audio_lang: 'Dual Audio', subtitles: 'Español / Inglés',
    size: '24.8 GB', seeders: 310, genres: ['Ciencia ficción']
  }),
  entry({
    imdb_id: 'tt15239678', tmdb_id: '693134',
    kind: 'movie', title: 'Dune: Parte Dos 2024 1080p Castellano',
    year: 2024,
    platform: 'Torrent', quality: '1080p', audio_lang: 'Castellano', subtitles: 'Español',
    size: '4.2 GB', seeders: 210, genres: ['Ciencia ficción']
  }),
  entry({
    imdb_id: 'tt0903747', tmdb_id: '1396', custom_id: 'breaking-bad',
    kind: 'series', title: 'Breaking Bad S05E14 1080p BluRay Dual Latino',
    season: 5, episode: 14, episode_title: 'Ozymandias',
    platform: 'Torrent', quality: '1080p', audio_lang: 'Latino / Inglés', subtitles: 'Español',
    size: '2.1 GB', seeders: 150, genres: ['Crimen', 'Drama']
  }),
  entry({
    imdb_id: 'tt0903747', tmdb_id: '1396', custom_id: 'breaking-bad',
    kind: 'series', title: 'Breaking Bad S05E15 1080p BluRay Dual Latino',
    season: 5, episode: 15, episode_title: 'Granite State',
    platform: 'Torrent', quality: '1080p', audio_lang: 'Latino / Inglés', subtitles: 'Español',
    size: '2.0 GB', seeders: 143, genres: ['Crimen', 'Drama']
  })
];

const DEMO_CATALOGS = [
  {
    id: 'hv_dramas', name: 'Hydra · Dramas asiáticos', kind: 'series',
    description: 'Dramas de Viki, iQiyi y plataformas asiáticas.',
    genre_options: ['Viki', 'iQiyi', 'Latino', 'Castellano', 'Sub Español', 'Chino', 'Coreano', 'Japonés', 'Portugués'],
    position: 10, enabled: true
  },
  {
    id: 'hv_anime', name: 'Hydra · Anime', kind: 'anime',
    description: 'Anime con audio latino, japonés subtitulado y doblajes.',
    genre_options: ['Latino', 'Jap/Sub', 'Multi', 'Inglés', 'Chino'],
    position: 20, enabled: true
  },
  {
    id: 'hv_movies', name: 'Hydra · Películas', kind: 'movie',
    description: 'Cine, rarezas y estrenos.',
    genre_options: ['4K', '1080p', '720p', 'Latino', 'Castellano', 'VOSE', 'Europa', 'América'],
    position: 30, enabled: true
  },
  {
    id: 'hv_series', name: 'Hydra · Series', kind: 'series',
    description: 'Series y dramas con varias versiones de audio.',
    genre_options: ['Viki', 'iQiyi', 'Latino', 'Castellano', 'Inglés', 'Multi'],
    position: 40, enabled: true
  }
];

module.exports = { DEMO_ENTRIES, DEMO_CATALOGS, demoMagnet };
