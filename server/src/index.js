'use strict';
// Entry point. All settings come from environment variables (see README).
const http = require('http');
const fs = require('fs');
const { createApp } = require('./app');
const { createMailer } = require('./mailer');

const env = process.env;
const list = v => (v || '').split(',').map(s => s.trim()).filter(Boolean);
const mailer = createMailer(env);
if (mailer.kind === 'log') console.warn('MAIL_PROVIDER is not set: sign-in emails are printed here, not sent. Fine on your own machine only.');
const app = createApp({
  dbFile: env.DB_FILE || 'fairway.db',
  corsOrigins: list(env.CORS_ORIGINS || '*'),
  trustProxy: env.TRUST_PROXY === '1',
  proRequired: env.PRO_REQUIRED === '1',
  weekMissedPenalty: env.WEEK_MISSED_PENALTY !== undefined ? Number(env.WEEK_MISSED_PENALTY) : 5,
  adminToken: env.ADMIN_TOKEN || '',
  appUrl: env.APP_URL || '',
  mailer,
  webauthn: env.WEBAUTHN_RP_ID ? { rpId: env.WEBAUTHN_RP_ID, origins: list(env.WEBAUTHN_ORIGINS || `https://${env.WEBAUTHN_RP_ID}`) } : null,
  checkoutUrl: env.CHECKOUT_URL || '',
  paymentWebhookSecret: env.PAYMENT_WEBHOOK_SECRET || '',
  sessionDays: env.SESSION_DAYS ? Number(env.SESSION_DAYS) : undefined,
  nameBlocklist: env.NAME_BLOCKLIST_FILE ? fs.readFileSync(env.NAME_BLOCKLIST_FILE, 'utf8').split(/\s+/) : [],
});
const port = Number(env.PORT || 8787), host = env.HOST || '0.0.0.0';
const server = http.createServer((req, res) => { app.handle(req, res); });
server.listen(port, host, () => console.log(`Fairway Legend server on http://${host}:${port} (db ${app.config.dbFile})`));
const stop = () => server.close(() => { app.close(); process.exit(0); });
process.on('SIGINT', stop); process.on('SIGTERM', stop);
