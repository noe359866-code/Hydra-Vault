const express = require('express');
const cors = require('cors');
const path = require('path');

const stremioRoutes = require('./routes/stremio');
const adminEntries = require('../api/admin/entries');
const adminEntry = require('../api/admin/entry');
const adminCatalogs = require('../api/admin/catalogs');
const adminStats = require('../api/admin/stats');
const health = require('../api/health');

const app = express();
app.disable('x-powered-by');

// CORS abierto: lo exige el protocolo de addons de Stremio.
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-admin-secret', 'Range', 'X-Requested-With']
}));

app.use(express.json({ limit: '1mb' }));

// El panel y los assets son estáticos con caché corta (se despliegan con el código).
app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h', extensions: ['html'] }));

// API
app.all('/api/admin/entries', adminEntries);
app.all('/api/admin/entry', adminEntry);
app.all('/api/admin/catalogs', adminCatalogs);
app.all('/api/admin/stats', adminStats);
app.all('/api/health', health);

// Páginas
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'admin.html')));
app.get('/configure', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

// Protocolo de Stremio (manifest, catalog, meta, stream)
app.use('/', stremioRoutes);

// 404
app.use((req, res) => {
  if (req.accepts('html')) return res.status(404).redirect('/');
  return res.status(404).json({
    error: 'Not Found',
    message: `Ruta desconocida: ${req.method} ${req.originalUrl}`
  });
});

// Errores no controlados
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error('Error no controlado:', err);
  res.status(500).json({
    error: 'Internal Server Error',
    message: err.message || 'Error interno del servidor.'
  });
});

module.exports = app;
