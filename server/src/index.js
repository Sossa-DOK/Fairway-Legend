'use strict';
// Entry point. All settings come from environment variables (see README).
const http = require('http');
const { createApp } = require('./app');

const env = process.env;
const app = createApp({
  dbFile: env.DB_FILE || 'fairway.db',
  corsOrigins: (env.CORS_ORIGINS || '*').split(',').map(s => s.trim()).filter(Boolean),
  trustProxy: env.TRUST_PROXY === '1',
  back18RequiresPro: env.BACK18_REQUIRES_PRO === '1',
  weekMissedPenalty: env.WEEK_MISSED_PENALTY !== undefined ? Number(env.WEEK_MISSED_PENALTY) : 4,
  adminToken: env.ADMIN_TOKEN || '',
});
const port = Number(env.PORT || 8787), host = env.HOST || '0.0.0.0';
const server = http.createServer((req, res) => { app.handle(req, res); });
server.listen(port, host, () => console.log(`Fairway Legend server on http://${host}:${port} (db ${app.config.dbFile})`));
const stop = () => server.close(() => { app.close(); process.exit(0); });
process.on('SIGINT', stop); process.on('SIGTERM', stop);
