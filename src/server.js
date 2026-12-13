/**
 * server.js — the entry point. `npm start` runs this file.
 *
 * 1. Make sure the database tables exist (and seed demo data the first time).
 * 2. Start listening for HTTP requests on http://localhost:3000
 */
const config = require('./config');
const { createApp } = require('./app');
const { initDatabase } = require('./db/seed');
const { pool } = require('./db/pool');

async function main() {
  await initDatabase();
  const server = createApp().listen(config.port, () => {
    console.log(`Campus Mobility running at http://localhost:${config.port}`);
  });

  // Graceful shutdown: Docker and AWS send SIGTERM before stopping a container.
  // Stop accepting requests, close open (SSE) connections, then close the DB pool.
  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down`);
    server.close(() => pool.end().then(() => process.exit(0)));
    server.closeAllConnections();
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error('Could not start the server:', err.message);
  console.error('Is PostgreSQL running? Try: docker compose up -d');
  process.exit(1);
});
