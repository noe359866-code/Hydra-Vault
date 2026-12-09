const express = require('express');
const router = express.Router();
const { getManifest } = require('../stremio/manifest');
const { handleStreamRequest } = require('../stremio/streamHandler');
const { handleCatalogRequest } = require('../stremio/catalogHandler');
const { handleMetaRequest } = require('../stremio/metaHandler');

function baseUrlFrom(req) {
  const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.get('host') || 'localhost:7000';
  return `${protocol}://${host}`;
}

router.get('/manifest.json', async (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600, stale-while-revalidate=86400');
  try {
    res.json(await getManifest(baseUrlFrom(req)));
  } catch (error) {
    console.error('Manifiesto:', error.message);
    res.status(500).json({ error: error.message });
  }
});

router.get('/stream/:type/:id', handleStreamRequest);
router.get('/catalog/:type/:id', handleCatalogRequest);
router.get('/catalog/:type/:id/:extra', handleCatalogRequest);
router.get('/meta/:type/:id', handleMetaRequest);

module.exports = router;
