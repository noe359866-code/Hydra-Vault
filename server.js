const app = require('./src/app');
const config = require('./src/config');

const PORT = config.port;
const HOST = '0.0.0.0';

const server = app.listen(PORT, HOST, () => {
  const line = '='.repeat(58);
  console.log(line);
  console.log(`🚀 ${config.addon.name} v${config.addon.version} (solo MP4 y HLS)`);
  console.log(`🌐 Servidor:   http://localhost:${PORT}`);
  console.log(`📜 Manifest:   http://localhost:${PORT}/manifest.json`);
  console.log(`🛡️  Panel:      http://localhost:${PORT}/admin`);
  console.log(`❤️  Salud:      http://localhost:${PORT}/api/health`);
  console.log(`🗄️  Base datos: ${describeMode()}`);
  console.log(`🔑 ADMIN_SECRET: ${config.hasCustomSecret ? 'configurado' : (config.isProduction ? 'NO CONFIGURADO' : 'valor de desarrollo')}`);
  console.log(line);

  if (config.databaseMode === 'memory') {
    console.log('ℹ️  Modo memoria: define SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en .env');
    console.log('   y ejecuta supabase/schema.sql para usar Supabase de verdad.');
  }
});

function describeMode() {
  if (config.databaseMode === 'read-write') return `Supabase (${config.supabaseUrl})`;
  if (config.databaseMode === 'read-only') return `Supabase solo lectura (${config.supabaseUrl})`;
  return 'memoria (datos demo, sin persistencia)';
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`\n${signal} recibido, cerrando servidor…`);
    server.close(() => process.exit(0));
  });
}
